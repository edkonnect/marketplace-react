import { TRPCError } from "@trpc/server";
import { eq, and, or, like, desc, asc, sql, gte, lte, lt, gt, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import mysql, { type Pool } from "mysql2/promise";
import crypto from "crypto";
import {
  InsertUser, users, tutorProfiles, parentProfiles, coordinatorProfiles, courses,
  subscriptions, sessions, conversations, messages, payments,
  InsertTutorProfile, InsertParentProfile, InsertCoordinatorProfile, InsertCourse,
  InsertSubscription, InsertSession, InsertConversation,
  InsertMessage, InsertPayment, courseTutors, InsertCourseTutor,
  platformStats, featuredCourses, testimonials, faqs, blogPosts, leads, acuityEmailAliases,
  tutorAvailability, InsertTutorAvailability,
  tutorTimeBlocks, InsertTutorTimeBlock,
  emailSettings, InsertEmailSettings,
  emailVerifications, EmailVerification,
  passwordSetupTokens, PasswordSetupToken,
  passwordResetTokens, PasswordResetToken,
  sessionNotes, InsertSessionNote,
  sessionNoteAttachments, InsertSessionNoteAttachment,
  tutorReviews, InsertTutorReview,
  notificationPreferences, InsertNotificationPreference,
  notificationLogs, InsertNotificationLog,
  inAppNotifications, InsertInAppNotification,
  refreshTokens,
  tutorCoursePreferences, InsertTutorCoursePreference,
  tutorPayoutRequests, InsertTutorPayoutRequest,
  sessionRatings, InsertSessionRating,
  coordinatorAssignments, InsertCoordinatorAssignment,
  zoomMeetingRecordings, InsertZoomMeetingRecording,
  sessionAIInsights, InsertSessionAIInsight,
  sessionQuizzes, InsertSessionQuiz,
  referrals, InsertReferral, Referral,
  coupons, InsertCoupon, Coupon,
  referralSettings, ReferralSetting,
  billingCycles, InsertBillingCycle, BillingCycle,
  courseFiles, InsertCourseFile, CourseFile,
  courseFileAssignments,
  tutorFileAssignments,
} from "../drizzle/schema";
import { ENV } from './_core/env';
import { satFeedbackResponses } from "../drizzle/schema";

let _db: MySql2Database<Record<string, never>> & { $client: Pool } | null = null;

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      const pool = mysql.createPool({
        uri: process.env.DATABASE_URL,
        connectionLimit: 10,
        waitForConnections: true,
        queueLimit: 0,
      });
      _db = drizzle(pool);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

// ============ User Management ============

function generateOpenId() {
  return crypto.randomUUID();
}

function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function createAuthUser(input: {
  email: string;
  passwordHash: string | null;
  firstName: string;
  lastName: string;
  role: "parent" | "tutor" | "admin" | "coordinator";
  userType?: "parent" | "tutor" | "admin" | "coordinator";
}) {
  const db = await getDb();
  if (!db) return null;

  const now = new Date();
  const openId = generateOpenId();

  const inserted = await db.insert(users).values({
    openId,
    email: input.email,
    passwordHash: input.passwordHash,
    firstName: input.firstName,
    lastName: input.lastName,
    name: `${input.firstName} ${input.lastName}`.trim(),
    role: input.role,
    userType: input.userType ?? input.role,
    emailVerified: false,
    lastSignedIn: now,
    createdAt: now,
    updatedAt: now,
  } as InsertUser);

  // With mysql2 driver drizzle doesn't reliably expose insertId; fetch by email instead
  const created = await getUserByEmail(input.email);
  return created ?? null;
}

export async function getUserByEmail(email: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.email, email)).limit(1);
  return result[0];
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }

  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function getUserById(id: number) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

// ============ Super-User Password Management ============

export async function getSuperUserPasswordHash(userId: number): Promise<string | null> {
  const db = await getDb();
  if (!db) return null;
  const result = await db.select({ hash: users.superUserPasswordHash }).from(users).where(eq(users.id, userId)).limit(1);
  return result[0]?.hash ?? null;
}

export async function setSuperUserPasswordHash(userId: number, hash: string): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.update(users).set({ superUserPasswordHash: hash }).where(eq(users.id, userId));
}

// ============ Refresh Token Management ============

export async function storeRefreshToken(userId: number, token: string, expiresAt: Date) {
  const db = await getDb();
  if (!db) return;
  const tokenHash = hashToken(token);
  await db.insert(refreshTokens).values({ userId, tokenHash, expiresAt });
}

export async function revokeRefreshToken(token: string) {
  const db = await getDb();
  if (!db) return;
  const tokenHash = hashToken(token);
  await db.update(refreshTokens).set({ revokedAt: new Date() }).where(eq(refreshTokens.tokenHash, tokenHash));
}

export async function findValidRefreshToken(token: string) {
  const db = await getDb();
  if (!db) return null;
  const tokenHash = hashToken(token);
  const now = new Date();
  // Allow a 30-second grace window after revocation to handle race conditions
  // where two concurrent refresh calls (e.g. interval + 401 retry) both fire
  // with the same token — the second one arrives just after the first rotated it.
  const graceWindow = new Date(now.getTime() - 30 * 1000);
  const results = await db
    .select()
    .from(refreshTokens)
    .where(
      and(
        eq(refreshTokens.tokenHash, tokenHash),
        sql`( ${refreshTokens.expiresAt} > ${now} )`,
        sql`( ${refreshTokens.revokedAt} IS NULL OR ${refreshTokens.revokedAt} > ${graceWindow} )`
      )
    )
    .limit(1);
  return results[0] ?? null;
}

// ============ Email Verification ============

export async function createEmailVerificationToken(userId: number, ttlMs = 1000 * 60 * 60 * 24) {
  const db = await getDb();
  if (!db) return null;

  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + ttlMs);

  // invalidate previous tokens
  await db
    .update(emailVerifications)
    .set({ consumedAt: new Date() })
    .where(and(eq(emailVerifications.userId, userId), sql`${emailVerifications.consumedAt} IS NULL`));

  await db.insert(emailVerifications).values({
    userId,
    tokenHash,
    expiresAt,
  });

  return { token, expiresAt };
}

export async function validateEmailVerificationToken(token: string): Promise<EmailVerification | null> {
  const db = await getDb();
  if (!db) return null;
  const tokenHash = hashToken(token);
  const now = new Date();
  const results = await db
    .select()
    .from(emailVerifications)
    .where(
      and(
        eq(emailVerifications.tokenHash, tokenHash),
        sql`${emailVerifications.expiresAt} > ${now}`,
        sql`${emailVerifications.consumedAt} IS NULL`
      )
    )
    .limit(1);
  return results[0] ?? null;
}

export async function consumeEmailVerificationToken(token: string) {
  const db = await getDb();
  if (!db) return null;

  const verification = await validateEmailVerificationToken(token);
  if (!verification) return null;

  await db.transaction(async tx => {
    await tx
      .update(emailVerifications)
      .set({ consumedAt: new Date() })
      .where(eq(emailVerifications.id, verification.id));

    await tx
      .update(users)
      .set({ emailVerified: true, emailVerifiedAt: new Date() })
      .where(eq(users.id, verification.userId));
  });

  return await getUserById(verification.userId);
}

// ============ Password Setup Tokens ============

export async function createPasswordSetupToken(userId: number, ttlMs = 48 * 60 * 60 * 1000) {
  const db = await getDb();
  if (!db) return null;

  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + ttlMs);

  // Invalidate previous tokens for this user
  await db
    .update(passwordSetupTokens)
    .set({ consumedAt: new Date() })
    .where(and(eq(passwordSetupTokens.userId, userId), sql`${passwordSetupTokens.consumedAt} IS NULL`));

  await db.insert(passwordSetupTokens).values({
    userId,
    tokenHash,
    expiresAt,
  });

  return token;
}

export async function validatePasswordSetupToken(token: string): Promise<PasswordSetupToken | null> {
  const db = await getDb();
  if (!db) return null;

  const tokenHash = hashToken(token);
  const result = await db
    .select()
    .from(passwordSetupTokens)
    .where(
      and(
        eq(passwordSetupTokens.tokenHash, tokenHash),
        gt(passwordSetupTokens.expiresAt, new Date()),
        sql`${passwordSetupTokens.consumedAt} IS NULL`
      )
    )
    .limit(1);

  return result.length > 0 ? result[0] : null;
}

export async function consumePasswordSetupToken(token: string, newPasswordHash: string) {
  const db = await getDb();
  if (!db) return null;

  const setupToken = await validatePasswordSetupToken(token);
  if (!setupToken) return null;

  await db.transaction(async tx => {
    await tx
      .update(passwordSetupTokens)
      .set({ consumedAt: new Date() })
      .where(eq(passwordSetupTokens.id, setupToken.id));

    await tx
      .update(users)
      .set({
        passwordHash: newPasswordHash,
        accountSetupComplete: true,
        emailVerified: true,
        emailVerifiedAt: new Date()
      })
      .where(eq(users.id, setupToken.userId));
  });

  return await getUserById(setupToken.userId);
}

// ============ Password Reset Tokens ============

export async function createPasswordResetToken(userId: number, ttlMs = 60 * 60 * 1000) {
  const db = await getDb();
  if (!db) return null;

  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + ttlMs);

  // Invalidate previous tokens for this user
  await db
    .update(passwordResetTokens)
    .set({ consumedAt: new Date() })
    .where(and(eq(passwordResetTokens.userId, userId), sql`${passwordResetTokens.consumedAt} IS NULL`));

  await db.insert(passwordResetTokens).values({ userId, tokenHash, expiresAt });

  return token;
}

export async function validatePasswordResetToken(token: string): Promise<PasswordResetToken | null> {
  const db = await getDb();
  if (!db) return null;

  const tokenHash = hashToken(token);
  const result = await db
    .select()
    .from(passwordResetTokens)
    .where(
      and(
        eq(passwordResetTokens.tokenHash, tokenHash),
        gt(passwordResetTokens.expiresAt, new Date()),
        sql`${passwordResetTokens.consumedAt} IS NULL`
      )
    )
    .limit(1);

  return result.length > 0 ? result[0] : null;
}

export async function consumePasswordResetToken(token: string, newPasswordHash: string) {
  const db = await getDb();
  if (!db) return null;

  const resetToken = await validatePasswordResetToken(token);
  if (!resetToken) return null;

  await db.transaction(async tx => {
    await tx
      .update(passwordResetTokens)
      .set({ consumedAt: new Date() })
      .where(eq(passwordResetTokens.id, resetToken.id));

    await tx
      .update(users)
      .set({ passwordHash: newPasswordHash })
      .where(eq(users.id, resetToken.userId));
  });

  return await getUserById(resetToken.userId);
}

export async function getAllUsers() {
  const db = await getDb();
  if (!db) return [];

  return await db.select().from(users).orderBy(desc(users.createdAt));
}

export async function deleteUser(userId: number) {
  const db = await getDb();
  if (!db) return false;

  await db.delete(users).where(eq(users.id, userId));
  return true;
}

export async function updateUserRole(userId: number, role: "parent" | "tutor" | "admin") {
  const db = await getDb();
  if (!db) return false;

  try {
    await db.update(users).set({ role }).where(eq(users.id, userId));
    return true;
  } catch (error) {
    console.error("[Database] Failed to update user role:", error);
    return false;
  }
}

export async function updateUserTimezone(userId: number, timezone: string) {
  const db = await getDb();
  if (!db) return false;
  try {
    await db.update(users).set({ timezone }).where(eq(users.id, userId));
    return true;
  } catch {
    return false;
  }
}

export async function updateUserLastSignedIn(userId: number): Promise<Date | null> {
  const db = await getDb();
  if (!db) return null;
  try {
    const [existing] = await db.select({ lastSignedIn: users.lastSignedIn }).from(users).where(eq(users.id, userId)).limit(1);
    const previous = existing?.lastSignedIn ?? null;
    await db.update(users).set({ lastSignedIn: new Date() }).where(eq(users.id, userId));
    return previous;
  } catch {
    return null;
  }
}

export async function updateUserProfile(userId: number, updates: { firstName?: string; lastName?: string; email?: string; phoneNumber?: string }) {
  const db = await getDb();
  if (!db) return false;

  try {
    const updateData: any = { ...updates };
    if (updates.firstName !== undefined || updates.lastName !== undefined) {
      // Re-fetch current values to build the full name
      const current = await db.select({ firstName: users.firstName, lastName: users.lastName }).from(users).where(eq(users.id, userId)).limit(1);
      const first = updates.firstName ?? current[0]?.firstName ?? '';
      const last = updates.lastName ?? current[0]?.lastName ?? '';
      updateData.name = `${first} ${last}`.trim();
    }
    await db.update(users).set(updateData).where(eq(users.id, userId));
    return true;
  } catch (error) {
    console.error("[Database] Failed to update user profile:", error);
    return false;
  }
}

// ============ User Creation ============

export async function createUser(user: { name: string; email: string; role: string }) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.insert(users).values({
      openId: crypto.randomUUID(),
      name: user.name,
      email: user.email,
      firstName: user.name.split(" ")[0] || user.name,
      lastName: user.name.split(" ").slice(1).join(" ") || user.name,
      passwordHash: "$2a$12$C8WlA9kZZgwyU0YzUKGwEuKXXSb9VjA36TObgGJE0E7E5Wdl66iRS", // 'password' placeholder
      role: user.role as 'admin' | 'tutor' | 'parent',
      userType: user.role as 'admin' | 'tutor' | 'parent',
      lastSignedIn: new Date(),
    }) as any;
    return Number(result.insertId);
  } catch (error) {
    console.error("[Database] Failed to create user:", error);
    return null;
  }
}

// ============ Tutor Profile Management ============

export async function getAllTutorsWithStatus() {
  const db = await getDb();
  if (!db) return [];

  const result = await db
    .select({
      id: tutorProfiles.id,
      userId: tutorProfiles.userId,
      userName: users.name,
      email: users.email,
      bio: tutorProfiles.bio,
      qualifications: tutorProfiles.qualifications,
      subjects: tutorProfiles.subjects,
      gradeLevels: tutorProfiles.gradeLevels,
      hourlyRate: tutorProfiles.hourlyRate,
      yearsOfExperience: tutorProfiles.yearsOfExperience,
      profileImageUrl: tutorProfiles.profileImageUrl,
      approvalStatus: tutorProfiles.approvalStatus,
      rejectionReason: tutorProfiles.rejectionReason,
      createdAt: tutorProfiles.createdAt,
    })
    .from(tutorProfiles)
    .leftJoin(users, eq(tutorProfiles.userId, users.id));

  return result;
}

export async function approveTutorProfile(tutorId: number) {
  const db = await getDb();
  if (!db) return false;

  try {
    // First, get the tutor profile to find the userId
    const profile = await db
      .select()
      .from(tutorProfiles)
      .where(eq(tutorProfiles.id, tutorId))
      .limit(1);
    
    if (!profile || profile.length === 0) {
      console.error("[Database] Tutor profile not found:", tutorId);
      return false;
    }

    const userId = profile[0].userId;

    // Update tutor profile approval status
    await db
      .update(tutorProfiles)
      .set({
        approvalStatus: 'approved',
        isActive: true,
      })
      .where(eq(tutorProfiles.id, tutorId));

    // Change user role from 'parent' to 'tutor'
    await db
      .update(users)
      .set({ role: 'tutor' })
      .where(eq(users.id, userId));

    return true;
  } catch (error) {
    console.error("[Database] Failed to approve tutor:", error);
    return false;
  }
}

export async function rejectTutorProfile(tutorId: number, reason: string) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db
      .update(tutorProfiles)
      .set({
        approvalStatus: 'rejected',
        rejectionReason: reason,
        isActive: false,
      })
      .where(eq(tutorProfiles.id, tutorId));
    return true;
  } catch (error) {
    console.error("[Database] Failed to reject tutor:", error);
    return false;
  }
}

// ============ Tutor Profile Management ============

export async function createTutorProfile(profile: InsertTutorProfile) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.insert(tutorProfiles).values(profile) as any;
    const profileId = Number(result.insertId);

    // Auto-create permanent Zoom meeting for the tutor
    try {
      // Get tutor user details
      const tutorUser = await db
        .select({
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
        })
        .from(users)
        .where(eq(users.id, profile.userId))
        .limit(1);

      if (tutorUser.length > 0) {
        const user = tutorUser[0];
        const fullName = `${user.firstName} ${user.lastName}`;

        const { createPermanentZoomMeeting } = await import('./zoom/zoom-service');
        const zoomMeeting = await createPermanentZoomMeeting(fullName, user.email);

        // Update tutor profile with Zoom details
        const updateData: any = {
          zoomMeetingId: zoomMeeting.meetingId,
          zoomJoinUrl: zoomMeeting.joinUrl,
          zoomHostUrl: zoomMeeting.hostUrl,
          zoomCreatedAt: new Date(),
        };

        // Only set password if it exists
        if (zoomMeeting.password) {
          updateData.zoomMeetingPassword = zoomMeeting.password;
        }

        await db
          .update(tutorProfiles)
          .set(updateData)
          .where(eq(tutorProfiles.userId, profile.userId));

        console.log(`[Zoom] Created permanent meeting for tutor ${fullName}: ${zoomMeeting.joinUrl}`);
      }
    } catch (zoomError) {
      console.error('[Zoom] Failed to create Zoom meeting for tutor (will be created later):', zoomError);
      // Don't fail profile creation if Zoom fails - meeting can be created later via manual endpoint
    }

    return profileId;
  } catch (error) {
    console.error("[Database] Failed to create tutor profile:", error);
    return null;
  }
}

export async function getTutorProfileByUserId(userId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select({
      id: tutorProfiles.id,
      userId: tutorProfiles.userId,
      bio: tutorProfiles.bio,
      qualifications: tutorProfiles.qualifications,
      subjects: tutorProfiles.subjects,
      gradeLevels: tutorProfiles.gradeLevels,
      hourlyRate: tutorProfiles.hourlyRate,
      yearsOfExperience: tutorProfiles.yearsOfExperience,
      availability: tutorProfiles.availability,
            profileImageUrl: tutorProfiles.profileImageUrl,
      introVideoUrl: tutorProfiles.introVideoUrl,
      isActive: tutorProfiles.isActive,
     
      rating: tutorProfiles.rating,
      totalReviews: tutorProfiles.totalReviews,
      approvalStatus: tutorProfiles.approvalStatus,
      createdAt: tutorProfiles.createdAt,
      updatedAt: tutorProfiles.updatedAt,
      zoomMeetingId: tutorProfiles.zoomMeetingId,
      name: users.name,
      email: users.email,
      timezone: users.timezone,
    })
    .from(tutorProfiles)
    .leftJoin(users, eq(tutorProfiles.userId, users.id))
    .where(eq(tutorProfiles.userId, userId))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function getTutorProfileById(profileId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select({
      id: tutorProfiles.id,
      userId: tutorProfiles.userId,
      bio: tutorProfiles.bio,
      qualifications: tutorProfiles.qualifications,
      subjects: tutorProfiles.subjects,
      gradeLevels: tutorProfiles.gradeLevels,
      hourlyRate: tutorProfiles.hourlyRate,
      yearsOfExperience: tutorProfiles.yearsOfExperience,
      availability: tutorProfiles.availability,
      profileImageUrl: tutorProfiles.profileImageUrl,
      isActive: tutorProfiles.isActive,
      rating: tutorProfiles.rating,
      totalReviews: tutorProfiles.totalReviews,
      approvalStatus: tutorProfiles.approvalStatus,
      createdAt: tutorProfiles.createdAt,
      updatedAt: tutorProfiles.updatedAt,
      name: users.name,
      email: users.email,
      timezone: users.timezone,
    })
    .from(tutorProfiles)
    .leftJoin(users, eq(tutorProfiles.userId, users.id))
    .where(eq(tutorProfiles.id, profileId))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function updateTutorProfile(userId: number, updates: Partial<InsertTutorProfile>) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db.update(tutorProfiles).set(updates).where(eq(tutorProfiles.userId, userId));
    return true;
  } catch (error) {
    console.error("[Database] Failed to update tutor profile:", error);
    return false;
  }
}

export async function getAllActiveTutors() {
  const db = await getDb();
  if (!db) return [];

  const result = await db
    .select({
      id: tutorProfiles.id,
      userId: tutorProfiles.userId,
      bio: tutorProfiles.bio,
      qualifications: tutorProfiles.qualifications,
      subjects: tutorProfiles.subjects,
      gradeLevels: tutorProfiles.gradeLevels,
      hourlyRate: tutorProfiles.hourlyRate,
      yearsOfExperience: tutorProfiles.yearsOfExperience,
      profileImageUrl: tutorProfiles.profileImageUrl,
      rating: tutorProfiles.rating,
      totalReviews: tutorProfiles.totalReviews,
      userName: users.name,
      userEmail: users.email,
    })
    .from(tutorProfiles)
    .innerJoin(users, eq(tutorProfiles.userId, users.id))
    .where(
      and(
        eq(tutorProfiles.isActive, true),
        eq(tutorProfiles.approvalStatus, 'approved')
      )
    );

  return result;
}

// ============ Parent Profile Management ============

export async function createParentProfile(profile: InsertParentProfile) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.insert(parentProfiles).values(profile) as any;
    return Number(result.insertId);
  } catch (error) {
    console.error("[Database] Failed to create parent profile:", error);
    return null;
  }
}

export async function getParentProfileByUserId(userId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select({
      id: parentProfiles.id,
      userId: parentProfiles.userId,
      childrenInfo: parentProfiles.childrenInfo,
      preferences: parentProfiles.preferences,
      preferredContactMethod: parentProfiles.preferredContactMethod,
      emergencyContactName: parentProfiles.emergencyContactName,
      emergencyContactPhone: parentProfiles.emergencyContactPhone,
      bestTimeToContact: parentProfiles.bestTimeToContact,
      billingEmail: parentProfiles.billingEmail,
      createdAt: parentProfiles.createdAt,
      updatedAt: parentProfiles.updatedAt,
      timezone: users.timezone,
    })
    .from(parentProfiles)
    .leftJoin(users, eq(parentProfiles.userId, users.id))
    .where(eq(parentProfiles.userId, userId))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function updateParentProfile(userId: number, updates: Partial<InsertParentProfile>) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db.update(parentProfiles).set(updates).where(eq(parentProfiles.userId, userId));
    return true;
  } catch (error) {
    console.error("[Database] Failed to update parent profile:", error);
    return false;
  }
}

export async function getBillingEmailOrLogin(userId: number, loginEmail: string): Promise<string> {
  const profile = await getParentProfileByUserId(userId);
  return profile?.billingEmail?.trim() || loginEmail;
}

// ============ Coordinator Profile Management ============

export async function createCoordinatorProfile(profile: InsertCoordinatorProfile) {
  const db = await getDb();
  if (!db) {
    console.error("[Database] No database connection available");
    return null;
  }

  try {
    const result = await db.insert(coordinatorProfiles).values(profile) as any;

    // Handle both array and direct object response from drizzle
    const resultSetHeader = Array.isArray(result) ? result[0] : result;

    if (!resultSetHeader || !resultSetHeader.insertId) {
      console.error("[Database] No insertId returned from coordinator profile creation");
      return null;
    }

    return Number(resultSetHeader.insertId);
  } catch (error) {
    console.error("[Database] Failed to create coordinator profile:", error);
    console.error("[Database] Profile data was:", profile);
    return null;
  }
}

export async function getCoordinatorProfileByUserId(userId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db.select().from(coordinatorProfiles).where(eq(coordinatorProfiles.userId, userId)).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function updateCoordinatorProfile(userId: number, updates: Partial<InsertCoordinatorProfile>) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db.update(coordinatorProfiles).set(updates).where(eq(coordinatorProfiles.userId, userId));
    return true;
  } catch (error) {
    console.error("[Database] Failed to update coordinator profile:", error);
    return false;
  }
}

export async function getAllCoordinators() {
  const db = await getDb();
  if (!db) return [];

  try {
    const result = await db
      .select({
        id: users.id,
        email: users.email,
        firstName: users.firstName,
        lastName: users.lastName,
        phoneNumber: users.phoneNumber,
        createdAt: users.createdAt,
        profile: coordinatorProfiles,
      })
      .from(users)
      .leftJoin(coordinatorProfiles, eq(users.id, coordinatorProfiles.userId))
      .where(eq(users.role, "coordinator"))
      .orderBy(desc(users.createdAt));

    return result;
  } catch (error) {
    console.error("[Database] Failed to get coordinators:", error);
    return [];
  }
}

// ============ Coordinator Assignment Management ============

export async function createCoordinatorAssignment(assignment: InsertCoordinatorAssignment) {
  const db = await getDb();
  if (!db) return null;

  try {
    // Deactivate any active assignments for this parent with a different coordinator
    await db
      .update(coordinatorAssignments)
      .set({ isActive: false })
      .where(and(
        eq(coordinatorAssignments.parentId, assignment.parentId),
        ne(coordinatorAssignments.coordinatorId, assignment.coordinatorId),
        eq(coordinatorAssignments.isActive, true)
      ));

    // Check if a row already exists for this (coordinatorId, parentId) pair
    const existing = await db
      .select()
      .from(coordinatorAssignments)
      .where(and(
        eq(coordinatorAssignments.coordinatorId, assignment.coordinatorId),
        eq(coordinatorAssignments.parentId, assignment.parentId)
      ))
      .limit(1);

    if (existing.length > 0) {
      // Reactivate the existing row instead of inserting a duplicate
      await db
        .update(coordinatorAssignments)
        .set({ isActive: true, assignedAt: new Date(), assignedBy: assignment.assignedBy ?? null })
        .where(eq(coordinatorAssignments.id, existing[0].id));
      return existing[0].id;
    }

    // Insert a new assignment
    const result = await db.insert(coordinatorAssignments).values(assignment) as any;
    const resultSetHeader = Array.isArray(result) ? result[0] : result;

    if (!resultSetHeader || !resultSetHeader.insertId) {
      console.error("[Database] No insertId returned from coordinator assignment creation");
      return null;
    }

    return Number(resultSetHeader.insertId);
  } catch (error) {
    console.error("[Database] Failed to create coordinator assignment:", error);
    return null;
  }
}

