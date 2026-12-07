# Meta OAuth & Facebook Login Setup Guide

This guide explains how platform administrators configure official Meta OAuth so end users can click **Continue with Facebook**, approve permissions, and connect their Facebook Pages without ever entering an App ID or App Secret.

---

## 1. Platform Architecture Overview

- **Server-managed credentials:** `META_APP_ID`, `META_APP_SECRET`, and optional `META_LOGIN_CONFIG_ID` live strictly on the backend in server environment Secrets (`process.env`). They are never returned by API routes or stored in browser storage.
- **One-click user flow:**
  1. Authenticated user clicks **Continue with Facebook** inside **Facebook & Meta Integrations** (or **My Facebook Pages**).
  2. Backend generates a single-use, session-bound cryptographic `state` persisted in `oauth_states` and returns the official `https://www.facebook.com/{version}/dialog/oauth` authorization URL.
  3. Frontend opens the Meta dialog directly in a popup window (supporting iframe-hosted preview environments).
  4. Meta redirects back to the server callback URL, which validates `state`, exchanges the authorization `code` for a long-lived user token, fetches `/me`, `/me/permissions`, and paginated `/me/accounts`, encrypts tokens at rest with AES-256-GCM, and opens the **Facebook Page Selection Modal**.

---

## 2. Create and Configure Your Meta Developer App

1. Sign in to the [Meta for Developers](https://developers.facebook.com/) console and click **Create App**.
2. Choose **Business** (or **Authenticate and request data from users with Facebook Login** depending on your Meta dashboard version).
3. Under **App Settings → Basic**:
   - Copy your **App ID** (`META_APP_ID`) and **App Secret** (`META_APP_SECRET`).
   - Add your **App Domains**:
     - `ais-dev-wswxw7g4xqb72safb3r75n-668832451608.asia-northeast1.run.app`
     - `ais-pre-wswxw7g4xqb72safb3r75n-668832451608.asia-northeast1.run.app`
   - Configure your **Privacy Policy URL**, **Terms of Service URL**, and **User Data Deletion Callback URL** (required before switching the app to **Live** mode).

---

## 3. Configure Facebook Login / Facebook Login for Business

1. In your Meta App Dashboard, add the **Facebook Login** (or **Facebook Login for Business**) product.
2. Open **Facebook Login → Settings** and enable:
   - **Client OAuth Login:** `Yes`
   - **Web OAuth Login:** `Yes`
   - **Enforce HTTPS:** `Yes`
   - **Use Strict Mode for Redirect URIs:** `Yes`
3. Under **Valid OAuth Redirect URIs**, add both exact runtime callback URLs:
   - **Development App Callback URL:**
     `https://ais-dev-wswxw7g4xqb72safb3r75n-668832451608.asia-northeast1.run.app/auth/meta/callback`
   - **Shared / Production App Callback URL:**
     `https://ais-pre-wswxw7g4xqb72safb3r75n-668832451608.asia-northeast1.run.app/auth/meta/callback`
   - *(Optional alternate aliases also accepted by the server if configured via `META_REDIRECT_URI`: `/api/integrations/meta/callback` on the same origins.)*
4. *(Optional — Facebook Login for Business)*: If your organization uses a **Configuration ID** (`config_id`), create a Login Configuration in Meta App Dashboard with the required Page permissions and set `META_LOGIN_CONFIG_ID` on the server.

---

## 4. Configure Webhooks (Optional Real-Time Comment & Feed Ingestion)

1. Add the **Webhooks** product in your Meta App and subscribe to the **Page** object (`feed`, `mention`, `leadgen` as approved).
2. Use these exact **Webhook Callback URLs**:
   - **Development:** `https://ais-dev-wswxw7g4xqb72safb3r75n-668832451608.asia-northeast1.run.app/api/webhooks/meta`
   - **Shared / Production:** `https://ais-pre-wswxw7g4xqb72safb3r75n-668832451608.asia-northeast1.run.app/api/webhooks/meta`
3. Set `META_WEBHOOK_VERIFY_TOKEN` in server Secrets to match the Verify Token entered in Meta. Incoming webhook POST payloads are verified with HMAC-SHA256 (`X-Hub-Signature-256`) using `META_APP_SECRET`.

---

## 5. Required Server Environment Variables

Set these variables in the server Secrets / environment configuration (never in client `VITE_*` variables):

| Variable | Required | Description |
| --- | --- | --- |
| `META_APP_ID` | Yes | Meta Developer App ID |
| `META_APP_SECRET` | Yes | Meta Developer App Secret (server-only) |
| `META_REDIRECT_URI` | Optional | Explicit OAuth redirect URI override; defaults to `${APP_URL}/auth/meta/callback` |
| `META_GRAPH_API_VERSION` | Optional | Graph API version (default: `v21.0`) |
| `META_LOGIN_CONFIG_ID` | Optional | Facebook Login for Business configuration ID (`config_id`) |
| `META_WEBHOOK_VERIFY_TOKEN` | Recommended | Token used to verify Meta webhook challenges |
| `TOKEN_ENCRYPTION_KEY` | Production | High-entropy 32+ char key used to encrypt stored Page & user tokens with AES-256-GCM |
| `SESSION_SECRET` | Production | High-entropy key used to sign user sessions and OAuth CSRF states |
| `APP_URL` | Production | Public HTTPS origin of this deployment |

---

## 6. Permissions, App Review, and Business Verification

| Permission Scope | Feature Unlocked | App Review | Business Verification |
| --- | --- | --- | --- |
| `pages_show_list` | Discover & select authorized Facebook Pages | Required | No (Standard / Individual or Business) |
| `pages_read_engagement` | Read Page posts, feeds, and engagement metadata | Required | No |
| `pages_manage_posts` | Publish text, photo, and scheduled posts | Required | No |
| `pages_read_user_content` | Read visitor comments on Page posts | Required | No |
| `pages_manage_engagement` | Publish replies to Page comments | Required | No |
| `read_insights` | Sync reach, impressions, and follower insights | Required | No |
| `business_management` | Optional: Access Business Manager Portfolio Pages | Required | Yes (Required for Business assets) |
| `leads_retrieval` | Optional: Sync Meta Lead Ads submissions | Required | Yes |

### Development Mode Testing vs. Production Live Mode

- **Development Mode:** Only Meta App **Administrators**, **Developers**, **Testers**, or **Meta Test Users** can authorize Pages via **Continue with Facebook**. Permissions work for those test roles against Pages they administer without App Review.
- **Production Live Mode:** General public Facebook users cannot connect Pages or grant `pages_*` scopes until:
  1. Each requested permission passes **Meta App Review** (with screencasts & test instructions).
  2. **Business Verification** is completed in Meta Business Manager if requesting `business_management` or `leads_retrieval`, or if required by Meta for your app type.
  3. The Meta App toggle is switched from **Development** to **Live**.
