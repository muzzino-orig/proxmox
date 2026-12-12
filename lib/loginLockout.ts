/**
 * In-Memory Authentication Lockout Security Manager.
 *
 * SPECIFICATION RULES:
 * 1. Threshold: 6 failed login attempts within a 5-minute window.
 * 2. Penalty: 12-hour lockout of username and password submission.
 * 3. Reset condition: ONLY when the 12 hours elapse OR upon container restart (in-memory state).
 * 4. Zero disk footprint: State is strictly retained in RAM.
 */

import { addAppLog } from './memoryLogger';
import { recordActivityEvent } from './activityLog';

export const MAX_FAILED_ATTEMPTS = 6;
export const ATTEMPT_WINDOW_MS = 5 * 60 * 1000; // 5 minutes (300,000 ms)
export const LOCKOUT_DURATION_MS = 12 * 60 * 60 * 1000; // 12 hours (43,200,000 ms)

interface FailedAttemptRecord {
  timestamp: number;
  email: string;
  ip: string;
}

// In-memory state (resets automatically upon container reboot)
interface LockoutStore {
  failedAttempts: FailedAttemptRecord[];
  lockedUntil: number | null;
  lastLockedReason: string | null;
}

const lockoutStore: LockoutStore = {
  failedAttempts: [],
  lockedUntil: null,
  lastLockedReason: null,
};

/**
 * Prunes failed attempts older than the 5-minute sliding window.
 */
function pruneOldAttempts(): void {
  const cutoff = Date.now() - ATTEMPT_WINDOW_MS;
  lockoutStore.failedAttempts = lockoutStore.failedAttempts.filter(
    (attempt) => attempt.timestamp >= cutoff
  );
}

/**
 * Checks if the system is currently under a 12-hour lockout.
 */
export function getLockoutStatus(_clientIp: string = 'unknown') {
  const now = Date.now();

  // Check if locked and whether the 12-hour period has elapsed
  if (lockoutStore.lockedUntil) {
    if (now < lockoutStore.lockedUntil) {
      const remainingMs = lockoutStore.lockedUntil - now;
      const remainingSeconds = Math.ceil(remainingMs / 1000);
      const remainingHours = (remainingMs / (1000 * 60 * 60)).toFixed(1);

      return {
        locked: true,
        lockedUntil: lockoutStore.lockedUntil,
        remainingMs,
        remainingSeconds,
        remainingHours,
        failedAttemptsCount: MAX_FAILED_ATTEMPTS,
        remainingAttempts: 0,
        maxAttempts: MAX_FAILED_ATTEMPTS,
        windowMinutes: 5,
        lockoutDurationHours: 12,
        reason: lockoutStore.lastLockedReason || 'Rilevati 6 tentativi di accesso falliti in 5 minuti.',
      };
    } else {
      // 12 hours have elapsed: unlock automatically
      lockoutStore.lockedUntil = null;
      lockoutStore.lastLockedReason = null;
      lockoutStore.failedAttempts = [];

      addAppLog({
        level: 'info',
        category: 'AUTH',
        action: 'LOCKOUT_EXPIRED',
        details: 'Periodo di blocco di 12 ore terminato. Accesso al login ripristinato.',
      });
    }
  }

  // Not locked: calculate remaining attempts within the 5-minute window
  pruneOldAttempts();
  const failedAttemptsCount = lockoutStore.failedAttempts.length;
  const remainingAttempts = Math.max(0, MAX_FAILED_ATTEMPTS - failedAttemptsCount);

  return {
    locked: false,
    lockedUntil: null,
    remainingMs: 0,
    remainingSeconds: 0,
    remainingHours: '0',
    failedAttemptsCount,
    remainingAttempts,
    maxAttempts: MAX_FAILED_ATTEMPTS,
    windowMinutes: 5,
    lockoutDurationHours: 12,
    reason: null,
  };
}

/**
 * Records a failed login attempt. If attempts reach 6 in 5 minutes, triggers the 12-hour lockout.
 */
export function recordFailedLogin(email: string, clientIp: string = 'unknown') {
  const now = Date.now();
  pruneOldAttempts();

  lockoutStore.failedAttempts.push({
    timestamp: now,
    email,
    ip: clientIp,
  });

  const count = lockoutStore.failedAttempts.length;

  if (count >= MAX_FAILED_ATTEMPTS) {
    lockoutStore.lockedUntil = now + LOCKOUT_DURATION_MS;
    lockoutStore.lastLockedReason = `Rilevati ${count} tentativi falliti consecutivi nell'arco di 5 minuti.`;

    addAppLog({
      level: 'error',
      category: 'AUTH',
      action: 'ACCOUNT_LOCKOUT_TRIGGERED',
      details: `BLOCCO SICUREZZA 12 ORE ATTIVATO: 6 tentativi falliti in 5 min per utente ${email} (IP: ${clientIp}). Bloccato fino alle ${new Date(
        lockoutStore.lockedUntil
      ).toLocaleString()}.`,
    });

    return getLockoutStatus(clientIp);
  }

  addAppLog({
    level: 'warn',
    category: 'AUTH',
    action: 'LOGIN_FAILED',
    details: `Tentativo di login fallito (${count}/${MAX_FAILED_ATTEMPTS} in 5 min) per ${email} da IP ${clientIp}`,
  });

  // Durable lifecycle event (Directive 10 exception): RAM trace stays as-is.
  void recordActivityEvent(
    'LOGIN_FAILED',
    `Failed login attempt for ${email} (${count}/${MAX_FAILED_ATTEMPTS} in 5 min) from IP ${clientIp}`,
    email
  );

  return getLockoutStatus(clientIp);
}

/**
 * Resets failed attempt counter upon successful authentication.
 */
export function recordSuccessfulLogin(email: string, clientIp: string = 'unknown') {
  lockoutStore.failedAttempts = [];
  lockoutStore.lockedUntil = null;
  lockoutStore.lastLockedReason = null;

  addAppLog({
    level: 'success',
    category: 'AUTH',
    action: 'LOGIN_SUCCESS',
    details: `Accesso autorizzato per ${email} (IP: ${clientIp})`,
    triggeredBy: email,
  });

  // Durable lifecycle event (Directive 10 exception): RAM trace stays as-is.
  void recordActivityEvent(
    'LOGIN_SUCCESS',
    `Login succeeded for ${email} (IP: ${clientIp})`,
    email
  );
}