export async function getCoordinatorAssignmentsByParent(parentId: number) {
  const db = await getDb();
  if (!db) return [];

  try {
    const coordinator = alias(users, "coordinator");
    const result = await db
      .select({
        id: coordinatorAssignments.id,
        coordinatorId: coordinatorAssignments.coordinatorId,
        parentId: coordinatorAssignments.parentId,
        assignedAt: coordinatorAssignments.assignedAt,
        isActive: coordinatorAssignments.isActive,
        notes: coordinatorAssignments.notes,
        coordinator: {
          id: coordinator.id,
          firstName: coordinator.firstName,
          lastName: coordinator.lastName,
          email: coordinator.email,
          phoneNumber: coordinator.phoneNumber,
        },
        coordinatorProfile: coordinatorProfiles,
      })
      .from(coordinatorAssignments)
      .leftJoin(coordinator, eq(coordinatorAssignments.coordinatorId, coordinator.id))
      .leftJoin(coordinatorProfiles, eq(coordinator.id, coordinatorProfiles.userId))
      .where(and(
        eq(coordinatorAssignments.parentId, parentId),
        eq(coordinatorAssignments.isActive, true)
      ));

    return result;
  } catch (error) {
    console.error("[Database] Failed to get coordinator assignments by parent:", error);
    return [];
  }
}

export async function getCoordinatorAssignmentsByCoordinator(coordinatorId: number) {
  const db = await getDb();
  if (!db) {
    console.error("[Database] getDb() returned null");
    return [];
  }

  try {
    const parent = alias(users, "parent");
    const result = await db
      .select({
        id: coordinatorAssignments.id,
        coordinatorId: coordinatorAssignments.coordinatorId,
        parentId: coordinatorAssignments.parentId,
        assignedAt: coordinatorAssignments.assignedAt,
        isActive: coordinatorAssignments.isActive,
        notes: coordinatorAssignments.notes,
        parent: {
          id: parent.id,
          firstName: parent.firstName,
          lastName: parent.lastName,
          email: parent.email,
          phoneNumber: parent.phoneNumber,
        },
        parentProfile: {
          id: parentProfiles.id,
          userId: parentProfiles.userId,
          childrenInfo: parentProfiles.childrenInfo,
          preferences: parentProfiles.preferences,
          preferredContactMethod: parentProfiles.preferredContactMethod,
          emergencyContactName: parentProfiles.emergencyContactName,
          emergencyContactPhone: parentProfiles.emergencyContactPhone,
          bestTimeToContact: parentProfiles.bestTimeToContact,
          createdAt: parentProfiles.createdAt,
          updatedAt: parentProfiles.updatedAt,
        },
      })
      .from(coordinatorAssignments)
      .leftJoin(parent, eq(coordinatorAssignments.parentId, parent.id))
      .leftJoin(parentProfiles, eq(parent.id, parentProfiles.userId))
      .where(and(
        eq(coordinatorAssignments.coordinatorId, coordinatorId),
        eq(coordinatorAssignments.isActive, true)
      ))
      .orderBy(desc(coordinatorAssignments.assignedAt));

    return result;
  } catch (error) {
    console.error("[Database] Failed to get coordinator assignments by coordinator:", error);
    return [];
  }
}

export async function getAllCoordinatorAssignments() {
  const db = await getDb();
  if (!db) return [];

  try {
    const parent = alias(users, "parent");
    const coordinator = alias(users, "coordinator");

    const result = await db
      .select({
        id: coordinatorAssignments.id,
        coordinatorId: coordinatorAssignments.coordinatorId,
        parentId: coordinatorAssignments.parentId,
        assignedAt: coordinatorAssignments.assignedAt,
        isActive: coordinatorAssignments.isActive,
        notes: coordinatorAssignments.notes,
        parent: {
          id: parent.id,
          firstName: parent.firstName,
          lastName: parent.lastName,
          email: parent.email,
        },
        coordinator: {
          id: coordinator.id,
          firstName: coordinator.firstName,
          lastName: coordinator.lastName,
          email: coordinator.email,
        },
      })
      .from(coordinatorAssignments)
      .leftJoin(parent, eq(coordinatorAssignments.parentId, parent.id))
      .leftJoin(coordinator, eq(coordinatorAssignments.coordinatorId, coordinator.id))
      .where(eq(coordinatorAssignments.isActive, true))
      .orderBy(desc(coordinatorAssignments.assignedAt));

    return result;
  } catch (error) {
    console.error("[Database] Failed to get all coordinator assignments:", error);
    return [];
  }
}

export async function deactivateCoordinatorAssignment(assignmentId: number) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db
      .update(coordinatorAssignments)
      .set({ isActive: false })
      .where(eq(coordinatorAssignments.id, assignmentId));
    return true;
  } catch (error) {
    console.error("[Database] Failed to deactivate coordinator assignment:", error);
    return false;
  }
}

// ============ Course Management ============

export async function createCourse(course: InsertCourse) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.insert(courses).values(course) as any;
    return Number(result.insertId);
  } catch (error) {
    console.error("[Database] Failed to create course:", error);
    return null;
  }
}

export async function getCourseById(id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db.select().from(courses).where(eq(courses.id, id)).limit(1);
  return result.length > 0 ? result[0] : null;
}

// ============ Course-Tutor Junction Table Management ============

export async function addTutorToCourse(courseId: number, tutorId: number, isPrimary: boolean = false) {
  const db = await getDb();
  if (!db) return false;

  try {
    const now = new Date();

    // Link tutor to course
    await db.insert(courseTutors).values({
      courseId,
      tutorId,
      isPrimary,
      createdAt: now,
    } as InsertCourseTutor);

    // Ensure an approved preference exists for this pairing
    const course = await db.select({ price: courses.price }).from(courses).where(eq(courses.id, courseId)).limit(1);
    const hourlyRate = course?.[0]?.price?.toString?.() ?? "0.00";

    await db.insert(tutorCoursePreferences)
      .values({
        tutorId,
        courseId,
        hourlyRate,
        approvalStatus: "APPROVED",
        createdAt: now,
        updatedAt: now,
      } as InsertTutorCoursePreference)
      .onDuplicateKeyUpdate({
        set: {
          hourlyRate,
          approvalStatus: "APPROVED",
          updatedAt: now,
        },
      });

    return true;
  } catch (error) {
    console.error("Failed to add tutor to course:", error);
    return false;
  }
}

export async function removeTutorFromCourse(courseId: number, tutorId: number) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db.delete(courseTutors)
      .where(and(
        eq(courseTutors.courseId, courseId),
        eq(courseTutors.tutorId, tutorId)
      ));

    // Mark related preference as rejected so it no longer counts as approved
    await db
      .update(tutorCoursePreferences)
      .set({ approvalStatus: "REJECTED", updatedAt: new Date() })
      .where(and(
        eq(tutorCoursePreferences.courseId, courseId),
        eq(tutorCoursePreferences.tutorId, tutorId)
      ));

    return true;
  } catch (error) {
    console.error("Failed to remove tutor from course:", error);
    return false;
  }
}

export async function isTutorOfCourse(courseId: number, tutorId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;

  const result = await db.select()
    .from(courseTutors)
    .where(and(
      eq(courseTutors.courseId, courseId),
      eq(courseTutors.tutorId, tutorId)
    ))
    .limit(1);
  
  return result.length > 0;
}

export async function getTutorsForCourse(courseId: number) {
  const db = await getDb();
  if (!db) return [];

  try {
    const rows = await db.select({
      tutorId: courseTutors.tutorId,
      isPrimary: courseTutors.isPrimary,
      user: users,
      profile: tutorProfiles,
    })
      .from(courseTutors)
      .innerJoin(
        tutorCoursePreferences,
        and(
          eq(tutorCoursePreferences.courseId, courseTutors.courseId),
          eq(tutorCoursePreferences.tutorId, courseTutors.tutorId),
          eq(tutorCoursePreferences.approvalStatus, "APPROVED")
        )
      )
      .innerJoin(users, eq(courseTutors.tutorId, users.id))
      .leftJoin(tutorProfiles, eq(users.id, tutorProfiles.userId))
      .where(eq(courseTutors.courseId, courseId));

    // Deduplicate by tutorId (in case multiple primary flags or duplicate links exist)
    const byTutor = new Map<number, typeof rows[number]>();
    for (const row of rows) {
      const existing = byTutor.get(row.tutorId);
      if (!existing) {
        byTutor.set(row.tutorId, row);
        continue;
      }
      // Prefer primary version if present
      if (row.isPrimary && !existing.isPrimary) {
        byTutor.set(row.tutorId, row);
      }
    }
    return Array.from(byTutor.values());
  } catch (error) {
    console.error("[Database] getTutorsForCourse failed:", error);
    return [];
  }
}

export async function getCoursesByTutorId(tutorId: number) {
  const db = await getDb();
  if (!db) return [];

  // Get course IDs for this tutor from approved preferences
  const tutorCourses = await db.select({ courseId: tutorCoursePreferences.courseId })
    .from(tutorCoursePreferences)
    .where(
      and(
        eq(tutorCoursePreferences.tutorId, tutorId),
        eq(tutorCoursePreferences.approvalStatus, "APPROVED")
      )
    );
  
  if (tutorCourses.length === 0) return [];
  
  const courseIds = tutorCourses.map(tc => tc.courseId);
  return await db.select().from(courses)
    .where(inArray(courses.id, courseIds))
    .orderBy(sql`CASE WHEN ${courses.displayOrder} = 0 THEN 1 ELSE 0 END`, courses.displayOrder, desc(courses.createdAt));
}

export async function getAllActiveCourses(region?: "global" | "us" | "india") {
  const db = await getDb();
  if (!db) return [];

  const allowedRegions: ("global" | "us" | "india")[] =
    region === "india" ? ["global", "india"]
    : region === "us"  ? ["global", "us"]
    : ["global", "us", "india"]; // no region = return all (undetected/admin)

  const orderCol = region === "india" ? courses.displayOrderIndia
                 : region === "us"    ? courses.displayOrderUs
                 : courses.displayOrder;

  return await db.select().from(courses)
    .where(and(eq(courses.isActive, true), inArray(courses.region, allowedRegions)))
    .orderBy(sql`CASE WHEN ${orderCol} = 0 THEN 1 ELSE 0 END`, orderCol, desc(courses.createdAt));
}

export async function updateCourse(id: number, updates: Record<string, any>) {
  const db = await getDb();
  if (!db) return false;

  try {
    const { region, aiPowered, ...rest } = updates;
    const setData: any = { ...rest };
    if (region !== undefined) setData.region = region;
    if (aiPowered !== undefined) setData.aiPowered = aiPowered;
    await db.update(courses).set(setData).where(eq(courses.id, id));
    return true;
  } catch (error) {
    console.error("[Database] Failed to update course:", error);
    return false;
  }
}

export async function searchCourses(filters: {
  subject?: string;
  gradeLevel?: string;
  minPrice?: number;
  maxPrice?: number;
  searchTerm?: string;
  region?: "global" | "us" | "india";
}) {
  const db = await getDb();
  if (!db) return [];

  let conditions = [eq(courses.isActive, true)];

  if (filters.region) {
    const allowedRegions: ("global" | "us" | "india")[] =
      filters.region === "india" ? ["global", "india"]
      : filters.region === "us"  ? ["global", "us"]
      : ["global", "us", "india"];
    conditions.push(inArray(courses.region, allowedRegions));
  }

  if (filters.subject) {
    conditions.push(eq(courses.subject, filters.subject));
  }

  if (filters.gradeLevel) {
    conditions.push(eq(courses.gradeLevel, filters.gradeLevel));
  }

  if (filters.minPrice !== undefined) {
    conditions.push(gte(courses.price, filters.minPrice.toString()));
  }

  if (filters.maxPrice !== undefined) {
    conditions.push(lte(courses.price, filters.maxPrice.toString()));
  }

  if (filters.searchTerm) {
    conditions.push(
      or(
        like(courses.title, `%${filters.searchTerm}%`),
        like(courses.description, `%${filters.searchTerm}%`)
      )!
    );
  }

  const orderCol = filters.region === "india" ? courses.displayOrderIndia
                 : filters.region === "us"    ? courses.displayOrderUs
                 : courses.displayOrder;

  return await db.select().from(courses).where(and(...conditions)).orderBy(sql`CASE WHEN ${orderCol} = 0 THEN 1 ELSE 0 END`, orderCol, desc(courses.createdAt));
}

// ============ Tutor Course Preferences ============

export type TutorCoursePreferenceInput = {
  courseId: number;
  hourlyRate: number;
};

export async function getTutorCoursePreferences(tutorId: number) {
  const db = await getDb();
  if (!db) return [];

  try {
    return await db
      .select({
        id: tutorCoursePreferences.id,
        tutorId: tutorCoursePreferences.tutorId,
        courseId: tutorCoursePreferences.courseId,
        hourlyRate: tutorCoursePreferences.hourlyRate,
        approvalStatus: tutorCoursePreferences.approvalStatus,
        courseTitle: courses.title,
        courseSubject: courses.subject,
        courseGradeLevel: courses.gradeLevel,
      })
      .from(tutorCoursePreferences)
      .innerJoin(courses, eq(tutorCoursePreferences.courseId, courses.id))
      .where(eq(tutorCoursePreferences.tutorId, tutorId));
  } catch (error) {
    console.error("[Database] Failed to get tutor course preferences:", error);
    return [];
  }
}

export async function upsertTutorCoursePreferences(
  tutorId: number,
  preferences: TutorCoursePreferenceInput[]
) {
  const db = await getDb();
  if (!db) return false;

  const now = new Date();
  try {
    await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(tutorCoursePreferences)
        .where(eq(tutorCoursePreferences.tutorId, tutorId));

      const existingByCourse = new Map(existing.map((pref) => [pref.courseId, pref]));
      const incomingCourseIds = preferences.map((p) => p.courseId);

      // Delete preferences (and course tutor links) that are no longer selected
      const toDelete = existing
        .filter((pref) => !incomingCourseIds.includes(pref.courseId))
        .map((pref) => pref.courseId);

      if (toDelete.length > 0) {
        await tx
          .delete(tutorCoursePreferences)
          .where(
            and(
              eq(tutorCoursePreferences.tutorId, tutorId),
              inArray(tutorCoursePreferences.courseId, toDelete)
            )
          );

        await tx
          .delete(courseTutors)
          .where(
            and(
              eq(courseTutors.tutorId, tutorId),
              inArray(courseTutors.courseId, toDelete)
            )
          );
      }

      for (const pref of preferences) {
        const rate = Number(pref.hourlyRate || 0).toFixed(2);
        const existingPref = existingByCourse.get(pref.courseId);

        if (!existingPref) {
          await tx.insert(tutorCoursePreferences).values({
            tutorId,
            courseId: pref.courseId,
            hourlyRate: rate,
            approvalStatus: "PENDING",
            createdAt: now,
            updatedAt: now,
          } as InsertTutorCoursePreference);
          continue;
        }

        const rateChanged = existingPref.hourlyRate !== rate;
        const shouldResetStatus =
          rateChanged || existingPref.approvalStatus === "REJECTED"
            ? "PENDING"
            : existingPref.approvalStatus;

        await tx
          .update(tutorCoursePreferences)
          .set({
            hourlyRate: rate,
            approvalStatus: shouldResetStatus,
            updatedAt: now,
          })
          .where(
            and(
              eq(tutorCoursePreferences.tutorId, tutorId),
              eq(tutorCoursePreferences.courseId, pref.courseId)
            )
          );

        if (shouldResetStatus === "PENDING" && existingPref.approvalStatus === "APPROVED") {
          await tx
            .delete(courseTutors)
            .where(
              and(
                eq(courseTutors.tutorId, tutorId),
                eq(courseTutors.courseId, pref.courseId)
              )
            );
        }
      }
    });

    return true;
  } catch (error) {
    console.error("[Database] Failed to upsert tutor course preferences:", error);
    return false;
  }
}

export async function getTutorsForPreferenceDropdown() {
  const db = await getDb();
  if (!db) return [];

  try {
    return await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        hourlyRate: tutorProfiles.hourlyRate,
      })
      .from(users)
      .leftJoin(tutorProfiles, eq(tutorProfiles.userId, users.id))
      .where(eq(users.role, "tutor"))
      .orderBy(asc(users.name));
  } catch (error) {
    console.error("[Database] Failed to fetch tutors for dropdown:", error);
    return [];
  }
}

export async function getTutorCoursePreferencesForAdmin(tutorId: number) {
  const db = await getDb();
  if (!db) return [];

  try {
    return await db
      .select({
        id: tutorCoursePreferences.id,
        tutorId: tutorCoursePreferences.tutorId,
        courseId: tutorCoursePreferences.courseId,
        hourlyRate: tutorCoursePreferences.hourlyRate,
        approvalStatus: tutorCoursePreferences.approvalStatus,
        courseTitle: courses.title,
      })
      .from(tutorCoursePreferences)
      .innerJoin(courses, eq(tutorCoursePreferences.courseId, courses.id))
      .where(eq(tutorCoursePreferences.tutorId, tutorId));
  } catch (error) {
    console.error("[Database] Failed to fetch tutor preferences for admin:", error);
    return [];
  }
}

export async function updateTutorCoursePreferenceStatus(
  preferenceId: number,
  approvalStatus: "APPROVED" | "REJECTED"
) {
  const db = await getDb();
  if (!db) return false;

  const now = new Date();

  try {
    return await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(tutorCoursePreferences)
        .where(eq(tutorCoursePreferences.id, preferenceId))
        .limit(1);

      if (existing.length === 0) {
        throw new Error("PREFERENCE_NOT_FOUND");
      }

      const pref = existing[0];

      await tx
        .update(tutorCoursePreferences)
        .set({ approvalStatus, updatedAt: now })
        .where(eq(tutorCoursePreferences.id, preferenceId));

      if (approvalStatus === "APPROVED") {
        const courseLink = await tx
          .select()
          .from(courseTutors)
          .where(
            and(
              eq(courseTutors.courseId, pref.courseId),
              eq(courseTutors.tutorId, pref.tutorId)
            )
          )
          .limit(1);

        if (courseLink.length === 0) {
          await tx.insert(courseTutors).values({
            courseId: pref.courseId,
            tutorId: pref.tutorId,
            isPrimary: false,
            createdAt: now,
          });
        }
      } else {
        await tx
          .delete(courseTutors)
          .where(
            and(
              eq(courseTutors.courseId, pref.courseId),
              eq(courseTutors.tutorId, pref.tutorId)
            )
          );
      }

      return true;
    });
  } catch (error) {
    if ((error as any)?.message === "PREFERENCE_NOT_FOUND") {
      return false;
    }
    console.error("[Database] Failed to update tutor course preference status:", error);
    return false;
  }
}

// ============ Subscription Management ============

export async function createSubscription(subscription: InsertSubscription) {
  const db = await getDb();
  if (!db) return null;

  // Block a second enrollment for the same parent, course and student
  if (subscription.studentFirstName) {
    const existing = await db
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(and(
        eq(subscriptions.parentId, subscription.parentId),
        eq(subscriptions.courseId, subscription.courseId),
        eq(subscriptions.studentFirstName, subscription.studentFirstName),
        subscription.studentLastName
          ? eq(subscriptions.studentLastName, subscription.studentLastName)
          : undefined,
        eq(subscriptions.status, "active"),
        inArray(subscriptions.paymentStatus, ["paid", "completed"]),
      ))
      .limit(1);
    if (existing.length > 0) {
      throw new TRPCError({ code: "CONFLICT", message: "This student is already enrolled in this course." });
    }
  }

  try {
    const result = await db.insert(subscriptions).values(subscription) as any;
    const newId = result?.[0]?.insertId ?? (result as any)?.insertId;
    if (!newId) {
      // Fallback: fetch the latest subscription for this parent+course
      const rows = await db
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(and(eq(subscriptions.parentId, subscription.parentId), eq(subscriptions.courseId, subscription.courseId)))
        .orderBy(desc(subscriptions.createdAt))
        .limit(1);
      return rows[0]?.id ?? null;
    }
    return Number(newId);
  } catch (error) {
    console.error("[Database] Failed to create subscription:", error);
    return null;
  }
}

export async function getSubscriptionById(id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db.select().from(subscriptions).where(eq(subscriptions.id, id)).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function getSubscriptionsByParentId(parentId: number) {
  const db = await getDb();
  if (!db) return [];

  // Fetch with all tutor links (primary and secondary) so we can gracefully
  // fall back when no primary tutor is flagged for a course.
  const rows = await db
    .select({
      subscription: subscriptions,
      course: courses,
      tutor: users,
      isPrimary: courseTutors.isPrimary,
    })
    .from(subscriptions)
    .innerJoin(courses, eq(subscriptions.courseId, courses.id))
    // Tutor link may be missing; use left joins so subscriptions still return.
    .leftJoin(courseTutors, eq(courses.id, courseTutors.courseId))
    .leftJoin(users, eq(courseTutors.tutorId, users.id))
    .where(eq(subscriptions.parentId, parentId))
    .orderBy(desc(subscriptions.createdAt));

  // Deduplicate per subscription:
  // 1. If the parent explicitly chose a tutor (preferredTutorId), use that tutor.
  // 2. Otherwise fall back to the primary tutor, then any tutor.
  const bySubscription = new Map<number, typeof rows[number]>();
  for (const row of rows) {
    const existing = bySubscription.get(row.subscription.id);
    if (!existing) {
      bySubscription.set(row.subscription.id, row);
      continue;
    }
    const preferredId = row.subscription.preferredTutorId;
    const rowMatchesPreferred = preferredId !== null && preferredId !== undefined && row.tutor?.id === preferredId;
    const existingMatchesPreferred = preferredId !== null && preferredId !== undefined && existing.tutor?.id === preferredId;

    if (rowMatchesPreferred && !existingMatchesPreferred) {
      // This row is the parent's explicit choice — always prefer it
      bySubscription.set(row.subscription.id, row);
    } else if (!existingMatchesPreferred && row.isPrimary && !existing.isPrimary) {
      // No preferred tutor set — fall back to primary
      bySubscription.set(row.subscription.id, row);
    }
  }

  // Preserve createdAt ordering after deduplication.
  return Array.from(bySubscription.values()).sort(
    (a, b) => (b.subscription.createdAt?.getTime?.() ?? 0) - (a.subscription.createdAt?.getTime?.() ?? 0)
  );
}

export async function getSubscriptionsByTutorId(tutorId: number) {
  const db = await getDb();
  if (!db) return [];

  return await db
    .select({
      subscription: subscriptions,
      course: courses,
      parent: users,
    })
    .from(subscriptions)
    .innerJoin(courses, eq(subscriptions.courseId, courses.id))
    .innerJoin(users, eq(subscriptions.parentId, users.id))
    .where(eq(subscriptions.preferredTutorId, tutorId))
    .orderBy(desc(subscriptions.createdAt));
}

export async function getAllSubscriptions() {
  const db = await getDb();
  if (!db) return [];

  const tutorUsers = alias(users, 'tutor_users');

  return await db
    .select({
      subscription: subscriptions,
      course: courses,
      parent: users,
      tutor: { id: tutorUsers.id, name: tutorUsers.name, email: tutorUsers.email },
    })
    .from(subscriptions)
    .leftJoin(courses, eq(subscriptions.courseId, courses.id))
    .leftJoin(users, eq(subscriptions.parentId, users.id))
    .leftJoin(tutorUsers, eq(subscriptions.preferredTutorId, tutorUsers.id))
    .orderBy(desc(subscriptions.createdAt));
}

export async function updateSubscription(id: number, updates: Partial<InsertSubscription>) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db.update(subscriptions).set(updates).where(eq(subscriptions.id, id));
    return true;
  } catch (error) {
    console.error("[Database] Failed to update subscription:", error);
    return false;
  }
}

/**
 * Sync a subscription's preferredTutorId to the tutor of its most recent
 * live (non-cancelled, non-no_show) session. Order-independent by design —
 * always derives from scheduledAt DESC rather than "does this session's
 * tutor differ, then overwrite," which flaps depending on sync order.
 */
export async function syncPreferredTutorFromLatestSession(subscriptionId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  try {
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
    return true;
  } catch (error) {
    console.error("[Database] Failed to sync preferredTutorId:", error);
    return false;
  }
}


export async function updateSubscriptionProgressStatus(
  id: number,
  progressStatus: "low" | "medium" | "high" | null
) {
  return await updateSubscription(id, { progressStatus });
}

export async function updateUserStripeCustomerId(userId: number, stripeCustomerId: string) {
  const db = await getDb();
  if (!db) return false;
  try {
    await db.update(users).set({ stripeCustomerId }).where(eq(users.id, userId));
    return true;
  } catch (error) {
    console.error("[Database] Failed to update stripeCustomerId:", error);
    return false;
  }
}

export async function getSubscriptionByStripeId(stripeSubscriptionId: string) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.stripeSubscriptionId, stripeSubscriptionId))
    .limit(1);
  return result[0] ?? null;
}

export async function getSubscriptionsByStripeSubId(stripeSubscriptionId: string) {
  const db = await getDb();
  if (!db) return [];
  return await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.stripeSubscriptionId, stripeSubscriptionId));
}

export async function getSubscriptionByStripeItemId(stripeItemId: string) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.stripeItemId, stripeItemId))
    .limit(1);
  return result[0] ?? null;
}

export async function getPaymentByStripeInvoiceId(stripeInvoiceId: string) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(payments)
    .where(eq(payments.stripeInvoiceId, stripeInvoiceId))
    .limit(1);
  return result[0] ?? null;
}

export async function getPaymentByStripeInvoiceIdAndSubscriptionId(stripeInvoiceId: string, subscriptionId: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(payments)
    .where(and(
      eq(payments.stripeInvoiceId, stripeInvoiceId),
      eq(payments.subscriptionId, subscriptionId),
    ))
    .limit(1);
  return result[0] ?? null;
}

export async function getPaymentByStripePaymentIntentIdAndSubscriptionId(stripePaymentIntentId: string, subscriptionId: number) {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(payments)
    .where(and(
      eq(payments.stripePaymentIntentId, stripePaymentIntentId),
      eq(payments.subscriptionId, subscriptionId),
    ))
    .limit(1);
  return result[0] ?? null;
}

