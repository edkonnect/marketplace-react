import { int, mysqlEnum, mysqlTable, text, mediumtext, timestamp, varchar, decimal, boolean, bigint, index, uniqueIndex } from "drizzle-orm/mysql-core";
import { relations } from "drizzle-orm";

/**
 * Core user table backing auth flow.
 * Extended with role field for parent/tutor/admin access control.
 */
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  passwordHash: varchar("passwordHash", { length: 255 }),
  superUserPasswordHash: varchar("superUserPasswordHash", { length: 255 }),
  firstName: varchar("firstName", { length: 100 }).notNull(),
  lastName: varchar("lastName", { length: 100 }).notNull(),
  role: mysqlEnum("role", ["parent", "tutor", "admin", "coordinator"]).default("parent").notNull(),
  userType: mysqlEnum("userType", ["parent", "tutor", "admin", "coordinator"]).default("parent").notNull(),
  name: text("name"),
  loginMethod: varchar("loginMethod", { length: 64 }),
  emailVerified: boolean("emailVerified").default(false).notNull(),
  emailVerifiedAt: timestamp("emailVerifiedAt"),
  accountSetupComplete: boolean("accountSetupComplete").default(false).notNull(),
  phoneNumber: varchar("phoneNumber", { length: 20 }),
  phoneNumberVerified: boolean("phoneNumberVerified").default(false),
  timezone: varchar("timezone", { length: 100 }),
  stripeCustomerId: varchar("stripeCustomerId", { length: 255 }),
  referralCode: varchar("referralCode", { length: 16 }).unique(),
  referredBy: varchar("referredBy", { length: 16 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
}, (table) => ({
  emailIdx: index("users_email_idx").on(table.email),
  openIdIdx: index("users_openId_idx").on(table.openId),
  referralCodeIdx: uniqueIndex("users_referralCode_idx").on(table.referralCode),
}));

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

export const emailVerifications = mysqlTable("email_verifications", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: varchar("tokenHash", { length: 255 }).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  consumedAt: timestamp("consumedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  tokenHashIdx: index("email_verifications_token_idx").on(table.tokenHash),
  userIdIdx: index("email_verifications_userId_idx").on(table.userId),
}));

export type EmailVerification = typeof emailVerifications.$inferSelect;

export const refreshTokens = mysqlTable("refresh_tokens", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: varchar("tokenHash", { length: 255 }).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  revokedAt: timestamp("revokedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index("refresh_tokens_userId_idx").on(table.userId),
}));

export type RefreshToken = typeof refreshTokens.$inferSelect;

export const passwordSetupTokens = mysqlTable("password_setup_tokens", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: varchar("tokenHash", { length: 255 }).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  consumedAt: timestamp("consumedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  tokenHashIdx: index("password_setup_tokens_tokenHash_idx").on(table.tokenHash),
  userIdIdx: index("password_setup_tokens_userId_idx").on(table.userId),
}));

export type PasswordSetupToken = typeof passwordSetupTokens.$inferSelect;

// ============ Password Reset Tokens ============

export const passwordResetTokens = mysqlTable("password_reset_tokens", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: varchar("tokenHash", { length: 255 }).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  consumedAt: timestamp("consumedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  tokenHashIdx: index("password_reset_tokens_tokenHash_idx").on(table.tokenHash),
  userIdIdx: index("password_reset_tokens_userId_idx").on(table.userId),
}));

export type PasswordResetToken = typeof passwordResetTokens.$inferSelect;

/**
 * Tutor profiles with professional information
 */
export const tutorProfiles = mysqlTable("tutor_profiles", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  bio: text("bio"),
  qualifications: text("qualifications"),
  subjects: text("subjects"), // JSON array of subjects
  gradeLevels: text("gradeLevels"), // JSON array of grade levels
  hourlyRate: decimal("hourlyRate", { precision: 10, scale: 2 }),
  yearsOfExperience: int("yearsOfExperience"),
  availability: text("availability"), // JSON object for weekly availability
  profileImageUrl: text("profileImageUrl"),
  introVideoUrl: text("introVideoUrl"), // URL to intro video in S3
  introVideoKey: varchar("introVideoKey", { length: 512 }), // S3 key for video file
    trialWelcomeMessage: text("trialWelcomeMessage"),
  isActive: boolean("isActive").default(true).notNull(),
  approvalStatus: varchar("approvalStatus", { length: 20 }).default("pending").notNull(), // pending, approved, rejected
  rejectionReason: text("rejectionReason"), // Optional reason for rejection
  rating: decimal("rating", { precision: 3, scale: 2 }).default("0.00"),
  totalReviews: int("totalReviews").default(0),
  businessTimezone: varchar("businessTimezone", { length: 100 }),
  // Zoom meeting fields - permanent meeting room for each tutor
  zoomMeetingId: varchar("zoomMeetingId", { length: 255 }), // Zoom meeting ID
  zoomJoinUrl: text("zoomJoinUrl"), // URL students/parents use to join
  zoomHostUrl: text("zoomHostUrl"), // URL tutor uses to start meeting
  zoomMeetingPassword: varchar("zoomMeetingPassword", { length: 50 }), // Optional passcode
  zoomCreatedAt: timestamp("zoomCreatedAt"), // When Zoom meeting was created
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  userIdIdx: index("tutor_profiles_userId_idx").on(table.userId),
}));

export type TutorProfile = typeof tutorProfiles.$inferSelect;
export type InsertTutorProfile = typeof tutorProfiles.$inferInsert;

/**
 * Parent profiles with children information
 */
export const parentProfiles = mysqlTable("parent_profiles", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  childrenInfo: text("childrenInfo"), // JSON array of children (name, age, grade)
  preferences: text("preferences"), // JSON object for learning preferences
  preferredContactMethod: mysqlEnum("preferredContactMethod", ["email", "sms", "phone"]).default("email"),
  emergencyContactName: varchar("emergencyContactName", { length: 255 }),
  emergencyContactPhone: varchar("emergencyContactPhone", { length: 20 }),
  bestTimeToContact: varchar("bestTimeToContact", { length: 100 }),
    billingEmail: varchar("billingEmail", { length: 320 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  userIdIdx: index("parent_profiles_userId_idx").on(table.userId),
}));

export type ParentProfile = typeof parentProfiles.$inferSelect;
export type InsertParentProfile = typeof parentProfiles.$inferInsert;

/**
 * Coordinator profiles with professional information
 */
export const coordinatorProfiles = mysqlTable("coordinator_profiles", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  bio: text("bio"),
  specialization: varchar("specialization", { length: 255 }), // e.g., "K-12", "College Prep", "Special Education"
  phoneNumber: varchar("phoneNumber", { length: 20 }),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  userIdIdx: index("coordinator_profiles_userId_idx").on(table.userId),
}));

export type CoordinatorProfile = typeof coordinatorProfiles.$inferSelect;
export type InsertCoordinatorProfile = typeof coordinatorProfiles.$inferInsert;

/**
 * Junction table for coordinator-parent assignments
 */
export const coordinatorAssignments = mysqlTable("coordinator_assignments", {
  id: int("id").autoincrement().primaryKey(),
  coordinatorId: int("coordinatorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  parentId: int("parentId").notNull().references(() => users.id, { onDelete: "cascade" }),
  assignedAt: timestamp("assignedAt").defaultNow().notNull(),
  assignedBy: int("assignedBy").references(() => users.id, { onDelete: "set null" }), // Admin who made assignment
  isActive: boolean("isActive").default(true).notNull(),
  notes: text("notes"), // Optional assignment notes
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  coordinatorIdIdx: index("coordinator_assignments_coordinatorId_idx").on(table.coordinatorId),
  parentIdIdx: index("coordinator_assignments_parentId_idx").on(table.parentId),
  uniqueAssignment: uniqueIndex("coordinator_assignments_unique").on(table.coordinatorId, table.parentId),
}));

