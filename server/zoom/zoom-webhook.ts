/**
 * Zoom Webhook Handler
 *
 * Receives webhooks from Zoom when recordings (and later their transcripts) are completed.
 * The recording is linked to its session even if the transcript is not ready yet.
 */

import type { Request, Response } from "express";
import crypto from "crypto";
import { ENV } from "../_core/env";
import { fetchZoomTranscript, getZoomRecording } from "./zoom-service";
import { getDb, resolveSessionForZoomRecording } from "../db";
import { zoomMeetingRecordings, InsertZoomMeetingRecording } from "../../drizzle/schema";

// Very short recordings without a transcript are usually accidental starts.
// Linking them could hide the real class recording, so they are skipped.
const MIN_MINUTES_WITHOUT_TRANSCRIPT = 5;

type ZoomWebhookEvent = {
  event: string;
  payload: {
    account_id: string;
    object: {
      uuid: string;
      id: number;
      host_id: string;
      topic: string;
      type: number;
      start_time: string;
      duration: number;
      timezone: string;
      recording_files?: Array<{
        id: string;
        recording_start: string;
        recording_end: string;
        file_type: string;
        file_size: number;
        download_url: string;
      }>;
    };
  };
  event_ts: number;
};

/**
 * Verify Zoom webhook signature
 * https://developers.zoom.us/docs/api/rest/webhook-reference/#verify-webhook-events
 */
function verifyZoomWebhookSignature(
  payload: string,
  signature: string | undefined,
  timestamp: string | undefined
): boolean {
  if (!ENV.zoomWebhookSecret) {
    console.error('[Zoom Webhook] ZOOM_WEBHOOK_SECRET is not configured');
    return false;
  }

  if (!signature || !timestamp) {
    console.error('[Zoom Webhook] Missing signature or timestamp headers');
    return false;
  }

  // Construct the message to sign
  const message = `v0:${timestamp}:${payload}`;

  // Create HMAC signature
  const hmac = crypto.createHmac('sha256', ENV.zoomWebhookSecret);
  hmac.update(message);
  const expectedSignature = `v0=${hmac.digest('hex')}`;

  // Compare signatures
  return crypto.timingSafeEqual(
    Buffer.from(expectedSignature),
    Buffer.from(signature)
  );
}

/**
 * Handle Zoom webhook events
 */