export async function getSessionStatsBySubscription(subscriptionId: number) {
  const db = await getDb();
  if (!db) return null;

  try {
    // Get all non-cancelled sessions for this subscription
    const subscriptionSessions = await db
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.subscriptionId, subscriptionId),
          sql`${sessions.status} != 'cancelled'`
        )
      );

    if (subscriptionSessions.length === 0) {
      return {
        firstSessionDate: null,
        lastScheduledDate: null,
        completedCount: 0,
        scheduledCount: 0,
        totalSessions: 0
      };
    }

    // Calculate statistics
    const firstSessionDate = Math.min(...subscriptionSessions.map(s => Number(s.scheduledAt)));
    const scheduledSessions = subscriptionSessions.filter(s => s.status === 'scheduled');
    const lastScheduledDate = scheduledSessions.length > 0
      ? Math.max(...scheduledSessions.map(s => Number(s.scheduledAt)))
      : null;
    const completedCount = subscriptionSessions.filter(
      s => s.status === 'completed' || s.status === 'no_show'
    ).length;
    const scheduledCount = scheduledSessions.length;

    return {
      firstSessionDate,
      lastScheduledDate,
      completedCount,
      scheduledCount,
      totalSessions: subscriptionSessions.length
    };
  } catch (error) {
    console.error("[Database] Failed to get session stats:", error);
    return null;
  }
}

// ============ Session Management ============

export async function createSession(session: InsertSession) {
  const db = await getDb();
  if (!db) return null;
  

  try {
    const durationMs = (session.duration || 0) * 60000;
    const startMs = session.scheduledAt;
    const endMs = startMs + durationMs;

    const insertId = await db.transaction(async (trx) => {
      // Check for existing session at exact same time (including cancelled)
      const existingAtExactTime = await trx
        .select()
        .from(sessions)
        .where(and(
          eq(sessions.tutorId, session.tutorId),
          eq(sessions.scheduledAt, session.scheduledAt)
        ))
        .for('update')
        .limit(1);

      // If exists and is cancelled, reuse it
      if (existingAtExactTime.length > 0) {
        const existing = existingAtExactTime[0];
        if (existing.status === 'cancelled') {
          // Reuse cancelled session by updating it
          await trx
            .update(sessions)
            .set({
              subscriptionId: session.subscriptionId ?? null, // Allow null for trial sessions
              parentId: session.parentId,
              duration: session.duration,
              status: 'scheduled',
              isTrial: session.isTrial ?? false,
              notes: session.notes ?? null,
              feedbackFromTutor: null,
              feedbackFromParent: null,
              rating: null,
            })
            .where(eq(sessions.id, existing.id));
          return existing.id;
        } else {
          // Non-cancelled session exists at exact time
          throw new Error("SESSION_CONFLICT");
        }
      }

      // Check for overlapping scheduled sessions (not at exact same time)
      const conflicts = await trx.execute(sql`
        SELECT id FROM sessions
        WHERE tutorId = ${session.tutorId}
          AND status = 'scheduled'
          AND ${startMs} < (sessions.scheduledAt + sessions.duration * 60000)
          AND ${endMs} > sessions.scheduledAt
        FOR UPDATE
      `);

      const rows = Array.isArray(conflicts?.[0]) ? conflicts[0] : [];
      if (rows.length > 0) {
        throw new Error("SESSION_CONFLICT");
      }

      const result = await trx.insert(sessions).values(session) as any;
      const newId = result?.[0]?.insertId ?? (result as any)?.insertId;
      if (!newId) {
        throw new Error("SESSION_INSERT_FAILED");
      }
      return Number(newId);
    });

    return insertId;
  } catch (error: any) {
    if (error?.message === "SESSION_CONFLICT" || error?.code === "ER_DUP_ENTRY") {
      throw new Error("SESSION_CONFLICT");
    }
    console.error("[Database] Failed to create session:", error);
    throw error;
  }
}

export async function getSessionById(id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
  return result.length > 0 ? result[0] : null;
}

/**
 * Fetches all data needed to send booking confirmation emails in a single JOIN query,
 * replacing 6-7 sequential round-trips with one.
 */
export async function getSessionEmailData(sessionId: number) {
  const db = await getDb();
  if (!db) return null;

  const tutorUser = alias(users, 'tutorUser');
  const parentUser = alias(users, 'parentUser');
  const subscriptionCourses = alias(courses, 'subscriptionCourse');
  const sessionCourses = alias(courses, 'sessionCourse');

  const results = await db
    .select({
      session: sessions,
      courseId: sql<number>`COALESCE(${subscriptionCourses.id}, ${sessionCourses.id})`.as('courseId'),
      courseTitle: sql<string>`COALESCE(${subscriptionCourses.title}, ${sessionCourses.title})`.as('courseTitle'),
      coursePrice: sql<string>`COALESCE(${subscriptionCourses.price}, ${sessionCourses.price})`.as('coursePrice'),
      tutorUser: tutorUser,
      parentUser: parentUser,
      tutorProfile: {
        id: tutorProfiles.id,
        userId: tutorProfiles.userId,
        bio: tutorProfiles.bio,
        qualifications: tutorProfiles.qualifications,
        subjects: tutorProfiles.subjects,
        gradeLevels: tutorProfiles.gradeLevels,
        hourlyRate: tutorProfiles.hourlyRate,
        yearsOfExperience: tutorProfiles.yearsOfExperience,
        availability: tutorProfiles.availability,
        profileImageUrl: tutorProfiles.profileImageUrl,
        isActive: tutorProfiles.isActive,
        rating: tutorProfiles.rating,
        totalReviews: tutorProfiles.totalReviews,
        approvalStatus: tutorProfiles.approvalStatus,
        timezone: tutorUser.timezone,
      },
      parentProfile: {
        id: parentProfiles.id,
        userId: parentProfiles.userId,
        childrenInfo: parentProfiles.childrenInfo,
        preferences: parentProfiles.preferences,
        timezone: parentUser.timezone,
      },
      subscription: subscriptions,
    })
    .from(sessions)
    .innerJoin(tutorUser, eq(sessions.tutorId, tutorUser.id))
    .innerJoin(parentUser, eq(sessions.parentId, parentUser.id))
    .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
    .leftJoin(subscriptionCourses, eq(subscriptions.courseId, subscriptionCourses.id))
    .leftJoin(sessionCourses, eq(sessions.courseId, sessionCourses.id))
    .leftJoin(tutorProfiles, eq(sessions.tutorId, tutorProfiles.userId))
    .leftJoin(parentProfiles, eq(sessions.parentId, parentProfiles.userId))
    .where(eq(sessions.id, sessionId))
    .limit(1);

  return results.length > 0 ? results[0] : null;
}

/**
 * Read-only conflict check — no transaction, no writes.
 * Returns true if the proposed slot overlaps any existing non-cancelled session for the same tutor.
 */
export async function checkSessionConflict(
  tutorId: number,
  scheduledAt: number,
  duration: number,
): Promise<boolean> {
  const db = await getDb();
  if (!db) return false; // fail open: let createSession catch it with its FOR UPDATE lock

  const endMs = scheduledAt + duration * 60000;

  const results = await db.execute(sql`
    SELECT id FROM sessions
    WHERE tutorId = ${tutorId}
      AND status != 'cancelled'
      AND ${scheduledAt} < (scheduledAt + duration * 60000)
      AND ${endMs} > scheduledAt
    LIMIT 1
  `);

  const rows = Array.isArray(results?.[0]) ? results[0] : [];
  return (rows as unknown[]).length > 0;
}

export async function getSessionByTutorAndTime(tutorId: number, scheduledAt: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.tutorId, tutorId), eq(sessions.scheduledAt, scheduledAt)))
    .limit(1);
  return result.length > 0 ? result[0] : null;
}

export type SessionMatchResult =
  | { sessionId: number; tutorId: number; reason: 'matched' }
  | { sessionId: null; tutorId: number | null; reason: 'no_match' | 'ambiguous' | 'no_tutor_found' };

/**
 * Resolve which session a Zoom recording belongs to, based on recording start time.
 * Tutors use a single permanent Zoom room, so meetingId alone is not enough —
 * we match by finding the closest session scheduledAt within a ±30 min tolerance window.
 */export async function resolveSessionForZoomRecording(params: {
  meetingId: string;
  hostId: string;
  recordingStartTime: Date;
  durationMinutes: number;
}): Promise<SessionMatchResult> {
  const db = await getDb();
  if (!db) return { sessionId: null, tutorId: null, reason: 'no_tutor_found' };

  // Step 1: Resolve all tutorIds sharing this zoomMeetingId (some tutors share a room)
  const profileRows = await db
    .select({ userId: tutorProfiles.userId })
    .from(tutorProfiles)
    .where(eq(tutorProfiles.zoomMeetingId, params.meetingId));

  if (profileRows.length === 0) {
    console.warn(`[ZoomMatch] No tutorProfile found for zoomMeetingId=${params.meetingId} hostId=${params.hostId}`);
    return { sessionId: null, tutorId: null, reason: 'no_tutor_found' };
  }

  // Deduplicate userIds (a tutor may have multiple profile rows)
  const tutorIds = Array.from(new Set(profileRows.map(r => r.userId)));
  if (tutorIds.length > 1) {
    console.log(`[ZoomMatch] ${tutorIds.length} tutors share zoomMeetingId=${params.meetingId}, will try all`);
  }

  const recordingMs = params.recordingStartTime.getTime();
  // Small buffer to allow for late starts / early joins (tutor starting Zoom a bit early/late)
  const BUFFER_MS = 10 * 60 * 1000; // 10 min buffer on each side of the scheduled window
  const TOLERANCE_MS = 30 * 60 * 1000;
  const windowStart = recordingMs - TOLERANCE_MS - 2 * 60 * 60 * 1000; // look back up to 2.5h
  const windowEnd = recordingMs + TOLERANCE_MS;

  // Step 2: Try each tutorId until one finds a viable session match
  for (const tutorId of tutorIds) {
    console.log(
      `[ZoomMatch] meetingId=${params.meetingId} trying tutorId=${tutorId} ` +
      `recordingMs=${recordingMs} (${new Date(recordingMs).toISOString()}) ` +
      `window=[${new Date(windowStart).toISOString()} → ${new Date(windowEnd).toISOString()}]`
    );

    const candidates = await db
      .select({ id: sessions.id, scheduledAt: sessions.scheduledAt, duration: sessions.duration })
      .from(sessions)
      .where(and(
        eq(sessions.tutorId, tutorId),
        gte(sessions.scheduledAt, windowStart),
        lte(sessions.scheduledAt, windowEnd),
        ne(sessions.status, 'cancelled'),
      ))
      .orderBy(sql`ABS(CAST(${sessions.scheduledAt} AS SIGNED) - ${sql.raw(String(recordingMs))})`);

    console.log(
      `[ZoomMatch] candidates for tutorId=${tutorId}: ${JSON.stringify(candidates.map(c => ({ id: c.id, scheduledAt: c.scheduledAt, duration: c.duration, iso: new Date(c.scheduledAt).toISOString() })))}`
    );

    // Step 3 (FIXED): Only keep sessions where the recording actually started
    // INSIDE that session's scheduled window (start - buffer, end + buffer).
    // This replaces the old "ended before recording started" check, which was
    // too loose and let far-away sessions qualify as "viable".
    const viable = candidates.filter(c => {
      const sessionStartMs = Number(c.scheduledAt);
      const sessionEndMs = sessionStartMs + c.duration * 60 * 1000;
      return recordingMs >= sessionStartMs - BUFFER_MS && recordingMs <= sessionEndMs + BUFFER_MS;
    });

    console.log(
      `[ZoomMatch] viable (strict containment) for tutorId=${tutorId}: ${JSON.stringify(viable.map(c => ({ id: c.id, iso: new Date(c.scheduledAt).toISOString(), dur: c.duration })))}`
    );

    if (viable.length === 0) continue; // try next tutor

    if (viable.length === 1) {
      return { sessionId: viable[0].id, tutorId, reason: 'matched' };
    }

    // Step 4 (FIXED): Multiple sessions both genuinely contain the recording start
    // (rare overlap/double-booking) — this is genuinely ambiguous, do NOT guess.
    console.warn(
      `[ZoomMatch] Ambiguous: ${viable.length} sessions (${viable.map(v => v.id).join(', ')}) ` +
      `all contain recording start time ${new Date(recordingMs).toISOString()}`
    );
    return { sessionId: null, tutorId, reason: 'ambiguous' };
  }

  // No tutorId found a match
  return { sessionId: null, tutorId: tutorIds[0], reason: 'no_match' };
}

export async function getSessionsByParentId(parentId: number) {
  const db = await getDb();
  if (!db) return [];

  const subscriptionCourses = alias(courses, "subscriptionCourse");
  const sessionCourses = alias(courses, "sessionCourse");

  return await db
    .select({
      session: sessions,
      courseTitle: sql<string | null>`COALESCE(${subscriptionCourses.title}, ${sessionCourses.title})`.as('courseTitle'),
      courseSubject: sql<string | null>`COALESCE(${subscriptionCourses.subject}, ${sessionCourses.subject})`.as('courseSubject'),
      tutorName: users.name,
      studentFirstName: sql<string | null>`COALESCE(${sessions.studentFirstName}, ${subscriptions.studentFirstName})`.as('studentFirstName'),
      studentLastName: sql<string | null>`COALESCE(${sessions.studentLastName}, ${subscriptions.studentLastName})`.as('studentLastName'),
    })
    .from(sessions)
    .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
    .leftJoin(subscriptionCourses, eq(subscriptions.courseId, subscriptionCourses.id))
    .leftJoin(sessionCourses, eq(sessions.courseId, sessionCourses.id))
    .leftJoin(users, eq(sessions.tutorId, users.id))
    .where(eq(sessions.parentId, parentId))
    .orderBy(desc(sessions.scheduledAt));
}

/**
 * Get trial sessions for a parent
 */
export async function getTrialSessionsByParentId(parentId: number) {
  const db = await getDb();
  if (!db) return [];

  try {
    const sessionCourses = alias(courses, "sessionCourse");

    const results = await db
      .select({
        session: sessions,
        courseTitle: sql<string | null>`COALESCE(${courses.title}, ${sessionCourses.title})`.as('courseTitle'),
        courseSubject: sql<string | null>`COALESCE(${courses.subject}, ${sessionCourses.subject})`.as('courseSubject'),
        tutorName: users.name,
        studentFirstName: sql<string | null>`COALESCE(${sessions.studentFirstName}, ${subscriptions.studentFirstName})`.as('studentFirstName'),
        studentLastName: sql<string | null>`COALESCE(${sessions.studentLastName}, ${subscriptions.studentLastName})`.as('studentLastName'),
      })
      .from(sessions)
      .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
      .leftJoin(courses, eq(subscriptions.courseId, courses.id))
      .leftJoin(sessionCourses, eq(sessions.courseId, sessionCourses.id))
      .leftJoin(users, eq(sessions.tutorId, users.id))
      .where(
        and(
          eq(sessions.parentId, parentId),
          eq(sessions.isTrial, true)
        )
      )
      .orderBy(desc(sessions.scheduledAt));

    return results.map(row => ({
      ...row.session,
      courseTitle: row.courseTitle,
      courseSubject: row.courseSubject,
      tutorName: row.tutorName,
      studentFirstName: row.studentFirstName,
      studentLastName: row.studentLastName,
    }));
  } catch (error) {
    console.error('[Database] Failed to get trial sessions:', error);
    return [];
  }
}

/**
 * Create trial session (wrapper around createSession for type safety)
 */
export async function createTrialSession(session: Omit<InsertSession, 'subscriptionId' | 'isTrial'> & { subscriptionId: null, isTrial: true }) {
  return await createSession(session as InsertSession);
}

export async function getSessionsByTutorId(
  tutorId: number,
  options?: { upcomingOnly?: boolean; limit?: number },
) {
  const db = await getDb();
  if (!db) return [];

  const subscriptionCourses = alias(courses, "subscriptionCourse");
  const sessionCourses = alias(courses, "sessionCourse");

  const now = Date.now();
  const whereClause = options?.upcomingOnly
    ? and(
        eq(sessions.tutorId, tutorId),
        eq(sessions.status, 'scheduled'),
        gte(sessions.scheduledAt, now),
      )
    : eq(sessions.tutorId, tutorId);

  return await db
    .select({
      session: sessions,
      courseTitle: sql<string | null>`COALESCE(${subscriptionCourses.title}, ${sessionCourses.title})`.as('courseTitle'),
      courseSubject: sql<string | null>`COALESCE(${subscriptionCourses.subject}, ${sessionCourses.subject})`.as('courseSubject'),
      tutorName: users.name,
      studentFirstName: sql<string | null>`COALESCE(${sessions.studentFirstName}, ${subscriptions.studentFirstName})`.as('studentFirstName'),
      studentLastName: sql<string | null>`COALESCE(${sessions.studentLastName}, ${subscriptions.studentLastName})`.as('studentLastName'),
    })
    .from(sessions)
    .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
    .leftJoin(subscriptionCourses, eq(subscriptions.courseId, subscriptionCourses.id))
    .leftJoin(sessionCourses, eq(sessions.courseId, sessionCourses.id))
    .leftJoin(users, eq(sessions.tutorId, users.id))
    .where(whereClause)
    .orderBy(desc(sessions.scheduledAt))
    .limit(options?.limit ?? 500);
}

// Past and non-active sessions (for history views)
export async function getCompletedSessionsByParentId(parentId: number) {
  const db = await getDb();
  if (!db) return [];

  const subscriptionCourses = alias(courses, "subscriptionCourse");
  const sessionCourses = alias(courses, "sessionCourse");

  return await db
    .select({
      session: sessions,
      courseTitle: sql<string | null>`COALESCE(${subscriptionCourses.title}, ${sessionCourses.title})`.as('courseTitle'),
      courseSubject: sql<string | null>`COALESCE(${subscriptionCourses.subject}, ${sessionCourses.subject})`.as('courseSubject'),
      tutorName: users.name,
      studentFirstName: sql<string | null>`COALESCE(${sessions.studentFirstName}, ${subscriptions.studentFirstName})`.as('studentFirstName'),
      studentLastName: sql<string | null>`COALESCE(${sessions.studentLastName}, ${subscriptions.studentLastName})`.as('studentLastName'),
    })
    .from(sessions)
    .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
    .leftJoin(subscriptionCourses, eq(subscriptions.courseId, subscriptionCourses.id))
    .leftJoin(sessionCourses, eq(sessions.courseId, sessionCourses.id))
    .leftJoin(users, eq(sessions.tutorId, users.id))
    .where(and(
      eq(sessions.parentId, parentId),
      or(
        eq(sessions.status, 'completed' as any),
        eq(sessions.status, 'no_show' as any),
        eq(sessions.status, 'cancelled' as any),
        and(
          eq(sessions.status, 'scheduled' as any),
          lt(sessions.scheduledAt, Date.now())
        )
      )
    ))
    .orderBy(desc(sessions.scheduledAt));
}

export async function getCompletedSessionsByTutorId(tutorId: number) {
  const db = await getDb();
  if (!db) return [];

  const tutorUsers = alias(users, "tutorUser");
  const parentUsers = alias(users, "parentUser");
  const subscriptionCourses = alias(courses, "subscriptionCourse");
  const sessionCourses = alias(courses, "sessionCourse");

  return await db
    .select({
      session: sessions,
      courseTitle: sql<string | null>`COALESCE(${subscriptionCourses.title}, ${sessionCourses.title})`.as('courseTitle'),
      courseSubject: sql<string | null>`COALESCE(${subscriptionCourses.subject}, ${sessionCourses.subject})`.as('courseSubject'),
      courseQuizEnabled: sql<boolean | null>`COALESCE(${subscriptionCourses.quizEnabled}, ${sessionCourses.quizEnabled})`.as('courseQuizEnabled'),
      tutorName: tutorUsers.name,
      parentName: parentUsers.name,
      studentFirstName: sql<string | null>`COALESCE(${sessions.studentFirstName}, ${subscriptions.studentFirstName})`.as('studentFirstName'),
      studentLastName: sql<string | null>`COALESCE(${sessions.studentLastName}, ${subscriptions.studentLastName})`.as('studentLastName'),
      hasQuiz: sql<boolean>`${sessionQuizzes.id} IS NOT NULL`.as('hasQuiz'),
      quizStatus: sessionQuizzes.status,
      quizScore: sessionQuizzes.score,
      quizCorrectCount: sessionQuizzes.correctCount,
      quizTotalCount: sessionQuizzes.totalCount,
    })
    .from(sessions)
    .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
    .leftJoin(subscriptionCourses, eq(subscriptions.courseId, subscriptionCourses.id))
    .leftJoin(sessionCourses, eq(sessions.courseId, sessionCourses.id))
    .leftJoin(tutorUsers, eq(sessions.tutorId, tutorUsers.id))
    .leftJoin(parentUsers, eq(sessions.parentId, parentUsers.id))
    .leftJoin(sessionQuizzes, eq(sessionQuizzes.sessionId, sessions.id))
    .where(and(
      eq(sessions.tutorId, tutorId),
      or(
        eq(sessions.status, 'completed' as any),
        eq(sessions.status, 'no_show' as any),
        eq(sessions.status, 'cancelled' as any),
        and(
          eq(sessions.status, 'scheduled' as any),
          lt(sessions.scheduledAt, Date.now())
        )
      )
    ))
    .orderBy(desc(sessions.scheduledAt));
}

export async function getUpcomingSessions(userId: number, role: "parent" | "tutor") {
  const db = await getDb();
  if (!db) return [];

  // Start of "today" in IST (UTC+5:30), so sessions already run today still show up.
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(Date.now() + IST_OFFSET_MS);
  const windowStart =
    Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - IST_OFFSET_MS;

  const condition = role === "parent"
    ? eq(sessions.parentId, userId)
    : eq(sessions.tutorId, userId);

  const tutorUsers = alias(users, "tutorUser");
  const parentUsers = alias(users, "parentUser");
  const sessionCourses = alias(courses, "sessionCourse");

  return await db
    .select({
      session: sessions,
      courseTitle: sql<string | null>`COALESCE(${courses.title}, ${sessionCourses.title})`.as('courseTitle'),
      courseSubject: sql<string | null>`COALESCE(${courses.subject}, ${sessionCourses.subject})`.as('courseSubject'),
      tutorName: tutorUsers.name,
      parentName: parentUsers.name,
      studentFirstName: sql<string | null>`COALESCE(${sessions.studentFirstName}, ${subscriptions.studentFirstName})`.as('studentFirstName'),
      studentLastName: sql<string | null>`COALESCE(${sessions.studentLastName}, ${subscriptions.studentLastName})`.as('studentLastName'),
    })
    .from(sessions)
    .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
    .leftJoin(courses, eq(subscriptions.courseId, courses.id))
    .leftJoin(sessionCourses, eq(sessions.courseId, sessionCourses.id))
    .leftJoin(tutorUsers, eq(sessions.tutorId, tutorUsers.id))
    .leftJoin(parentUsers, eq(sessions.parentId, parentUsers.id))
    .where(
      and(
        condition,
        gte(sessions.scheduledAt, windowStart),
        inArray(sessions.status, ["scheduled", "completed"])
      )
    )
    .orderBy(asc(sessions.scheduledAt));
}

export async function updateSession(id: number, updates: Partial<InsertSession>) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db.update(sessions).set(updates).where(eq(sessions.id, id));
    return true;
  } catch (error) {
    console.error("[Database] Failed to update session:", error);
    return false;
  }
}

// ============ Messaging ============

type InsertConversationPayload = Omit<InsertConversation, "dedupeKey"> & {
  dedupeKey?: string;
};

function buildConversationDedupeKey(conversation: {
  parentId: number;
  tutorId?: number | null;
  coordinatorId?: number | null;
  studentId?: number | null;
  conversationType?: "parent_tutor" | "parent_tutor_inquiry" | "parent_coordinator";
}) {
  return [
    conversation.conversationType ?? "parent_tutor",
    conversation.parentId,
    conversation.tutorId ?? 0,
    conversation.coordinatorId ?? 0,
    conversation.studentId ?? 0,
  ].join(":");
}

function buildConversationInsert(conversation: InsertConversationPayload): InsertConversation {
  return {
    ...conversation,
    conversationType: conversation.conversationType ?? "parent_tutor",
    dedupeKey: conversation.dedupeKey ?? buildConversationDedupeKey(conversation),
  };
}

async function getExistingConversationId(conversation: InsertConversation) {
  if (conversation.conversationType === 'parent_coordinator' && conversation.coordinatorId) {
    const fetched = await getConversationByParentAndCoordinator(conversation.parentId, conversation.coordinatorId);
    return fetched ? fetched.id : null;
  }
  if (conversation.conversationType === 'parent_tutor_inquiry' && conversation.tutorId) {
    const fetched = await getConversationByParentAndTutorInquiry(conversation.parentId, conversation.tutorId);
    return fetched ? fetched.id : null;
  }
  const fetched = await getConversationByStudentAndTutor(
    conversation.parentId,
    conversation.tutorId!,
    conversation.studentId!
  );
  return fetched ? fetched.id : null;
}

export async function createConversation(conversation: InsertConversationPayload) {
  const db = await getDb();
  if (!db) return null;

  const conversationToInsert = buildConversationInsert(conversation);
  try {
    const result = await db.insert(conversations).values(conversationToInsert) as any;
    const rawId = result?.[0]?.insertId ?? (result as any)?.insertId;
    const insertId = rawId ? Number(rawId) : null;

    if (!insertId) {
      // Driver didn't return insertId — fetch the row we just inserted
      return await getExistingConversationId(conversationToInsert);
    }

    return insertId;
  } catch (error: any) {
    if (error?.code === "ER_DUP_ENTRY" || error?.cause?.code === "ER_DUP_ENTRY") {
      return await getExistingConversationId(conversationToInsert);
    }
    throw error;
  }
}

export async function getConversationByParticipants(parentId: number, tutorId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.parentId, parentId),
        eq(conversations.tutorId, tutorId),
        eq(conversations.conversationType, 'parent_tutor_inquiry')
      )
    )
    .limit(1);

  return result.length > 0 ? result[0] : null;
}

export async function getConversationsByUserId(userId: number, role: "parent" | "tutor") {
  const db = await getDb();
  if (!db) return [];

  const condition = role === "parent" 
    ? eq(conversations.parentId, userId)
    : eq(conversations.tutorId, userId);

  return await db
    .select()
    .from(conversations)
    .where(condition)
    .orderBy(desc(conversations.lastMessageAt));
}

