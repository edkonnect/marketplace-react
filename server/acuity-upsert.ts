/**
 * Shared Acuity → sessions upsert logic.
 *
 * Used by BOTH the real-time webhook (acuity-webhook.ts) and the polling/manual
 * sync (acuity-sync.ts) so the two code paths produce identical rows. Rows are
 * keyed on acuityAppointmentId, so reschedules and field corrections self-heal
 * instead of being silently skipped, while manually-entered notes/feedback are
 * preserved.
 *
 * GROUP SESSIONS: several students may share the same tutor + start time (for
 * example the free Foundation sessions). Every Acuity appointment therefore
 * gets its OWN sessions row. A tutor+time slot is never used to find or take
 * over a row; only acuityAppointmentId identifies an appointment.
 *
 * preferredTutorId sync: when a subscription's tutor changes in Acuity, we want
 * subscriptions.preferredTutorId to follow. This must be ORDER-INDEPENDENT —
 * it is always derived from whichever live (non-cancelled, non-no_show)
 * session for that subscription has the latest scheduledAt, via a subquery,
 * rather than "does this incoming appointment's tutor differ, then overwrite."
 * The latter flaps back and forth depending on what order a sync batch
 * processes appointments in (e.g. an old tutor's completed sessions landing
 * after a new tutor's sessions in the same batch).
 *
 * subscriptionId: always set to the newly-resolved value (including null, when
 * the incoming student has no subscription) rather than COALESCEd against the
 * old row's value, so a stale subscriptionId is never kept on a row.
 */

import { sql } from "drizzle-orm";
import {
  CALENDAR_TO_TUTOR,
  APPT_TYPE_TO_COURSE,
  TRIAL_APPOINTMENT_TYPES,
  FOUNDATION_FREE_APPT_TYPES,
  FOUNDATION_COURSE_BY_TUTOR,
  extractZoomUrl,
  splitEmails,
} from "./acuity-maps";

export type AcuityAppt = {
  id: number | string;
  firstName?: string;
  lastName?: string;
  email?: string;
  datetime: string;
  duration?: string | number;
  calendarID: number;
  appointmentTypeID: number;
  location?: string;
  canceled?: boolean;
};

/** Pre-built lookups so the batch sync doesn't query per-row. */
export function subjectOf(text: string | null | undefined): "math" | "english" | null {
  const t = (text || "").toLowerCase();
  if (/\bmath/.test(t)) return "math";
  if (/\benglish\b/.test(t)) return "english";
  return null;
}

export type AcuityLookups = {
  /** lowercased parent email -> user id */
  parentEmailToId: Record<string, number>;
  /** key `${parentId}-${courseId}-${studentFirstLower}` -> subscription id (prefer active) */
  subByParentCourseStudent: Record<string, number>;
    /** key `${parentId}-${studentFirstLower}` -> ids of that child's active subscriptions (fallback link) */
  subsByParentStudent?: Record<string, number[]>;
  /** lowercased acuity alias email -> platform user id (admin-managed overrides) */
  parentAliasEmailToId: Record<string, number>;
};

export type UpsertResult =
  | { ok: true; action: "inserted" | "updated" | "unchanged"; sessionId?: number }
  | { ok: false; reason: "unmapped_calendar"; calendarID: number }
  | { ok: false; reason: "no_parent"; emails: string[] }
  | { ok: false; reason: "unmapped_type"; typeID: number }
  | { ok: false; reason: "bad_datetime" };

type Db = NonNullable<Awaited<ReturnType<typeof import("./db").getDb>>>;

/**
 * Resolve the platform IDs for an Acuity appointment without writing anything.
 * Returns a skip reason if the appointment can't be mapped.
 */
