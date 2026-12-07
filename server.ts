import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { initDatabase } from './src/server/db/database.ts';
import { createApiRouter } from './src/server/routes/api.ts';
import { completeMetaOAuthCallback, MetaOAuthError, validateMetaStartupConfig } from './src/server/meta/metaClient.ts';
import { handleMetaWebhookEvent, handleMetaWebhookVerify } from './src/server/meta/webhookHandler.ts';
import { rateLimitMiddleware, securityHeadersMiddleware } from './src/server/middleware/security.ts';
import { startBackgroundWorker, stopBackgroundWorker } from './src/server/jobs/worker.ts';
import { MEDIA_DIR, ensureMediaDir, resolveMediaPath } from './src/server/mediaStore.ts';

function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function serializeForScript(payload: unknown): string {
  return JSON.stringify(payload).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

// Desktop (Tauri) OAuth return path: the system browser has no window.opener,
// so hand the result back to the app through the registered meridian:// scheme.
function deepLinkUrlForPayload(payload: unknown): string {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `meridian://meta-oauth?d=${b64}`;
}

export function registerMetaCallbackRoutes(app: express.Express) {
  // Official Meta OAuth popup callback (supports primary & /api paths + trailing slash variations)
  app.get(
    ['/auth/meta/callback', '/auth/meta/callback/', '/api/integrations/meta/callback', '/api/integrations/meta/callback/'],
    async (req, res) => {
      const code = req.query.code ? String(req.query.code) : undefined;
      const state = req.query.state ? String(req.query.state) : undefined;
      const error = req.query.error ? String(req.query.error) : undefined;
      const errorReason = req.query.error_reason ? String(req.query.error_reason) : undefined;
      const errorDescription = req.query.error_description ? String(req.query.error_description) : undefined;

      try {
        const origin = `${req.protocol}://${req.get('host')}`;
        const result = await completeMetaOAuthCallback({
          code,
          state,
          error,
          errorReason,
          errorDescription,
          origin,
        });
        const payload = {
          type: 'META_OAUTH_SUCCESS',
          connectionId: result.connectionId,
          metaUserName: result.metaUserName,
          pagesDiscovered: result.pagesDiscovered,
          grantedScopes: result.grantedScopes,
          declinedScopes: result.declinedScopes,
          noEligiblePages: result.noEligiblePages,
        };
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(`<!doctype html>
<html><body style="font-family:system-ui,sans-serif;background:#060c12;color:#f8fafc;padding:24px;">
  <h3>Facebook Account Connected</h3>
  <p>Authenticated as ${escapeHtml(result.metaUserName)}. Discovered ${Number(result.pagesDiscovered)} Page(s). Returning to Meridian Social AI...</p>
  <script>
    (function () {
      var payload = ${serializeForScript(payload)};
      if (window.opener) {
        window.opener.postMessage(payload, '*');
        setTimeout(function () { window.close(); }, 350);
      } else {
        window.location.href = ${JSON.stringify(deepLinkUrlForPayload(payload))};
      }
    })();
  </script>
</body></html>`);
      } catch (err: unknown) {
        const isMetaErr = err instanceof MetaOAuthError;
        const status = isMetaErr ? err.httpStatus : 500;
        const codeStr = isMetaErr ? err.code : 'OAUTH_ERROR';
        const message = err instanceof Error ? err.message : 'Meta authorization failed';
        const recoverableAction = isMetaErr ? err.recoverableAction : 'reconnect';

        const payload = {
          type: 'META_OAUTH_ERROR',
          code: codeStr,
          error: message,
          recoverableAction,
        };
        res.status(status).setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(`<!doctype html>
<html><body style="font-family:system-ui,sans-serif;background:#060c12;color:#f8fafc;padding:24px;">
  <h3>${codeStr === 'USER_CANCELLED' ? 'Facebook Connection Cancelled' : 'Meta Connection Could Not Complete'}</h3>
  <p>${escapeHtml(message)}</p>
  <script>
    (function () {
      var payload = ${serializeForScript(payload)};
      if (window.opener) {
        window.opener.postMessage(payload, '*');
        setTimeout(function () { window.close(); }, 1400);
      } else {
        window.location.href = ${JSON.stringify(deepLinkUrlForPayload(payload))};
      }
    })();
  </script>
</body></html>`);
      }
    }
  );
}

export async function createAppServer() {
  initDatabase();
  validateMetaStartupConfig();

  const app = express();
  app.set('trust proxy', 1);
  app.use(securityHeadersMiddleware);

  // Capture raw body buffer for Meta X-Hub-Signature-256 verification
  app.use(
    express.json({
      limit: '16mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  // Raw binary media upload parser for images, videos, and Messenger attachments up to 105MB
  app.use(
    '/api/media/upload-binary',
    express.raw({
      limit: '105mb',
      type: [
        'image/*',
        'video/*',
        'audio/*',
        'application/pdf',
        'text/plain',
        'text/csv',
        'application/zip',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/octet-stream',
      ],
    })
  );

  app.use('/api', rateLimitMiddleware());

  // Official Meta Webhooks (public endpoints authenticated by verify_token / X-Hub-Signature-256)
  app.get('/api/webhooks/meta', handleMetaWebhookVerify);
  app.post('/api/webhooks/meta', handleMetaWebhookEvent);

  registerMetaCallbackRoutes(app);

  // Confined media serving route for generated thumbnails & uploaded brand assets
  ensureMediaDir();
  app.get('/api/media/:filename', (req, res) => {
    const mediaPath = resolveMediaPath(String(req.params.filename || ''));
    if (!mediaPath || !fs.existsSync(mediaPath)) {
      res.status(404).json({ error: 'Media asset not found' });
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (mediaPath.endsWith('.svg')) {
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:");
    } else if (/\.(pdf|txt|csv|zip|docx)$/i.test(mediaPath)) {
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(mediaPath)}"`);
    }
    res.sendFile(mediaPath);
  });

  // Main API router
  app.use('/api', createApiRouter());

  // Mount Vite middleware in development or static dist in production
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  return app;
}

function resolveServerPort(): number {
  const portArgIdx = process.argv.findIndex((arg) => arg === '--port' || arg === '-p');
  if (portArgIdx !== -1 && process.argv[portArgIdx + 1]) {
    const val = Number(process.argv[portArgIdx + 1]);
    if (!Number.isNaN(val) && val > 0) return val;
  }
  if (process.env.DEFAULT_APP_PORT) {
    const val = Number(process.env.DEFAULT_APP_PORT);
    if (!Number.isNaN(val) && val > 0) return val;
  }
  if (process.env.PORT && process.env.PORT !== '8080') {
    const val = Number(process.env.PORT);
    if (!Number.isNaN(val) && val > 0) return val;
  }
  return 3000;
}

const isMain =
  Boolean(process.argv[1]) &&
  (path.resolve(process.argv[1]) === path.resolve(import.meta.filename || '') ||
    process.argv[1].endsWith('server.ts') ||
    process.argv[1].endsWith('server.js'));

if (isMain) {
  const port = resolveServerPort();
  createAppServer()
    .then((app) => {
      const server = app.listen(port, '0.0.0.0', () => {
        console.log(`Meridian Social AI listening on http://0.0.0.0:${port}`);
        startBackgroundWorker();
      });

      const shutdown = () => {
        stopBackgroundWorker();
        server.close(() => process.exit(0));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('Fatal startup error:', err);
      process.exit(1);
    });
}