export async function getTutorConversationsWithDetails(tutorId: number) {
  const db = await getDb();
  if (!db) return [];

  const [rows, inquiryRows, unreadMap] = await Promise.all([
    db
      .select({
        conversation: conversations,
        parent: users,
        subscription: subscriptions,
        course: courses,
      })
      .from(conversations)
      .innerJoin(users, eq(conversations.parentId, users.id))
      .innerJoin(subscriptions, and(
        eq(conversations.studentId, subscriptions.id),
        eq(subscriptions.preferredTutorId, tutorId)
      ))
      .leftJoin(courses, eq(subscriptions.courseId, courses.id))
      .where(
        and(
          eq(conversations.tutorId, tutorId),
          eq(conversations.conversationType, 'parent_tutor')
        )
      )
      .orderBy(desc(conversations.lastMessageAt)),
    db
      .select({
        conversation: conversations,
        parent: users,
      })
      .from(conversations)
      .innerJoin(users, eq(conversations.parentId, users.id))
      .where(
        and(
          eq(conversations.tutorId, tutorId),
          eq(conversations.conversationType, 'parent_tutor_inquiry')
        )
      )
      .orderBy(desc(conversations.lastMessageAt)),
    getUnreadCountsByConversation(tutorId),
  ]);

  return [
    ...rows.map(row => ({
      ...row,
      conversationType: 'parent_tutor' as const,
      unreadCount: unreadMap.get(Number(row.conversation.id)) ?? 0,
    })),
    ...inquiryRows.map(row => ({
      ...row,
      subscription: null,
      course: null,
      conversationType: 'parent_tutor_inquiry' as const,
      unreadCount: unreadMap.get(Number(row.conversation.id)) ?? 0,
    })),
  ].sort((a, b) => (Number(b.conversation.lastMessageAt) || 0) - (Number(a.conversation.lastMessageAt) || 0));
}

/**
 * Get all conversations (existing and potential) for a coordinator's assigned families
 * Returns a flat list with parent, student, tutor, and course information
 */
export async function getCoordinatorConversations(coordinatorId: number) {
  const db = await getDb();
  if (!db) return [];

  try {
    // Get all assigned parents for this coordinator
    const assignments = await getCoordinatorAssignmentsByCoordinator(coordinatorId);
    if (assignments.length === 0) return [];

    const parentIds = assignments.map(a => a.parentId);

    // Get all subscriptions for assigned parents with their tutors and courses
    const rows = await db
      .select({
        subscriptionId: subscriptions.id,
        parentId: subscriptions.parentId,
        parentName: users.name,
        parentEmail: users.email,
        studentFirstName: subscriptions.studentFirstName,
        studentLastName: subscriptions.studentLastName,
        studentGrade: subscriptions.studentGrade,
        courseId: courses.id,
        courseTitle: courses.title,
        courseSubject: courses.subject,
        preferredTutorId: subscriptions.preferredTutorId,
        tutorName: sql<string>`tutor_users.name`.as('tutorName'),
        tutorEmail: sql<string>`tutor_users.email`.as('tutorEmail'),
        conversationId: conversations.id,
        lastMessageAt: conversations.lastMessageAt,
      })
      .from(subscriptions)
      .innerJoin(users, eq(subscriptions.parentId, users.id))
      .leftJoin(courses, eq(subscriptions.courseId, courses.id))
      .leftJoin(
        alias(users, 'tutor_users'),
        eq(subscriptions.preferredTutorId, sql`tutor_users.id`)
      )
      .leftJoin(
        conversations,
        and(
          eq(conversations.parentId, subscriptions.parentId),
          eq(conversations.studentId, subscriptions.id),
          eq(conversations.tutorId, subscriptions.preferredTutorId as any)
        )
      )
      .where(
        and(
          sql`${subscriptions.parentId} IN (${sql.join(parentIds.map(id => sql`${id}`), sql`, `)})`,
          eq(subscriptions.status, 'active' as any),
          sql`${subscriptions.preferredTutorId} IS NOT NULL`
        )
      )
      .orderBy(desc(conversations.lastMessageAt));

    // Get unread counts for all conversations
    const unreadMap = new Map<number, number>();
    const unreadCountsByParent = await Promise.all(parentIds.map(parentId => getUnreadCountsByConversation(parentId)));
    for (const counts of unreadCountsByParent) {
      counts.forEach((count, conversationId) => {
        unreadMap.set(conversationId, count);
      });
    }

    // Transform to flat list
    return rows.map(row => ({
      subscriptionId: row.subscriptionId,
      parentId: row.parentId,
      parentName: row.parentName || 'Unknown Parent',
      parentEmail: row.parentEmail || '',
      studentFirstName: row.studentFirstName || 'Unknown',
      studentLastName: row.studentLastName || 'Student',
      studentGrade: row.studentGrade,
      courseId: row.courseId,
      courseTitle: row.courseTitle || 'Unknown Course',
      courseSubject: row.courseSubject,
      tutorId: row.preferredTutorId,
      tutorName: row.tutorName || 'Unknown Tutor',
      tutorEmail: row.tutorEmail || '',
      conversationId: row.conversationId,
      lastMessageAt: row.lastMessageAt,
      unreadCount: row.conversationId ? (unreadMap.get(Number(row.conversationId)) ?? 0) : 0,
      hasMessages: !!row.conversationId,
    }));
  } catch (error) {
    console.error("[Database] Error getting coordinator conversations:", error);
    return [];
  }
}

export async function createMessage(message: InsertMessage) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.insert(messages).values(message) as any;

    // Drizzle/MySQL drivers sometimes return insertId on the result object or inside the first array element.
    const rawInsertId =
      (result as any)?.insertId ??
      (Array.isArray(result) ? (result as any)[0]?.insertId : undefined);

    const insertId = rawInsertId !== undefined ? Number(rawInsertId) : null;

    // Update conversation's lastMessageAt (non-blocking)
    try {
      await db.update(conversations)
        .set({ lastMessageAt: message.sentAt })
        .where(eq(conversations.id, message.conversationId));
    } catch (err) {
      console.error("[Database] Failed to update lastMessageAt for conversation", message.conversationId, err);
    }

    if (insertId === null) {
      console.warn("[Database] Message inserted but insertId missing from driver response", { result });
    }

    return insertId;
  } catch (error) {
    console.error("[Database] Failed to create message:", error);
    return null;
  }
}

export async function getMessagesByConversationId(conversationId: number, limit: number = 50) {
  const db = await getDb();
  if (!db) return [];

  return await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(desc(messages.sentAt))
    .limit(limit);
}

export async function getConversationById(id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, id))
    .limit(1);

  return result.length > 0 ? result[0] : null;
}

export async function markMessagesAsRead(conversationId: number, userId: number) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db
      .update(messages)
      .set({ isRead: true })
      .where(
        and(
          eq(messages.conversationId, conversationId),
          sql`${messages.senderId} != ${userId}`,
          eq(messages.isRead, false)
        )
      );
    return true;
  } catch (error) {
    console.error("[Database] Failed to mark messages as read:", error);
    return false;
  }
}

export async function getUnreadMessageCount(userId: number): Promise<number> {
  const db = await getDb();
  if (!db) return 0;

  try {
    const result = await db
      .select({ count: sql<number>`count(*)` })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(
        and(
          eq(messages.isRead, false),
          sql`${messages.senderId} != ${userId}`,
          or(
            eq(conversations.parentId, userId),
            eq(conversations.tutorId, userId),
            eq(conversations.coordinatorId, userId)
          )
        )
      );
    return Number(result[0]?.count ?? 0);
  } catch (error) {
    console.error("[Database] Failed to get unread message count:", error);
    return 0;
  }
}

/**
 * Get unread message counts per conversation for a given user (as a map: conversationId → count)
 */
async function getUnreadCountsByConversation(userId: number): Promise<Map<number, number>> {
  const db = await getDb();
  if (!db) return new Map();

  try {
    const rows = await db
      .select({
        conversationId: messages.conversationId,
        count: sql<number>`count(*)`,
      })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(
        and(
          eq(messages.isRead, false),
          sql`${messages.senderId} != ${userId}`,
          or(
            eq(conversations.parentId, userId),
            eq(conversations.tutorId, userId),
            eq(conversations.coordinatorId, userId)
          )
        )
      )
      .groupBy(messages.conversationId);

    const map = new Map<number, number>();
    for (const row of rows) {
      map.set(Number(row.conversationId), Number(row.count) || 0);
    }
    return map;
  } catch (error) {
    console.error("[Database] Failed to get unread counts by conversation:", error);
    return new Map();
  }
}

// ============ Billing Cycles ============

export async function createBillingCycle(cycle: InsertBillingCycle): Promise<number | null> {
  const db = await getDb();
  if (!db) return null;
  try {
    const result = await db.insert(billingCycles).values(cycle) as any;
    return Number(result.insertId);
  } catch (error: any) {
    // Duplicate (subscriptionId, cycleStart) — silently skip
    if (error?.code === "ER_DUP_ENTRY") return null;
    console.error("[Database] Failed to create billing cycle:", error);
    return null;
  }
}

export async function updateBillingCycle(id: number, updates: Partial<InsertBillingCycle>): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  try {
    await db.update(billingCycles).set(updates).where(eq(billingCycles.id, id));
    return true;
  } catch (error) {
    console.error("[Database] Failed to update billing cycle:", error);
    return false;
  }
}

export async function getBillingCyclesBySubscriptionId(subscriptionId: number): Promise<BillingCycle[]> {
  const db = await getDb();
  if (!db) return [];
  return await db
    .select()
    .from(billingCycles)
    .where(eq(billingCycles.subscriptionId, subscriptionId))
    .orderBy(desc(billingCycles.cycleStart));
}

export async function getOpenBillingCycleForSubscription(subscriptionId: number): Promise<BillingCycle | null> {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(billingCycles)
    .where(eq(billingCycles.subscriptionId, subscriptionId))
    .orderBy(desc(billingCycles.cycleStart))
    .limit(1);
  return result[0] ?? null;
}

export async function getBillingCycleByStripeInvoiceId(stripeInvoiceId: string): Promise<BillingCycle | null> {
  const db = await getDb();
  if (!db) return null;
  const result = await db
    .select()
    .from(billingCycles)
    .where(eq(billingCycles.stripeInvoiceId, stripeInvoiceId))
    .limit(1);
  return result[0] ?? null;
}

export async function getUsageBasedSubscriptionsDue(): Promise<Array<{ subscription: any; course: any }>> {
  const db = await getDb();
  if (!db) return [];
  const now = new Date();
  const rows = await db
    .select({ subscription: subscriptions, course: courses })
    .from(subscriptions)
    .innerJoin(courses, eq(subscriptions.courseId, courses.id))
    .where(
      and(
        eq(subscriptions.paymentPlan, "monthly"),
        eq(subscriptions.status, "active"),
        inArray(courses.courseType, ["tutor", "homework"]),
        isNotNull(subscriptions.billingCycleEnd),
        lt(subscriptions.billingCycleEnd, now)
      )
    );
  return rows;
}

export async function countCompletedSessionsInWindow(
  subscriptionId: number,
  windowStart: Date,
  windowEnd: Date
): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const startMs = windowStart.getTime();
  const endMs = windowEnd.getTime();
  const result = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(sessions)
    .where(
      and(
        eq(sessions.subscriptionId, subscriptionId),
        eq(sessions.status, "completed"),
        gte(sessions.scheduledAt, startMs),
        lt(sessions.scheduledAt, endMs)
      )
    );
  return Number(result[0]?.count ?? 0);
}

// ============ Payment Management ============

export async function createPayment(payment: InsertPayment) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.insert(payments).values(payment) as any;
    return Number(result.insertId);
  } catch (error: any) {
    if (error?.code === "ER_DUP_ENTRY") return null;
    console.error("[Database] Failed to create payment:", error);
    return null;
  }
}

export async function getPaymentById(id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db.select().from(payments).where(eq(payments.id, id)).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function getPaymentsByParentId(parentId: number) {
  const db = await getDb();
  if (!db) return [];

  return await db.select().from(payments).where(eq(payments.parentId, parentId)).orderBy(desc(payments.createdAt));
}

export async function getPaymentsBySubscriptionId(subscriptionId: number) {
  const db = await getDb();
  if (!db) return [];
  return await db.select().from(payments).where(eq(payments.subscriptionId, subscriptionId));
}

export async function getPaymentsByTutorId(tutorId: number) {
  const db = await getDb();
  if (!db) return [];

  return await db.select().from(payments).where(eq(payments.tutorId, tutorId)).orderBy(desc(payments.createdAt));
}

export async function getAllPayments() {
  const db = await getDb();
  if (!db) return [];

  return await db.select().from(payments).orderBy(desc(payments.createdAt));
}

export async function getTutorEarnings(tutorId: number) {
  const db = await getDb();
  if (!db) return { total: 0, completed: 0, pending: 0 };

  const result = await db
    .select({
      status: payments.status,
      total: sql<number>`SUM(${payments.amount})`,
    })
    .from(payments)
    .where(eq(payments.tutorId, tutorId))
    .groupBy(payments.status);

  let total = 0;
  let completed = 0;
  let pending = 0;

  result.forEach(row => {
    const amount = Number(row.total) || 0;
    total += amount;
    if (row.status === "completed") completed += amount;
    if (row.status === "pending") pending += amount;
  });

  return { total, completed, pending };
}

export async function updatePayment(id: number, updates: Partial<InsertPayment>) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db.update(payments).set(updates).where(eq(payments.id, id));
    return true;
  } catch (error) {
    console.error("[Database] Failed to update payment:", error);
    return false;
  }
}


// ============ Home Page Data ============

export async function getPlatformStats() {
  const db = await getDb();
  if (!db) return [];
  
  try {
    return await db
      .select()
      .from(platformStats)
      .where(eq(platformStats.isActive, true))
      .orderBy(asc(platformStats.displayOrder));
  } catch (error) {
    console.error("[Database] Error fetching platform stats:", error);
    return [];
  }
}

export async function getFeaturedCourses() {
  const db = await getDb();
  if (!db) return [];
  
  try {
    return await db
      .select()
      .from(featuredCourses)
      .where(eq(featuredCourses.isActive, true))
      .orderBy(asc(featuredCourses.displayOrder));
  } catch (error) {
    console.error("[Database] Error fetching featured courses:", error);
    return [];
  }
}

export async function getTestimonials() {
  const db = await getDb();
  if (!db) return [];

  try {
    return await db
      .select()
      .from(testimonials)
      .where(eq(testimonials.isActive, true))
      .orderBy(asc(testimonials.displayOrder));
  } catch (error) {
    console.error("[Database] Error fetching testimonials:", error);
    return [];
  }
}

export async function getAllTestimonials() {
  const db = await getDb();
  if (!db) return [];
  try {
    return await db
      .select()
      .from(testimonials)
      .orderBy(asc(testimonials.displayOrder));
  } catch (error) {
    console.error("[Database] Error fetching all testimonials:", error);
    return [];
  }
}

export async function createTestimonial(data: {
  parentName: string;
  parentInitials: string;
  parentRole?: string;
  parentImage?: string;
  content: string;
  rating: number;
  displayOrder: number;
  isActive: boolean;
}) {
  const db = await getDb();
  if (!db) return null;
  try {
    await db.insert(testimonials).values(data);
    return true;
  } catch (error) {
    console.error("[Database] Error creating testimonial:", error);
    return null;
  }
}

export async function updateTestimonial(id: number, data: Partial<{
  parentName: string;
  parentInitials: string;
  parentRole: string | null;
  parentImage: string | null;
  content: string;
  rating: number;
  displayOrder: number;
  isActive: boolean;
}>) {
  const db = await getDb();
  if (!db) return false;
  try {
    await db.update(testimonials).set(data).where(eq(testimonials.id, id));
    return true;
  } catch (error) {
    console.error("[Database] Error updating testimonial:", error);
    return false;
  }
}

export async function deleteTestimonial(id: number) {
  const db = await getDb();
  if (!db) return false;
  try {
    await db.delete(testimonials).where(eq(testimonials.id, id));
    return true;
  } catch (error) {
    console.error("[Database] Error deleting testimonial:", error);
    return false;
  }
}

export async function getFaqs() {
  const db = await getDb();
  if (!db) return [];
  
  try {
    return await db
      .select()
      .from(faqs)
      .where(eq(faqs.isActive, true))
      .orderBy(asc(faqs.displayOrder));
  } catch (error) {
    console.error("[Database] Error fetching FAQs:", error);
    return [];
  }
}

export async function getBlogPosts(limit?: number) {
  const db = await getDb();
  if (!db) return [];
  
  try {
    let query = db
      .select()
      .from(blogPosts)
      .where(eq(blogPosts.isPublished, true))
      .orderBy(desc(blogPosts.publishedAt), asc(blogPosts.displayOrder));
    
    if (limit) {
      query = query.limit(limit) as any;
    }
    
    return await query;
  } catch (error) {
    console.error("[Database] Error fetching blog posts:", error);
    return [];
  }
}

export async function getBlogPostBySlug(slug: string) {
  const db = await getDb();
  if (!db) return null;
  
  try {
    const result = await db
      .select()
      .from(blogPosts)
      .where(and(eq(blogPosts.slug, slug), eq(blogPosts.isPublished, true)))
      .limit(1);
    
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Error fetching blog post by slug:", error);
    return null;
  }
}


// ============ Student-Tutor Messaging ============

/**
 * Get all students (from subscriptions) with their assigned tutors.
 * A tutor is shown for a student ONLY if they are the preferredTutorId
 * on that student's subscription. No course-tutor fallback.
 */
export async function getStudentsWithTutors(parentId: number) {
  const db = await getDb();
  if (!db) return [];

  try {
    // Get coordinator for this parent
    const coordinatorAssignments = await getCoordinatorAssignmentsByParent(parentId);
    const coordinatorInfo = coordinatorAssignments.length > 0 ? {
      id: coordinatorAssignments[0].coordinator?.id,
      firstName: coordinatorAssignments[0].coordinator?.firstName,
      lastName: coordinatorAssignments[0].coordinator?.lastName,
      email: coordinatorAssignments[0].coordinator?.email,
      phoneNumber: coordinatorAssignments[0].coordinator?.phoneNumber,
      specialization: coordinatorAssignments[0].coordinatorProfile?.specialization,
    } : null;

    // Single query: subscriptions → course → preferredTutor → existing conversation
    // Only rows with a preferredTutorId will have tutor data (LEFT JOIN handles nulls)
    const [rows, unreadMap] = await Promise.all([
      db
        .select({
          subId: subscriptions.id,
          studentFirstName: subscriptions.studentFirstName,
          studentLastName: subscriptions.studentLastName,
          studentGrade: subscriptions.studentGrade,
          courseTitle: courses.title,
          preferredTutorId: subscriptions.preferredTutorId,
          tutorName: users.name,
          tutorEmail: users.email,
          conversationId: conversations.id,
          lastMessageAt: conversations.lastMessageAt,
        })
        .from(subscriptions)
        .leftJoin(courses, eq(subscriptions.courseId, courses.id))
        .leftJoin(users, eq(subscriptions.preferredTutorId, users.id))
        .leftJoin(
          conversations,
          and(
            eq(conversations.parentId, parentId),
            eq(conversations.studentId, subscriptions.id),
            eq(conversations.tutorId, subscriptions.preferredTutorId as any),
          )
        )
        .where(and(eq(subscriptions.parentId, parentId), eq(subscriptions.status, 'active' as any)))
        .orderBy(subscriptions.studentFirstName, subscriptions.id),
      getUnreadCountsByConversation(parentId),
    ]);

    // Group rows by student name
    const studentMap = new Map<string, any>();

    for (const row of rows) {
      if (!row.studentFirstName) continue;

      const studentKey = `${row.studentFirstName.trim().toLowerCase()}_${(row.studentLastName || '').trim().toLowerCase()}`;
      if (!studentMap.has(studentKey)) {
        studentMap.set(studentKey, {
          id: row.subId,
          firstName: row.studentFirstName,
          lastName: row.studentLastName,
          grade: row.studentGrade,
          courseTitles: new Set<string>(),
          tutors: [],
        });
      }

      const student = studentMap.get(studentKey);
      if (row.courseTitle) student.courseTitles.add(row.courseTitle);

      // Only add tutor if this subscription has a preferredTutorId
      if (!row.preferredTutorId || !row.tutorName) continue;

      // Each subscription gets its own tutor entry (even if same tutor teaches multiple courses)
      // This ensures each course/subscription has its own conversation
      const existingTutor = student.tutors.find((t: any) =>
        t.id === row.preferredTutorId && t.studentId === row.subId
      );

      if (existingTutor) {
        // Same tutor AND same subscription - just update conversation if needed
        if (!existingTutor.conversationId && row.conversationId) {
          existingTutor.conversationId = row.conversationId;
          existingTutor.lastMessageAt = row.lastMessageAt;
          existingTutor.unreadCount = unreadMap.get(Number(row.conversationId)) ?? 0;
        }
      } else {
        // New tutor entry for this subscription
        student.tutors.push({
          id: row.preferredTutorId,
          name: row.tutorName,
          email: row.tutorEmail,
          courseTitles: row.courseTitle ? [row.courseTitle] : [],
          courseTitle: row.courseTitle,
          conversationId: row.conversationId ?? null,
          lastMessageAt: row.lastMessageAt ?? null,
          studentId: row.subId,
          unreadCount: row.conversationId ? (unreadMap.get(Number(row.conversationId)) ?? 0) : 0,
        });
      }
    }

    const students = Array.from(studentMap.values()).map((s: any) => ({
      ...s,
      courseTitles: Array.from(s.courseTitles),
    }));

    return {
      students,
      coordinator: coordinatorInfo,
    };
  } catch (error) {
    console.error("[Database] Error getting students with tutors:", error);
    return { students: [], coordinator: null };
  }
}

/**
 * Get conversation between parent and tutor for a specific student
 */
export async function getConversationByStudentAndTutor(
  parentId: number,
  tutorId: number,
  studentId: number
) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.parentId, parentId),
          eq(conversations.tutorId, tutorId),
          eq(conversations.studentId, studentId),
          eq(conversations.conversationType, 'parent_tutor')
        )
      )
      .limit(1);

    return result[0] || null;
  } catch (error) {
    console.error("[Database] Error getting conversation by student and tutor:", error);
    return null;
  }
}

export async function getConversationByParentAndTutorInquiry(parentId: number, tutorId: number) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.parentId, parentId),
          eq(conversations.tutorId, tutorId),
          eq(conversations.conversationType, 'parent_tutor_inquiry')
        )
      )
      .limit(1);

    return result[0] || null;
  } catch (error) {
    console.error("[Database] Error getting inquiry conversation by parent and tutor:", error);
    return null;
  }
}

/**
 * Create or get conversation for a specific student
 */
export async function createOrGetStudentConversation(
  parentId: number,
  tutorId: number,
  studentId: number
) {
  const existing = await getConversationByStudentAndTutor(parentId, tutorId, studentId);
  if (existing) return existing;

  const newConv = buildConversationInsert({
    parentId,
    tutorId,
    studentId,
    conversationType: 'parent_tutor',
    lastMessageAt: Date.now(),
  });

  try {
    const createdId = await createConversation(newConv);
    if (!createdId) {
      console.error("[Database] createConversation returned null/0 for", { parentId, tutorId, studentId });
      // May have been created by a race condition — try fetching again
      return await getConversationByStudentAndTutor(parentId, tutorId, studentId);
    }
    return await getConversationById(createdId);
  } catch (error) {
    console.error("[Database] Failed to create conversation, retrying fetch:", error);
    // If creation failed due to a race/constraint, attempt to fetch again
    return await getConversationByStudentAndTutor(parentId, tutorId, studentId);
  }
}

export async function createOrGetTutorInquiryConversation(
  parentId: number,
  tutorId: number
) {
  const existing = await getConversationByParentAndTutorInquiry(parentId, tutorId);
  if (existing) return existing;

  const newConversation = buildConversationInsert({
    parentId,
    tutorId,
    studentId: null,
    conversationType: 'parent_tutor_inquiry',
    lastMessageAt: Date.now(),
  });

  try {
    const createdId = await createConversation(newConversation);
    if (!createdId) {
      console.error("[Database] createConversation returned null/0 for inquiry", { parentId, tutorId });
      return await getConversationByParentAndTutorInquiry(parentId, tutorId);
    }
    return await getConversationById(createdId);
  } catch (error) {
    console.error("[Database] Failed to create tutor inquiry conversation, retrying fetch:", error);
    return await getConversationByParentAndTutorInquiry(parentId, tutorId);
  }
}

export async function createOrGetParentCoordinatorConversation(
  parentId: number,
  coordinatorId: number
) {
  const existing = await getConversationByParentAndCoordinator(parentId, coordinatorId);
  if (existing) return existing;

  const newConversation = buildConversationInsert({
    parentId,
    tutorId: null,
    coordinatorId,
    studentId: null,
    conversationType: 'parent_coordinator',
    lastMessageAt: Date.now(),
  });

  try {
    const createdId = await createConversation(newConversation);
    if (!createdId) {
      console.error("[Database] createConversation returned null/0 for parent coordinator", { parentId, coordinatorId });
      return await getConversationByParentAndCoordinator(parentId, coordinatorId);
    }
    return await getConversationById(createdId);
  } catch (error) {
    console.error("[Database] Failed to create parent coordinator conversation, retrying fetch:", error);
    return await getConversationByParentAndCoordinator(parentId, coordinatorId);
  }
}

export async function getParentTutorInquiryConversations(parentId: number) {
  const db = await getDb();
  if (!db) return [];

  try {
    const unreadMap = await getUnreadCountsByConversation(parentId);
    const results = await db
      .select({
        conversationId: conversations.id,
        tutorId: conversations.tutorId,
        tutorName: users.name,
        tutorEmail: users.email,
        lastMessageAt: conversations.lastMessageAt,
      })
      .from(conversations)
      .leftJoin(users, eq(conversations.tutorId, users.id))
      .where(
        and(
          eq(conversations.parentId, parentId),
          eq(conversations.conversationType, 'parent_tutor_inquiry')
        )
      )
      .orderBy(desc(conversations.lastMessageAt));

    return results.map((row) => ({
      ...row,
      unreadCount: row.conversationId ? (unreadMap.get(Number(row.conversationId)) ?? 0) : 0,
      conversationType: 'parent_tutor_inquiry' as const,
    }));
  } catch (error) {
    console.error("[Database] Error getting parent tutor inquiry conversations:", error);
    return [];
  }
}


// ============ Tutor Availability ============

/**
 * Get all availability slots for a tutor
 */