export async function handleZoomWebhook(req: Request, res: Response) {
  try {
    const signature = req.headers['x-zm-signature'] as string | undefined;
    const timestamp = req.headers['x-zm-request-timestamp'] as string | undefined;
    const payload = JSON.stringify(req.body);

    // Verify webhook signature
    if (!verifyZoomWebhookSignature(payload, signature, timestamp)) {
      console.error('[Zoom Webhook] Invalid signature');
      return res.status(401).json({ error: 'Invalid signature' });
    }

    const event: ZoomWebhookEvent = req.body;

    console.log('[Zoom Webhook] Received event:', event.event);

    // Handle URL validation (Zoom sends this to verify your endpoint)
    if (event.event === 'endpoint.url_validation') {
      const plainToken = req.body.payload.plainToken;
      const encryptedToken = crypto
        .createHmac('sha256', ENV.zoomWebhookSecret || '')
        .update(plainToken)
        .digest('hex');

      return res.status(200).json({
        plainToken,
        encryptedToken,
      });
    }

    // Recording ready, or its transcript ready (Zoom sends that later)
    if (
      event.event === 'recording.completed' ||
      event.event === 'recording.transcript_completed'
    ) {
      // Process asynchronously (don't block webhook response)
      processRecording(event).catch(error => {
        console.error('[Zoom Webhook] Error processing recording:', error);
      });

      return res.status(200).json({ success: true });
    }

    // Handle other events
    console.log('[Zoom Webhook] Unhandled event type:', event.event);
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('[Zoom Webhook] Error handling webhook:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

/**
 * Link the recording to its session and store the transcript if available
 */
async function processRecording(event: ZoomWebhookEvent) {
  const { uuid, id: meetingId, topic, host_id, start_time, duration } = event.payload.object;

  console.log(`[Zoom Webhook] Processing recording for meeting ${meetingId}`);

  const db = await getDb();
  if (!db) {
    console.error('[Zoom Webhook] Database not available');
    return;
  }

  // Save a failure without downgrading a row that is already completed
  const markFailed = async (errorMessage: string) => {
    await db.insert(zoomMeetingRecordings).values({
      id: uuid,
      meetingId: String(meetingId),
      topic,
      hostId: host_id,
      recordedAt: new Date(start_time),
      durationMinutes: Math.round(duration),
      status: 'failed',
      errorMessage,
    } as InsertZoomMeetingRecording).onDuplicateKeyUpdate({
      set: { errorMessage }
    });
  };

  try {
    const recording = await getZoomRecording(uuid);
    const recordedAt = new Date(recording.start_time);
    const durationMinutes = Math.round(recording.duration);

    // The transcript is optional: a missing one must not block the video
    let transcript: Awaited<ReturnType<typeof fetchZoomTranscript>> | null = null;
    try {
      transcript = await fetchZoomTranscript(uuid);
    } catch (err) {
      console.warn(
        `[Zoom Webhook] No transcript yet for uuid=${uuid}: ` +
        (err instanceof Error ? err.message : String(err))
      );
    }

    if (!transcript && durationMinutes < MIN_MINUTES_WITHOUT_TRANSCRIPT) {
      await markFailed(`Recording too short (${durationMinutes} min) and no transcript`);
      return;
    }

    // Resolve which session this recording belongs to by timestamp proximity
    const matchResult = await resolveSessionForZoomRecording({
      meetingId: String(meetingId),
      hostId: recording.host_id,
      recordingStartTime: recordedAt,
      durationMinutes,
    });

    console.log(
      `[Zoom Webhook] Session match for uuid=${uuid} meetingId=${meetingId}: ` +
      `tutorId=${matchResult.tutorId} sessionId=${matchResult.sessionId} reason=${matchResult.reason}`
    );

    if (matchResult.reason !== 'matched') {
      const errorMessage =
        matchResult.reason === 'no_tutor_found'
          ? `No tutor profile found for Zoom meetingId ${meetingId} (hostId: ${recording.host_id})`
          : matchResult.reason === 'ambiguous'
          ? `Ambiguous session match near ${recording.start_time} for tutorId ${matchResult.tutorId}: two sessions equidistant within 30-minute window`
          : `No session found within 30 minutes of recording start ${recording.start_time} for tutorId ${matchResult.tutorId}`;

      console.warn(`[Zoom Webhook] ${errorMessage}`);
      await markFailed(errorMessage);
      return;
    }

    const saved = {
      sessionId: matchResult.sessionId,
      transcriptText: transcript?.transcript,
      rawTranscript: transcript?.rawTranscript,
      processedAt: new Date(),
      status: 'completed' as const,
      shareUrl: recording.share_url,
      errorMessage: null,
    };

    await db.insert(zoomMeetingRecordings).values({
      id: uuid,
      meetingId: String(meetingId),
      topic: recording.topic,
      hostId: recording.host_id,
      durationMinutes,
      recordedAt,
      ...saved,
    } as InsertZoomMeetingRecording).onDuplicateKeyUpdate({
      set: saved
    });

    console.log(`[Zoom Webhook] Successfully processed recording ${uuid}, linked to session ${matchResult.sessionId}`);

    // TODO: Trigger AI processing here (generate summary, homework, progress)
    // await generateAIInsights(uuid, transcript?.transcript);

  } catch (error) {
    console.error(`[Zoom Webhook] Error processing recording ${uuid}:`, error);
    await markFailed(error instanceof Error ? error.message : 'Unknown error');
  }
}