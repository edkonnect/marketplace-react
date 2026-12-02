/**
 * "Student hasn't joined" reminder email.
 * Only sends an email. It never changes the session status.
 */

import { emailService } from './email-service';

// Sender/reply-to for this reminder. Must be a verified SES identity.
const ADMIN_FROM_EMAIL = process.env.ADMIN_FROM_EMAIL || 'admin@edkonnect-academy.com';

// Matches the "another 10 minutes" wording in the email body.
const COOLDOWN_MS = 10 * 60 * 1000;

// sessionId -> timestamp (ms) of last reminder. In-memory: resets on restart.
const lastSentAt = new Map<number, number>();

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Milliseconds left before this session can be reminded again (0 = allowed now). */
export function getLateReminderCooldownRemainingMs(sessionId: number): number {
  const last = lastSentAt.get(sessionId);
  if (!last) return 0;
  return Math.max(0, last + COOLDOWN_MS - Date.now());
}

/** Call only after the email was actually sent. */
export function markLateReminderSent(sessionId: number): void {
  const now = Date.now();
  lastSentAt.set(sessionId, now);

  // Drop stale entries so the map can't grow forever.
  for (const [id, ts] of lastSentAt) {
    if (now - ts > COOLDOWN_MS) lastSentAt.delete(id);
  }
}

export async function sendStudentLateReminder(params: {
  parentEmail: string;
  tutorName: string;
  /** Optional note typed by the tutor; added under the template text. */
  message?: string;
}): Promise<boolean> {
  const tutorName = params.tutorName.trim() || "your child's tutor";
  const safeTutor = escapeHtml(tutorName);
  const customMessage = (params.message ?? '').trim();

  const text =
    `Dear Parent,\n\n` +
    `This is the session notification from ${tutorName}.\n\n` +
    `Your student has a session scheduled with me right now, but they haven't joined yet. ` +
    `Please remind them to log in. I'll be on the call for another 10 minutes before I log off, ` +
    `and if I don't see them in the session, this will be marked as a 'no-show.'` +
    (customMessage ? `\n\nMessage from ${tutorName}:\n${customMessage}` : '');

  const customHtml = customMessage
    ? `<div style="margin:16px 0 0;padding:12px 16px;background:#f3f4f6;border-left:4px solid #2563eb;">
                  <p style="margin:0 0 6px;font-size:13px;font-weight:600;color:#6b7280;">Message from ${safeTutor}:</p>
                  <p style="margin:0;white-space:pre-wrap;">${escapeHtml(customMessage)}</p>
                </div>`
    : '';

  const html = `<!DOCTYPE html>
<html>
  <head><meta charset="utf-8"></head>
  <body style="margin:0;padding:0;font-family:'Segoe UI',Arial,sans-serif;background:#f5f5f5;">
    <table style="width:100%;" role="presentation">
      <tr>
        <td align="center" style="padding:32px 0;">
          <table style="width:600px;max-width:100%;background:#ffffff;box-shadow:0 2px 8px rgba(0,0,0,0.1);" role="presentation">
            <tr>
              <td style="padding:32px 40px;font-size:16px;color:#111827;line-height:1.6;">
                <p style="margin:0 0 16px;">Dear Parent,</p>
                <p style="margin:0 0 16px;">This is the session notification from ${safeTutor}.</p>
                <p style="margin:0;">Your student has a session scheduled with me right now, but they haven't joined yet. Please remind them to log in. I'll be on the call for another 10 minutes before I log off, and if I don't see them in the session, this will be marked as a 'no-show.'</p>
                ${customHtml}
              </td>
            </tr>
            <tr>
              <td style="padding:16px 40px;background:#f9fafb;border-top:1px solid #e5e7eb;text-align:center;font-size:13px;color:#9ca3af;">
                EdKonnect Academy
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return await emailService.sendEmail({
    to: params.parentEmail,
    from: ADMIN_FROM_EMAIL,
    replyTo: ADMIN_FROM_EMAIL,
    subject: "Your child hasn't joined their session yet",
    html,
    text,
  });
}