export async function getTutorAvailability(tutorId: number) {
  const db = await getDb();
  if (!db) return [];

  try {
    return await db
      .select()
      .from(tutorAvailability)
      .where(eq(tutorAvailability.tutorId, tutorId))
      .orderBy(asc(tutorAvailability.dayOfWeek), asc(tutorAvailability.startTime));
  } catch (error) {
    console.error("[Database] Error fetching tutor availability:", error);
    return [];
  }
}

/**
 * Get the primary tutor link for a course
 */
export async function getPrimaryTutorForCourse(courseId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(courseTutors)
    .where(and(eq(courseTutors.courseId, courseId), eq(courseTutors.isPrimary, true)))
    .limit(1);

  return result.length ? result[0] : null;
}

/**
 * Get tutor sessions in a time window (ms)
 */
export async function getTutorSessionsWithin(tutorId: number, from: number, to: number) {
  const db = await getDb();
  if (!db) return [];

  return await db
    .select({
      id: sessions.id,
      scheduledAt: sessions.scheduledAt,
      duration: sessions.duration,
      status: sessions.status,
    })
    .from(sessions)
    .where(
      and(
        eq(sessions.tutorId, tutorId),
        gte(sessions.scheduledAt, from),
        lte(sessions.scheduledAt, to),
        eq(sessions.status, 'scheduled' as any)
      )
    );
}

/**
 * Create a new availability slot for a tutor
 */
export async function createTutorAvailability(availability: InsertTutorAvailability) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.insert(tutorAvailability).values(availability);
    const insertedId = result[0].insertId;
    
    const inserted = await db
      .select()
      .from(tutorAvailability)
      .where(eq(tutorAvailability.id, insertedId))
      .limit(1);
    
    return inserted[0] || null;
  } catch (error) {
    console.error("[Database] Error creating tutor availability:", error);
    return null;
  }
}

/**
 * Update an existing availability slot
 */
export async function updateTutorAvailability(
  id: number,
  updates: Partial<InsertTutorAvailability>
) {
  const db = await getDb();
  if (!db) return null;

  try {
    await db
      .update(tutorAvailability)
      .set(updates)
      .where(eq(tutorAvailability.id, id));
    
    const updated = await db
      .select()
      .from(tutorAvailability)
      .where(eq(tutorAvailability.id, id))
      .limit(1);
    
    return updated[0] || null;
  } catch (error) {
    console.error("[Database] Error updating tutor availability:", error);
    return null;
  }
}

/**
 * Delete an availability slot
 */
export async function deleteTutorAvailability(id: number) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db
      .delete(tutorAvailability)
      .where(eq(tutorAvailability.id, id));
    return true;
  } catch (error) {
    console.error("[Database] Error deleting tutor availability:", error);
    return false;
  }
}

/**
 * Get all tutors with their availability
 */
export async function getAllTutorsWithAvailability() {
  const db = await getDb();
  if (!db) return [];

  try {
    const tutors = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
      })
      .from(users)
      .where(eq(users.role, "tutor"));

    const tutorsWithAvailability = await Promise.all(
      tutors.map(async (tutor) => {
        const availability = await getTutorAvailability(tutor.id);
        return {
          ...tutor,
          availability,
        };
      })
    );

    return tutorsWithAvailability;
  } catch (error) {
    console.error("[Database] Error fetching tutors with availability:", error);
    return [];
  }
}
// ============ Email Settings ============

/**
 * Get current email settings (returns first row or default values)
 */
export async function getEmailSettings() {
  const db = await getDb();
  if (!db) return null;
  
  const settings = await db.select().from(emailSettings).limit(1);
  
  if (settings.length === 0) {
    // Return default settings if none exist
    return {
      id: 0,
      logoUrl: null,
      primaryColor: "#667eea",
      accentColor: "#764ba2",
      footerText: "EdKonnect Academy - Connecting Students with Expert Tutors",
      companyName: "EdKonnect Academy",
      supportEmail: "support@edkonnect.com",
      updatedBy: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  }
  
  return settings[0];
}

/**
 * Update or create email settings
 */
export async function updateEmailSettings(data: {
  logoUrl?: string | null;
  primaryColor?: string;
  accentColor?: string;
  footerText?: string;
  companyName?: string;
  supportEmail?: string;
  updatedBy: number;
}) {
  const db = await getDb();
  if (!db) return null;
  
  const existing = await db.select().from(emailSettings).limit(1);
  
  if (existing.length === 0) {
    // Create new settings
    const result = await db.insert(emailSettings).values(data as InsertEmailSettings);
    return result[0].insertId;
  } else {
    // Update existing settings
    await db.update(emailSettings)
      .set(data)
      .where(eq(emailSettings.id, existing[0].id));
    return existing[0].id;
  }
}

// ============ Booking Management ============

/**
 * Get session by management token
 */
export async function getSessionByToken(token: string) {
  const db = await getDb();
  if (!db) return null;
  
  const result = await db
    .select()
    .from(sessions)
    .where(eq(sessions.managementToken, token))
    .limit(1);
  
  return result[0] || null;
}

/**
 * Update session management token
 */
export async function updateSessionToken(sessionId: number, token: string) {
  const db = await getDb();
  if (!db) return false;
  
  try {
    const result = await db
      .update(sessions)
      .set({ managementToken: token })
      .where(eq(sessions.id, sessionId));
    return true;
  } catch (error) {
    console.error("[Database] Failed to update session token:", error);
    return false;
  }
}

/**
 * Cancel session by ID
 */
export async function cancelSession(sessionId: number) {
  const db = await getDb();
  if (!db) return false;
  
  try {
    const result = await db
      .update(sessions)
      .set({ 
        status: "cancelled",
        updatedAt: new Date()
      })
      .where(eq(sessions.id, sessionId));
    return true;
  } catch (error) {
    console.error("[Database] Failed to cancel session:", error);
    return false;
  }
}

/**
 * Update session scheduled time (for rescheduling)
 */
export async function rescheduleSession(sessionId: number, newScheduledAt: number) {
  const db = await getDb();
  if (!db) return false;
  
  try {
    const result = await db
      .update(sessions)
      .set({ 
        scheduledAt: newScheduledAt,
        updatedAt: new Date()
      })
      .where(eq(sessions.id, sessionId));
    return true;
  } catch (error) {
    console.error("[Database] Failed to reschedule session:", error);
    return false;
  }
}

/**
 * Get session with related data (subscription, course, tutor, parent)
 */
export async function getSessionWithDetails(sessionId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select({
      session: sessions,
      subscription: subscriptions,
      course: courses,
      tutor: tutorProfiles,
      tutorUser: users,
      parent: users,
    })
    .from(sessions)
    .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
    .leftJoin(courses, eq(subscriptions.courseId, courses.id))
    .leftJoin(tutorProfiles, eq(sessions.tutorId, tutorProfiles.userId))
    .leftJoin(users, eq(tutorProfiles.userId, users.id))
    .where(eq(sessions.id, sessionId))
    .limit(1);

  if (result.length === 0) return null;

  const row = result[0];

  // Get parent user separately
  const parentResult = await db
    .select()
    .from(users)
    .where(eq(users.id, row.session.parentId))
    .limit(1);

  return {
    ...row.session,
    subscription: row.subscription,
    course: row.course,
    tutor: row.tutor,
    tutorUser: row.tutorUser,
    parentUser: parentResult[0] || null,
  };
}

// ============ Session Ratings ============

export async function createSessionRating(rating: InsertSessionRating) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.insert(sessionRatings).values(rating);
    const insertedId = (result as any).insertId;
    if (!insertedId) return null;
    return await getSessionRatingById(insertedId);
  } catch (error) {
    console.error('[DB] Failed to create session rating:', error);
    return null;
  }
}

export async function getSessionRatingById(id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(sessionRatings)
    .where(eq(sessionRatings.id, id))
    .limit(1);

  return result.length > 0 ? result[0] : null;
}

export async function getSessionRating(sessionId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(sessionRatings)
    .where(eq(sessionRatings.sessionId, sessionId))
    .limit(1);

  return result.length > 0 ? result[0] : null;
}

export async function getTutorSessionRatingStats(tutorId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select({
      averageRating: sql<number>`AVG(${sessionRatings.rating})`,
      totalRatings: sql<number>`COUNT(*)`,
    })
    .from(sessionRatings)
    .where(eq(sessionRatings.tutorId, tutorId))
    .limit(1);

  return result.length > 0 ? result[0] : null;
}

// Get all sessions with details (for admin)
export async function updateSessionStatus(sessionId: number, status: "scheduled" | "completed" | "cancelled" | "no_show") {
  const db = await getDb();
  if (!db) return false;
  await db.update(sessions).set({ status }).where(eq(sessions.id, sessionId));
  return true;
}

export async function getAllSessionsWithDetails(filters?: { parentId?: number }) {
  const db = await getDb();
  if (!db) return [];

  const tutorUsers = alias(users, 'tutor_users');
  const parentUsers = alias(users, 'parent_users');
  const sessionCourses = alias(courses, 'session_courses');

  const query = db
    .select({
      session: sessions,
      subscription: subscriptions,
      course: courses,
      sessionCourse: sessionCourses,
      tutorUser: { id: tutorUsers.id, name: tutorUsers.name, email: tutorUsers.email, role: tutorUsers.role },
      parentUser: { id: parentUsers.id, name: parentUsers.name, email: parentUsers.email },
      tutorProfile: { zoomMeetingId: tutorProfiles.zoomMeetingId },
    })
    .from(sessions)
    .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
    .leftJoin(courses, eq(subscriptions.courseId, courses.id))
    .leftJoin(sessionCourses, eq(sessions.courseId, sessionCourses.id))
    .leftJoin(tutorUsers, eq(sessions.tutorId, tutorUsers.id))
    .leftJoin(parentUsers, eq(sessions.parentId, parentUsers.id))
    .leftJoin(tutorProfiles, eq(sessions.tutorId, tutorProfiles.userId));

  const result = filters?.parentId != null
    ? await query.where(eq(sessions.parentId, filters.parentId)).orderBy(desc(sessions.scheduledAt))
    : await query.orderBy(desc(sessions.scheduledAt));

  const seen = new Set<number>();
  const mapped = [];
  for (const row of result) {
    if (seen.has(row.session.id)) continue;
    seen.add(row.session.id);
    mapped.push({
      id: row.session.id,
      subscriptionId: row.session.subscriptionId,
      tutorId: row.session.tutorId,
      parentId: row.session.parentId,
      scheduledAt: row.session.scheduledAt,
      duration: row.session.duration,
      status: row.session.status,
      feedbackFromTutor: row.session.feedbackFromTutor,
      feedbackFromParent: row.session.feedbackFromParent,
      createdAt: row.session.createdAt,
      studentFirstName: row.subscription?.studentFirstName || row.session.studentFirstName || null,
      studentLastName: row.subscription?.studentLastName || row.session.studentLastName || null,
      courseTitle: row.course?.title || row.sessionCourse?.title || null,
      courseSubject: row.course?.subject || row.sessionCourse?.subject || null,
      tutorName: row.tutorUser?.name || null,
      tutorEmail: row.tutorUser?.email || null,
      tutorRole: row.tutorUser?.role || null,
      parentName: row.parentUser?.name || null,
      parentEmail: row.parentUser?.email || null,
      zoomMeetingId: row.tutorProfile?.zoomMeetingId || null,
    });
  }
  return mapped;
}



export async function getSessionNotesWithDetails(startDate?: string, endDate?: string) {
  const db = await getDb();
  if (!db) return [];

  const tutorUsers = alias(users, 'tutor_users');
  const parentUsers = alias(users, 'parent_users');
  const sessionCourses = alias(courses, 'session_courses');

  const conditions = [isNotNull(sessions.feedbackFromTutor)];
  if (startDate) conditions.push(gte(sessions.scheduledAt, new Date(startDate).getTime()));
  if (endDate) {
    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);
    conditions.push(lte(sessions.scheduledAt, end.getTime()));
  }

  const result = await db
    .select({
      session: sessions,
      subscription: subscriptions,
      course: courses,
      sessionCourse: sessionCourses,
      tutorUser: { id: tutorUsers.id, name: tutorUsers.name, email: tutorUsers.email, role: tutorUsers.role },
      parentUser: { id: parentUsers.id, name: parentUsers.name, email: parentUsers.email },
    })
    .from(sessions)
    .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
    .leftJoin(courses, eq(subscriptions.courseId, courses.id))
    .leftJoin(sessionCourses, eq(sessions.courseId, sessionCourses.id))
    .leftJoin(tutorUsers, eq(sessions.tutorId, tutorUsers.id))
    .leftJoin(parentUsers, eq(sessions.parentId, parentUsers.id))
    .where(and(...conditions))
    .orderBy(desc(sessions.scheduledAt));

  const seen = new Set<number>();
  const mapped = [];
  for (const row of result) {
    if (seen.has(row.session.id)) continue;
    seen.add(row.session.id);
    mapped.push({
      id: row.session.id,
      subscriptionId: row.session.subscriptionId,
      tutorId: row.session.tutorId,
      parentId: row.session.parentId,
      scheduledAt: row.session.scheduledAt,
      duration: row.session.duration,
      status: row.session.status,
      feedbackFromTutor: row.session.feedbackFromTutor,
      feedbackFromParent: row.session.feedbackFromParent,
      createdAt: row.session.createdAt,
      studentFirstName: row.subscription?.studentFirstName || row.session.studentFirstName || null,
      studentLastName: row.subscription?.studentLastName || row.session.studentLastName || null,
      courseTitle: row.course?.title || row.sessionCourse?.title || null,
      courseSubject: row.course?.subject || row.sessionCourse?.subject || null,
      tutorName: row.tutorUser?.name || null,
      tutorEmail: row.tutorUser?.email || null,
      tutorRole: row.tutorUser?.role || null,
      parentName: row.parentUser?.name || null,
      parentEmail: row.parentUser?.email || null,
    });
  }
  return mapped;
}

// ============ Tutor Time Blocks ============

/**
 * Get all time blocks for a tutor
 */
export async function getTutorTimeBlocks(tutorId: number, startTime?: number, endTime?: number) {
  const db = await getDb();
  if (!db) return [];
  
  try {
    // Build conditions
    const conditions = [eq(tutorTimeBlocks.tutorId, tutorId)];
    
    // Add time range filter if provided
    if (startTime !== undefined && endTime !== undefined) {
      conditions.push(
        gte(tutorTimeBlocks.endTime, startTime),
        lte(tutorTimeBlocks.startTime, endTime)
      );
    }
    
    return await db
      .select()
      .from(tutorTimeBlocks)
      .where(and(...conditions))
      .orderBy(asc(tutorTimeBlocks.startTime));
  } catch (error) {
    console.error("[Database] Failed to get tutor time blocks:", error);
    return [];
  }
}

/**
 * Create time block for a tutor
 */
export async function createTutorTimeBlock(data: InsertTutorTimeBlock) {
  const db = await getDb();
  if (!db) return null;
  
  try {
    const result = await db.insert(tutorTimeBlocks).values(data);
    const insertedId = result[0].insertId;
    
    const inserted = await db
      .select()
      .from(tutorTimeBlocks)
      .where(eq(tutorTimeBlocks.id, insertedId))
      .limit(1);
    
    return inserted[0] || null;
  } catch (error) {
    console.error("[Database] Failed to create tutor time block:", error);
    return null;
  }
}

/**
 * Update time block
 */
export async function updateTutorTimeBlock(id: number, data: Partial<InsertTutorTimeBlock>) {
  const db = await getDb();
  if (!db) return false;
  
  try {
    await db
      .update(tutorTimeBlocks)
      .set(data)
      .where(eq(tutorTimeBlocks.id, id));
    return true;
  } catch (error) {
    console.error("[Database] Failed to update tutor time block:", error);
    return false;
  }
}

/**
 * Delete time block
 */
export async function deleteTutorTimeBlock(id: number) {
  const db = await getDb();
  if (!db) return false;
  
  try {
    await db
      .delete(tutorTimeBlocks)
      .where(eq(tutorTimeBlocks.id, id));
    return true;
  } catch (error) {
    console.error("[Database] Failed to delete tutor time block:", error);
    return false;
  }
}

/**
 * Check if a tutor is available at a specific time
 */
export async function isTutorAvailable(tutorId: number, startTime: number, endTime: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  
  // Check if there are any time blocks that overlap with the requested time
  const blocks = await db
    .select()
    .from(tutorTimeBlocks)
    .where(
      and(
        eq(tutorTimeBlocks.tutorId, tutorId),
        // Check for overlap: block.start < requested.end AND block.end > requested.start
        lt(tutorTimeBlocks.startTime, endTime),
        gt(tutorTimeBlocks.endTime, startTime)
      )
    )
    .limit(1);
  
  // If there are overlapping blocks, tutor is not available
  if (blocks.length > 0) {
    return false;
  }
  
  // Check if the requested time falls within tutor's regular availability
  const requestedDate = new Date(startTime);
  const dayOfWeek = requestedDate.getDay();
  const requestedStartTime = `${requestedDate.getHours().toString().padStart(2, '0')}:${requestedDate.getMinutes().toString().padStart(2, '0')}`;
  const requestedEndDate = new Date(endTime);
  const requestedEndTime = `${requestedEndDate.getHours().toString().padStart(2, '0')}:${requestedEndDate.getMinutes().toString().padStart(2, '0')}`;
  
  const availabilitySlots = await db
    .select()
    .from(tutorAvailability)
    .where(
      and(
        eq(tutorAvailability.tutorId, tutorId),
        eq(tutorAvailability.dayOfWeek, dayOfWeek),
        eq(tutorAvailability.isActive, true),
        lte(tutorAvailability.startTime, requestedStartTime),
        gte(tutorAvailability.endTime, requestedEndTime)
      )
    )
    .limit(1);
  
  // Tutor is available if there's at least one matching availability slot
  return availabilitySlots.length > 0;
}


// ============ Session Notes ============

/**
 * Create a new session note
 */
export async function createSessionNote(note: InsertSessionNote) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.insert(sessionNotes).values(note);
    const insertedId = result[0].insertId;
    
    const inserted = await db
      .select()
      .from(sessionNotes)
      .where(eq(sessionNotes.id, insertedId))
      .limit(1);
    
    return inserted[0] || null;
  } catch (error) {
    console.error("[Database] Error creating session note:", error);
    return null;
  }
}

/**
 * Get session note by ID
 */
export async function getSessionNoteById(id: number) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db
      .select()
      .from(sessionNotes)
      .where(eq(sessionNotes.id, id))
      .limit(1);
    
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Error getting session note:", error);
    return null;
  }
}

/**
 * Get session note by session ID
 */
export async function getSessionNoteBySessionId(sessionId: number) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db
      .select()
      .from(sessionNotes)
      .where(eq(sessionNotes.sessionId, sessionId))
      .limit(1);
    
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Error getting session note by session ID:", error);
    return null;
  }
}

/**
 * Get all session notes for a tutor
 */
export async function getSessionNotesByTutorId(tutorId: number) {
  const db = await getDb();
  if (!db) return [];

  try {
    const parentUsers = alias(users, "parentUser");
    return await db
      .select({
        id: sessionNotes.id,
        sessionId: sessionNotes.sessionId,
        tutorId: sessionNotes.tutorId,
        tutorName: users.name,
        progressSummary: sessionNotes.progressSummary,
        homework: sessionNotes.homework,
        challenges: sessionNotes.challenges,
        nextSteps: sessionNotes.nextSteps,
        createdAt: sessionNotes.createdAt,
        scheduledAt: sessions.scheduledAt,
        courseTitle: courses.title,
        courseSubject: courses.subject,
        studentFirstName: subscriptions.studentFirstName,
        studentLastName: subscriptions.studentLastName,
        parentName: parentUsers.name,
      })
      .from(sessionNotes)
      .innerJoin(sessions, eq(sessionNotes.sessionId, sessions.id))
      .innerJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
      .leftJoin(courses, eq(subscriptions.courseId, courses.id))
      .leftJoin(users, eq(sessionNotes.tutorId, users.id))
      .leftJoin(parentUsers, eq(sessions.parentId, parentUsers.id))
      .where(eq(sessionNotes.tutorId, tutorId))
      .orderBy(desc(sessionNotes.createdAt));
  } catch (error) {
    console.error("[Database] Error getting tutor session notes:", error);
    return [];
  }
}

/**
 * Get all session notes for a parent
 */
export async function getSessionNotesByParentId(parentId: number) {
  const db = await getDb();
  if (!db) return [];

  try {
    const result = await db
      .select()
      .from(sessionNotes)
      .where(eq(sessionNotes.parentId, parentId))
      .orderBy(desc(sessionNotes.createdAt));
    
    return result;
  } catch (error) {
    console.error("[Database] Error getting parent session notes:", error);
    return [];
  }
}

/**
 * Update a session note
 */
export async function updateSessionNote(id: number, updates: Partial<InsertSessionNote>) {
  const db = await getDb();
  if (!db) return null;

  try {
    await db
      .update(sessionNotes)
      .set(updates)
      .where(eq(sessionNotes.id, id));
    
    return await getSessionNoteById(id);
  } catch (error) {
    console.error("[Database] Error updating session note:", error);
    return null;
  }
}

/**
 * Delete a session note
 */
export async function deleteSessionNote(id: number) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db
      .delete(sessionNotes)
      .where(eq(sessionNotes.id, id));
    
    return true;
  } catch (error) {
    console.error("[Database] Error deleting session note:", error);
    return false;
  }
}

/**
 * Mark session note as parent notified
 */
export async function markSessionNoteAsNotified(id: number) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db
      .update(sessionNotes)
      .set({ parentNotified: true })
      .where(eq(sessionNotes.id, id));
    
    return true;
  } catch (error) {
    console.error("[Database] Error marking session note as notified:", error);
    return false;
  }
}


// ============ Session Note Attachments ============

/**
 * Create a new session note attachment
 */
export async function createSessionNoteAttachment(attachment: InsertSessionNoteAttachment) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.insert(sessionNoteAttachments).values(attachment);
    const insertedId = result[0].insertId;
    
    const inserted = await db
      .select()
      .from(sessionNoteAttachments)
      .where(eq(sessionNoteAttachments.id, insertedId))
      .limit(1);
    
    return inserted[0] || null;
  } catch (error) {
    console.error("[Database] Error creating session note attachment:", error);
    return null;
  }
}

/**
 * Get all attachments for a session note
 */
export async function getSessionNoteAttachments(sessionNoteId: number) {
  const db = await getDb();
  if (!db) return [];

  try {
    const result = await db
      .select()
      .from(sessionNoteAttachments)
      .where(eq(sessionNoteAttachments.sessionNoteId, sessionNoteId))
      .orderBy(asc(sessionNoteAttachments.createdAt));
    
    return result;
  } catch (error) {
    console.error("[Database] Error getting session note attachments:", error);
    return [];
  }
}

/**
 * Get attachment by ID
 */
export async function getSessionNoteAttachmentById(id: number) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db
      .select()
      .from(sessionNoteAttachments)
      .where(eq(sessionNoteAttachments.id, id))
      .limit(1);
    
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Error getting session note attachment:", error);
    return null;
  }
}

/**
 * Delete a session note attachment
 */
export async function deleteSessionNoteAttachment(id: number) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db
      .delete(sessionNoteAttachments)
      .where(eq(sessionNoteAttachments.id, id));
    
    return true;
  } catch (error) {
    console.error("[Database] Error deleting session note attachment:", error);
    return false;
  }
}

// ============ Tutor Reviews Management ============

export async function createTutorReview(review: InsertTutorReview) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.insert(tutorReviews).values(review) as any;
    const reviewId = Number(result[0].insertId);

    // Update tutor profile rating and review count
    await updateTutorRatingStats(review.tutorId);

    return reviewId;
  } catch (error) {
    console.error("[Database] Failed to create tutor review:", error);
    return null;
  }
}

export async function getTutorReviews(tutorId: number) {
  const db = await getDb();
  if (!db) return [];

  return await db
    .select({
      id: tutorReviews.id,
      rating: tutorReviews.rating,
      review: tutorReviews.review,
      createdAt: tutorReviews.createdAt,
      parentName: users.name,
    })
    .from(tutorReviews)
    .innerJoin(users, eq(tutorReviews.parentId, users.id))
    .where(eq(tutorReviews.tutorId, tutorId))
    .orderBy(desc(tutorReviews.createdAt));
}

export async function getTutorAverageRating(tutorId: number): Promise<number> {
  const db = await getDb();
  if (!db) return 0;

  const result = await db
    .select({
      avgRating: sql<number>`AVG(${tutorReviews.rating})`,
    })
    .from(tutorReviews)
    .where(eq(tutorReviews.tutorId, tutorId));

  return result[0]?.avgRating ? Number(result[0].avgRating.toFixed(2)) : 0;
}

export async function updateTutorRatingStats(tutorId: number) {
  const db = await getDb();
  if (!db) return false;

  try {
    const reviews = await db
      .select()
      .from(tutorReviews)
      .where(eq(tutorReviews.tutorId, tutorId));

    const totalReviews = reviews.length;
    const avgRating = totalReviews > 0
      ? reviews.reduce((sum, r) => sum + r.rating, 0) / totalReviews
      : 0;

    await db
      .update(tutorProfiles)
      .set({
        rating: avgRating.toFixed(2),
        totalReviews,
      })
      .where(eq(tutorProfiles.userId, tutorId));

    return true;
  } catch (error) {
    console.error("[Database] Failed to update tutor rating stats:", error);
    return false;
  }
}

// ============ Tutor Filtering & Search ============

export interface TutorFilterOptions {
  subjects?: string[];
  gradeLevels?: string[];
  minRate?: number;
  maxRate?: number;
  minRating?: number;
  dayOfWeek?: number;
  startTime?: string;
  endTime?: string;
}

