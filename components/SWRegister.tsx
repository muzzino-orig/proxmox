'use client';

import { useEffect } from 'react';

/**
 * Service Worker registration (Directive 11).
 *
 * Registration is deferred through `requestIdleCallback` (with a `setTimeout`
 * fallback) so the browser main thread stays completely idle during React
 * hydration and no mobile radio wake-up is triggered unnecessarily.
 */
export function SWRegister() {
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    const registerSW = () => {
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => {
          if (process.env.NODE_ENV !== 'production') {
            console.log('Service Worker registered with scope (idle deferred):', reg.scope);
          }
        })
        .catch((err: unknown) => {
          console.warn('Service Worker registration notice (non-fatal):', err);
        });
    };

    // `requestIdleCallback` is typed by lib.dom; the guard covers Safari / WebKit.
    if (typeof window.requestIdleCallback === 'function') {
      const idleId = window.requestIdleCallback(registerSW, { timeout: 3500 });
      return () => window.cancelIdleCallback(idleId);
    }

    const timerId = setTimeout(registerSW, 1500);
    return () => clearTimeout(timerId);
  }, []);

  return null;
}