export function resolveAcuityAppt(
  appt: AcuityAppt,
  lookups: AcuityLookups,
): UpsertResult & {
  tutorId?: number;
  parentId?: number;
  courseId?: number | null;
  subscriptionId?: number | null;
  scheduledAtMs?: number;
  duration?: number;
  meetingUrl?: string | null;
  isTrial?: boolean;
  studentFirstName?: string | null;
  studentLastName?: string | null;
} {
  const tutorId = CALENDAR_TO_TUTOR[appt.calendarID];
  if (!tutorId) return { ok: false, reason: "unmapped_calendar", calendarID: appt.calendarID };

  const emails = splitEmails(appt.email);
  let parentId: number | undefined;
  for (const e of emails) {
    if (lookups.parentEmailToId[e]) { parentId = lookups.parentEmailToId[e]; break; }
    if (lookups.parentAliasEmailToId[e]) { parentId = lookups.parentAliasEmailToId[e]; break; }
  }
  if (!parentId) return { ok: false, reason: "no_parent", emails };

  let courseId = APPT_TYPE_TO_COURSE[appt.appointmentTypeID];
  // Free Foundation sessions use one Acuity appointment type for every subject,
  // so the course is decided by the tutor (see FOUNDATION_COURSE_BY_TUTOR in
  // acuity-maps.ts).
  if (FOUNDATION_FREE_APPT_TYPES.has(appt.appointmentTypeID)) {
    courseId = FOUNDATION_COURSE_BY_TUTOR[tutorId] ?? null;
  }
  // GRE/GMAT: one Acuity type, several courses. Key is parentId-tutorId.
  if (appt.appointmentTypeID === 40310481) {
    courseId = ({ "397-61": 282, "397-69": 26 } as Record<string, number>)[`${parentId}-${tutorId}`];
  }
  const isTrial = TRIAL_APPOINTMENT_TYPES.has(appt.appointmentTypeID);
  if (courseId === undefined) return { ok: false, reason: "unmapped_type", typeID: appt.appointmentTypeID };
  // Known type but no matching course: only sync if it's a trial.
  if (courseId === null && !isTrial) return { ok: false, reason: "unmapped_type", typeID: appt.appointmentTypeID };

  const scheduledAtMs = new Date(appt.datetime).getTime();
  if (Number.isNaN(scheduledAtMs)) return { ok: false, reason: "bad_datetime" };

  const duration = parseInt(String(appt.duration ?? ""), 10) || 60;
  const meetingUrl = extractZoomUrl(appt.location);
  const studentFirstName = (appt.firstName || "").trim() || null;
  const studentLastName = (appt.lastName || "").trim() || null;

    let subscriptionId: number | null = null;
  if (courseId != null && studentFirstName) {
    const key = `${parentId}-${courseId}-${studentFirstName.toLowerCase()}`;
    subscriptionId = lookups.subByParentCourseStudent[key] ?? null;
    // Fallback: exact course did not match. Link only if the child has exactly one active subscription.
    if (subscriptionId == null) {
      const mine = lookups.subsByParentStudent?.[`${parentId}-${studentFirstName.toLowerCase()}`];
      if (mine && mine.length === 1) subscriptionId = mine[0];
      if (subscriptionId == null) {
        const subj = subjectOf((appt as any).type);
        if (subj) subscriptionId = lookups.subByParentCourseStudent[`${parentId}-${studentFirstName.toLowerCase()}-${subj}`] ?? null;
      }
    }
  }
  return {
    ok: true, action: "unchanged",
    tutorId, parentId, courseId, subscriptionId,
    scheduledAtMs, duration, meetingUrl, isTrial, studentFirstName, studentLastName,
  };
}

/**
 * Upsert a single Acuity appointment into the sessions table.
 * Self-heals existing rows (matched by acuityAppointmentId only) without
 * clobbering notes/feedback/rating.
 */