export async function searchTutors(filters: TutorFilterOptions) {
  const db = await getDb();
  if (!db) return [];

  try {
    // Start with base query for active tutors
    let query = db
      .select({
        id: tutorProfiles.id,
        userId: tutorProfiles.userId,
        bio: tutorProfiles.bio,
        qualifications: tutorProfiles.qualifications,
        subjects: tutorProfiles.subjects,
        gradeLevels: tutorProfiles.gradeLevels,
        hourlyRate: tutorProfiles.hourlyRate,
        yearsOfExperience: tutorProfiles.yearsOfExperience,
        profileImageUrl: tutorProfiles.profileImageUrl,
        rating: tutorProfiles.rating,
        totalReviews: tutorProfiles.totalReviews,
        userName: users.name,
        userEmail: users.email,
      })
      .from(tutorProfiles)
      .innerJoin(users, eq(tutorProfiles.userId, users.id))
      .where(
        and(
          eq(tutorProfiles.isActive, true),
          eq(tutorProfiles.approvalStatus, 'approved')
        )
      );

    let results = await query;

    // Apply subject filter (subjects are stored as JSON array in text field)
    if (filters.subjects && filters.subjects.length > 0) {
      results = results.filter(tutor => {
        if (!tutor.subjects) return false;
        try {
          const tutorSubjects = JSON.parse(tutor.subjects as string);
          return filters.subjects!.some(subject =>
            tutorSubjects.includes(subject)
          );
        } catch {
          return false;
        }
      });
    }

    // Apply grade level filter (gradeLevels are stored as JSON array in text field)
    if (filters.gradeLevels && filters.gradeLevels.length > 0) {
      results = results.filter(tutor => {
        if (!tutor.gradeLevels) return false;
        try {
          const tutorGradeLevels = JSON.parse(tutor.gradeLevels as string);
          return filters.gradeLevels!.some(gradeLevel =>
            tutorGradeLevels.includes(gradeLevel)
          );
        } catch {
          return false;
        }
      });
    }

    // Apply hourly rate filter
    if (filters.minRate !== undefined) {
      results = results.filter(tutor => {
        const rate = tutor.hourlyRate ? parseFloat(tutor.hourlyRate as string) : 0;
        return rate >= filters.minRate!;
      });
    }

    if (filters.maxRate !== undefined) {
      results = results.filter(tutor => {
        const rate = tutor.hourlyRate ? parseFloat(tutor.hourlyRate as string) : 0;
        return rate <= filters.maxRate!;
      });
    }

    // Apply rating filter
    if (filters.minRating) {
      results = results.filter(tutor => {
        const rating = tutor.rating ? parseFloat(tutor.rating as string) : 0;
        return rating >= filters.minRating!;
      });
    }

    // Apply availability filter
    if (filters.dayOfWeek !== undefined && filters.startTime && filters.endTime) {
      const availableTutorIds = await getTutorsAvailableAt(
        filters.dayOfWeek,
        filters.startTime,
        filters.endTime
      );

      results = results.filter(tutor =>
        availableTutorIds.includes(tutor.userId)
      );
    }

    return results;
  } catch (error) {
    console.error("[Database] Failed to search tutors:", error);
    return [];
  }
}

async function getTutorsAvailableAt(
  dayOfWeek: number,
  startTime: string,
  endTime: string
): Promise<number[]> {
  const db = await getDb();
  if (!db) return [];

  try {
    const availableSlots = await db
      .select({ tutorId: tutorAvailability.tutorId })
      .from(tutorAvailability)
      .where(
        and(
          eq(tutorAvailability.dayOfWeek, dayOfWeek),
          lte(tutorAvailability.startTime, startTime),
          gte(tutorAvailability.endTime, endTime)
        )
      );

    return availableSlots.map(slot => slot.tutorId);
  } catch (error) {
    console.error("[Database] Failed to get available tutors:", error);
    return [];
  }
}


// ============ Tutor Recommendations ============

// Get similar tutors based on subject overlap and ratings
export async function getSimilarTutors(tutorId: number, limit: number = 2) {
  const db = await getDb();
  if (!db) return [];

  try {
    const tutor = await db
      .select()
      .from(tutorProfiles)
      .where(eq(tutorProfiles.userId, tutorId))
      .limit(1);

    if (tutor.length === 0) return [];

    const currentTutor = tutor[0];
    const currentSubjects = currentTutor.subjects ? JSON.parse(currentTutor.subjects) : [];

    // Get all other active tutors with video introductions
    const allTutors = await db
      .select({
        id: tutorProfiles.id,
        userId: tutorProfiles.userId,
        userName: users.name,
        bio: tutorProfiles.bio,
        subjects: tutorProfiles.subjects,
        gradeLevels: tutorProfiles.gradeLevels,
        hourlyRate: tutorProfiles.hourlyRate,
        rating: tutorProfiles.rating,
        totalReviews: tutorProfiles.totalReviews,
        introVideoUrl: tutorProfiles.introVideoUrl,
      })
      .from(tutorProfiles)
      .innerJoin(users, eq(tutorProfiles.userId, users.id))
      .where(and(
        eq(tutorProfiles.isActive, true),
        sql`${tutorProfiles.userId} != ${tutorId}`
      ));

    // Calculate similarity score for each tutor
    const tutorsWithScore = allTutors.map(t => {
      const tutorSubjects = t.subjects ? JSON.parse(t.subjects) : [];
      const subjectOverlap = currentSubjects.filter((s: string) => tutorSubjects.includes(s)).length;
      const rating = t.rating ? parseFloat(t.rating) : 0;
      
      // Score: subject overlap is weighted higher, then rating
      // Boost score if tutor has video
      const videoBoost = t.introVideoUrl ? 2 : 0;
      const score = (subjectOverlap * 10) + rating + videoBoost;
      
      return { ...t, score, subjectOverlap };
    });

    // Sort by score descending and return top N
    return tutorsWithScore
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  } catch (error) {
    console.error("[Database] Failed to get similar tutors:", error);
    return [];
  }
}


// ============ Parent Dashboard ============

// Get parent's upcoming sessions
export async function getParentUpcomingSessions(parentId: number) {
  const db = await getDb();
  if (!db) return [];

  try {
    const now = Date.now();
    const sessionCourses = alias(courses, "sessionCourse");

    return await db
      .select({
        id: sessions.id,
        tutorId: sessions.tutorId,
        tutorName: users.name,
        parentId: sessions.parentId,
        scheduledAt: sessions.scheduledAt,
        duration: sessions.duration,
        status: sessions.status,
        courseTitle: sql<string | null>`COALESCE(${courses.title}, ${sessionCourses.title})`.as('courseTitle'),
        courseSubject: sql<string | null>`COALESCE(${courses.subject}, ${sessionCourses.subject})`.as('courseSubject'),
        studentFirstName: sql<string | null>`COALESCE(${sessions.studentFirstName}, ${subscriptions.studentFirstName})`.as('studentFirstName'),
        studentLastName: sql<string | null>`COALESCE(${sessions.studentLastName}, ${subscriptions.studentLastName})`.as('studentLastName'),
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.tutorId, users.id))
      .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
      .leftJoin(courses, eq(subscriptions.courseId, courses.id))
      .leftJoin(sessionCourses, eq(sessions.courseId, sessionCourses.id))
      .where(and(
        eq(sessions.parentId, parentId),
        gte(sessions.scheduledAt, now)
      ))
      .orderBy(asc(sessions.scheduledAt));
  } catch (error) {
    console.error("[Database] Failed to get parent upcoming sessions:", error);
    return [];
  }
}

// Get parent's past sessions
export async function getParentPastSessions(parentId: number, limit: number = 10) {
  const db = await getDb();
  if (!db) return [];

  try {
    const now = Date.now();
    const sessionCourses = alias(courses, "sessionCourse");

    return await db
      .select({
        id: sessions.id,
        tutorId: sessions.tutorId,
        tutorName: users.name,
        parentId: sessions.parentId,
        scheduledAt: sessions.scheduledAt,
        duration: sessions.duration,
        status: sessions.status,
        courseTitle: sql<string | null>`COALESCE(${courses.title}, ${sessionCourses.title})`.as('courseTitle'),
        courseSubject: sql<string | null>`COALESCE(${courses.subject}, ${sessionCourses.subject})`.as('courseSubject'),
        studentFirstName: sql<string | null>`COALESCE(${sessions.studentFirstName}, ${subscriptions.studentFirstName})`.as('studentFirstName'),
        studentLastName: sql<string | null>`COALESCE(${sessions.studentLastName}, ${subscriptions.studentLastName})`.as('studentLastName'),
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.tutorId, users.id))
      .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
      .leftJoin(courses, eq(subscriptions.courseId, courses.id))
      .leftJoin(sessionCourses, eq(sessions.courseId, sessionCourses.id))
      .where(and(
        eq(sessions.parentId, parentId),
        lt(sessions.scheduledAt, now)
      ))
      .orderBy(desc(sessions.scheduledAt))
      .limit(limit);
  } catch (error) {
    console.error("[Database] Failed to get parent past sessions:", error);
    return [];
  }
}

// Get parent's session notes
export async function getParentSessionNotes(parentId: number, limit: number = 10) {
  const db = await getDb();
  if (!db) return [];

  try {
    return await db
      .select({
        id: sessionNotes.id,
        sessionId: sessionNotes.sessionId,
        subscriptionId: sessions.subscriptionId,
        tutorId: sessionNotes.tutorId,
        tutorName: users.name,
        progressSummary: sessionNotes.progressSummary,
        homework: sessionNotes.homework,
        challenges: sessionNotes.challenges,
        nextSteps: sessionNotes.nextSteps,
        createdAt: sessionNotes.createdAt,
        scheduledAt: sessions.scheduledAt,
        studentFirstName: sql<string | null>`COALESCE(${sessions.studentFirstName}, ${subscriptions.studentFirstName})`,
        studentLastName: sql<string | null>`COALESCE(${sessions.studentLastName}, ${subscriptions.studentLastName})`,
        courseSubject: courses.subject,
        courseTitle: courses.title,
      })
      .from(sessionNotes)
      .innerJoin(sessions, eq(sessionNotes.sessionId, sessions.id))
      .leftJoin(users, eq(sessionNotes.tutorId, users.id))
      .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
      .leftJoin(courses, eq(subscriptions.courseId, courses.id))
      .where(eq(sessions.parentId, parentId))
      .orderBy(desc(sessions.scheduledAt))
      .limit(limit);
  } catch (error) {
    console.error("[Database] Failed to get parent session notes:", error);
    return [];
  }
}

// Get parent's payment history
export async function getParentPayments(parentId: number) {
  const db = await getDb();
  if (!db) return [];

  try {
    const sessionSubscriptions = alias(subscriptions, "sessionSubscriptions");
    const paymentSubscriptions = alias(subscriptions, "paymentSubscriptions");
    const sessionCourses = alias(courses, "sessionCourses");
    const paymentCourses = alias(courses, "paymentCourses");

    return await db
      .select({
        id: payments.id,
        amount: payments.amount,
        currency: payments.currency,
        status: payments.status,
        stripePaymentIntentId: payments.stripePaymentIntentId,
        stripeInvoiceId: payments.stripeInvoiceId,
        createdAt: payments.createdAt,
        sessionId: payments.sessionId,
        tutorName: users.name,
        scheduledAt: sessions.scheduledAt,
        courseTitle: sql<string | null>`COALESCE(${paymentCourses.title}, ${sessionCourses.title})`,
        studentFirstName: sql<string | null>`COALESCE(${paymentSubscriptions.studentFirstName}, ${sessionSubscriptions.studentFirstName})`,
        studentLastName: sql<string | null>`COALESCE(${paymentSubscriptions.studentLastName}, ${sessionSubscriptions.studentLastName})`,
        paymentMethodType: sql<"card" | "ach">`'card'`,
        paymentMethodLast4: sql<string | null>`NULL`,
      })
      .from(payments)
      .leftJoin(sessions, eq(payments.sessionId, sessions.id))
      .leftJoin(paymentSubscriptions, eq(payments.subscriptionId, paymentSubscriptions.id))
      .leftJoin(paymentCourses, eq(paymentSubscriptions.courseId, paymentCourses.id))
      .leftJoin(sessionSubscriptions, eq(sessions.subscriptionId, sessionSubscriptions.id))
      .leftJoin(sessionCourses, eq(sessionSubscriptions.courseId, sessionCourses.id))
      .leftJoin(users, eq(sessions.tutorId, users.id))
      .where(eq(payments.parentId, parentId))
      .orderBy(desc(payments.createdAt));
  } catch (error) {
    console.error("[Database] Failed to get parent payments:", error);
    return [];
  }
}

// Get parent dashboard statistics
export async function getParentDashboardStats(parentId: number) {
  const db = await getDb();
  if (!db) return null;

  try {
    // Get total sessions
    const totalSessionsResult = await db
      .select({ count: sql<number>`count(*)` })
      .from(sessions)
      .where(eq(sessions.parentId, parentId));
    
    const totalSessions = totalSessionsResult[0]?.count || 0;

    // Get total spending
    const totalSpendingResult = await db
      .select({ total: sql<string>`sum(${payments.amount})` })
      .from(payments)
      .where(and(
        eq(payments.parentId, parentId),
        sql`${payments.status} = 'succeeded'`
      ));
    
    const totalSpending = totalSpendingResult[0]?.total || '0';

    // Get active tutors count (tutors with sessions)
    const activeTutorsResult = await db
      .select({ count: sql<number>`count(distinct ${sessions.tutorId})` })
      .from(sessions)
      .where(eq(sessions.parentId, parentId));
    
    const activeTutors = activeTutorsResult[0]?.count || 0;

    // Get upcoming sessions count
    const now = Date.now();
    const upcomingSessionsResult = await db
      .select({ count: sql<number>`count(*)` })
      .from(sessions)
      .where(and(
        eq(sessions.parentId, parentId),
        gte(sessions.scheduledAt, now)
      ));
    
    const upcomingSessions = upcomingSessionsResult[0]?.count || 0;

    return {
      totalSessions,
      totalSpending: parseFloat(totalSpending),
      activeTutors,
      upcomingSessions,
    };
  } catch (error) {
    console.error("[Database] Failed to get parent dashboard stats:", error);
    return null;
  }
}

// ============ Notification Management ============

export async function getNotificationPreferences(userId: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(notificationPreferences)
    .where(eq(notificationPreferences.userId, userId))
    .limit(1);
  
  return result.length > 0 ? result[0] : null;
}

export async function upsertNotificationPreferences(userId: number, prefs: Partial<InsertNotificationPreference>) {
  const db = await getDb();
  if (!db) return false;

  try {
    const existing = await getNotificationPreferences(userId);
    
    if (existing) {
      await db
        .update(notificationPreferences)
        .set(prefs)
        .where(eq(notificationPreferences.userId, userId));
    } else {
      await db.insert(notificationPreferences).values({
        userId,
        ...prefs,
      } as InsertNotificationPreference);
    }
    
    return true;
  } catch (error) {
    console.error("[Database] Failed to upsert notification preferences:", error);
    return false;
  }
}

export async function createNotificationLog(log: InsertNotificationLog) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.insert(notificationLogs).values(log) as any;
    return Number(result.insertId);
  } catch (error) {
    console.error("[Database] Failed to create notification log:", error);
    return null;
  }
}

export async function createTrialReminder(data: { userId: number; reminderNumber: number; status: string }) {
  const db = await getDb();
  if (!db) return null;

  try {
    const { trialReminders } = await import("../drizzle/schema");
    const result = await db.insert(trialReminders).values(data) as any;
    return Number(result.insertId);
  } catch (error) {
    console.error("[Database] Failed to create trial reminder:", error);
    return null;
  }
}

export async function getSatStudentDetails(userId: number) {
  const db = await getDb();
  if (!db) return null;

  const { satStudentDetails } = await import("../drizzle/schema");
  const { eq } = await import("drizzle-orm");
  const result = await db.select().from(satStudentDetails).where(eq(satStudentDetails.userId, userId)).limit(1);
  return result.length > 0 ? result[0] : null;
}

export async function upsertSatStudentDetails(userId: number, data: {
  interestType?: string | null;
  targetScoreRange?: string | null;
  plannedTestMonth?: string | null;
  courseType?: string | null;
  courseStartDate?: Date | null;
  courseCompletionDate?: Date | null;
  satTestDate?: Date | null;
  satTestDate2?: Date | null;
  satTestDate3?: Date | null;
  parentNotes1?: string | null;
  tutorNotes1?: string | null;
  parentNotes2?: string | null;
  tutorNotes2?: string | null;
  parentNotes3?: string | null;
  tutorNotes3?: string | null;
}) {
  const db = await getDb();
  if (!db) return null;

  const { satStudentDetails } = await import("../drizzle/schema");
  const { eq } = await import("drizzle-orm");

  try {
    const existing = await db.select().from(satStudentDetails).where(eq(satStudentDetails.userId, userId)).limit(1);
    if (existing.length > 0) {
      await db.update(satStudentDetails).set(data).where(eq(satStudentDetails.userId, userId));
    } else {
      await db.insert(satStudentDetails).values({ userId, ...data });
    }
    return true;
  } catch (error) {
    console.error("[Database] Failed to upsert SAT student details:", error);
    return false;
  }
}

// Partial save used by the tutor's trial intake pop-up.
// Only the fields that are actually provided are written, so nothing the admin
// (or signup) already entered is wiped. Also marks the intake as saved.
export async function saveTrialIntakeDetails(userId: number, data: {
  tutorAssessment?: string | null;
  courseStartDate?: Date | null;
  courseCompletionDate?: Date | null;
  satTestDate?: Date | null;
  satTestDate2?: Date | null;
  satTestDate3?: Date | null;
  parentNotes1?: string | null;
  tutorNotes1?: string | null;
  parentNotes2?: string | null;
  tutorNotes2?: string | null;
  parentNotes3?: string | null;
  tutorNotes3?: string | null;
}) {
  const db = await getDb();
  if (!db) return false;

  const { satStudentDetails } = await import("../drizzle/schema");
  const { eq } = await import("drizzle-orm");

  // Keep only the fields that were provided (undefined = leave as is)
  const changes: Record<string, any> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined) changes[key] = value;
  }
  changes.trialIntakeSavedAt = new Date();

  try {
    const existing = await db.select().from(satStudentDetails).where(eq(satStudentDetails.userId, userId)).limit(1);
    if (existing.length > 0) {
      await db.update(satStudentDetails).set(changes).where(eq(satStudentDetails.userId, userId));
    } else {
      await db.insert(satStudentDetails).values({ userId, ...changes });
    }
    return true;
  } catch (error) {
    console.error("[Database] Failed to save trial intake details:", error);
    return false;
  }
}
export async function getNoAccountTrialIntakes(acuityIds: string[]) {
  const result = new Map<string, any>();
  const db = await getDb();
  if (!db || acuityIds.length === 0) return result;
  const { satTrialIntake } = await import("../drizzle/schema");
  const { inArray } = await import("drizzle-orm");
  try {
    const rows = await db.select().from(satTrialIntake).where(inArray(satTrialIntake.acuityId, acuityIds));
    for (const r of rows) result.set(r.acuityId, r);
  } catch (error) {
    console.error("[Database] Failed to load no-account trial intakes:", error);
  }
  return result;
}

export async function saveNoAccountTrialIntake(data: {
  acuityId: string;
  tutorId: number;
  parentEmail: string | null;
  studentFirstName: string | null;
  studentLastName: string | null;
  details: string;
}) {
  const db = await getDb();
  if (!db) return false;
  const { satTrialIntake } = await import("../drizzle/schema");
  const { eq } = await import("drizzle-orm");
  const values = {
    tutorId: data.tutorId,
    parentEmail: data.parentEmail,
    studentFirstName: data.studentFirstName,
    studentLastName: data.studentLastName,
    details: data.details,
    savedAt: new Date(),
  };
  try {
    const existing = await db.select().from(satTrialIntake).where(eq(satTrialIntake.acuityId, data.acuityId)).limit(1);
    if (existing.length > 0) {
      await db.update(satTrialIntake).set(values).where(eq(satTrialIntake.acuityId, data.acuityId));
    } else {
      await db.insert(satTrialIntake).values({ acuityId: data.acuityId, ...values });
    }
    return true;
  } catch (error) {
    console.error("[Database] Failed to save no-account trial intake:", error);
    return false;
  }
}

export async function getAllTrialReminders() {
  const db = await getDb();
  if (!db) return [];

  const { trialReminders } = await import("../drizzle/schema");
  return await db.select().from(trialReminders);
}

export async function getAllSessionsMinimal() {
  const db = await getDb();
  if (!db) return [];

  const sessionCourses = alias(courses, "session_courses_minimal");
  const result = await db
    .select({
      parentId: sessions.parentId,
      scheduledAt: sessions.scheduledAt,
      course: courses,
      sessionCourse: sessionCourses,
    })
    .from(sessions)
    .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
    .leftJoin(courses, eq(subscriptions.courseId, courses.id))
    .leftJoin(sessionCourses, eq(sessions.courseId, sessionCourses.id));

  return result.map(row => ({
    parentId: row.parentId,
    scheduledAt: row.scheduledAt,
    courseSubject: row.course?.subject || row.sessionCourse?.subject || null,
    courseTitle: row.course?.title || row.sessionCourse?.title || null,
  }));
}

export async function getTrialReminders(userId: number) {
  const db = await getDb();
  if (!db) return [];

  const { trialReminders } = await import("../drizzle/schema");
  const { eq } = await import("drizzle-orm");
  return await db.select().from(trialReminders).where(eq(trialReminders.userId, userId));
}

export async function getNotificationLogs(userId: number, limit: number = 50) {
  const db = await getDb();
  if (!db) return [];

  return await db
    .select()
    .from(notificationLogs)
    .where(eq(notificationLogs.userId, userId))
    .orderBy(desc(notificationLogs.sentAt))
    .limit(limit);
}

export async function createInAppNotification(notification: InsertInAppNotification) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.insert(inAppNotifications).values(notification) as any;
    return Number(result.insertId);
  } catch (error) {
    console.error("[Database] Failed to create in-app notification:", error);
    return null;
  }
}

export async function getInAppNotifications(userId: number, includeRead: boolean = false) {
  const db = await getDb();
  if (!db) return [];

  let conditions = [eq(inAppNotifications.userId, userId)];
  
  if (!includeRead) {
    conditions.push(eq(inAppNotifications.isRead, false));
  }

  const normalizedCreatedAt = sql<Date>`CASE
    WHEN ${inAppNotifications.createdAt} > NOW()
      THEN TIMESTAMPADD(SECOND, TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), NOW()), ${inAppNotifications.createdAt})
    ELSE ${inAppNotifications.createdAt}
  END`;

  return await db
    .select({
      id: inAppNotifications.id,
      userId: inAppNotifications.userId,
      title: inAppNotifications.title,
      message: inAppNotifications.message,
      type: inAppNotifications.type,
      relatedId: inAppNotifications.relatedId,
      isRead: inAppNotifications.isRead,
      createdAt: normalizedCreatedAt,
      createdAtMs: sql<number>`unix_timestamp(${normalizedCreatedAt}) * 1000`,
      readAt: inAppNotifications.readAt,
    })
    .from(inAppNotifications)
    .where(and(...conditions))
    .orderBy(desc(inAppNotifications.createdAt))
    .limit(50);
}

export async function markNotificationAsRead(notificationId: number) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db
      .update(inAppNotifications)
      .set({ isRead: true, readAt: new Date() })
      .where(eq(inAppNotifications.id, notificationId));
    return true;
  } catch (error) {
    console.error("[Database] Failed to mark notification as read:", error);
    return false;
  }
}

export async function markAllNotificationsAsRead(userId: number) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db
      .update(inAppNotifications)
      .set({ isRead: true, readAt: new Date() })
      .where(and(
        eq(inAppNotifications.userId, userId),
        eq(inAppNotifications.isRead, false)
      ));
    return true;
  } catch (error) {
    console.error("[Database] Failed to mark all notifications as read:", error);
    return false;
  }
}

export async function deleteAllNotifications(userId: number) {
  const db = await getDb();
  if (!db) return false;

  try {
    await db
      .delete(inAppNotifications)
      .where(eq(inAppNotifications.userId, userId));
    return true;
  } catch (error) {
    console.error("[Database] Failed to delete notifications:", error);
    return false;
  }
}

export async function getUnreadNotificationCount(userId: number) {
  const db = await getDb();
  if (!db) return 0;

  const result = await db
    .select({ count: sql<number>`count(*)` })
    .from(inAppNotifications)
    .where(and(
      eq(inAppNotifications.userId, userId),
      eq(inAppNotifications.isRead, false)
    ));

  return result[0]?.count || 0;
}

export async function getUpcomingSessionsForNotifications(timingMinutes: number) {
  const db = await getDb();
  if (!db) return [];

  const now = Date.now();
  const targetTime = now + (timingMinutes * 60 * 1000);
  const windowStart = targetTime - (5 * 60 * 1000); // 5 minute window
  const windowEnd = targetTime + (5 * 60 * 1000);

  return await db
    .select({
      session: sessions,
      parent: users,
      tutor: { id: users.id, name: users.name, email: users.email },
      course: courses,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.parentId, users.id))
    .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
    .leftJoin(courses, eq(subscriptions.courseId, courses.id))
    .where(and(
      eq(sessions.status, "scheduled"),
      gte(sessions.scheduledAt, windowStart),
      lte(sessions.scheduledAt, windowEnd)
    ));
}


// ============ Additional Course Management Functions ============

export async function deleteCourse(courseId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(courses).where(eq(courses.id, courseId));
  return true;
}

export async function getAllCoursesWithTutors(filters?: {
  search?: string;
  subject?: string;
  isActive?: boolean;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const allCourses = await db.select().from(courses);
  let filteredCourses = allCourses;

  if (filters?.search) {
    const searchLower = filters.search.toLowerCase();
    filteredCourses = filteredCourses.filter(
      (c: any) =>
        c.title.toLowerCase().includes(searchLower) ||
        c.description?.toLowerCase().includes(searchLower)
    );
  }

  if (filters?.subject) {
    filteredCourses = filteredCourses.filter((c: any) => c.subject === filters.subject);
  }

  if (filters?.isActive !== undefined) {
    filteredCourses = filteredCourses.filter((c: any) => c.isActive === filters.isActive);
  }

  // Get assigned tutors for each course
  const coursesWithTutors = await Promise.all(
    filteredCourses.map(async (course: any) => {
      const assignments = await db
        .select({
          tutorId: courseTutors.tutorId,
          tutorName: users.name,
          tutorEmail: users.email,
          isPrimary: courseTutors.isPrimary,
        })
        .from(courseTutors)
        .leftJoin(users, eq(courseTutors.tutorId, users.id))
        .where(eq(courseTutors.courseId, course.id));

      return {
        ...course,
        assignedTutors: assignments,
      };
    })
  );

  return coursesWithTutors;
}

export async function getCourseAssignments(courseId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const assignments = await db
    .select({
      tutorId: courseTutors.tutorId,
      tutorName: users.name,
      tutorEmail: users.email,
      isPrimary: courseTutors.isPrimary,
      createdAt: courseTutors.createdAt,
    })
    .from(courseTutors)
    .leftJoin(users, eq(courseTutors.tutorId, users.id))
    .where(eq(courseTutors.courseId, courseId));

  return assignments;
}

export async function getAllTutorsForAssignment() {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const tutors = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
    })
    .from(users)
    .where(eq(users.role, "tutor"));

  return tutors;
}