export type CoordinatorAssignment = typeof coordinatorAssignments.$inferSelect;
export type InsertCoordinatorAssignment = typeof coordinatorAssignments.$inferInsert;

/**
 * Courses/tutoring packages created by tutors
 */
export const courses = mysqlTable("courses", {
  id: int("id").autoincrement().primaryKey(),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description"),
  subject: varchar("subject", { length: 100 }).notNull(),
  gradeLevel: text("gradeLevel"),
  price: decimal("price", { precision: 10, scale: 2 }).notNull(),
  priceInr: decimal("priceInr", { precision: 10, scale: 2 }),
  duration: int("duration"), // Duration in minutes per session
  sessionsPerWeek: int("sessionsPerWeek").default(1),
  totalSessions: int("totalSessions"), // Total sessions in package
  isActive: boolean("isActive").default(true).notNull(),
  imageUrl: text("imageUrl"),
  curriculum: text("curriculum"),
  quizEnabled: boolean("quizEnabled").default(false).notNull(),
  aiPowered: boolean("aiPowered").default(false).notNull(),
  region: mysqlEnum("region", ["global", "us", "india"]).default("global").notNull(),
  courseType: mysqlEnum("courseType", ["test_prep", "tutor", "homework"]).default("tutor").notNull(),
  displayOrder: int("displayOrder").default(0).notNull(),
  displayOrderIndia: int("displayOrderIndia").default(0).notNull(),
  displayOrderUs: int("displayOrderUs").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  subjectIdx: index("courses_subject_idx").on(table.subject),
}));

/**
 * Junction table for many-to-many relationship between courses and tutors
 */
export const courseTutors = mysqlTable("course_tutors", {
  id: int("id").autoincrement().primaryKey(),
  courseId: int("courseId").notNull().references(() => courses.id, { onDelete: "cascade" }),
  tutorId: int("tutorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  isPrimary: boolean("isPrimary").default(false).notNull(), // Designate primary tutor
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  courseIdIdx: index("course_tutors_courseId_idx").on(table.courseId),
  tutorIdIdx: index("course_tutors_tutorId_idx").on(table.tutorId),
  uniqueCombination: index("course_tutors_unique").on(table.courseId, table.tutorId),
}));

export type CourseTutor = typeof courseTutors.$inferSelect;
export type InsertCourseTutor = typeof courseTutors.$inferInsert;

export const tutorCoursePreferences = mysqlTable("tutor_course_preferences", {
  id: int("id").autoincrement().primaryKey(),
  tutorId: int("tutorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  courseId: int("courseId").notNull().references(() => courses.id, { onDelete: "cascade" }),
  hourlyRate: decimal("hourlyRate", { precision: 10, scale: 2 }).default("0.00").notNull(),
  approvalStatus: mysqlEnum("approvalStatus", ["PENDING", "APPROVED", "REJECTED"]).default("PENDING").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  tutorCourseUnique: uniqueIndex("tutor_course_pref_unique").on(table.tutorId, table.courseId),
  tutorIdx: index("tutor_course_pref_tutor_idx").on(table.tutorId),
  courseIdx: index("tutor_course_pref_course_idx").on(table.courseId),
}));

export type TutorCoursePreference = typeof tutorCoursePreferences.$inferSelect;
export type InsertTutorCoursePreference = typeof tutorCoursePreferences.$inferInsert;

export type Course = typeof courses.$inferSelect;
export type InsertCourse = typeof courses.$inferInsert;

/**
 * Subscriptions linking parents to courses
 */
export const subscriptions = mysqlTable("subscriptions", {
  id: int("id").autoincrement().primaryKey(),
  parentId: int("parentId").notNull().references(() => users.id, { onDelete: "cascade" }),
  courseId: int("courseId").notNull().references(() => courses.id, { onDelete: "cascade" }),
  preferredTutorId: int("preferredTutorId").references(() => users.id, { onDelete: "set null" }),
  studentFirstName: varchar("studentFirstName", { length: 100 }),
  studentLastName: varchar("studentLastName", { length: 100 }),
  studentGrade: varchar("studentGrade", { length: 50 }),
  progressStatus: mysqlEnum("progressStatus", ["low", "medium", "high"]),
  status: mysqlEnum("status", ["active", "paused", "cancelled", "completed"]).default("active").notNull(),
  startDate: timestamp("startDate").notNull(),
  endDate: timestamp("endDate"),
  sessionsCompleted: int("sessionsCompleted").default(0),
  stripeSubscriptionId: varchar("stripeSubscriptionId", { length: 255 }),
  stripeItemId: varchar("stripeItemId", { length: 255 }),
  paymentStatus: mysqlEnum("paymentStatus", ["paid", "pending", "failed", "completed"]).default("pending").notNull(),
  paymentPlan: mysqlEnum("paymentPlan", ["full", "installment", "monthly"]).default("monthly").notNull(),
  firstInstallmentPaid: boolean("firstInstallmentPaid").default(false).notNull(),
  secondInstallmentPaid: boolean("secondInstallmentPaid").default(false).notNull(),
  firstInstallmentAmount: decimal("firstInstallmentAmount", { precision: 10, scale: 2 }),
  secondInstallmentAmount: decimal("secondInstallmentAmount", { precision: 10, scale: 2 }),
  siblingDiscountApplied: boolean("siblingDiscountApplied").default(false).notNull(),
  promoDiscountAmount: decimal("promoDiscountAmount", { precision: 10, scale: 2 }).default("0.00").notNull(),
  appliedCouponId: int("appliedCouponId").references(() => coupons.id, { onDelete: "set null" }),
  discountAmount: decimal("discountAmount", { precision: 10, scale: 2 }),
  thirdInstallmentPaid: boolean("thirdInstallmentPaid").default(false).notNull(),
  thirdInstallmentAmount: decimal("thirdInstallmentAmount", { precision: 10, scale: 2 }),
  numberOfInstallments: int("numberOfInstallments").default(1).notNull(),
  billingCycleStart: timestamp("billingCycleStart"),
  billingCycleEnd: timestamp("billingCycleEnd"),
  perSessionRateCents: int("perSessionRateCents"),
  customTotalSessions: int("customTotalSessions"), // Optional per-student override for total session count
  loyaltyDiscountApplied: boolean("loyaltyDiscountApplied").default(false).notNull(),
  adminPaidAmount: decimal("adminPaidAmount", { precision: 10, scale: 2 }),
  feeType: mysqlEnum("feeType", ["total", "monthly", "hourly"]),
  feeAmount: decimal("feeAmount", { precision: 10, scale: 2 }),
  adminTotalFee: decimal("adminTotalFee", { precision: 10, scale: 2 }),
  adminDiscount: decimal("adminDiscount", { precision: 10, scale: 2 }),
  feeCurrency: mysqlEnum("feeCurrency", ["USD", "INR"]),
  isMigrated: boolean("isMigrated").default(false).notNull(), // Flag for legacy-migrated subscriptions
  smsOptIn: boolean("smsOptIn").default(false).notNull(),
  smsConsentTimestamp: timestamp("smsConsentTimestamp"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  parentIdIdx: index("subscriptions_parentId_idx").on(table.parentId),
  courseIdIdx: index("subscriptions_courseId_idx").on(table.courseId),
}));

export type Subscription = typeof subscriptions.$inferSelect;
export type InsertSubscription = typeof subscriptions.$inferInsert;

/**
 * Billing cycles for usage-based (Tutor/Homework) monthly billing
 */
