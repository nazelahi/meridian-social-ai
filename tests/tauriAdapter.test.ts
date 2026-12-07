import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isTauri,
  getPlatformInfo,
  sendNotification,
  openExternalLink,
  localOfflineCache,
} from '../src/client/adapters/platformAdapter.ts';

test('Tauri & Web Platform Adapter Suite', async (t) => {
  await t.test('1. Validates web environment default detection', () => {
    // Standard test runtime does not have window.__TAURI__
    const info = getPlatformInfo();
    assert.strictEqual(info.isTauri, false);
    assert.strictEqual(info.isDesktop, false);
    assert.strictEqual(info.platformName, 'web');
  });

  await t.test('2. Validates Tauri environment detection when IPC bridge is mounted', () => {
    const originalWindow = (globalThis as any).window;
    try {
      (globalThis as any).window = {
        navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' },
        __TAURI_INTERNALS__: { invoke: async () => ({}) },
      };

      assert.strictEqual(isTauri(), true);
      const desktopInfo = getPlatformInfo();
      assert.strictEqual(desktopInfo.isTauri, true);
      assert.strictEqual(desktopInfo.isDesktop, true);
      assert.strictEqual(desktopInfo.platformName, 'macos-desktop');
    } finally {
      (globalThis as any).window = originalWindow;
    }
  });

  await t.test('3. Fallback notification handling in web mode', async () => {
    let dispatchedEvent = false;
    const originalWindow = (globalThis as any).window;
    try {
      (globalThis as any).window = {
        navigator: { userAgent: 'test' },
        dispatchEvent: (ev: any) => {
          if (ev?.type === 'meridian:inapp-alert') dispatchedEvent = true;
          return true;
        },
      };

      await sendNotification('Test Post Published', { body: 'New Facebook post is live' });
      assert.strictEqual(dispatchedEvent, true);
    } finally {
      (globalThis as any).window = originalWindow;
    }
  });

  await t.test('4. Local offline cache operations and network state', () => {
    const store = new Map<string, string>();
    const originalWindow = (globalThis as any).window;
    try {
      (globalThis as any).window = {
        navigator: { onLine: true },
        localStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => store.set(k, v),
          removeItem: (k: string) => store.delete(k),
        },
        addEventListener: () => {},
        removeEventListener: () => {},
      };

      localOfflineCache.set('draft_post_1', { headline: 'AI Innovation 2026', words: 350 });
      const cached = localOfflineCache.get('draft_post_1', null);
      assert.deepStrictEqual(cached, { headline: 'AI Innovation 2026', words: 350 });

      localOfflineCache.remove('draft_post_1');
      assert.strictEqual(localOfflineCache.get('draft_post_1', null), null);
      assert.strictEqual(localOfflineCache.isOnline(), true);
    } finally {
      (globalThis as any).window = originalWindow;
    }
  });

  await t.test('5. Validates tauri.conf.json configuration schema', () => {
    const confPath = path.resolve(process.cwd(), 'src-tauri', 'tauri.conf.json');
    assert.strictEqual(fs.existsSync(confPath), true, 'tauri.conf.json must exist');

    const raw = fs.readFileSync(confPath, 'utf8');
    const conf = JSON.parse(raw);
    assert.strictEqual(conf.productName, 'Meridian Social AI');
    assert.strictEqual(conf.identifier, 'com.meridian.socialai');
    assert.strictEqual(conf.app.windows[0].titleBarStyle, 'Overlay');
    assert.deepStrictEqual(conf.plugins['deep-link'].desktop.schemes, ['meridian']);
  });

  await t.test('6. Validates src-tauri Cargo.toml and main.rs exist', () => {
    const cargoPath = path.resolve(process.cwd(), 'src-tauri', 'Cargo.toml');
    const mainRsPath = path.resolve(process.cwd(), 'src-tauri', 'src', 'main.rs');
    const capPath = path.resolve(process.cwd(), 'src-tauri', 'capabilities', 'default.json');

    assert.strictEqual(fs.existsSync(cargoPath), true, 'Cargo.toml must exist');
    assert.strictEqual(fs.existsSync(mainRsPath), true, 'main.rs must exist');
    assert.strictEqual(fs.existsSync(capPath), true, 'default.json capabilities must exist');
  });
});