// Tutor Registration & Approval Functions
export async function getPendingTutors() {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const pendingTutors = await db
    .select({
      id: tutorProfiles.id,
      userId: tutorProfiles.userId,
      name: users.name,
      email: users.email,
      bio: tutorProfiles.bio,
      qualifications: tutorProfiles.qualifications,
      yearsOfExperience: tutorProfiles.yearsOfExperience,
      hourlyRate: tutorProfiles.hourlyRate,
      subjects: tutorProfiles.subjects,
      gradeLevels: tutorProfiles.gradeLevels,
      createdAt: tutorProfiles.createdAt,
    })
    .from(tutorProfiles)
    .leftJoin(users, eq(tutorProfiles.userId, users.id))
    .where(eq(tutorProfiles.approvalStatus, "pending"));

  return pendingTutors;
}

export async function getApprovedTutors() {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const approvedTutors = await db
    .select({
      id: tutorProfiles.id,
      userId: tutorProfiles.userId,
      name: users.name,
      email: users.email,
      bio: tutorProfiles.bio,
      hourlyRate: tutorProfiles.hourlyRate,
      subjects: tutorProfiles.subjects,
      gradeLevels: tutorProfiles.gradeLevels,
      approvedAt: tutorProfiles.updatedAt,
    })
    .from(tutorProfiles)
    .leftJoin(users, eq(tutorProfiles.userId, users.id))
    .where(eq(tutorProfiles.approvalStatus, "approved"));

  return approvedTutors;
}

export async function approveTutor(profileId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(tutorProfiles)
    .set({
      approvalStatus: "approved",
      updatedAt: new Date(),
    })
    .where(eq(tutorProfiles.id, profileId));

  return { success: true };
}

export async function rejectTutor(profileId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(tutorProfiles)
    .set({
      approvalStatus: "rejected",
      updatedAt: new Date(),
    })
    .where(eq(tutorProfiles.id, profileId));

  return { success: true };
}

// ============ Tutor Dashboard Functions ============

export async function getUpcomingSessionsByTutorId(tutorId: number) {
  const db = await getDb();
  if (!db) return [];

  const now = Date.now();
  // Start of "today" in IST (UTC+5:30), not the exact current instant,
  // so sessions already run today still show up.
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now + IST_OFFSET_MS);
  const startOfTodayIstAsUtc =
    Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - IST_OFFSET_MS;

  const sessionCourses = alias(courses, "sessionCourse");

  try {
    const results = await db
      .select({
        id: sessions.id,
        parentId: sessions.parentId,
        tutorId: sessions.tutorId,
        subscriptionId: sessions.subscriptionId,
        scheduledAt: sessions.scheduledAt,
        duration: sessions.duration,
        status: sessions.status,
        notes: sessions.notes,
        parentName: users.name,
        parentEmail: users.email,
        courseTitle: sql<string | null>`COALESCE(${courses.title}, ${sessionCourses.title})`.as('courseTitle'),
        studentFirstName: sql<string | null>`COALESCE(${sessions.studentFirstName}, ${subscriptions.studentFirstName})`.as('studentFirstName'),
        studentLastName: sql<string | null>`COALESCE(${sessions.studentLastName}, ${subscriptions.studentLastName})`.as('studentLastName'),
      })
      .from(sessions)
      .leftJoin(users, eq(sessions.parentId, users.id))
      .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
      .leftJoin(courses, eq(subscriptions.courseId, courses.id))
      .leftJoin(sessionCourses, eq(sessions.courseId, sessionCourses.id))
      .where(
        and(
          eq(sessions.tutorId, tutorId),
          gte(sessions.scheduledAt, startOfTodayIstAsUtc),
          inArray(sessions.status, ['scheduled', 'completed'])
        )
      )
      .orderBy(asc(sessions.scheduledAt))
      .limit(50);

    return results;
  } catch (error) {
    console.error("[Database] Failed to fetch upcoming sessions:", error);
    return [];
  }
}

export async function getPastSessionsByTutorId(tutorId: number, limit: number = 20, offset: number = 0) {
  const db = await getDb();
  if (!db) return [];

  const now = Date.now(); // Current timestamp in milliseconds
  
  try {
    const results = await db
      .select({
        id: sessions.id,
        parentId: sessions.parentId,
        tutorId: sessions.tutorId,
        subscriptionId: sessions.subscriptionId,
        scheduledAt: sessions.scheduledAt,
        duration: sessions.duration,
        status: sessions.status,
        notes: sessions.notes,
        feedbackFromTutor: sessions.feedbackFromTutor,
        feedbackFromParent: sessions.feedbackFromParent,
        rating: sessions.rating,
        parentName: users.name,
        parentEmail: users.email,
        courseTitle: courses.title,
      })
      .from(sessions)
      .leftJoin(users, eq(sessions.parentId, users.id))
      .leftJoin(subscriptions, eq(sessions.subscriptionId, subscriptions.id))
      .leftJoin(courses, eq(subscriptions.courseId, courses.id))
      .where(
        and(
          eq(sessions.tutorId, tutorId),
          or(
            lt(sessions.scheduledAt, now),
            eq(sessions.status, 'completed'),
            eq(sessions.status, 'cancelled'),
            eq(sessions.status, 'no_show')
          )
        )
      )
      .orderBy(desc(sessions.scheduledAt))
      .limit(limit)
      .offset(offset);

    return results;
  } catch (error) {
    console.error("[Database] Failed to fetch past sessions:", error);
    return [];
  }
}

// ============ Tutor Payout Requests ============

export async function getCompletedEnrollmentsForTutor(tutorId: number) {
  const db = await getDb();
  if (!db) return [];

  try {
    // Find subscriptions where this tutor is assigned, sessions are all completed, and no payout request exists yet
    const existingRequests = db
      .select({ subscriptionId: tutorPayoutRequests.subscriptionId })
      .from(tutorPayoutRequests)
      .where(eq(tutorPayoutRequests.tutorId, tutorId));

    const results = await db
      .select({
        subscriptionId: subscriptions.id,
        parentId: subscriptions.parentId,
        sessionsCompleted: subscriptions.sessionsCompleted,
        studentFirstName: subscriptions.studentFirstName,
        studentLastName: subscriptions.studentLastName,
        courseId: courses.id,
        courseTitle: courses.title,
        courseDuration: courses.duration,
        totalSessions: courses.totalSessions,
        parentName: users.name,
        parentEmail: users.email,
        tutorHourlyRate: tutorProfiles.hourlyRate,
      })
      .from(subscriptions)
      .innerJoin(courses, eq(subscriptions.courseId, courses.id))
      .innerJoin(users, eq(subscriptions.parentId, users.id))
      .leftJoin(tutorProfiles, eq(tutorProfiles.userId, tutorId))
      .where(
        and(
          eq(subscriptions.preferredTutorId, tutorId),
          sql`${subscriptions.sessionsCompleted} >= ${courses.totalSessions}`,
          sql`${subscriptions.id} NOT IN (${existingRequests})`
        )
      );

    return results;
  } catch (error) {
    console.error("[Database] Failed to fetch completed enrollments:", error);
    return [];
  }
}

export async function createTutorPayoutRequest(data: InsertTutorPayoutRequest) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(tutorPayoutRequests).values(data);
  const insertId = Array.isArray(result) ? result[0]?.insertId : (result as any).insertId;
  return insertId as number;
}

export async function getTutorPayoutRequestsByTutorId(tutorId: number) {
  const db = await getDb();
  if (!db) return [];

  const parentUsers = alias(users, "parentUser");

  try {
    const results = await db
      .select({
        id: tutorPayoutRequests.id,
        subscriptionId: tutorPayoutRequests.subscriptionId,
        sessionsCompleted: tutorPayoutRequests.sessionsCompleted,
        ratePerSession: tutorPayoutRequests.ratePerSession,
        totalAmount: tutorPayoutRequests.totalAmount,
        status: tutorPayoutRequests.status,
        adminNotes: tutorPayoutRequests.adminNotes,
        createdAt: tutorPayoutRequests.createdAt,
        courseTitle: courses.title,
        studentFirstName: subscriptions.studentFirstName,
        studentLastName: subscriptions.studentLastName,
        parentName: parentUsers.name,
      })
      .from(tutorPayoutRequests)
      .innerJoin(subscriptions, eq(tutorPayoutRequests.subscriptionId, subscriptions.id))
      .innerJoin(courses, eq(subscriptions.courseId, courses.id))
      .innerJoin(parentUsers, eq(subscriptions.parentId, parentUsers.id))
      .where(eq(tutorPayoutRequests.tutorId, tutorId))
      .orderBy(desc(tutorPayoutRequests.createdAt));

    return results;
  } catch (error) {
    console.error("[Database] Failed to fetch tutor payout requests:", error);
    return [];
  }
}

export async function getAllTutorPayoutRequests() {
  const db = await getDb();
  if (!db) return [];

  const tutorUsers = alias(users, "tutorUser");
  const parentUsers = alias(users, "parentUser");

  try {
    const results = await db
      .select({
        id: tutorPayoutRequests.id,
        tutorId: tutorPayoutRequests.tutorId,
        subscriptionId: tutorPayoutRequests.subscriptionId,
        sessionsCompleted: tutorPayoutRequests.sessionsCompleted,
        ratePerSession: tutorPayoutRequests.ratePerSession,
        totalAmount: tutorPayoutRequests.totalAmount,
        status: tutorPayoutRequests.status,
        adminNotes: tutorPayoutRequests.adminNotes,
        createdAt: tutorPayoutRequests.createdAt,
        tutorName: tutorUsers.name,
        tutorEmail: tutorUsers.email,
        courseTitle: courses.title,
        studentFirstName: subscriptions.studentFirstName,
        studentLastName: subscriptions.studentLastName,
        parentName: parentUsers.name,
      })
      .from(tutorPayoutRequests)
      .innerJoin(tutorUsers, eq(tutorPayoutRequests.tutorId, tutorUsers.id))
      .innerJoin(subscriptions, eq(tutorPayoutRequests.subscriptionId, subscriptions.id))
      .innerJoin(courses, eq(subscriptions.courseId, courses.id))
      .innerJoin(parentUsers, eq(subscriptions.parentId, parentUsers.id))
      .orderBy(desc(tutorPayoutRequests.createdAt));

    return results;
  } catch (error) {
    console.error("[Database] Failed to fetch all payout requests:", error);
    return [];
  }
}

export async function updateTutorPayoutRequestStatus(
  id: number,
  status: "approved" | "rejected",
  adminNotes?: string,
  adjustedAmount?: string
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(tutorPayoutRequests)
    .set({
      status,
      adminNotes: adminNotes ?? null,
      ...(adjustedAmount !== undefined ? { totalAmount: adjustedAmount } : {}),
      updatedAt: new Date(),
    })
    .where(eq(tutorPayoutRequests.id, id));
}

/**
 * Get conversation between parent and coordinator
 */
export async function getConversationByParentAndCoordinator(parentId: number, coordinatorId: number) {
  const db = await getDb();
  if (!db) return null;

  const results = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.parentId, parentId),
        eq(conversations.coordinatorId, coordinatorId),
        eq(conversations.conversationType, 'parent_coordinator')
      )
    )
    .limit(1);

  return results[0] ?? null;
}

/**
 * Get all parent-coordinator conversations for a coordinator
 */
export async function getCoordinatorParentConversations(coordinatorId: number) {
  const db = await getDb();
  if (!db) return [];

  const results = await db
    .select({
      conversationId: conversations.id,
      parentId: conversations.parentId,
      parentName: users.name,
      parentEmail: users.email,
      lastMessageAt: conversations.lastMessageAt,
      unreadCount: sql<number>`(
        SELECT COUNT(*)
        FROM ${messages}
        WHERE ${messages.conversationId} = ${conversations.id}
          AND ${messages.senderId} != ${coordinatorId}
          AND ${messages.isRead} = 0
      )`,
    })
    .from(conversations)
    .leftJoin(users, eq(conversations.parentId, users.id))
    .where(
      and(
        eq(conversations.coordinatorId, coordinatorId),
        eq(conversations.conversationType, 'parent_coordinator')
      )
    )
    .orderBy(desc(conversations.lastMessageAt));

  return results;
}

/**
 * Get all parent↔tutor conversations for a coordinator's assigned parents (read-only view).
 */
export async function getParentTutorConversationsForCoordinator(coordinatorId: number) {
  const db = await getDb();
  if (!db) return [];

  // Get all parent IDs assigned to this coordinator first
  const assignments = await db
    .select({ parentId: coordinatorAssignments.parentId })
    .from(coordinatorAssignments)
    .where(eq(coordinatorAssignments.coordinatorId, coordinatorId));

  if (assignments.length === 0) return [];
  const parentIds = assignments.map(a => a.parentId);

  const parentUser = alias(users, "parent_user");
  const tutorUser = alias(users, "tutor_user");

  return await db
    .select({
      conversationId: conversations.id,
      parentId: conversations.parentId,
      parentName: parentUser.name,
      tutorId: conversations.tutorId,
      tutorName: tutorUser.name,
      lastMessageAt: conversations.lastMessageAt,
      conversationType: conversations.conversationType,
    })
    .from(conversations)
    .innerJoin(parentUser, eq(conversations.parentId, parentUser.id))
    .leftJoin(tutorUser, eq(conversations.tutorId, tutorUser.id))
    .where(
      and(
        inArray(conversations.parentId, parentIds),
        inArray(conversations.conversationType, ['parent_tutor', 'parent_tutor_inquiry'] as any[])
      )
    )
    .orderBy(desc(conversations.lastMessageAt));
}

/**
 * Get parent's coordinator conversation with unread count
 */
export async function getParentCoordinatorConversation(parentId: number) {
  const db = await getDb();
  if (!db) return null;

  const results = await db
    .select({
      conversationId: conversations.id,
      coordinatorId: conversations.coordinatorId,
      coordinatorName: users.name,
      coordinatorEmail: users.email,
      lastMessageAt: conversations.lastMessageAt,
      unreadCount: sql<number>`(
        SELECT COUNT(*)
        FROM ${messages}
        WHERE ${messages.conversationId} = ${conversations.id}
          AND ${messages.senderId} != ${parentId}
          AND ${messages.isRead} = 0
      )`,
    })
    .from(conversations)
    .leftJoin(users, eq(conversations.coordinatorId, users.id))
    .where(
      and(
        eq(conversations.parentId, parentId),
        eq(conversations.conversationType, 'parent_coordinator')
      )
    )
    .limit(1);

  return results[0] ?? null;
}

// ============ Session Quizzes ============

export async function getQuizBySessionId(sessionId: number) {
  const db = await getDb();
  if (!db) return null;
  const results = await db
    .select()
    .from(sessionQuizzes)
    .where(eq(sessionQuizzes.sessionId, sessionId))
    .limit(1);
  return results[0] ?? null;
}

export async function getQuizById(quizId: number) {
  const db = await getDb();
  if (!db) return null;
  const results = await db
    .select()
    .from(sessionQuizzes)
    .where(eq(sessionQuizzes.id, quizId))
    .limit(1);
  return results[0] ?? null;
}

export async function getQuizzesByParentId(parentId: number) {
  const db = await getDb();
  if (!db) return [];
  return await db
    .select()
    .from(sessionQuizzes)
    .where(eq(sessionQuizzes.parentId, parentId))
    .orderBy(desc(sessionQuizzes.createdAt));
}

export async function upsertSessionQuiz(quiz: InsertSessionQuiz) {
  const db = await getDb();
  if (!db) return null;
  try {
    const existing = await getQuizBySessionId(quiz.sessionId as number);
    if (existing && existing.status === "draft") {
      await db
        .update(sessionQuizzes)
        .set({ questions: quiz.questions, updatedAt: new Date() })
        .where(eq(sessionQuizzes.id, existing.id));
      return existing.id;
    }
    const result = await db.insert(sessionQuizzes).values(quiz) as any;
    return Number(result[0].insertId);
  } catch (error) {
    console.error("[Database] Failed to upsert session quiz:", error);
    return null;
  }
}

export async function approveAndAssignQuiz(quizId: number, questions: string) {
  const db = await getDb();
  if (!db) return false;
  try {
    await db
      .update(sessionQuizzes)
      .set({
        questions,
        status: "approved",
        assignedAt: new Date(),
        parentNotified: true,
        updatedAt: new Date(),
      })
      .where(eq(sessionQuizzes.id, quizId));
    return true;
  } catch (error) {
    console.error("[Database] Failed to approve quiz:", error);
    return false;
  }
}

export async function completeQuiz(quizId: number, score: number, correctCount: number, totalCount: number, studentAnswers: string) {
  const db = await getDb();
  if (!db) return false;
  try {
    await db
      .update(sessionQuizzes)
      .set({ status: "completed", completedAt: new Date(), updatedAt: new Date(), score, correctCount, totalCount, studentAnswers })
      .where(eq(sessionQuizzes.id, quizId));
    return true;
  } catch (error) {
    console.error("[Database] Failed to complete quiz:", error);
    return false;
  }
}

export async function updateCourseQuizEnabled(courseId: number, quizEnabled: boolean) {
  const db = await getDb();
  if (!db) return false;
  try {
    await db
      .update(courses)
      .set({ quizEnabled })
      .where(eq(courses.id, courseId));
    return true;
  } catch (error) {
    console.error("[Database] Failed to update course quizEnabled:", error);
    return false;
  }
}

// ============ Referral & Coupon Management ============

function generateShortCode(length: number): string {
  return crypto.randomBytes(length).toString("base64url").slice(0, length).toUpperCase();
}

export async function generateUniqueReferralCode(): Promise<string> {
  const db = await getDb();
  if (!db) return generateShortCode(8);
  for (let i = 0; i < 10; i++) {
    const code = generateShortCode(8);
    const existing = await db.select({ id: users.id }).from(users).where(eq(users.referralCode, code)).limit(1);
    if (existing.length === 0) return code;
  }
  return generateShortCode(12);
}

export async function setUserReferralCode(userId: number, code: string) {
  const db = await getDb();
  if (!db) return false;
  try {
    await db.update(users).set({ referralCode: code }).where(eq(users.id, userId));
    return true;
  } catch { return false; }
}

export async function setUserReferredBy(userId: number, referralCode: string) {
  const db = await getDb();
  if (!db) return false;
  try {
    await db.update(users).set({ referredBy: referralCode }).where(eq(users.id, userId));
    return true;
  } catch { return false; }
}

export async function getUserByReferralCode(code: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.referralCode, code)).limit(1);
  return result[0];
}

export async function createReferral(input: { referrerId: number; invitedEmail: string }) {
  const db = await getDb();
  if (!db) return null;
  try {
    await db.insert(referrals).values({
      referrerId: input.referrerId,
      invitedEmail: input.invitedEmail.toLowerCase().trim(),
      status: "pending",
    });
    const created = await db
      .select()
      .from(referrals)
      .where(and(eq(referrals.referrerId, input.referrerId), eq(referrals.invitedEmail, input.invitedEmail.toLowerCase().trim())))
      .limit(1);
    return created[0] ?? null;
  } catch (error) {
    console.error("[Database] Failed to create referral:", error);
    return null;
  }
}

export async function getReferralByInvitedEmail(email: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db
    .select()
    .from(referrals)
    .where(eq(referrals.invitedEmail, email.toLowerCase().trim()))
    .limit(1);
  return result[0];
}

export async function getReferralsByReferrer(referrerId: number) {
  const db = await getDb();
  if (!db) return [];
  return db
    .select({
      referral: referrals,
      referredUser: {
        id: users.id,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
      },
    })
    .from(referrals)
    .leftJoin(users, eq(referrals.referredUserId, users.id))
    .where(eq(referrals.referrerId, referrerId))
    .orderBy(desc(referrals.createdAt));
}

export async function updateReferralSignedUp(invitedEmail: string, referredUserId: number) {
  const db = await getDb();
  if (!db) return false;
  try {
    await db
      .update(referrals)
      .set({ status: "signed_up", referredUserId })
      .where(and(eq(referrals.invitedEmail, invitedEmail.toLowerCase().trim()), eq(referrals.status, "pending")));
    return true;
  } catch { return false; }
}

export async function updateReferralRewarded(referralId: number) {
  const db = await getDb();
  if (!db) return false;
  try {
    await db.update(referrals).set({ status: "rewarded" }).where(eq(referrals.id, referralId));
    return true;
  } catch { return false; }
}

export async function getReferralByReferredUserId(referredUserId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db
    .select()
    .from(referrals)
    .where(eq(referrals.referredUserId, referredUserId))
    .limit(1);
  return result[0];
}

export async function getAllReferrals() {
  const db = await getDb();
  if (!db) return [];
  const referrerUsers = alias(users, "referrer");
  const referredUsers = alias(users, "referred");
  return db
    .select({
      id: referrals.id,
      status: referrals.status,
      createdAt: referrals.createdAt,
      referrerEmail: referrerUsers.email,
      referrerName: sql<string>`CONCAT(${referrerUsers.firstName}, ' ', ${referrerUsers.lastName})`,
      referredEmail: referredUsers.email,
      referredName: sql<string>`CONCAT(${referredUsers.firstName}, ' ', ${referredUsers.lastName})`,
    })
    .from(referrals)
    .leftJoin(referrerUsers, eq(referrals.referrerId, referrerUsers.id))
    .leftJoin(referredUsers, eq(referrals.referredUserId, referredUsers.id))
    .orderBy(desc(referrals.createdAt));
}

export async function hasUserAlreadyEnrolled(parentId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const result = await db
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(and(eq(subscriptions.parentId, parentId), ne(subscriptions.status, "cancelled")))
    .limit(2);
  // More than 1 means this is NOT the first enrollment (first one was just created)
  return result.length > 1;
}

async function generateUniqueCouponCode(): Promise<string> {
  const db = await getDb();
  if (!db) return generateShortCode(10);
  for (let i = 0; i < 10; i++) {
    const code = "REF-" + generateShortCode(6);
    const existing = await db.select({ id: coupons.id }).from(coupons).where(eq(coupons.code, code)).limit(1);
    if (existing.length === 0) return code;
  }
  return "REF-" + generateShortCode(10);
}

export async function createCoupon(input: {
  userId: number;
  sourceReferralId?: number;
  // Amounts are set to 0 at creation; actual discount determined at enrollment based on course price
  discountAmountUsd?: number;
  discountAmountInr?: number;
}) {
  const db = await getDb();
  if (!db) return null;
  try {
    const code = await generateUniqueCouponCode();
    await db.insert(coupons).values({
      code,
      userId: input.userId,
      discountAmountUsd: (input.discountAmountUsd ?? 0).toFixed(2),
      discountAmountInr: (input.discountAmountInr ?? 0).toFixed(2),
      isUsed: false,
      sourceReferralId: input.sourceReferralId ?? null,
    });
    const created = await db.select().from(coupons).where(eq(coupons.code, code)).limit(1);
    return created[0] ?? null;
  } catch (error) {
    console.error("[Database] Failed to create coupon:", error);
    return null;
  }
}

// ---- Referral Settings ----

export async function getReferralSettings(): Promise<ReferralSetting[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(referralSettings).orderBy(asc(referralSettings.sortOrder));
}

export async function upsertReferralSettings(tiers: Array<{
  id?: number;
  maxPriceUsd: number | null;
  discountAmountUsd: number;
  discountAmountInr: number;
  label: string;
  sortOrder: number;
}>) {
  const db = await getDb();
  if (!db) return false;
  try {
    // Delete all and re-insert for simplicity
    await db.delete(referralSettings);
    if (tiers.length > 0) {
      await db.insert(referralSettings).values(tiers.map(t => ({
        maxPriceUsd: t.maxPriceUsd != null ? t.maxPriceUsd.toFixed(2) : null,
        discountAmountUsd: t.discountAmountUsd.toFixed(2),
        discountAmountInr: t.discountAmountInr.toFixed(2),
        label: t.label,
        sortOrder: t.sortOrder,
      })));
    }
    return true;
  } catch (error) {
    console.error("[Database] Failed to upsert referral settings:", error);
    return false;
  }
}

/**
 * Given a course price in USD, return the matching discount tier amounts.
 * Tiers are sorted by sortOrder; first tier where price <= maxPriceUsd wins.
 * The last tier (maxPriceUsd = null) is the catch-all for the highest prices.
 */
export async function getReferralDiscountForPrice(priceUsd: number): Promise<{ usd: number; inr: number }> {
  const tiers = await getReferralSettings();
  if (!tiers.length) return { usd: 0, inr: 0 };
  for (const tier of tiers) {
    if (tier.maxPriceUsd === null || priceUsd <= parseFloat(tier.maxPriceUsd)) {
      return {
        usd: parseFloat(tier.discountAmountUsd),
        inr: parseFloat(tier.discountAmountInr),
      };
    }
  }
  // Fallback to last tier
  const last = tiers[tiers.length - 1];
  return { usd: parseFloat(last.discountAmountUsd), inr: parseFloat(last.discountAmountInr) };
}

export async function getCouponByCode(code: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(coupons).where(eq(coupons.code, code.trim().toUpperCase())).limit(1);
  return result[0];
}

export async function getCouponsByUserId(userId: number) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(coupons).where(eq(coupons.userId, userId)).orderBy(desc(coupons.createdAt));
}

export async function markCouponUsed(couponId: number) {
  const db = await getDb();
  if (!db) return false;
  try {
    await db.update(coupons).set({ isUsed: true, usedAt: new Date() }).where(eq(coupons.id, couponId));
    return true;
  } catch { return false; }
}

export async function updateCouponAmounts(couponId: number, amounts: { usd: number; inr: number }) {
  const db = await getDb();
  if (!db) return;
  await db.update(coupons).set({
    discountAmountUsd: amounts.usd.toFixed(2),
    discountAmountInr: amounts.inr.toFixed(2),
  }).where(eq(coupons.id, couponId));
}

// ============ Session Rubric Grading ============

export interface RubricGradeEntry {
  criterion: string;
  score: number;
  evidence: string;
}