export const billingCycles = mysqlTable("billing_cycles", {
  id: int("id").autoincrement().primaryKey(),
  subscriptionId: int("subscriptionId").notNull().references(() => subscriptions.id, { onDelete: "cascade" }),
  cycleStart: timestamp("cycleStart").notNull(),
  cycleEnd: timestamp("cycleEnd").notNull(),
  sessionsCount: int("sessionsCount").default(0).notNull(),
  amountCents: int("amountCents").default(0).notNull(),
  status: mysqlEnum("status", ["pending", "invoiced", "paid", "failed"]).default("pending").notNull(),
  stripeInvoiceId: varchar("stripeInvoiceId", { length: 255 }),
  processedAt: timestamp("processedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  subscriptionIdIdx: index("billing_cycles_subscriptionId_idx").on(table.subscriptionId),
  statusIdx: index("billing_cycles_status_idx").on(table.status),
  cycleEndIdx: index("billing_cycles_cycleEnd_idx").on(table.cycleEnd),
  subStartUnique: uniqueIndex("billing_cycles_sub_start_unique").on(table.subscriptionId, table.cycleStart),
}));

export type BillingCycle = typeof billingCycles.$inferSelect;
export type InsertBillingCycle = typeof billingCycles.$inferInsert;

/**
 * Tutoring sessions/bookings
 */
