<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/19d2f235-014c-4979-afed-50ee1685ba71

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## Desktop app (macOS)

The Tauri shell loads the same frontend. In development it points at the local
server (`devUrl: http://localhost:3000`), so `npm run dev` must be running.

For a **packaged build** (`npm run desktop:build` / `tauri build`), the webview
runs on the `tauri://` origin and cannot reach `/api` relatively — set the
backend URL before building:

```bash
VITE_API_BASE_URL=https://your-backend.example.com npm run build
```

or override at runtime without rebuilding (e.g. in devtools console):

```js
localStorage.setItem('meridian.apiBaseUrl', 'https://your-backend.example.com')
```

Notes for a hosted backend:
- Serve `server.ts` behind HTTPS (Render/Fly/Railway — see `render.yaml`).
- Set `APP_URL`, `META_REDIRECT_URI`, `SESSION_SECRET`, and
  `TOKEN_ENCRYPTION_KEY` on the server to match the public URL.
- Meta webhooks (`/api/webhooks/meta`) require this public HTTPS endpoint.

## Apple Intelligence (on-device AI)

Meridian can route selected AI tasks to the on-device Foundation Models
framework instead of Gemini. This requires:

- macOS 26+ on Apple Silicon with Apple Intelligence enabled
  (System Settings → Apple Intelligence & Siri)
- The sidecar binary built from `native/apple-intelligence/main.swift`:

  ```bash
  npm run build:apple-intelligence   # produces binaries/apple-intelligence
  ```

Then enable it in **Settings → Apple Intelligence (On-Device)** and pick which
agents run locally. Calls for other agents (and any local failure) automatically
fall back to Gemini. The binary is looked up at
`APPLE_INTELLIGENCE_BIN`, `binaries/apple-intelligence`, or
`native/apple-intelligence/apple-intelligence`. For packaged Tauri builds the
binary must be bundled as a Tauri `externalBin` sidecar (not yet wired — dev
mode uses the repo binary).