export async function upsertAcuitySession(
  db: Db,
  appt: AcuityAppt,
  lookups: AcuityLookups,
): Promise<UpsertResult> {
  const r = resolveAcuityAppt(appt, lookups);
  if (!r.ok) return r;

  const {
    tutorId, parentId, courseId, subscriptionId,
    scheduledAtMs, duration, meetingUrl, isTrial, studentFirstName, studentLastName,
  } = r;

  const acuityId = String(appt.id);
  // Past sessions land as completed so tutors can add notes; future as scheduled.
  const status = scheduledAtMs! < Date.now() ? "completed" : "scheduled";

  // 1) Try to find the existing row for THIS appointment (handles reschedules &
  //    field corrections). Don't touch a row already marked cancelled here —
  //    the cancel loop owns that transition.
  const existing = (await db.execute(sql`
    SELECT id, status FROM sessions WHERE acuityAppointmentId = ${acuityId} LIMIT 1
  `)) as any;
  const existingRow = existing[0]?.[0];

  if (existingRow) {
    // A row the cancel loop set to cancelled stays cancelled; otherwise move
    // scheduled<->completed based on time. notes/feedback/rating are untouched.
    const nextStatus = existingRow.status === "cancelled" ? "cancelled" : status;
    await db.execute(sql`
      UPDATE sessions SET
        tutorId = ${tutorId},
        parentId = ${parentId},
        scheduledAt = ${scheduledAtMs},
        duration = ${duration},
        courseId = ${courseId ?? null},
        meetingUrl = COALESCE(${meetingUrl}, meetingUrl),
        subscriptionId = ${subscriptionId ?? null},
        studentFirstName = ${studentFirstName},
        studentLastName = ${studentLastName},
        isTrial = ${isTrial ? 1 : 0},
        status = ${nextStatus},
        updatedAt = NOW()
      WHERE id = ${existingRow.id}
    `);

    // preferredTutorId must reflect the MOST RECENT live (non-cancelled,
    // non-no_show) session for this subscription — not just "whichever
    // appointment happened to sync last." Acuity/webhook batches can process
    // an old tutor's completed sessions after a new tutor's sessions, so a
    // naive "does this session's tutor differ, then overwrite" check will
    // flap preferredTutorId back and forth depending on sync order. Deriving
    // it via a subquery on scheduledAt DESC makes the result order-independent.
    if (subscriptionId) {
      await db.execute(sql`
        UPDATE subscriptions s
        JOIN (
          SELECT tutorId FROM sessions
          WHERE subscriptionId = ${subscriptionId}
            AND status NOT IN ('cancelled', 'no_show')
          ORDER BY scheduledAt DESC
          LIMIT 1
        ) latest
        SET s.preferredTutorId = latest.tutorId
        WHERE s.id = ${subscriptionId} AND s.preferredTutorId != latest.tutorId
      `);
    }

    return { ok: true, action: "updated", sessionId: existingRow.id };
  }

  // 2) New appointment. Several students may share a tutor+time slot (group
  //    sessions), so always INSERT a new row. Rows are matched by
  //    acuityAppointmentId above, never by slot.
  await db.execute(sql`
    INSERT INTO sessions
      (subscriptionId, tutorId, parentId, scheduledAt, duration, status, isTrial,
       courseId, meetingUrl, meetingPlatform, studentFirstName, studentLastName, acuityAppointmentId)
    VALUES
      (${subscriptionId ?? null}, ${tutorId}, ${parentId}, ${scheduledAtMs}, ${duration}, ${status}, ${isTrial ? 1 : 0},
       ${courseId ?? null}, ${meetingUrl}, 'Zoom', ${studentFirstName}, ${studentLastName}, ${acuityId})
  `);

  // Same order-independent derivation as the UPDATE path above: always set
  // preferredTutorId from the subscription's most recent live session,
  // regardless of what order Acuity/webhook batches process appointments in.
  if (subscriptionId) {
    await db.execute(sql`
      UPDATE subscriptions s
      JOIN (
        SELECT tutorId FROM sessions
        WHERE subscriptionId = ${subscriptionId}
          AND status NOT IN ('cancelled', 'no_show')
        ORDER BY scheduledAt DESC
        LIMIT 1
      ) latest
      SET s.preferredTutorId = latest.tutorId
      WHERE s.id = ${subscriptionId} AND s.preferredTutorId != latest.tutorId
    `);
  }

  return { ok: true, action: "inserted" };
}