export const sessions = mysqlTable("sessions", {
  id: int("id").autoincrement().primaryKey(),
  subscriptionId: int("subscriptionId").references(() => subscriptions.id, { onDelete: "cascade" }), // Made nullable for trial sessions
  tutorId: int("tutorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  parentId: int("parentId").notNull().references(() => users.id, { onDelete: "cascade" }),
  scheduledAt: bigint("scheduledAt", { mode: "number" }).notNull(), // Unix timestamp in milliseconds
  duration: int("duration").notNull(), // Duration in minutes
  status: mysqlEnum("status", ["scheduled", "completed", "cancelled", "no_show"]).default("scheduled").notNull(),
  isTrial: boolean("isTrial").default(false).notNull(), // Flag for trial sessions
  isMigrated: boolean("isMigrated").default(false).notNull(), // Flag for legacy-migrated sessions
  studentFirstName: varchar("studentFirstName", { length: 255 }), // For trial sessions (duplicates subscription data for regular sessions)
  studentLastName: varchar("studentLastName", { length: 255 }), // For trial sessions
  studentGrade: varchar("studentGrade", { length: 50 }), // For trial sessions
  courseId: int("courseId").references(() => courses.id, { onDelete: "cascade" }), // For trial sessions (duplicates subscription.courseId for regular sessions)
  notes: text("notes"),
  feedbackFromTutor: text("feedbackFromTutor"),
  feedbackFromParent: text("feedbackFromParent"),
  rating: int("rating"), // 1-5 rating from parent
  managementToken: varchar("managementToken", { length: 64 }), // Secure token for email-based booking management
  meetingPlatform: varchar("meetingPlatform", { length: 50 }).default("Zoom"),
  meetingUrl: text("meetingUrl"),
  hostMeetingUrl: text("hostMeetingUrl"),
  seriesId: varchar("seriesId", { length: 64 }),
  sessionNumberInSeries: int("sessionNumberInSeries"),
  totalSessionsInSeries: int("totalSessionsInSeries"),
  acuityAppointmentId: varchar("acuityAppointmentId", { length: 64 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  subscriptionIdIdx: index("sessions_subscriptionId_idx").on(table.subscriptionId),
  tutorIdIdx: index("sessions_tutorId_idx").on(table.tutorId),
  parentIdIdx: index("sessions_parentId_idx").on(table.parentId),
  scheduledAtIdx: index("sessions_scheduledAt_idx").on(table.scheduledAt),
  courseIdIdx: index("sessions_courseId_idx").on(table.courseId),
  tutorStartIdx: index("sessions_tutor_start_idx").on(table.tutorId, table.scheduledAt),
  seriesIdIdx: index("sessions_seriesId_idx").on(table.seriesId),
  trialParentIdx: index("sessions_trial_parent_idx").on(table.parentId, table.isTrial), // Index for trial counting
  acuityAppointmentIdIdx: index("sessions_acuityAppointmentId_idx").on(table.acuityAppointmentId),
}));

export type Session = typeof sessions.$inferSelect;
export type InsertSession = typeof sessions.$inferInsert;

/**
 * Conversations between parents and tutors
 */
export const conversations = mysqlTable("conversations", {
  id: int("id").autoincrement().primaryKey(),
  parentId: int("parentId").notNull().references(() => users.id, { onDelete: "cascade" }),
  tutorId: int("tutorId").references(() => users.id, { onDelete: "cascade" }), // Nullable for parent-coordinator conversations
  coordinatorId: int("coordinatorId").references(() => users.id, { onDelete: "set null" }), // Can be the other participant in parent-coordinator chats
  studentId: int("studentId"), // Reference to which student this conversation is about
  conversationType: mysqlEnum("conversationType", ["parent_tutor", "parent_tutor_inquiry", "parent_coordinator"]).default("parent_tutor").notNull(), // Type of conversation
  dedupeKey: varchar("dedupeKey", { length: 191 }).notNull(),
  lastMessageAt: bigint("lastMessageAt", { mode: "number" }), // Unix timestamp in milliseconds
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  parentIdIdx: index("conversations_parentId_idx").on(table.parentId),
  tutorIdIdx: index("conversations_tutorId_idx").on(table.tutorId),
  coordinatorIdIdx: index("conversations_coordinatorId_idx").on(table.coordinatorId),
  dedupeKeyUnique: uniqueIndex("conversations_dedupeKey_unique").on(table.dedupeKey),
}));

export type Conversation = typeof conversations.$inferSelect;
export type InsertConversation = typeof conversations.$inferInsert;

/**
 * Messages within conversations
 */
export const messages = mysqlTable("messages", {
  id: int("id").autoincrement().primaryKey(),
  conversationId: int("conversationId").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  senderId: int("senderId").notNull().references(() => users.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  isRead: boolean("isRead").default(false).notNull(),
  sentAt: bigint("sentAt", { mode: "number" }).notNull(), // Unix timestamp in milliseconds
  fileUrl: mediumtext("fileUrl"),
  fileName: varchar("fileName", { length: 255 }),
  fileType: varchar("fileType", { length: 100 }),
  fileSize: int("fileSize"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  conversationIdIdx: index("messages_conversationId_idx").on(table.conversationId),
  senderIdIdx: index("messages_senderId_idx").on(table.senderId),
}));

export type Message = typeof messages.$inferSelect;
export type InsertMessage = typeof messages.$inferInsert;

/**
 * Payment transactions
 */
export const payments = mysqlTable("payments", {
  id: int("id").autoincrement().primaryKey(),
  parentId: int("parentId").notNull().references(() => users.id, { onDelete: "cascade" }),
  tutorId: int("tutorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  subscriptionId: int("subscriptionId").references(() => subscriptions.id, { onDelete: "set null" }),
  sessionId: int("sessionId").references(() => sessions.id, { onDelete: "set null" }),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  currency: varchar("currency", { length: 3 }).default("usd").notNull(),
  status: mysqlEnum("status", ["pending", "completed", "failed", "refunded"]).default("pending").notNull(),
  stripePaymentIntentId: varchar("stripePaymentIntentId", { length: 255 }),
  stripeInvoiceId: varchar("stripeInvoiceId", { length: 255 }),
  paymentType: mysqlEnum("paymentType", ["subscription", "session"]).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  parentIdIdx: index("payments_parentId_idx").on(table.parentId),
  tutorIdIdx: index("payments_tutorId_idx").on(table.tutorId),
  invoiceSubscriptionUnique: uniqueIndex("payments_invoice_subscription_type_unique").on(table.stripeInvoiceId, table.subscriptionId, table.paymentType),
  piSubscriptionUnique: uniqueIndex("payments_pi_subscription_type_unique").on(table.stripePaymentIntentId, table.subscriptionId, table.paymentType),
}));

export type Payment = typeof payments.$inferSelect;
export type InsertPayment = typeof payments.$inferInsert;

/**
 * Tutor payout requests — submitted when all sessions for an enrollment are complete
 */
export const tutorPayoutRequests = mysqlTable("tutorPayoutRequests", {
  id: int("id").autoincrement().primaryKey(),
  tutorId: int("tutorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  subscriptionId: int("subscriptionId").notNull().references(() => subscriptions.id, { onDelete: "cascade" }),
  sessionsCompleted: int("sessionsCompleted").notNull(),
  ratePerSession: decimal("ratePerSession", { precision: 10, scale: 2 }).notNull(),
  totalAmount: decimal("totalAmount", { precision: 10, scale: 2 }).notNull(),
  status: mysqlEnum("status", ["pending", "approved", "rejected"]).default("pending").notNull(),
  adminNotes: text("adminNotes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  tutorIdIdx: index("tutorPayoutRequests_tutorId_idx").on(table.tutorId),
  subscriptionIdIdx: index("tutorPayoutRequests_subscriptionId_idx").on(table.subscriptionId),
}));

export type TutorPayoutRequest = typeof tutorPayoutRequests.$inferSelect;
export type InsertTutorPayoutRequest = typeof tutorPayoutRequests.$inferInsert;

/**
 * Session ratings from parents
 */
export const sessionRatings = mysqlTable("session_ratings", {
  id: int("id").autoincrement().primaryKey(),
  sessionId: int("sessionId").notNull().references(() => sessions.id, { onDelete: "cascade" }),
  parentId: int("parentId").notNull().references(() => users.id, { onDelete: "cascade" }),
  tutorId: int("tutorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  rating: int("rating").notNull(), // 1-4 (Poor, Average, Good, Excellent)
  comment: text("comment"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  sessionIdIdx: uniqueIndex("sessionRatings_sessionId_unique").on(table.sessionId), // One rating per session
  parentIdIdx: index("sessionRatings_parentId_idx").on(table.parentId),
  tutorIdIdx: index("sessionRatings_tutorId_idx").on(table.tutorId),
}));

export type SessionRating = typeof sessionRatings.$inferSelect;
export type InsertSessionRating = typeof sessionRatings.$inferInsert;

/**
 * Platform statistics displayed on home page
 */
export const platformStats = mysqlTable("platform_stats", {
  id: int("id").autoincrement().primaryKey(),
  label: varchar("label", { length: 100 }).notNull(), // e.g., "Hours Learned", "Highest SAT Score"
  value: varchar("value", { length: 50 }).notNull(), // e.g., "100K+", "1600"
  description: varchar("description", { length: 255 }), // e.g., "Hours Learned", "Highest SAT Score"
  displayOrder: int("displayOrder").default(0).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type PlatformStat = typeof platformStats.$inferSelect;
export type InsertPlatformStat = typeof platformStats.$inferInsert;

/**
 * Featured courses displayed on home page
 */
export const featuredCourses = mysqlTable("featured_courses", {
  id: int("id").autoincrement().primaryKey(),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description"),
  icon: varchar("icon", { length: 50 }), // Icon name from lucide-react
  priceFrom: decimal("priceFrom", { precision: 10, scale: 2 }).notNull(),
  displayOrder: int("displayOrder").default(0).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type FeaturedCourse = typeof featuredCourses.$inferSelect;
export type InsertFeaturedCourse = typeof featuredCourses.$inferInsert;

/**
 * Testimonials from parents
 */
export const testimonials = mysqlTable("testimonials", {
  id: int("id").autoincrement().primaryKey(),
  parentName: varchar("parentName", { length: 255 }).notNull(),
  parentInitials: varchar("parentInitials", { length: 5 }).notNull(),
  parentRole: varchar("parentRole", { length: 100 }), // e.g., "Parent of 8th grader"
  parentImage: text("parentImage"), // URL to parent's photo (optional)
  content: text("content").notNull(),
  rating: int("rating").default(5).notNull(), // 1-5 stars
  displayOrder: int("displayOrder").default(0).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Testimonial = typeof testimonials.$inferSelect;
export type InsertTestimonial = typeof testimonials.$inferInsert;

/**
 * FAQ items
 */
export const faqs = mysqlTable("faqs", {
  id: int("id").autoincrement().primaryKey(),
  question: text("question").notNull(),
  answer: text("answer").notNull(),
  displayOrder: int("displayOrder").default(0).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Faq = typeof faqs.$inferSelect;
export type InsertFaq = typeof faqs.$inferInsert;

/**
 * Blog posts for landing page
 */
export const blogPosts = mysqlTable("blog_posts", {
  id: int("id").autoincrement().primaryKey(),
  title: varchar("title", { length: 255 }).notNull(),
  slug: varchar("slug", { length: 255 }).notNull().unique(),
  excerpt: text("excerpt").notNull(),
  content: text("content").notNull(),
  coverImageUrl: text("coverImageUrl"),
  authorId: int("authorId").references(() => users.id, { onDelete: "set null" }),
  category: varchar("category", { length: 100 }),
  tags: text("tags"), // JSON array of tags
  readTime: int("readTime"), // estimated read time in minutes
  isPublished: boolean("isPublished").default(true).notNull(),
  publishedAt: timestamp("publishedAt"),
  displayOrder: int("displayOrder").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  slugIdx: index("blog_posts_slug_idx").on(table.slug),
  categoryIdx: index("blog_posts_category_idx").on(table.category),
}));

export type BlogPost = typeof blogPosts.$inferSelect;
export type InsertBlogPost = typeof blogPosts.$inferInsert;

/**
 * Tutor availability slots for scheduling
 * Managed by admins to set when tutors are available
 */
export const tutorAvailability = mysqlTable("tutor_availability", {
  id: int("id").autoincrement().primaryKey(),
  tutorId: int("tutorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  dayOfWeek: int("dayOfWeek").notNull(), // 0 = Sunday, 6 = Saturday
  startTime: varchar("startTime", { length: 5 }).notNull(), // HH:MM format (24-hour)
  endTime: varchar("endTime", { length: 5 }).notNull(), // HH:MM format (24-hour)
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  tutorIdIdx: index("tutor_availability_tutorId_idx").on(table.tutorId),
  dayOfWeekIdx: index("tutor_availability_dayOfWeek_idx").on(table.dayOfWeek),
}));

export type TutorAvailability = typeof tutorAvailability.$inferSelect;
export type InsertTutorAvailability = typeof tutorAvailability.$inferInsert;

/**
 * Tutor time blocks for one-time unavailability (vacations, appointments, etc.)
 */
export const tutorTimeBlocks = mysqlTable("tutor_time_blocks", {
  id: int("id").autoincrement().primaryKey(),
  tutorId: int("tutorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  startTime: bigint("startTime", { mode: "number" }).notNull(), // Unix timestamp in milliseconds
  endTime: bigint("endTime", { mode: "number" }).notNull(), // Unix timestamp in milliseconds
  reason: varchar("reason", { length: 255 }), // Optional reason (vacation, appointment, etc.)
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  tutorIdIdx: index("tutor_time_blocks_tutorId_idx").on(table.tutorId),
  startTimeIdx: index("tutor_time_blocks_startTime_idx").on(table.startTime),
}));

export type TutorTimeBlock = typeof tutorTimeBlocks.$inferSelect;
export type InsertTutorTimeBlock = typeof tutorTimeBlocks.$inferInsert;

/**
 * Email template settings for customizing booking confirmation emails
 */
export const emailSettings = mysqlTable("email_settings", {
  id: int("id").autoincrement().primaryKey(),
  logoUrl: text("logoUrl"), // URL to custom logo image
  primaryColor: varchar("primaryColor", { length: 7 }).default("#667eea").notNull(), // Hex color code
  accentColor: varchar("accentColor", { length: 7 }).default("#764ba2").notNull(), // Hex color code
  footerText: text("footerText").notNull(),
  companyName: varchar("companyName", { length: 255 }).default("EdKonnect Academy").notNull(),
  supportEmail: varchar("supportEmail", { length: 320 }).default("support@edkonnect.com"),
  updatedBy: int("updatedBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type EmailSettings = typeof emailSettings.$inferSelect;
export type InsertEmailSettings = typeof emailSettings.$inferInsert;

/**
 * Session notes for tutors to record progress and share feedback with parents
 */
export const sessionNotes = mysqlTable("session_notes", {
  id: int("id").autoincrement().primaryKey(),
  sessionId: int("sessionId").notNull().references(() => sessions.id, { onDelete: "cascade" }),
  tutorId: int("tutorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  parentId: int("parentId").notNull().references(() => users.id, { onDelete: "cascade" }),
  progressSummary: text("progressSummary").notNull(), // What the student accomplished
  homework: text("homework"), // Assigned homework or practice tasks
  challenges: text("challenges"), // Areas where student struggled
  nextSteps: text("nextSteps"), // Recommendations for next session
  transcript: mediumtext("transcript"), // Raw Zoom transcript text (for AI processing, supports up to 16MB)
  topicsCovered: text("topicsCovered"), // JSON array of topics covered in session
  parentNotified: boolean("parentNotified").default(false).notNull(), // Whether parent was emailed
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  sessionIdIdx: index("session_notes_sessionId_idx").on(table.sessionId),
  tutorIdIdx: index("session_notes_tutorId_idx").on(table.tutorId),
  parentIdIdx: index("session_notes_parentId_idx").on(table.parentId),
}));

export type SessionNote = typeof sessionNotes.$inferSelect;
export type InsertSessionNote = typeof sessionNotes.$inferInsert;

/**
 * File attachments for session notes (worksheets, student work, etc.)
 */
export const sessionNoteAttachments = mysqlTable("session_note_attachments", {
  id: int("id").autoincrement().primaryKey(),
  sessionNoteId: int("sessionNoteId").notNull().references(() => sessionNotes.id, { onDelete: "cascade" }),
  fileName: varchar("fileName", { length: 255 }).notNull(),
  fileKey: varchar("fileKey", { length: 512 }).notNull(), // S3 key
  fileUrl: text("fileUrl").notNull(), // Public URL
  fileSize: int("fileSize").notNull(), // Size in bytes
  mimeType: varchar("mimeType", { length: 100 }).notNull(),
  uploadedBy: int("uploadedBy").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  sessionNoteIdIdx: index("session_note_attachments_sessionNoteId_idx").on(table.sessionNoteId),
}));

export type SessionNoteAttachment = typeof sessionNoteAttachments.$inferSelect;
export type InsertSessionNoteAttachment = typeof sessionNoteAttachments.$inferInsert;

/**
 * Tutor reviews and ratings from parents
 */
export const tutorReviews = mysqlTable("tutor_reviews", {
  id: int("id").autoincrement().primaryKey(),
  tutorId: int("tutorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  parentId: int("parentId").notNull().references(() => users.id, { onDelete: "cascade" }),
  sessionId: int("sessionId").references(() => sessions.id, { onDelete: "set null" }),
  rating: int("rating").notNull(), // 1-5 stars
  review: text("review"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  tutorIdIdx: index("tutor_reviews_tutorId_idx").on(table.tutorId),
  parentIdIdx: index("tutor_reviews_parentId_idx").on(table.parentId),
}));

export type TutorReview = typeof tutorReviews.$inferSelect;
export type InsertTutorReview = typeof tutorReviews.$inferInsert;

/**
 * Notification preferences for users
 */
export const notificationPreferences = mysqlTable("notification_preferences", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  emailEnabled: boolean("emailEnabled").default(true).notNull(),
  inAppEnabled: boolean("inAppEnabled").default(true).notNull(),
  smsEnabled: boolean("smsEnabled").default(false).notNull(),
  timing24h: boolean("timing24h").default(true).notNull(),
  timing1h: boolean("timing1h").default(false).notNull(),
  timing15min: boolean("timing15min").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  userIdIdx: index("notification_preferences_userId_idx").on(table.userId),
}));

export type NotificationPreference = typeof notificationPreferences.$inferSelect;
export type InsertNotificationPreference = typeof notificationPreferences.$inferInsert;

/**
 * Log of sent notifications
 */
export const notificationLogs = mysqlTable("notification_logs", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  sessionId: int("sessionId").notNull().references(() => sessions.id, { onDelete: "cascade" }),
  channel: varchar("channel", { length: 20 }).notNull(), // 'email', 'in_app', 'sms'
  timing: varchar("timing", { length: 20 }).notNull(), // '24h', '1h', '15min'
  status: varchar("status", { length: 20 }).notNull(), // 'sent', 'failed', 'pending'
  message: text("message"),
  sentAt: timestamp("sentAt").defaultNow().notNull(),
  readAt: timestamp("readAt"),
}, (table) => ({
  userIdIdx: index("notification_logs_userId_idx").on(table.userId),
  sessionIdIdx: index("notification_logs_sessionId_idx").on(table.sessionId),
}));

export type NotificationLog = typeof notificationLogs.$inferSelect;
export type InsertNotificationLog = typeof notificationLogs.$inferInsert;

/**
 * Trial reminder emails sent to parents from the admin Users page
 */
export const trialReminders = mysqlTable("trial_reminders", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  reminderNumber: int("reminderNumber").notNull(), // 1, 2, or 3
  status: varchar("status", { length: 20 }).notNull(), // "sent" or "failed"
  sentAt: timestamp("sentAt").defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index("trial_reminders_userId_idx").on(table.userId),
}));

export type TrialReminder = typeof trialReminders.$inferSelect;
export type InsertTrialReminder = typeof trialReminders.$inferInsert;

/**
 * SAT-specific tracking info per student — captured at signup (interest/target
 * score/planned test month/course type) and later filled in by admin
 * (completion date, confirmed test date)
 */
export const satStudentDetails = mysqlTable("sat_student_details", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }).unique(),
  interestType: varchar("interestType", { length: 100 }), // e.g. "SAT", "K12 Math", captured at signup
  targetScoreRange: varchar("targetScoreRange", { length: 50 }),
  plannedTestMonth: varchar("plannedTestMonth", { length: 20 }),
  courseType: varchar("courseType", { length: 50 }), // "regular" | "accelerated"
  courseStartDate: timestamp("courseStartDate"),
  courseCompletionDate: timestamp("courseCompletionDate"),
  satTestDate: timestamp("satTestDate"),
  satTestDate2: timestamp("satTestDate2"),
  satTestDate3: timestamp("satTestDate3"),
  parentNotes1: text("parentNotes1"),
  tutorNotes1: text("tutorNotes1"),
  parentNotes2: text("parentNotes2"),
  tutorNotes2: text("tutorNotes2"),
  parentNotes3: text("parentNotes3"),
    tutorNotes3: text("tutorNotes3"),
  tutorAssessment: text("tutorAssessment"), // JSON: topics, ratings, wrap-up
  trialIntakeSavedAt: timestamp("trialIntakeSavedAt"), // set when the tutor saves the trial intake pop-up
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  userIdIdx: index("sat_student_details_userId_idx").on(table.userId),
}));

export type SatStudentDetails = typeof satStudentDetails.$inferSelect;
export type InsertSatStudentDetails = typeof satStudentDetails.$inferInsert;

/**
 * In-app notifications for users
 */
export const inAppNotifications = mysqlTable("in_app_notifications", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 255 }).notNull(),
  message: text("message").notNull(),
  type: varchar("type", { length: 50 }).notNull(), // 'session_reminder', 'session_cancelled', etc.
  relatedId: int("relatedId"), // sessionId or other related entity
  isRead: boolean("isRead").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  readAt: timestamp("readAt"),
}, (table) => ({
  userIdIdx: index("in_app_notifications_userId_idx").on(table.userId),
  isReadIdx: index("in_app_notifications_isRead_idx").on(table.isRead),
}));

export type InAppNotification = typeof inAppNotifications.$inferSelect;
export type InsertInAppNotification = typeof inAppNotifications.$inferInsert;

export const tutorAssignmentRequests = mysqlTable("tutor_assignment_requests", {
  id: int("id").autoincrement().primaryKey(),
  parentId: int("parentId").notNull().references(() => users.id, { onDelete: "cascade" }),
  courseId: int("courseId").notNull().references(() => courses.id, { onDelete: "cascade" }),
  message: text("message"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  uniquePerCourse: uniqueIndex("tutor_request_parent_course_unique").on(table.parentId, table.courseId),
}));

export type TutorAssignmentRequest = typeof tutorAssignmentRequests.$inferSelect;
export type InsertTutorAssignmentRequest = typeof tutorAssignmentRequests.$inferInsert;

// Relations
export const usersRelations = relations(users, ({ one, many }) => ({
  tutorProfile: one(tutorProfiles, {
    fields: [users.id],
    references: [tutorProfiles.userId],
  }),
  parentProfile: one(parentProfiles, {
    fields: [users.id],
    references: [parentProfiles.userId],
  }),
  coordinatorProfile: one(coordinatorProfiles, {
    fields: [users.id],
    references: [coordinatorProfiles.userId],
  }),
  courses: many(courses),
  subscriptions: many(subscriptions),
  sessionsAsTutor: many(sessions, { relationName: "tutorSessions" }),
  sessionsAsParent: many(sessions, { relationName: "parentSessions" }),
  conversationsAsParent: many(conversations, { relationName: "parentConversations" }),
  conversationsAsTutor: many(conversations, { relationName: "tutorConversations" }),
  conversationsAsCoordinator: many(conversations, { relationName: "coordinatorConversations" }),
  messages: many(messages),
}));

export const tutorProfilesRelations = relations(tutorProfiles, ({ one }) => ({
  user: one(users, {
    fields: [tutorProfiles.userId],
    references: [users.id],
  }),
}));

export const parentProfilesRelations = relations(parentProfiles, ({ one }) => ({
  user: one(users, {
    fields: [parentProfiles.userId],
    references: [users.id],
  }),
}));

export const coordinatorProfilesRelations = relations(coordinatorProfiles, ({ one }) => ({
  user: one(users, {
    fields: [coordinatorProfiles.userId],
    references: [users.id],
  }),
}));

export const coursesRelations = relations(courses, ({ many }) => ({
  subscriptions: many(subscriptions),
  courseTutors: many(courseTutors),
}));

export const courseTutorsRelations = relations(courseTutors, ({ one }) => ({
  course: one(courses, {
    fields: [courseTutors.courseId],
    references: [courses.id],
  }),
  tutor: one(users, {
    fields: [courseTutors.tutorId],
    references: [users.id],
  }),
}));

export const subscriptionsRelations = relations(subscriptions, ({ one, many }) => ({
  parent: one(users, {
    fields: [subscriptions.parentId],
    references: [users.id],
  }),
  course: one(courses, {
    fields: [subscriptions.courseId],
    references: [courses.id],
  }),
  sessions: many(sessions),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  subscription: one(subscriptions, {
    fields: [sessions.subscriptionId],
    references: [subscriptions.id],
  }),
  tutor: one(users, {
    fields: [sessions.tutorId],
    references: [users.id],
  }),
  parent: one(users, {
    fields: [sessions.parentId],
    references: [users.id],
  }),
}));

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  parent: one(users, {
    fields: [conversations.parentId],
    references: [users.id],
  }),
  tutor: one(users, {
    fields: [conversations.tutorId],
    references: [users.id],
  }),
  coordinator: one(users, {
    fields: [conversations.coordinatorId],
    references: [users.id],
  }),
  messages: many(messages),
}));

