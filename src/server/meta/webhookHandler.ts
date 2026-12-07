import crypto from 'node:crypto';
import { Request, Response } from 'express';
import { getDb } from '../db/database.ts';
import { generateId, verifyMetaWebhookSignature } from '../security/crypto.ts';
import { enqueueJob } from '../jobs/jobQueue.ts';

export function handleMetaWebhookVerify(req: Request, res: Response): void {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  const expectedToken = process.env.META_WEBHOOK_VERIFY_TOKEN?.trim();
  if (!expectedToken) {
    res.status(503).send('META_WEBHOOK_VERIFY_TOKEN is not configured');
    return;
  }

  if (mode === 'subscribe' && token === expectedToken && typeof challenge === 'string') {
    res.status(200).send(challenge);
    return;
  }

  res.status(403).send('Forbidden: Webhook verification failed');
}

export function handleMetaWebhookEvent(req: Request, res: Response): void {
  const signature = req.headers['x-hub-signature-256'] as string | undefined;
  const appSecret = process.env.META_APP_SECRET?.trim();
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody ?? JSON.stringify(req.body ?? {});

  const signatureValid = verifyMetaWebhookSignature(rawBody, signature, appSecret);
  if (appSecret && !signatureValid) {
    const db = getDb();
    db.prepare(
      `INSERT INTO webhook_events (id, event_object, signature_valid, payload_json, status, error_message)
       VALUES (?, ?, 0, ?, 'REJECTED', 'Invalid X-Hub-Signature-256')`
    ).run(generateId('whk'), String(req.body?.object || 'unknown'), JSON.stringify(req.body ?? {}));

    res.status(401).json({ error: 'Invalid webhook signature' });
    return;
  }

  const db = getDb();
  const body = (req.body ?? {}) as {
    object?: string;
    entry?: Array<{
      id?: string;
      changes?: Array<{ field?: string; value?: Record<string, any> }>;
      messaging?: Array<Record<string, any>>;
    }>;
  };

  // Replay protection via SHA-256 payload digest inside a 24-hour window
  const payloadHash = crypto.createHash('sha256').update(rawBody).digest('hex');
  const recentReplay = db
    .prepare(
      `SELECT id FROM webhook_events
       WHERE payload_hash = ? AND status IN ('RECEIVED', 'PROCESSED')
         AND received_at >= datetime('now', '-24 hours')
       LIMIT 1`
    )
    .get(payloadHash) as { id: string } | undefined;

  if (recentReplay) {
    res.status(200).json({ received: true, deduplicatedReplay: true, originalEventId: recentReplay.id });
    return;
  }

  const eventId = generateId('whk');
  let matchedWorkspaceId: string | null = null;
  let matchedPageId: string | null = null;

  const firstEntryId = body.entry?.[0]?.id;
  if (firstEntryId) {
    const page = db
      .prepare('SELECT id, workspace_id FROM facebook_pages WHERE meta_page_id = ? LIMIT 1')
      .get(firstEntryId) as { id: string; workspace_id: string } | undefined;
    if (page) {
      matchedPageId = page.id;
      matchedWorkspaceId = page.workspace_id;
    }
  }

  db.prepare(
    `INSERT INTO webhook_events (id, workspace_id, page_id, event_object, signature_valid, payload_json, payload_hash, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'RECEIVED')`
  ).run(
    eventId,
    matchedWorkspaceId,
    matchedPageId,
    body.object || 'page',
    signatureValid ? 1 : 0,
    JSON.stringify(body),
    payloadHash
  );

  if (matchedWorkspaceId && matchedPageId) {
    enqueueJob({
      workspaceId: matchedWorkspaceId,
      pageId: matchedPageId,
      jobType: 'WEBHOOK_PROCESSING',
      payload: { webhookEventId: eventId },
      idempotencyKey: `webhook_${eventId}`,
    });
  }

  res.status(200).json({ received: true, eventId });
}
