import { useEffect, useRef } from 'react';

/**
 * Calls `callback` every `intervalMs` while the tab is visible, and once
 * whenever the tab becomes visible again. Keeps data-heavy views fresh
 * without polling in background tabs.
 */
export function useAutoRefresh(callback: () => void | Promise<void>, intervalMs = 60_000): void {
  const cbRef = useRef(callback);
  cbRef.current = callback;

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === 'visible') void cbRef.current();
    };
    const id = setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [intervalMs]);
}
