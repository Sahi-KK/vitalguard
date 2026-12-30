import { useEffect, useRef } from 'react';

/**
 * Automatically locks the unlocked vault and clears the RAM CryptoKey after
 * configurable idle minutes (default 15 minutes).
 */
export function useIdleAutoLock(params: {
  active: boolean;
  timeoutMinutes: number;
  onLock: () => void;
}): void {
  const lastActivityRef = useRef<number>(Date.now());
  const onLockRef = useRef(params.onLock);
  onLockRef.current = params.onLock;

  useEffect(() => {
    if (!params.active) return;

    const timeoutMs = Math.max(1, params.timeoutMinutes) * 60_000;
    lastActivityRef.current = Date.now();

    const bump = () => {
      lastActivityRef.current = Date.now();
    };

    const checkIdle = () => {
      if (Date.now() - lastActivityRef.current >= timeoutMs) {
        onLockRef.current();
      }
    };

    const events: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'scroll',
      'touchstart'
    ];
    for (const ev of events) {
      window.addEventListener(ev, bump, { passive: true });
    }
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        checkIdle();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    const intervalId = window.setInterval(checkIdle, 15_000);

    return () => {
      for (const ev of events) {
        window.removeEventListener(ev, bump);
      }
      document.removeEventListener('visibilitychange', onVis);
      window.clearInterval(intervalId);
    };
  }, [params.active, params.timeoutMinutes]);
}
