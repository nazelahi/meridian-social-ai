# Meridian Social AI — macOS Native Desktop (Tauri 2.x) Guide

This guide documents the native macOS desktop application deployment target for **Meridian Social AI**, powered by Tauri 2.x, alongside the existing web application.

---

## 1. Architecture Overview

Meridian Social AI uses a unified single-codebase architecture supporting dual deployment:
- **Web SPA**: Vite + React + Tailwind CSS with Express backend API.
- **macOS Native App**: Tauri 2.x Webview wrapper integrating native macOS traffic-light window chrome, system menus, file pickers, notifications, and deep links.

```
┌─────────────────────────────────────────────────────────────┐
│                 Shared Frontend Codebase                    │
│   (React 19 + Tailwind CSS + Lucide Icons + Views + State)  │
└──────────────────────────────┬──────────────────────────────┘
                               │
               ┌───────────────┴───────────────┐
               ▼                               ▼
     [ Web SPA Runtime ]             [ macOS Desktop Runtime ]
     • Browser API                   • Tauri 2.x Native IPC
     • Standard File Input           • Native macOS Dialogs
     • Web Notifications             • macOS Notification Center
     • Relative API Proxy            • System Default Browser OAuth
     • LocalStorage / Cache          • Deep Link (meridian://)
```

---

## 2. Prerequisites for macOS Development

To build or run the native macOS desktop application locally:

1. **macOS**: macOS 11.0 Big Sur or later (Apple Silicon M1/M2/M3/M4 or Intel x86_64).
2. **Xcode Command Line Tools**:
   ```bash
   xcode-select --install
   ```
3. **Rust Toolchain** (via rustup):
   ```bash
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
   source "$HOME/.cargo/env"
   ```
4. **Node.js**: v20 or later.
5. **Tauri CLI**:
   ```bash
   cargo install tauri-cli --version "^2.0.0"
   ```

---

## 3. Development Commands

### Run Web Application (Development Server)
```bash
npm run dev
# Starts backend server + Vite on port 3000
```

### Run Native macOS Desktop Application (Hot Reloading)
```bash
npm run desktop:dev
# Launches native macOS window connected to http://localhost:3000
```

### Build Production Web Dist
```bash
npm run build:web
```

### Build macOS Native Application Bundle & DMG
```bash
npm run desktop:build
# Generates .app bundle and .dmg in src-tauri/target/release/bundle/dmg/
```

---

## 4. Deep-Link Protocol & Facebook OAuth

The native desktop application registers the custom URL scheme `meridian://`.

When authenticating via "Continue with Facebook" on desktop:
1. The app invokes `openExternalLink(url)` which opens the user's default system browser (Safari, Chrome).
2. Upon user consent, Meta redirects to:
   ```
   meridian://auth/callback?code=...&state=...
   ```
3. The native macOS operating system routes the URL back to Meridian Social AI via the `tauri-plugin-deep-link` handler.
4. The client exchanges the authorization code through the backend API securely without ever exposing Meta secrets to client bundles.

---

## 5. Security & Least-Privilege Capabilities

All desktop capabilities are strictly defined in `src-tauri/capabilities/default.json`:
- `core:default`: basic window lifecycle and event messaging.
- `opener:default`: opening external URLs in default browser for OAuth.
- `dialog:default`: native file open/save dialogs.
- `notification:default`: native macOS notifications.
- `deep-link:default`: handling `meridian://` protocol callbacks.
- `os:default`: safe platform identification.

No unrestricted shell commands or raw filesystem permissions are enabled.

---

## 6. Code Signing & Apple Notarization

To distribute the macOS `.dmg` outside the Mac App Store without Gatekeeper warnings:

### 1. Environment Configuration
Export the following environment variables (in CI or terminal):
```bash
export APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAM_ID)"
export APPLE_ID="your.developer@apple.com"
export APPLE_PASSWORD="app-specific-password-here"
export APPLE_TEAM_ID="YOUR_TEAM_ID"
```

### 2. Notarization Command
Tauri 2 automatically notarizes DMG bundles when credentials are provided:
```bash
cargo tauri build --target universal-apple-darwin
```
Or manually notarize the generated package:
```bash
xcrun notarytool submit src-tauri/target/release/bundle/dmg/Meridian_Social_AI_2.0.0.dmg \
  --apple-id "$APPLE_ID" \
  --password "$APPLE_PASSWORD" \
  --team-id "$APPLE_TEAM_ID" \
  --wait
```
Staple the notarization ticket:
```bash
xcrun stapler staple src-tauri/target/release/bundle/dmg/Meridian_Social_AI_2.0.0.dmg
```

---

## 7. Local-First Caching & Offline Support

`src/client/adapters/platformAdapter.ts` provides `localOfflineCache`:
- Automatically detects online/offline network transitions.
- Caches drafts, research topics, and recent analytics in local storage.
- Displays an "Offline Cache" indicator in the application header when disconnected.
- Queues cloud sync operations to be processed when network connectivity returns.
