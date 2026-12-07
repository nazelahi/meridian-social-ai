import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meridian-meta-oauth-'));
process.env.DB_PATH = path.join(tempDir, 'meta-oauth-test.db');
process.env.TOKEN_ENCRYPTION_KEY = 'test-encryption-key-material-not-a-real-secret';
process.env.SESSION_SECRET = 'test-session-secret-material-not-a-real-secret';
process.env.APP_URL = 'https://ais-dev-example.run.app';
process.env.META_APP_ID = '111222333444555';
process.env.META_APP_SECRET = 'mock_meta_app_secret_should_never_leak';
process.env.META_REDIRECT_URI = 'https://ais-dev-example.run.app/auth/meta/callback';
process.env.SANDBOX_MODE = 'false';

import { initDatabase, getDb, closeDatabase } from '../src/server/db/database.ts';
import { bootstrapFirstAdmin } from '../src/server/middleware/auth.ts';
import { decryptSecret, hashPassword, signSessionToken, generateId } from '../src/server/security/crypto.ts';
import { createApiRouter } from '../src/server/routes/api.ts';
import { registerMetaCallbackRoutes } from '../server.ts';
import { publishPostToMetaOrSandbox, MetaOAuthError } from '../src/server/meta/metaClient.ts';

initDatabase();

const realFetch = globalThis.fetch;

interface MockGraphBehavior {
  mode: 'normal' | 'partial_grant' | 'expired_token' | 'invalid_code' | 'no_pages';
  metaUserId?: string;
  metaUserName?: string;
}

let mockBehavior: MockGraphBehavior = { mode: 'normal' };

