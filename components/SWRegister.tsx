'use client';

import { useEffect } from 'react';

/**
 * Service Worker Registration (Master System Instructions v5.12 Compliance)
 * Pillar 3: Idle SW Registration. Uses requestIdleCallback (with setTimeout fallback)
 * to defer registration until the browser main-thread is completely idle,
 * preventing any blockage or jank during React hydration.
 */
export function SWRegister() {
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    const registerSW = () => {
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => {
          if (process.env.NODE_ENV !== 'production') {
            console.log('[PWA v5.12] Service Worker registered with scope (idle deferred):', reg.scope);
          }
        })
        .catch((err) => {
          console.warn('[PWA v5.12] Service Worker registration notice (non-fatal):', err);
        });
    };

    if ('requestIdleCallback' in window) {
      const idleId = (window as any).requestIdleCallback(registerSW, { timeout: 3500 });
      return () => {
        if ('cancelIdleCallback' in window) {
          (window as any).cancelIdleCallback(idleId);
        }
      };
    } else {
      // Safari / WebKit fallback
      const timerId = setTimeout(registerSW, 1500);
      return () => clearTimeout(timerId);
    }
  }, []);

  return null;
}
