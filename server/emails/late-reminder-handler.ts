/**
 * Logic for session.remindParentLate.
 * Sends the "student hasn't joined" email to the parent.
 * Never changes the session status.
 */

import { TRPCError } from '@trpc/server';
import * as db from '../db';
import {
  sendStudentLateReminder,
  getLateReminderCooldownRemainingMs,
  markLateReminderSent,
} from './late-student-reminder';

export async function remindParentStudentLate(
  callerId: number,
  sessionId: number,
  message?: string,
): Promise<{ success: true }> {
  const session = await db.getSessionById(sessionId);
  if (!session) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Session not found' });
  }

  if (session.tutorId !== callerId) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'Not authorized' });
  }

  if (session.status !== 'scheduled') {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Reminders can only be sent for scheduled sessions',
    });
  }

  if (session.scheduledAt > Date.now()) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'This session has not started yet',
    });
  }

  if (!session.parentId) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'No parent account is linked to this session',
    });
  }

  const remainingMs = getLateReminderCooldownRemainingMs(sessionId);
  if (remainingMs > 0) {
    const minutes = Math.ceil(remainingMs / 60000);
    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message: `A reminder was already sent. You can send another in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
    });
  }

  const parent = await db.getUserById(session.parentId);
  if (!parent?.email) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'No parent email on file for this session',
    });
  }

  const tutor = await db.getUserById(session.tutorId);
  const tutorName =
    `${(tutor as any)?.firstName || ''} ${(tutor as any)?.lastName || ''}`.trim() ||
    tutor?.name ||
    '';

  const sent = await sendStudentLateReminder({
    parentEmail: parent.email,
    tutorName,
    message,
  });

  if (!sent) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Could not send the reminder email. Please try again.',
    });
  }

  markLateReminderSent(sessionId);
  console.log('[Late Reminder] Sent to parent:', parent.email, 'session:', sessionId);
  return { success: true };
}