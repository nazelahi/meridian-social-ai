/**
 * Platform Adapter for Meridian Social AI
 * Provides a unified abstraction layer for both Web and macOS Desktop (Tauri).
 * Safely guards all native invocations so the Web SPA continues to run without
 * runtime dependencies or errors when Tauri is absent.
 */

export interface PlatformInfo {
  isTauri: boolean;
  isMac: boolean;
  isWindows: boolean;
  isDesktop: boolean;
  platformName: 'macos-desktop' | 'windows-desktop' | 'desktop' | 'web';
}

export function isTauri(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as any).__TAURI_INTERNALS__ ||
    (window as any).__TAURI__ ||
    (window as any).__TAURI_METADATA__
  );
}

export function isMacOS(): boolean {
  if (typeof window === 'undefined') return false;
  const userAgent = window.navigator.userAgent.toLowerCase();
  return userAgent.includes('mac') || window.navigator.platform?.toLowerCase().includes('mac');
}

export function isWindows(): boolean {
  if (typeof window === 'undefined') return false;
  const userAgent = window.navigator.userAgent.toLowerCase();
  const platform = window.navigator.platform?.toLowerCase() || '';
  const uaDataPlatform = (window.navigator as any).userAgentData?.platform?.toLowerCase() || '';
  return (
    userAgent.includes('windows') ||
    platform.includes('win') ||
    uaDataPlatform.includes('windows')
  );
}

export function getPlatformInfo(): PlatformInfo {
  const tauriActive = isTauri();
  const mac = isMacOS();
  const win = isWindows();
  return {
    isTauri: tauriActive,
    isMac: mac,
    isWindows: win,
    isDesktop: tauriActive,
    platformName: tauriActive ? (mac ? 'macos-desktop' : win ? 'windows-desktop' : 'desktop') : 'web',
  };
}

/**
 * Send a notification natively on desktop or via browser Notification API on web.
 */
export async function sendNotification(
  title: string,
  options?: { body?: string; icon?: string; view?: string }
): Promise<boolean> {
  const info = getPlatformInfo();

  // 1. Try Tauri native notification plugin if available
  if (info.isTauri) {
    try {
      const tauri = (window as any).__TAURI__;
      if (tauri?.notification?.sendNotification) {
        await tauri.notification.sendNotification({ title, body: options?.body });
        return true;
      }
      if ((window as any).__TAURI_INTERNALS__?.invoke) {
        await (window as any).__TAURI_INTERNALS__.invoke('plugin:notification|notify', {
          options: { title, body: options?.body },
        });
        return true;
      }
    } catch (e) {
      console.warn('[PlatformAdapter] Tauri native notification fallback:', e);
    }
  }

  // 2. Fall back to standard Web Notification API if permitted
  if (typeof window !== 'undefined' && 'Notification' in window) {
    try {
      if (Notification.permission === 'granted') {
        new Notification(title, { body: options?.body, icon: options?.icon });
        return true;
      } else if (Notification.permission !== 'denied') {
        const permission = await Notification.requestPermission();
        if (permission === 'granted') {
          new Notification(title, { body: options?.body, icon: options?.icon });
          return true;
        }
      }
    } catch {
      // Ignore notification failures on restricted contexts
    }
  }

  // 3. Dispatch in-app notification event for UI toasts
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('meridian:inapp-alert', {
        detail: { title, body: options?.body, view: options?.view },
      })
    );
  }

  return false;
}

/**
 * Open external link using system default browser (essential for OAuth on desktop)
 */
export async function openExternalLink(url: string): Promise<void> {
  const info = getPlatformInfo();
  if (info.isTauri) {
    try {
      const tauri = (window as any).__TAURI__;
      if (tauri?.opener?.openUrl) {
        await tauri.opener.openUrl(url);
        return;
      }
      if ((window as any).__TAURI_INTERNALS__?.invoke) {
        await (window as any).__TAURI_INTERNALS__.invoke('plugin:opener|open_url', { url });
        return;
      }
    } catch (e) {
      console.warn('[PlatformAdapter] Tauri openExternalLink fallback:', e);
    }
  }

  // Web fallback: safe window.open
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

/**
 * Open file picker dialog natively on desktop or via DOM file input on web.
 */
export async function openFileDialog(options?: {
  accept?: string;
  multiple?: boolean;
  title?: string;
}): Promise<File[]> {
  const info = getPlatformInfo();

  if (info.isTauri) {
    try {
      const tauri = (window as any).__TAURI__;
      if (tauri?.dialog?.open) {
        const selected = await tauri.dialog.open({
          multiple: options?.multiple,
          title: options?.title || 'Select File',
        });
        if (selected) {
          // Returns file path array on desktop
          console.info('[PlatformAdapter] Native file selected:', selected);
        }
      }
    } catch (e) {
      console.warn('[PlatformAdapter] Tauri native dialog fallback:', e);
    }
  }

  // Standard Web File Input Picker
  return new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve([]);
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = options?.accept || '*/*';
    input.multiple = Boolean(options?.multiple);
    input.style.display = 'none';

    input.onchange = () => {
      const files = input.files ? Array.from(input.files) : [];
      document.body.removeChild(input);
      resolve(files);
    };

    input.oncancel = () => {
      document.body.removeChild(input);
      resolve([]);
    };

    document.body.appendChild(input);
    input.click();
  });
}

/**
 * Save file dialog / export helper.
 */
export async function saveFileExport(
  fileName: string,
  content: string,
  mimeType = 'application/json'
): Promise<void> {
  const info = getPlatformInfo();

  if (info.isTauri) {
    try {
      const tauri = (window as any).__TAURI__;
      if (tauri?.dialog?.save) {
        const filePath = await tauri.dialog.save({ defaultPath: fileName });
        if (filePath && tauri.fs?.writeTextFile) {
          await tauri.fs.writeTextFile(filePath, content);
          return;
        }
      }
    } catch (e) {
      console.warn('[PlatformAdapter] Tauri save file fallback:', e);
    }
  }

  // Web download fallback
  if (typeof document !== 'undefined') {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
}

/**
 * Local offline cache manager for drafts, settings, and cached dashboard state.
 */
export const localOfflineCache = {
  get<T>(key: string, fallback: T): T {
    if (typeof window === 'undefined') return fallback;
    try {
      const item = window.localStorage.getItem(`meridian.cache.${key}`);
      return item ? JSON.parse(item) : fallback;
    } catch {
      return fallback;
    }
  },

  set<T>(key: string, value: T): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(`meridian.cache.${key}`, JSON.stringify(value));
    } catch (e) {
      console.warn('[PlatformAdapter] Cache quota exceeded:', e);
    }
  },

  remove(key: string): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.removeItem(`meridian.cache.${key}`);
    } catch {}
  },

  isOnline(): boolean {
    if (typeof window === 'undefined') return true;
    return window.navigator.onLine ?? true;
  },

  onNetworkChange(callback: (online: boolean) => void): () => void {
    if (typeof window === 'undefined') return () => {};
    const onOnline = () => callback(true);
    const onOffline = () => callback(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  },
};