export const messagesRelations = relations(messages, ({ one }) => ({
  conversation: one(conversations, {
    fields: [messages.conversationId],
    references: [conversations.id],
  }),
  sender: one(users, {
    fields: [messages.senderId],
    references: [users.id],
  }),
}));

export const paymentsRelations = relations(payments, ({ one }) => ({
  parent: one(users, {
    fields: [payments.parentId],
    references: [users.id],
  }),
  tutor: one(users, {
    fields: [payments.tutorId],
    references: [users.id],
  }),
  subscription: one(subscriptions, {
    fields: [payments.subscriptionId],
    references: [subscriptions.id],
  }),
  session: one(sessions, {
    fields: [payments.sessionId],
    references: [sessions.id],
  }),
}));

/**
 * Zoom meeting recordings table
 * Stores cloud recording metadata and transcripts from Zoom meetings
 */
export const zoomMeetingRecordings = mysqlTable("zoom_meeting_recordings", {
  id: varchar("id", { length: 255 }).primaryKey(), // Zoom recording UUID
  meetingId: varchar("meetingId", { length: 255 }).notNull(),
  sessionId: int("sessionId").references(() => sessions.id, { onDelete: "set null" }),
  topic: text("topic"),
  hostId: varchar("hostId", { length: 255 }),
  transcriptUrl: varchar("transcriptUrl", { length: 500 }),
  transcriptText: mediumtext("transcriptText"), // Plain text transcript
  rawTranscript: mediumtext("rawTranscript"), // VTT format transcript
  durationMinutes: int("durationMinutes"),
  recordedAt: timestamp("recordedAt"),
  processedAt: timestamp("processedAt"),
  status: mysqlEnum("status", ["pending", "processing", "completed", "failed"]).default("pending").notNull(),
  errorMessage: text("errorMessage"),
  shareUrl: text("shareUrl"), // Zoom share URL for recordings
  attendance: text("attendance"), // JSON: participant join/leave times
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  meetingIdIdx: index("zoom_recordings_meetingId_idx").on(table.meetingId),
  sessionIdIdx: index("zoom_recordings_sessionId_idx").on(table.sessionId),
  statusIdx: index("zoom_recordings_status_idx").on(table.status),
}));