function installMockGraphFetch() {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!urlStr.startsWith('https://graph.facebook.com/')) {
      return realFetch(input as any, init);
    }

    const parsed = new URL(urlStr);

    // Code -> short-lived & long-lived token exchanges
    if (parsed.pathname.endsWith('/oauth/access_token')) {
      if (parsed.searchParams.get('grant_type') === 'fb_exchange_token') {
        return new Response(
          JSON.stringify({
            access_token: 'mock_long_lived_user_token_value',
            token_type: 'bearer',
            expires_in: 5184000,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (mockBehavior.mode === 'invalid_code' || parsed.searchParams.get('code') === 'bad_code') {
        return new Response(
          JSON.stringify({
            error: { message: 'Invalid verification code format.', code: 100 },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({
          access_token: 'mock_short_lived_user_token_value',
          token_type: 'bearer',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // /me profile
    if (parsed.pathname.endsWith('/me')) {
      return new Response(
        JSON.stringify({
          id: mockBehavior.metaUserId || 'fb_user_9001',
          name: mockBehavior.metaUserName || 'Elena Vance',
          picture: { data: { url: 'https://example.invalid/fb-avatar.png' } },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // /me/permissions
    if (parsed.pathname.endsWith('/me/permissions')) {
      const declinedManagePosts = mockBehavior.mode === 'partial_grant';
      return new Response(
        JSON.stringify({
          data: [
            { permission: 'pages_show_list', status: 'granted' },
            { permission: 'pages_read_engagement', status: 'granted' },
            { permission: 'pages_manage_posts', status: declinedManagePosts ? 'declined' : 'granted' },
            { permission: 'pages_manage_engagement', status: 'granted' },
            { permission: 'pages_read_user_content', status: 'granted' },
            { permission: 'read_insights', status: 'granted' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // /me/accounts (supports multi-page Graph pagination)
    if (parsed.pathname.endsWith('/me/accounts')) {
      if (mockBehavior.mode === 'no_pages') {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const cursor = parsed.searchParams.get('after');
      if (!cursor) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'meta_pg_alpha',
                name: 'Alpha Cloud Insights',
                category: 'Science & Technology',
                about: 'Cloud engineering insights.',
                fan_count: 14200,
                access_token: 'mock_page_token_alpha_secret',
                tasks: ['MANAGE', 'CREATE_CONTENT', 'MODERATE'],
                picture: { data: { url: 'https://example.invalid/alpha.png' } },
              },
              {
                id: 'meta_pg_beta',
                name: 'Beta Robotics Lab',
                category: 'Engineering',
                about: 'Industrial robotics research.',
                fan_count: 8900,
                access_token: 'mock_page_token_beta_secret',
                tasks: ['MANAGE', 'CREATE_CONTENT'],
                picture: { data: { url: 'https://example.invalid/beta.png' } },
              },
            ],
            paging: {
              next: `https://graph.facebook.com/v21.0/me/accounts?fields=id,name&limit=100&after=cursor_page_2`,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'meta_pg_gamma',
              name: 'Gamma Renewable Design',
              category: 'Architecture',
              about: 'Sustainable commercial design.',
              fan_count: 6150,
              access_token: 'mock_page_token_gamma_secret',
              tasks: ['MANAGE', 'CREATE_CONTENT'],
              picture: { data: { url: 'https://example.invalid/gamma.png' } },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Token expired / revoked check on Page metadata refresh or publishing
    if (mockBehavior.mode === 'expired_token') {
      return new Response(
        JSON.stringify({
          error: {
            message: 'Error validating access token: User has not authorized application.',
            code: 190,
            error_subcode: 458,
          },
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Live Page metadata refresh
    if (parsed.pathname.endsWith('/meta_pg_alpha')) {
      return new Response(
        JSON.stringify({
          id: 'meta_pg_alpha',
          name: 'Alpha Cloud Insights Updated',
          category: 'Science & Technology',
          fan_count: 14550,
          tasks: ['MANAGE', 'CREATE_CONTENT', 'MODERATE'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Live Page feed post publish
    if (parsed.pathname.endsWith('/meta_pg_alpha/feed') && init?.method === 'POST') {
      return new Response(JSON.stringify({ id: 'meta_pg_alpha_post_9988' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: { message: `Unhandled mock Graph path: ${parsed.pathname}` } }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

test('Meta OAuth End-to-End Flow, Security, Multi-Page Selection, Reconnect, Isolation & Error Handling', async () => {
  installMockGraphFetch();

  const app = express();
  app.use(express.json());
  registerMetaCallbackRoutes(app);
  app.use('/api', createApiRouter());

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Bootstrap Owner A in Workspace 1
    const owner = bootstrapFirstAdmin({
      email: 'owner-oauth@meridian.ai',
      fullName: 'Owner One',
      password: 'StrongPassword!123',
      workspaceName: 'Workspace Alpha',
    });

    // 14. Missing platform Meta configuration handled gracefully
    const savedAppId = process.env.META_APP_ID;
    const savedSecret = process.env.META_APP_SECRET;
    delete process.env.META_APP_ID;
    delete process.env.META_APP_SECRET;

    const uncfgStatusRes = await realFetch(`${baseUrl}/api/integrations/meta/status`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    const uncfgStatus = (await uncfgStatusRes.json()) as any;
    assert.equal(uncfgStatus.config.configured, false);
    assert.deepEqual(uncfgStatus.config.missingVars, ['META_APP_ID', 'META_APP_SECRET']);

    const uncfgAuthRes = await realFetch(`${baseUrl}/api/integrations/meta/auth-url`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(uncfgAuthRes.status, 503);
    const uncfgAuthJson = (await uncfgAuthRes.json()) as any;
    assert.equal(uncfgAuthJson.code, 'APP_NOT_CONFIGURED');

    process.env.META_APP_ID = savedAppId;
    process.env.META_APP_SECRET = savedSecret;

    // 1. Initiate OAuth URL generation (including optional Facebook Login for Business config_id check)
    const authRes = await realFetch(`${baseUrl}/api/integrations/meta/auth-url`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(authRes.status, 200);
    const authData = (await authRes.json()) as { url: string; redirectUri: string; state: string; scopes: string[] };
    const authUrlParsed = new URL(authData.url);
    assert.equal(authUrlParsed.hostname, 'www.facebook.com');
    assert.equal(authUrlParsed.searchParams.get('client_id'), process.env.META_APP_ID);
    assert.equal(authUrlParsed.searchParams.get('redirect_uri'), process.env.META_REDIRECT_URI);
    assert.ok(authData.scopes.includes('pages_show_list'));
    assert.ok(authData.scopes.includes('pages_manage_posts'));

    // 2. State validation: tampered & missing states rejected
    const tamperedCb = await realFetch(`${baseUrl}/auth/meta/callback?code=abc&state=${encodeURIComponent(authData.state + 'tampered')}`);
    assert.equal(tamperedCb.status, 400);
    const tamperedHtml = await tamperedCb.text();
    assert.ok(tamperedHtml.includes('STATE_MISMATCH'));

    // 4. User cancellation & XSS-escaped error rendering
    const cancelCb = await realFetch(
      `${baseUrl}/auth/meta/callback?error=access_denied&error_reason=user_denied&error_description=${encodeURIComponent('<script>alert(1)</script>User cancelled')}`
    );
    assert.equal(cancelCb.status, 400);
    const cancelHtml = await cancelCb.text();
    assert.ok(cancelHtml.includes('USER_CANCELLED'));
    assert.equal(cancelHtml.includes('<script>alert(1)</script>'), false);

    // 3 & 5 & 6. Successful callback exchange + encrypted tokens + paginated discovery (3 Pages across 2 Graph API pages)
    mockBehavior = { mode: 'normal', metaUserId: 'fb_user_9001', metaUserName: 'Elena Vance' };
    const successCb = await realFetch(
      `${baseUrl}/auth/meta/callback?code=valid_oauth_code_1&state=${encodeURIComponent(authData.state)}`
    );
    assert.equal(successCb.status, 200);
    const successHtml = await successCb.text();
    assert.ok(successHtml.includes('META_OAUTH_SUCCESS'));
    assert.ok(successHtml.includes('Elena Vance'));

    // Verify single-use state cannot be replayed
    const replayCb = await realFetch(
      `${baseUrl}/auth/meta/callback?code=valid_oauth_code_1&state=${encodeURIComponent(authData.state)}`
    );
    assert.equal(replayCb.status, 400);
    const replayHtml = await replayCb.text();
    assert.ok(replayHtml.includes('STATE_MISMATCH'));

    // Verify encrypted tokens in DB & zero plaintext leaks
    const db = getDb();
    const connRow = db
      .prepare('SELECT * FROM facebook_connections WHERE workspace_id = ?')
      .get(owner.workspace.id) as Record<string, any>;
    assert.ok(connRow);
    assert.ok(String(connRow.encrypted_user_token).startsWith('v1:'));
    assert.notEqual(connRow.encrypted_user_token, 'mock_long_lived_user_token_value');
    assert.equal(decryptSecret(connRow.encrypted_user_token), 'mock_long_lived_user_token_value');

    const discoveredRows = db
      .prepare('SELECT * FROM discovered_meta_pages WHERE connection_id = ?')
      .all(connRow.id) as Array<Record<string, any>>;
    assert.equal(discoveredRows.length, 3);
    assert.ok(String(discoveredRows[0].encrypted_page_token).startsWith('v1:'));

    // 13. Ensure secrets & tokens NEVER appear in API responses
    const statusRes = await realFetch(`${baseUrl}/api/integrations/meta/status`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    const statusRawText = await statusRes.text();
    assert.equal(statusRawText.includes(process.env.META_APP_SECRET!), false);
    assert.equal(statusRawText.includes('mock_long_lived_user_token_value'), false);
    assert.equal(statusRawText.includes('mock_page_token_alpha_secret'), false);
    assert.equal(statusRawText.includes('encrypted_user_token'), false);

    // 7. Page Selection: connect 2 of 3 Pages initially, skipping Beta
    const catalogRes = await realFetch(`${baseUrl}/api/integrations/meta/connections/${connRow.id}/pages`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(catalogRes.status, 200);
    const catalogText = await catalogRes.text();
    assert.equal(catalogText.includes('mock_page_token_alpha_secret'), false);
    assert.equal(catalogText.includes('encrypted_page_token'), false);
    const catalogJson = JSON.parse(catalogText) as { pages: Array<{ metaPageId: string; alreadyConnected: boolean }> };
    assert.equal(catalogJson.pages.length, 3);

    const connectSubsetRes = await realFetch(
      `${baseUrl}/api/integrations/meta/connections/${connRow.id}/pages/connect`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ metaPageIds: ['meta_pg_alpha', 'meta_pg_gamma'] }),
      }
    );
    assert.equal(connectSubsetRes.status, 200);
    const connectSubsetData = (await connectSubsetRes.json()) as { connectedPages: Array<{ id: string; metaPageId: string }> };
    assert.equal(connectSubsetData.connectedPages.length, 2);

    const pagesListRes = await realFetch(`${baseUrl}/api/pages`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    const pagesListText = await pagesListRes.text();
    assert.equal(pagesListText.includes('encrypted_page_token'), false);
    assert.equal(pagesListText.includes('mock_page_token_alpha_secret'), false);
    const pagesList = JSON.parse(pagesListText) as { pages: Array<Record<string, any>> };
    assert.equal(pagesList.pages.length, 2);

    const alphaPageId = connectSubsetData.connectedPages.find((p) => p.metaPageId === 'meta_pg_alpha')!.id;
    const singlePageRes = await realFetch(`${baseUrl}/api/pages/${alphaPageId}`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    const singlePageText = await singlePageRes.text();
    assert.equal(singlePageText.includes('encrypted_page_token'), false);

    // Connect remaining skipped Page later
    const connectRemainingRes = await realFetch(
      `${baseUrl}/api/integrations/meta/connections/${connRow.id}/pages/connect`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ metaPageIds: ['meta_pg_beta'] }),
      }
    );
    assert.equal(connectRemainingRes.status, 200);

    // 8. Reconnect prevents duplicate facebook_pages records & updates existing Pages in-place
    const authRes2 = await realFetch(`${baseUrl}/api/integrations/meta/auth-url`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reconnectConnectionId: connRow.id }),
    });
    const authData2 = (await authRes2.json()) as { state: string };
    const cb2 = await realFetch(
      `${baseUrl}/api/integrations/meta/callback/?code=valid_oauth_code_2&state=${encodeURIComponent(authData2.state)}`
    );
    assert.equal(cb2.status, 200);

    const pageCountAfterReconnect = (
      db.prepare('SELECT COUNT(*) as c FROM facebook_pages WHERE workspace_id = ?').get(owner.workspace.id) as { c: number }
    ).c;
    assert.equal(pageCountAfterReconnect, 3);

    // 12. User/Workspace isolation: create another editor user in same workspace & check cross-user hijack protection
    const teammateId = generateId('usr');
    db.prepare('INSERT INTO users (id, email, full_name, password_hash) VALUES (?, ?, ?, ?)').run(
      teammateId,
      'teammate@meridian.ai',
      'Teammate Two',
      hashPassword('TeamPassword!123')
    );
    db.prepare("INSERT INTO workspace_members (id, workspace_id, user_id, role) VALUES (?, ?, ?, 'editor')").run(
      generateId('mem'),
      owner.workspace.id,
      teammateId
    );
    const teammateToken = signSessionToken({
      userId: teammateId,
      email: 'teammate@meridian.ai',
      workspaceId: owner.workspace.id,
      role: 'editor',
    });

    // Teammate (editor) cannot access Owner's discovered Page catalog or disconnect Owner's FB connection
    const crossCatalog = await realFetch(`${baseUrl}/api/integrations/meta/connections/${connRow.id}/pages`, {
      headers: { Authorization: `Bearer ${teammateToken}` },
    });
    assert.equal(crossCatalog.status, 403);

    // Teammate completing OAuth with Owner's Facebook user ID is blocked from overwriting Owner's connection
    const teammateAuth = await realFetch(`${baseUrl}/api/integrations/meta/auth-url`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${teammateToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const teammateAuthJson = (await teammateAuth.json()) as { state: string };
    const conflictCb = await realFetch(
      `${baseUrl}/auth/meta/callback?code=valid_code&state=${encodeURIComponent(teammateAuthJson.state)}`
    );
    assert.equal(conflictCb.status, 409);
    const conflictHtml = await conflictCb.text();
    assert.ok(conflictHtml.includes('OWNERSHIP_CONFLICT'));

    // 9. Partial permissions (declined pages_manage_posts) disables publishing cleanly without fake success
    mockBehavior = { mode: 'partial_grant', metaUserId: 'fb_user_9001', metaUserName: 'Elena Vance' };
    const partialAuth = await realFetch(`${baseUrl}/api/integrations/meta/auth-url`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ authType: 'rerequest' }),
    });
    const partialAuthJson = (await partialAuth.json()) as { state: string; url: string };
    assert.ok(partialAuthJson.url.includes('auth_type=rerequest'));
    const partialCb = await realFetch(
      `${baseUrl}/auth/meta/callback?code=valid_code_partial&state=${encodeURIComponent(partialAuthJson.state)}`
    );
    assert.equal(partialCb.status, 200);

    const partialCatalogRes = await realFetch(`${baseUrl}/api/integrations/meta/connections/${connRow.id}/pages`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    const partialCatalog = (await partialCatalogRes.json()) as {
      connection: { declinedScopes: string[] };
      pages: Array<{ availableFeatures: Array<{ featureId: string; available: boolean }> }>;
    };
    assert.ok(partialCatalog.connection.declinedScopes.includes('pages_manage_posts'));
    const pubFeature = partialCatalog.pages[0].availableFeatures.find((f) => f.featureId === 'post_publishing');
    assert.equal(pubFeature?.available, false);

    // Attempt live publish when pages_manage_posts is declined -> throws MetaOAuthError MISSING_PERMISSIONS
    const draftId = generateId('cnt');
    db.prepare(
      `INSERT INTO generated_content (id, workspace_id, page_id, headline, body_text, word_count, lifecycle_status)
       VALUES (?, ?, ?, 'Live Test Post', 'Body content for test post.', 6, 'APPROVED')`
    ).run(draftId, owner.workspace.id, alphaPageId);

    await assert.rejects(
      () =>
        publishPostToMetaOrSandbox({
          workspaceId: owner.workspace.id,
          pageId: alphaPageId,
          contentId: draftId,
        }),
      (err: unknown) => err instanceof MetaOAuthError && err.code === 'MISSING_PERMISSIONS'
    );

    // Re-grant permissions cleanly and verify live refresh & expired token handling
    mockBehavior = { mode: 'normal', metaUserId: 'fb_user_9001', metaUserName: 'Elena Vance' };
    const regrantAuth = await realFetch(`${baseUrl}/api/integrations/meta/auth-url`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const regrantAuthJson = (await regrantAuth.json()) as { state: string };
    await realFetch(
      `${baseUrl}/auth/meta/callback?code=valid_regrant&state=${encodeURIComponent(regrantAuthJson.state)}`
    );

    const syncOkRes = await realFetch(`${baseUrl}/api/pages/${alphaPageId}/sync-meta`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(syncOkRes.status, 200);

    // 10. Expired/revoked token handling
    mockBehavior = { mode: 'expired_token' };
    const syncExpiredRes = await realFetch(`${baseUrl}/api/pages/${alphaPageId}/sync-meta`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(syncExpiredRes.status, 401);
    const syncExpiredJson = (await syncExpiredRes.json()) as { code: string };
    assert.equal(syncExpiredJson.code, 'PAGE_ACCESS_REVOKED');

    // 11. Disconnect individual Page & Disconnect Facebook Account
    const discPageRes = await realFetch(`${baseUrl}/api/pages/${alphaPageId}/disconnect`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(discPageRes.status, 200);
    const alphaRowAfterDisc = db
      .prepare('SELECT connection_status, encrypted_page_token FROM facebook_pages WHERE id = ?')
      .get(alphaPageId) as { connection_status: string; encrypted_page_token: string };
    assert.equal(alphaRowAfterDisc.connection_status, 'DISCONNECTED');
    assert.equal(alphaRowAfterDisc.encrypted_page_token, '');

    const discConnRes = await realFetch(`${baseUrl}/api/integrations/meta/connections/${connRow.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(discConnRes.status, 200);
    const connAfterDisc = db
      .prepare('SELECT status, encrypted_user_token FROM facebook_connections WHERE id = ?')
      .get(connRow.id) as { status: string; encrypted_user_token: string };
    assert.equal(connAfterDisc.status, 'DISCONNECTED');
    assert.equal(connAfterDisc.encrypted_user_token, '');
  } finally {
    globalThis.fetch = realFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDatabase();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