export interface RubricGradePayload {
  sessionId: number;
  recordingId?: string | null;
  academicEfficiency: number;
  instructionalQuality: number;
  strategyInsight: number;
  synthesisBranding: number;
  evidence: RubricGradeEntry[];
  overallScore: number;
  transcriptQuality: "high" | "medium" | "low";
  transcriptQualityReason: string;
  engagementData?: object | null;
}

export async function saveSessionRubricGrades(payload: RubricGradePayload) {
  const db = await getDb();
  if (!db) return null;
  try {
    const evidenceJson = JSON.stringify(payload.evidence);
    const now = new Date();

    // Check if a row already exists for this session
    const existing = await db
      .select({ id: sessionAIInsights.id })
      .from(sessionAIInsights)
      .where(eq(sessionAIInsights.sessionId, payload.sessionId))
      .limit(1);

    const engagementJson = payload.engagementData ? JSON.stringify(payload.engagementData) : null;

    if (existing.length > 0) {
      await db.update(sessionAIInsights).set({
        rubricAcademicEfficiency: payload.academicEfficiency,
        rubricInstructionalQuality: payload.instructionalQuality,
        rubricStrategyInsight: payload.strategyInsight,
        rubricSynthesisBranding: payload.synthesisBranding,
        rubricEvidence: evidenceJson,
        rubricOverallScore: payload.overallScore.toFixed(2),
        rubricGradedAt: now,
        rubricTranscriptQuality: payload.transcriptQuality,
        rubricTranscriptQualityReason: payload.transcriptQualityReason,
        rubricEngagementData: engagementJson,
      }).where(eq(sessionAIInsights.sessionId, payload.sessionId));
      return existing[0].id;
    } else {
      const [result] = await db.insert(sessionAIInsights).values({
        recordingId: payload.recordingId ?? null,
        sessionId: payload.sessionId,
        rubricAcademicEfficiency: payload.academicEfficiency,
        rubricInstructionalQuality: payload.instructionalQuality,
        rubricStrategyInsight: payload.strategyInsight,
        rubricSynthesisBranding: payload.synthesisBranding,
        rubricEvidence: evidenceJson,
        rubricOverallScore: payload.overallScore.toFixed(2),
        rubricGradedAt: now,
        rubricTranscriptQuality: payload.transcriptQuality,
        rubricTranscriptQualityReason: payload.transcriptQualityReason,
        rubricEngagementData: engagementJson,
      });
      return (result as any).insertId ?? null;
    }
  } catch (err) {
    console.error("[DB] saveSessionRubricGrades error:", err);
    return null;
  }
}

export async function getSessionRubricGrades(sessionId: number) {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select({
      rubricAcademicEfficiency: sessionAIInsights.rubricAcademicEfficiency,
      rubricInstructionalQuality: sessionAIInsights.rubricInstructionalQuality,
      rubricStrategyInsight: sessionAIInsights.rubricStrategyInsight,
      rubricSynthesisBranding: sessionAIInsights.rubricSynthesisBranding,
      rubricEvidence: sessionAIInsights.rubricEvidence,
      rubricOverallScore: sessionAIInsights.rubricOverallScore,
      rubricGradedAt: sessionAIInsights.rubricGradedAt,
      rubricTranscriptQuality: sessionAIInsights.rubricTranscriptQuality,
      rubricTranscriptQualityReason: sessionAIInsights.rubricTranscriptQualityReason,
      rubricEngagementData: sessionAIInsights.rubricEngagementData,
    })
    .from(sessionAIInsights)
    .where(and(eq(sessionAIInsights.sessionId, sessionId), isNotNull(sessionAIInsights.rubricGradedAt)))
    .limit(1);
  return rows[0] ?? null;
}

export async function getRubricGradesByParentId(parentId: number) {
  const db = await getDb();
  if (!db) return [];
  return await db
    .select({
      sessionId: sessionAIInsights.sessionId,
      rubricAcademicEfficiency: sessionAIInsights.rubricAcademicEfficiency,
      rubricInstructionalQuality: sessionAIInsights.rubricInstructionalQuality,
      rubricStrategyInsight: sessionAIInsights.rubricStrategyInsight,
      rubricSynthesisBranding: sessionAIInsights.rubricSynthesisBranding,
      rubricEvidence: sessionAIInsights.rubricEvidence,
      rubricOverallScore: sessionAIInsights.rubricOverallScore,
      rubricGradedAt: sessionAIInsights.rubricGradedAt,
      rubricTranscriptQuality: sessionAIInsights.rubricTranscriptQuality,
      rubricTranscriptQualityReason: sessionAIInsights.rubricTranscriptQualityReason,
      rubricEngagementData: sessionAIInsights.rubricEngagementData,
      scheduledAt: sessions.scheduledAt,
    })
    .from(sessionAIInsights)
    .innerJoin(sessions, eq(sessionAIInsights.sessionId, sessions.id))
    .where(and(eq(sessions.parentId, parentId), isNotNull(sessionAIInsights.rubricGradedAt)))
    .orderBy(desc(sessions.scheduledAt));
}

export async function getRubricGradesByTutorId(tutorId: number) {
  const db = await getDb();
  if (!db) return [];
  return await db
    .select({
      sessionId: sessionAIInsights.sessionId,
      rubricAcademicEfficiency: sessionAIInsights.rubricAcademicEfficiency,
      rubricInstructionalQuality: sessionAIInsights.rubricInstructionalQuality,
      rubricStrategyInsight: sessionAIInsights.rubricStrategyInsight,
      rubricSynthesisBranding: sessionAIInsights.rubricSynthesisBranding,
      rubricEvidence: sessionAIInsights.rubricEvidence,
      rubricOverallScore: sessionAIInsights.rubricOverallScore,
      rubricGradedAt: sessionAIInsights.rubricGradedAt,
      rubricTranscriptQuality: sessionAIInsights.rubricTranscriptQuality,
      rubricTranscriptQualityReason: sessionAIInsights.rubricTranscriptQualityReason,
      rubricEngagementData: sessionAIInsights.rubricEngagementData,
      scheduledAt: sessions.scheduledAt,
    })
    .from(sessionAIInsights)
    .innerJoin(sessions, eq(sessionAIInsights.sessionId, sessions.id))
    .where(and(eq(sessions.tutorId, tutorId), isNotNull(sessionAIInsights.rubricGradedAt)))
    .orderBy(desc(sessions.scheduledAt));
}

// ============ File Management ============

export async function createCourseFile(data: InsertCourseFile): Promise<number | null> {
  const db = await getDb();
  if (!db) return null;
  const result = await db.insert(courseFiles).values(data);
  return (result[0] as any).insertId ?? null;
}

export async function getAllCourseFiles() {
  const db = await getDb();
  if (!db) return [];
  const courseAlias = alias(courses, "course_alias");
  return await db
    .select({
      file: courseFiles,
      courseName: courseAlias.title,
      tutorAssignmentCount: sql<number>`COUNT(DISTINCT ${courseFileAssignments.tutorId})`,
    })
    .from(courseFiles)
    .leftJoin(courseAlias, eq(courseFiles.courseId, courseAlias.id))
    .leftJoin(courseFileAssignments, eq(courseFileAssignments.fileId, courseFiles.id))
    .groupBy(courseFiles.id, courseAlias.title)
    .orderBy(desc(courseFiles.createdAt));
}

export async function getCourseFileById(fileId: number): Promise<CourseFile | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(courseFiles).where(eq(courseFiles.id, fileId)).limit(1);
  return rows[0] ?? null;
}

export async function deleteCourseFile(fileId: number): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.delete(courseFiles).where(eq(courseFiles.id, fileId));
}

export async function updateCourseFile(fileId: number, data: { title: string; description: string | null; courseId: number | null }): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.update(courseFiles).set({ title: data.title, description: data.description, courseId: data.courseId }).where(eq(courseFiles.id, fileId));
}

export async function assignCourseFileToTutors(
  fileId: number,
  tutorIds: number[],
  assignedBy: number
): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.transaction(async (tx) => {
    await tx.delete(courseFileAssignments).where(eq(courseFileAssignments.fileId, fileId));
    if (tutorIds.length === 0) return;
    await tx.insert(courseFileAssignments).values(
      tutorIds.map((tutorId) => ({ fileId, tutorId, assignedBy }))
    );
  });
}

export async function getCourseFileAssignments(fileId: number) {
  const db = await getDb();
  if (!db) return [];
  const tutorUser = alias(users, "tutor_user");
  return await db
    .select({ assignment: courseFileAssignments, tutor: tutorUser })
    .from(courseFileAssignments)
    .innerJoin(tutorUser, eq(courseFileAssignments.tutorId, tutorUser.id))
    .where(eq(courseFileAssignments.fileId, fileId));
}

export async function getCourseFilesForTutor(tutorId: number) {
  const db = await getDb();
  if (!db) return [];
  const courseAlias = alias(courses, "course_alias");
  return await db
    .select({
      file: courseFiles,
      assignment: courseFileAssignments,
      courseName: courseAlias.title,
      courseSubject: courseAlias.subject,
    })
    .from(courseFileAssignments)
    .innerJoin(courseFiles, eq(courseFileAssignments.fileId, courseFiles.id))
    .leftJoin(courseAlias, eq(courseFiles.courseId, courseAlias.id))
    .where(eq(courseFileAssignments.tutorId, tutorId))
    .orderBy(desc(courseFileAssignments.assignedAt));
}

export async function assignCourseFileToParents(
  fileId: number,
  tutorId: number,
  subscriptions: { subscriptionId: number; parentId: number }[]
): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.transaction(async (tx) => {
    await tx.delete(tutorFileAssignments).where(
      and(
        eq(tutorFileAssignments.fileId, fileId),
        eq(tutorFileAssignments.tutorId, tutorId)
      )
    );
    if (subscriptions.length === 0) return;
    await tx.insert(tutorFileAssignments).values(
      subscriptions.map(({ subscriptionId, parentId }) => ({ fileId, tutorId, parentId, subscriptionId }))
    );
  });
}

export async function getFileParentAssignments(fileId: number, tutorId: number) {
  const db = await getDb();
  if (!db) return [];
  const parentUser = alias(users, "parent_user");
  return await db
    .select({ assignment: tutorFileAssignments, parent: parentUser })
    .from(tutorFileAssignments)
    .innerJoin(parentUser, eq(tutorFileAssignments.parentId, parentUser.id))
    .where(
      and(
        eq(tutorFileAssignments.fileId, fileId),
        eq(tutorFileAssignments.tutorId, tutorId)
      )
    );
}

export async function getStudentsByTutorId(tutorId: number) {
  const db = await getDb();
  if (!db) return [];
  const parentUser = alias(users, "parent_user");
  const courseAlias = alias(courses, "course_alias");
  return await db
    .select({
      subscriptionId: subscriptions.id,
      parentId: subscriptions.parentId,
      parentFirstName: parentUser.firstName,
      parentLastName: parentUser.lastName,
      parentEmail: parentUser.email,
      studentFirstName: subscriptions.studentFirstName,
      studentLastName: subscriptions.studentLastName,
      courseName: courseAlias.title,
      courseId: subscriptions.courseId,
    })
    .from(subscriptions)
    .innerJoin(parentUser, eq(subscriptions.parentId, parentUser.id))
    .innerJoin(courseAlias, eq(subscriptions.courseId, courseAlias.id))
    .where(
      and(
        eq(subscriptions.preferredTutorId, tutorId),
        ne(subscriptions.status, "cancelled"),
        isNotNull(subscriptions.studentFirstName)
      )
    )
    .orderBy(courseAlias.title, parentUser.firstName);
}

export async function getCourseFilesForParent(parentId: number) {
  const db = await getDb();
  if (!db) return [];
  const tutorUser = alias(users, "tutor_user");
  const courseAlias = alias(courses, "course_alias");
  return await db
    .select({
      file: courseFiles,
      assignment: tutorFileAssignments,
      tutorFirstName: tutorUser.firstName,
      tutorLastName: tutorUser.lastName,
      courseName: courseAlias.title,
      studentFirstName: subscriptions.studentFirstName,
      studentLastName: subscriptions.studentLastName,
    })
    .from(tutorFileAssignments)
    .innerJoin(courseFiles, eq(tutorFileAssignments.fileId, courseFiles.id))
    .innerJoin(tutorUser, eq(tutorFileAssignments.tutorId, tutorUser.id))
    .leftJoin(subscriptions, eq(subscriptions.id, tutorFileAssignments.subscriptionId))
    .leftJoin(courseAlias, eq(subscriptions.courseId, courseAlias.id))
    .where(eq(tutorFileAssignments.parentId, parentId))
    .orderBy(courseAlias.title, subscriptions.studentFirstName, desc(tutorFileAssignments.assignedAt));
}

export async function getCourseFileByKey(fileKey: string) {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(courseFiles).where(eq(courseFiles.fileKey, fileKey)).limit(1);
  return rows[0] ?? null;
}

export async function getCourseFileByNameAndCourse(
  fileName: string,
  courseId: number | null
): Promise<{ id: number; title: string } | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select({ id: courseFiles.id, title: courseFiles.title })
    .from(courseFiles)
    .where(
      courseId != null
        ? and(eq(courseFiles.fileName, fileName), eq(courseFiles.courseId, courseId))
        : and(eq(courseFiles.fileName, fileName), isNull(courseFiles.courseId))
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function userHasAccessToCourseFile(userId: number, role: string, fileId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  if (role === "admin") return true;
  if (role === "tutor") {
    const rows = await db.select({ id: courseFileAssignments.id })
      .from(courseFileAssignments)
      .where(and(eq(courseFileAssignments.fileId, fileId), eq(courseFileAssignments.tutorId, userId)))
      .limit(1);
    return rows.length > 0;
  }
  if (role === "parent") {
    const rows = await db.select({ id: tutorFileAssignments.id })
      .from(tutorFileAssignments)
      .where(and(eq(tutorFileAssignments.fileId, fileId), eq(tutorFileAssignments.parentId, userId)))
      .limit(1);
    return rows.length > 0;
  }
  return false;
}

// Add this import at the top of server/db.ts where other table imports are:
// leads (already added to the big import list from '../drizzle/schema')

/**
 * Save a new lead from the website Contact form
 */
export async function saveLead(params: {
  name: string;
  parentName: string;
  email: string;
  phone: string;
  message?: string;
  bestAvailability?: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(leads).values({
    name: params.name,
    parentName: params.parentName,
    email: params.email,
    phone: params.phone,
    message: params.message ?? null,
    bestAvailability: params.bestAvailability ?? null,
  });

  return result;
}

export async function getAllLeads() {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.select().from(leads).orderBy(desc(leads.createdAt));
  return result;
}

export async function updateLeadStatus(id: number, status: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(leads).set({ status }).where(eq(leads.id, id));
  return { success: true };
}

export async function getAcuityEmailAliases() {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const rows = await db
    .select({
      id: acuityEmailAliases.id,
      acuityEmail: acuityEmailAliases.acuityEmail,
      userId: acuityEmailAliases.userId,
      userName: sql<string>`CONCAT(${users.firstName}, ' ', ${users.lastName})`,
      userEmail: users.email,
      createdAt: acuityEmailAliases.createdAt,
    })
    .from(acuityEmailAliases)
    .innerJoin(users, eq(acuityEmailAliases.userId, users.id))
    .orderBy(acuityEmailAliases.createdAt);
  return rows;
}

export async function createAcuityEmailAlias(acuityEmail: string, userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(acuityEmailAliases).values({ acuityEmail: acuityEmail.toLowerCase().trim(), userId });
}

export async function deleteAcuityEmailAlias(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.delete(acuityEmailAliases).where(eq(acuityEmailAliases.id, id));
}

export async function getTutorMonthlySessionTrend(tutorId: number) {
  const db = await getDb();
  if (!db) return [];

  // Month boundaries aligned to IST, same as the other session helpers
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(Date.now() + IST_OFFSET_MS);
  const y = istNow.getUTCFullYear();
  const m = istNow.getUTCMonth();
  const monthStart = (offset: number) => Date.UTC(y, m + offset, 1) - IST_OFFSET_MS;

  const rows = await db
    .select({ scheduledAt: sessions.scheduledAt, status: sessions.status })
    .from(sessions)
    .where(
      and(
        eq(sessions.tutorId, tutorId),
        gte(sessions.scheduledAt, monthStart(-6)),
        sql`${sessions.scheduledAt} < ${monthStart(7)}`,
        sql`${sessions.status} <> 'cancelled'`,
      ),
    );

  // 13 buckets: last 6 months, current month, next 6 months
  const buckets = [];
  for (let off = -6; off <= 6; off++) {
    buckets.push({
      start: monthStart(off),
      end: monthStart(off + 1),
      month: new Date(Date.UTC(y, m + off, 1)).toLocaleString("en-US", {
        month: "short",
        year: "2-digit",
        timeZone: "UTC",
      }),
      total: 0,
      completed: 0,
    });
  }

  for (const r of rows) {
    const b = buckets.find((x) => r.scheduledAt >= x.start && r.scheduledAt < x.end);
    if (!b) continue;
    b.total++;
    if (r.status === "completed") b.completed++;
  }

  return buckets.map(({ month, total, completed }) => ({ month, total, completed }));
}

async function buildCycleBreakdown(
  parentId: number,
  subscriptionId: number,
  startMs: number,
  endMs: number,
  billedCount: number | null,
) {
  const db = await getDb();
  if (!db) return null;
  const sub = await getSubscriptionById(subscriptionId);
  if (!sub || sub.parentId !== parentId) return null; // only this parent's own subscriptions
  const course = await getCourseById(sub.courseId);

  const rows = await db
    .select({
      id: sessions.id,
      scheduledAt: sessions.scheduledAt,
      status: sessions.status,
      tutorName: users.name,
      feedbackFromTutor: sessions.feedbackFromTutor,
      progressSummary: sessionNotes.progressSummary,
      homework: sessionNotes.homework,
      challenges: sessionNotes.challenges,
      nextSteps: sessionNotes.nextSteps,
    })
    .from(sessions)
    .leftJoin(users, eq(users.id, sessions.tutorId))
    .leftJoin(sessionNotes, eq(sessionNotes.sessionId, sessions.id))
    .where(
      and(
        eq(sessions.subscriptionId, subscriptionId),
        inArray(sessions.status, ["completed", "cancelled"]),
        gte(sessions.scheduledAt, startMs),
        lt(sessions.scheduledAt, endMs),
      ),
    )
    .orderBy(asc(sessions.scheduledAt));

  const seen = new Set<number>();
  const list: any[] = [];
  for (const r of rows) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    list.push({
      id: r.id,
      scheduledAt: r.scheduledAt,
      status: r.status,
      tutorName: r.tutorName,
      progress: r.progressSummary ?? r.feedbackFromTutor ?? null,
      homework: r.homework ?? null,
      challenges: r.challenges ?? null,
      nextSteps: r.nextSteps ?? null,
    });
  }

  return {
    subscriptionId,
    courseTitle: course?.title ?? "Course",
    studentName: [sub.studentFirstName, sub.studentLastName].filter(Boolean).join(" ") || null,
    periodStart: new Date(startMs).toISOString().slice(0, 10),
    periodEnd: new Date(endMs - 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    billedCount,
    completedCount: list.filter((s) => s.status === "completed").length,
    cancelledCount: list.filter((s) => s.status === "cancelled").length,
    sessions: list,
  };
}

export async function getInvoiceSessionBreakdown(parentId: number, stripeInvoiceId: string) {
  const db = await getDb();
  if (!db) return [];
  const cycles = await db
    .select()
    .from(billingCycles)
    .where(eq(billingCycles.stripeInvoiceId, stripeInvoiceId));

  const out: any[] = [];
  for (const cycle of cycles) {
    const item = await buildCycleBreakdown(
      parentId,
      cycle.subscriptionId,
      new Date(cycle.cycleStart).getTime(),
      new Date(cycle.cycleEnd).getTime(),
      cycle.sessionsCount ?? null,
    );
    if (item) out.push(item);
  }
  return out;
}
export async function getCycleSessionBreakdown(parentId: number, subscriptionId: number) {
  const sub = await getSubscriptionById(subscriptionId);
  if (!sub || sub.parentId !== parentId || !sub.billingCycleStart || !sub.billingCycleEnd) return [];
  const item = await buildCycleBreakdown(
    parentId,
    subscriptionId,
    new Date(sub.billingCycleStart).getTime(),
    new Date(sub.billingCycleEnd).getTime(),
    null,
  );
  return item ? [item] : [];
}

export async function saveSatFeedback(data: typeof satFeedbackResponses.$inferInsert) {
  const database = await getDb();
  if (!database) throw new Error("Database not available");
  await database.insert(satFeedbackResponses).values(data);
}

export async function getAllSatFeedback() {
  const database = await getDb();
  if (!database) return [];
  return database.select().from(satFeedbackResponses).orderBy(desc(satFeedbackResponses.createdAt));
}


// ============ Trial welcome messages ============

export function buildTrialStudentKey(first?: string | null, last?: string | null) {
  return [first, last]
    .map((p) => (p ?? "").trim())
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

/**
 * Students with an upcoming (scheduled, future) trial with this tutor
 * who have not been welcomed yet. One entry per parent + student, using
 * the earliest upcoming trial.
 */
export async function getPendingTrialWelcomes(tutorId: number) {
  const db = await getDb();
  if (!db) return [];

  try {
    const result = (await db.execute(sql`
      SELECT
        s.id AS sessionId,
        s.parentId,
        s.courseId,
        s.scheduledAt,
        s.studentFirstName,
        s.studentLastName,
        u.firstName AS parentFirstName,
        u.lastName AS parentLastName,
        u.email AS parentEmail,
        u.timezone AS parentTimezone,
        c.title AS courseTitle
      FROM sessions s
      JOIN users u ON u.id = s.parentId
      LEFT JOIN courses c ON c.id = s.courseId
      LEFT JOIN trial_welcome_messages w
        ON w.tutorId = s.tutorId
       AND w.parentId = s.parentId
       AND w.studentKey = (LOWER(TRIM(CONCAT_WS(' ', s.studentFirstName, s.studentLastName))) COLLATE utf8mb4_bin)
      WHERE s.tutorId = ${tutorId}
        AND s.isTrial = 1
        AND s.status = 'scheduled'
        AND s.scheduledAt > ${Date.now()}
        AND s.studentFirstName IS NOT NULL
        AND TRIM(s.studentFirstName) <> ''
        AND w.id IS NULL
      ORDER BY s.scheduledAt ASC
    `)) as any;

    const rows: any[] = result?.[0] ?? [];

    // Rows come earliest-first, so the first one seen per student is their next trial.
    const seen = new Set<string>();
    const pending: Array<{
      sessionId: number;
      parentId: number;
      parentName: string;
      parentEmail: string;
      parentTimezone: string | null;
      studentKey: string;
      studentName: string;
      courseTitle: string;
      nextTrialAt: number;
    }> = [];

    for (const r of rows) {
      const studentKey = buildTrialStudentKey(r.studentFirstName, r.studentLastName);
      const dedupe = `${r.parentId}:${studentKey}`;
      if (!studentKey || seen.has(dedupe)) continue;
      seen.add(dedupe);

      pending.push({
        sessionId: Number(r.sessionId),
        parentId: Number(r.parentId),
        parentName: [r.parentFirstName, r.parentLastName].filter(Boolean).join(" ").trim() || "Parent",
        parentEmail: r.parentEmail,
        parentTimezone: r.parentTimezone ?? null,
        studentKey,
        studentName: [r.studentFirstName, r.studentLastName].filter(Boolean).join(" ").trim(),
        courseTitle: r.courseTitle || "trial lesson",
        nextTrialAt: Number(r.scheduledAt),
      });
    }

    return pending;
  } catch (error) {
    console.error("[Database] Failed to get pending trial welcomes:", error);
    return [];
  }
}

/**
 * Record that a tutor has welcomed a student. Safe to call twice:
 * the unique key (tutor + parent + student) ignores duplicates.
 */
export async function recordTrialWelcome(params: {
  tutorId: number;
  parentId: number;
  studentName: string;
  sessionId?: number | null;
  conversationId?: number | null;
  messageId?: number | null;
  emailStatus?: "pending" | "sent" | "failed";
}) {
  const db = await getDb();
  if (!db) return false;

  try {
    const studentKey = params.studentName.trim().toLowerCase();
    await db.execute(sql`
      INSERT INTO trial_welcome_messages
        (tutorId, parentId, studentKey, studentName, sessionId, conversationId, messageId, emailStatus)
      VALUES
        (${params.tutorId}, ${params.parentId}, ${studentKey}, ${params.studentName.trim()},
         ${params.sessionId ?? null}, ${params.conversationId ?? null}, ${params.messageId ?? null},
         ${params.emailStatus ?? "pending"})
      ON DUPLICATE KEY UPDATE id = id
    `);
    return true;
  } catch (error) {
    console.error("[Database] Failed to record trial welcome:", error);
    return false;
  }
}

/** True if the tutor's public profile page will show an intro video. */
export async function tutorHasIntroVideo(tutorId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  try {
    const result = (await db.execute(sql`
      SELECT introVideoUrl FROM tutor_profiles WHERE userId = ${tutorId} LIMIT 1
    `)) as any;
    const row = result?.[0]?.[0];
    return Boolean(row?.introVideoUrl && String(row.introVideoUrl).trim());
  } catch (error) {
    console.error("[Database] Failed to check tutor intro video:", error);
    return false;
  }
}

export async function getTutorTrialWelcomeMessage(tutorId: number): Promise<string | null> {
  const db = await getDb();
  if (!db) return null;
  try {
    const result = (await db.execute(sql`
      SELECT trialWelcomeMessage FROM tutor_profiles WHERE userId = ${tutorId} LIMIT 1
    `)) as any;
    const text = result?.[0]?.[0]?.trialWelcomeMessage;
    return text && String(text).trim() ? String(text) : null;
  } catch (error) {
    console.error("[Database] Failed to get trial welcome message:", error);
    return null;
  }
}

export async function saveTutorTrialWelcomeMessage(tutorId: number, text: string | null) {
  const db = await getDb();
  if (!db) return false;
  try {
    await db.execute(sql`
      UPDATE tutor_profiles SET trialWelcomeMessage = ${text} WHERE userId = ${tutorId}
    `);
    return true;
  } catch (error) {
    console.error("[Database] Failed to save trial welcome message:", error);
    return false;
  }
}