export type ZoomMeetingRecording = typeof zoomMeetingRecordings.$inferSelect;
export type InsertZoomMeetingRecording = typeof zoomMeetingRecordings.$inferInsert;

/**
 * AI-generated insights from session transcripts
 * Stores summaries, homework, and progress reports generated by Gemini AI
 */
export const sessionAIInsights = mysqlTable("session_ai_insights", {
  id: int("id").autoincrement().primaryKey(),
  recordingId: varchar("recordingId", { length: 255 }).references(() => zoomMeetingRecordings.id, { onDelete: "cascade" }),
  sessionId: int("sessionId").references(() => sessions.id, { onDelete: "set null" }),
  summary: mediumtext("summary"), // AI-generated session summary
  homework: mediumtext("homework"), // AI-generated homework/action items
  studentProgress: mediumtext("studentProgress"), // AI-generated progress assessment
  keyTopics: text("keyTopics"), // JSON array of key topics discussed
  generatedAt: timestamp("generatedAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  // Rubric grading fields (1–4 scale per criterion)
  rubricAcademicEfficiency: int("rubricAcademicEfficiency"),
  rubricInstructionalQuality: int("rubricInstructionalQuality"),
  rubricStrategyInsight: int("rubricStrategyInsight"),
  rubricSynthesisBranding: int("rubricSynthesisBranding"),
  rubricEvidence: text("rubricEvidence"), // JSON: { criterion, score, evidence }[]
  rubricOverallScore: decimal("rubricOverallScore", { precision: 3, scale: 2 }),
  rubricGradedAt: timestamp("rubricGradedAt"),
  rubricTranscriptQuality: varchar("rubricTranscriptQuality", { length: 10 }), // "high"|"medium"|"low"
  rubricTranscriptQualityReason: text("rubricTranscriptQualityReason"),
  rubricEngagementData: text("rubricEngagementData"), // JSON: { studentParticipationRate, studentRole, studentCriticalThinking, tutorParticipationRate, tutorRole, tutorInstructionalStyle }
}, (table) => ({
  recordingIdIdx: index("session_ai_insights_recordingId_idx").on(table.recordingId),
  sessionIdIdx: index("session_ai_insights_sessionId_idx").on(table.sessionId),
}));

export type SessionAIInsight = typeof sessionAIInsights.$inferSelect;
export type InsertSessionAIInsight = typeof sessionAIInsights.$inferInsert;

// Relations for Zoom tables
export const zoomMeetingRecordingsRelations = relations(zoomMeetingRecordings, ({ one, many }) => ({
  session: one(sessions, {
    fields: [zoomMeetingRecordings.sessionId],
    references: [sessions.id],
  }),
  aiInsights: many(sessionAIInsights),
}));

export const sessionAIInsightsRelations = relations(sessionAIInsights, ({ one }) => ({
  recording: one(zoomMeetingRecordings, {
    fields: [sessionAIInsights.recordingId],
    references: [zoomMeetingRecordings.id],
  }),
  session: one(sessions, {
    fields: [sessionAIInsights.sessionId],
    references: [sessions.id],
  }),
}));

// ============ Session Quizzes ============

export type QuizQuestion = {
  id: string;
  question: string;
  options: [string, string, string, string];
  correctAnswer: 0 | 1 | 2 | 3;
};

export const sessionQuizzes = mysqlTable("session_quizzes", {
  id: int("id").autoincrement().primaryKey(),
  sessionId: int("sessionId").notNull().references(() => sessions.id, { onDelete: "cascade" }),
  courseId: int("courseId").references(() => courses.id, { onDelete: "set null" }),
  tutorId: int("tutorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  parentId: int("parentId").notNull().references(() => users.id, { onDelete: "cascade" }),
  questions: text("questions").notNull(), // JSON: QuizQuestion[]
  status: mysqlEnum("session_quiz_status", ["draft", "approved", "completed"]).default("draft").notNull(),
  assignedAt: timestamp("assignedAt"),
  completedAt: timestamp("completedAt"),
  parentNotified: boolean("parentNotified").default(false).notNull(),
  score: int("score"),          // 0-100 percentage, null until completed
  correctCount: int("correctCount"),
  totalCount: int("totalCount"),
  studentAnswers: text("studentAnswers"), // JSON: number[] — selected option index per question
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  sessionIdIdx: index("session_quizzes_sessionId_idx").on(table.sessionId),
  tutorIdIdx: index("session_quizzes_tutorId_idx").on(table.tutorId),
  parentIdIdx: index("session_quizzes_parentId_idx").on(table.parentId),
  courseIdIdx: index("session_quizzes_courseId_idx").on(table.courseId),
  sessionUniqueIdx: uniqueIndex("session_quizzes_session_unique").on(table.sessionId),
}));

export type SessionQuiz = typeof sessionQuizzes.$inferSelect;
export type InsertSessionQuiz = typeof sessionQuizzes.$inferInsert;

// ============ Referrals ============

export const referrals = mysqlTable("referrals", {
  id: int("id").autoincrement().primaryKey(),
  referrerId: int("referrerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  invitedEmail: varchar("invitedEmail", { length: 320 }).notNull(),
  referredUserId: int("referredUserId").references(() => users.id, { onDelete: "set null" }),
  status: mysqlEnum("referral_status", ["pending", "signed_up", "rewarded"]).default("pending").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  referrerIdx: index("referrals_referrer_idx").on(table.referrerId),
  invitedEmailIdx: index("referrals_invitedEmail_idx").on(table.invitedEmail),
  referrerEmailUnique: uniqueIndex("referrals_referrer_email_unique").on(table.referrerId, table.invitedEmail),
}));

export type Referral = typeof referrals.$inferSelect;
export type InsertReferral = typeof referrals.$inferInsert;

// ============ Coupons ============

export const coupons = mysqlTable("coupons", {
  id: int("id").autoincrement().primaryKey(),
  code: varchar("code", { length: 16 }).notNull().unique(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  // Fixed-amount discount — amount determined at enrollment based on course price tier
  discountAmountUsd: decimal("discountAmountUsd", { precision: 10, scale: 2 }).default("0.00").notNull(),
  discountAmountInr: decimal("discountAmountInr", { precision: 10, scale: 2 }).default("0.00").notNull(),
  isUsed: boolean("isUsed").default(false).notNull(),
  usedAt: timestamp("usedAt"),
  sourceReferralId: int("sourceReferralId").references(() => referrals.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  codeIdx: uniqueIndex("coupons_code_idx").on(table.code),
  userIdIdx: index("coupons_userId_idx").on(table.userId),
}));

export type Coupon = typeof coupons.$inferSelect;
export type InsertCoupon = typeof coupons.$inferInsert;

// ============ Referral Settings ============
// Admin-configurable discount tiers for referral coupons

export const referralSettings = mysqlTable("referral_settings", {
  id: int("id").autoincrement().primaryKey(),
  // Price tier upper bound in USD (null = no upper bound, i.e. highest tier)
  maxPriceUsd: decimal("maxPriceUsd", { precision: 10, scale: 2 }),
  discountAmountUsd: decimal("discountAmountUsd", { precision: 10, scale: 2 }).notNull(),
  discountAmountInr: decimal("discountAmountInr", { precision: 10, scale: 2 }).notNull(),
  // Display label e.g. "Up to $500", "$501–$1000", "Above $1000"
  label: varchar("label", { length: 100 }).notNull(),
  sortOrder: int("sortOrder").notNull().default(0),
  updatedAt: timestamp("updatedAt").defaultNow().notNull().onUpdateNow(),
});

export type ReferralSetting = typeof referralSettings.$inferSelect;
export type InsertReferralSetting = typeof referralSettings.$inferInsert;

// ============ File Management ============

export const courseFiles = mysqlTable("course_files", {
  id: int("id").autoincrement().primaryKey(),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description"),
  courseId: int("courseId").references(() => courses.id, { onDelete: "set null" }),
  fileUrl: varchar("fileUrl", { length: 1000 }).notNull(),
  fileKey: varchar("fileKey", { length: 500 }).notNull(),
  fileType: varchar("fileType", { length: 100 }).notNull(),
  fileSize: int("fileSize").notNull(),
  fileName: varchar("fileName", { length: 255 }).notNull(),
  uploadedBy: int("uploadedBy").notNull().references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => ({
  uploadedByIdx: index("course_files_uploadedBy_idx").on(table.uploadedBy),
  courseIdIdx: index("course_files_courseId_idx").on(table.courseId),
}));

export type CourseFile = typeof courseFiles.$inferSelect;
export type InsertCourseFile = typeof courseFiles.$inferInsert;

export const courseFileAssignments = mysqlTable("course_file_assignments", {
  id: int("id").autoincrement().primaryKey(),
  fileId: int("fileId").notNull().references(() => courseFiles.id, { onDelete: "cascade" }),
  tutorId: int("tutorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  assignedBy: int("assignedBy").notNull().references(() => users.id, { onDelete: "restrict" }),
  assignedAt: timestamp("assignedAt").defaultNow().notNull(),
}, (table) => ({
  fileIdIdx: index("cfa_fileId_idx").on(table.fileId),
  tutorIdIdx: index("cfa_tutorId_idx").on(table.tutorId),
  uniqueAssignment: uniqueIndex("cfa_unique").on(table.fileId, table.tutorId),
}));

export type CourseFileAssignment = typeof courseFileAssignments.$inferSelect;
export type InsertCourseFileAssignment = typeof courseFileAssignments.$inferInsert;

export const tutorFileAssignments = mysqlTable("tutor_file_assignments", {
  id: int("id").autoincrement().primaryKey(),
  fileId: int("fileId").notNull().references(() => courseFiles.id, { onDelete: "cascade" }),
  parentId: int("parentId").notNull().references(() => users.id, { onDelete: "cascade" }),
  tutorId: int("tutorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  subscriptionId: int("subscriptionId").references(() => subscriptions.id, { onDelete: "cascade" }),
  assignedAt: timestamp("assignedAt").defaultNow().notNull(),
}, (table) => ({
  fileIdIdx: index("tfa_fileId_idx").on(table.fileId),
  parentIdIdx: index("tfa_parentId_idx").on(table.parentId),
  tutorIdIdx: index("tfa_tutorId_idx").on(table.tutorId),
  uniqueAssignment: uniqueIndex("tfa_unique").on(table.fileId, table.subscriptionId, table.tutorId),
}));

export type TutorFileAssignment = typeof tutorFileAssignments.$inferSelect;
export type InsertTutorFileAssignment = typeof tutorFileAssignments.$inferInsert;

export const courseFilesRelations = relations(courseFiles, ({ one, many }) => ({
  uploadedByUser: one(users, {
    fields: [courseFiles.uploadedBy],
    references: [users.id],
  }),
  course: one(courses, {
    fields: [courseFiles.courseId],
    references: [courses.id],
  }),
  tutorAssignments: many(courseFileAssignments),
  parentAssignments: many(tutorFileAssignments),
}));

export const courseFileAssignmentsRelations = relations(courseFileAssignments, ({ one }) => ({
  file: one(courseFiles, {
    fields: [courseFileAssignments.fileId],
    references: [courseFiles.id],
  }),
  tutor: one(users, {
    fields: [courseFileAssignments.tutorId],
    references: [users.id],
    relationName: "fileAssignmentTutor",
  }),
  assignedByUser: one(users, {
    fields: [courseFileAssignments.assignedBy],
    references: [users.id],
    relationName: "fileAssignmentAdmin",
  }),
}));

export const tutorFileAssignmentsRelations = relations(tutorFileAssignments, ({ one }) => ({
  file: one(courseFiles, {
    fields: [tutorFileAssignments.fileId],
    references: [courseFiles.id],
  }),
  parent: one(users, {
    fields: [tutorFileAssignments.parentId],
    references: [users.id],
    relationName: "tutorFileAssignmentParent",
  }),
  tutor: one(users, {
    fields: [tutorFileAssignments.tutorId],
    references: [users.id],
    relationName: "tutorFileAssignmentTutor",
  }),
}));


export const leads = mysqlTable("leads", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  parentName: varchar("parentName", { length: 255 }).notNull(),
  email: varchar("email", { length: 255 }).notNull(),
  phone: varchar("phone", { length: 50 }).notNull(),
  status: varchar("status", { length: 20 }).default("new").notNull(),
  message: text("message"),
  bestAvailability: text("bestAvailability"),
  syncedToSheet: boolean("syncedToSheet").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Lead = typeof leads.$inferSelect;
export type InsertLead = typeof leads.$inferInsert;

export const acuityEmailAliases = mysqlTable("acuity_email_aliases", {
  id: int("id").autoincrement().primaryKey(),
  acuityEmail: varchar("acuityEmail", { length: 320 }).notNull().unique(),
  userId: int("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  acuityEmailIdx: index("acuity_email_aliases_email_idx").on(table.acuityEmail),
  userIdx: index("acuity_email_aliases_user_idx").on(table.userId),
}));

export type AcuityEmailAlias = typeof acuityEmailAliases.$inferSelect;


export const freeTrialRequests = mysqlTable("free_trial_requests", {
  id: int("id").autoincrement().primaryKey(),
  parentName: varchar("parentName", { length: 255 }).notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  phone: varchar("phone", { length: 50 }),
  students: text("students").notNull(), // JSON: [{ name, grade }]
  timezone: varchar("timezone", { length: 100 }).notNull(),
  trialDate: varchar("trialDate", { length: 10 }).notNull(), // YYYY-MM-DD
  status: varchar("status", { length: 20 }).default("new").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type FreeTrialRequest = typeof freeTrialRequests.$inferSelect;


export const satFeedbackResponses = mysqlTable("sat_feedback_responses", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  contact: varchar("contact", { length: 320 }).notNull(),
  prepFeeling: varchar("prepFeeling", { length: 50 }),
  moreInFuture: text("moreInFuture"),
  topicsHelp: text("topicsHelp"),
  targetScore: varchar("targetScore", { length: 20 }),
  biggestChallenge: varchar("biggestChallenge", { length: 50 }),
  referrals: text("referrals"),
  paidInterest: varchar("paidInterest", { length: 30 }).notNull(),
  testDate: varchar("testDate", { length: 100 }),
  paidWants: text("paidWants"),
  contactMethod: varchar("contactMethod", { length: 20 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => ({
  createdIdx: index("sat_feedback_created_idx").on(table.createdAt),
}));

export type SatFeedbackResponse = typeof satFeedbackResponses.$inferSelect;


export const trialWelcomeMessages = mysqlTable("trial_welcome_messages", {
  id: int("id").autoincrement().primaryKey(),
  tutorId: int("tutorId").notNull().references(() => users.id, { onDelete: "cascade" }),
  parentId: int("parentId").notNull().references(() => users.id, { onDelete: "cascade" }),
  studentKey: varchar("studentKey", { length: 191 }).notNull(),
  studentName: varchar("studentName", { length: 255 }).notNull(),
  sessionId: int("sessionId"),
  conversationId: int("conversationId"),
  messageId: int("messageId"),
  emailStatus: varchar("emailStatus", { length: 20 }).default("pending").notNull(),
  sentAt: timestamp("sentAt").defaultNow().notNull(),
}, (table) => ({
  trialWelcomeUnique: uniqueIndex("trial_welcome_unique").on(table.tutorId, table.parentId, table.studentKey),
  parentIdIdx: index("trial_welcome_parentId_idx").on(table.parentId),
}));

export const satTrialIntake = mysqlTable("sat_trial_intake", {
  id: int("id").autoincrement().primaryKey(),
  acuityId: varchar("acuityId", { length: 50 }).notNull().unique(),
  tutorId: int("tutorId").notNull(),
  parentEmail: varchar("parentEmail", { length: 500 }),
  studentFirstName: varchar("studentFirstName", { length: 200 }),
  studentLastName: varchar("studentLastName", { length: 200 }),
  details: text("details"), // JSON: whole saved form (assessment, dates, notes)
  savedAt: timestamp("savedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});