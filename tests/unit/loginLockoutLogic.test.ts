import { afterEach, describe, expect, it, vi } from 'vitest';

interface LockoutStatus {
  locked: boolean;
  failedAttemptsCount: number;
  remainingAttempts: number;
}

interface LockoutModule {
  recordFailedLogin: (email: string, clientIp?: string) => unknown;
  recordSuccessfulLogin: (email: string, clientIp?: string) => void;
  getLockoutStatus: (clientIp?: string) => LockoutStatus;
  MAX_FAILED_ATTEMPTS: number;
}

/** Re-imports the module so every test starts from a pristine RAM store. */
async function freshLockout(): Promise<LockoutModule> {
  vi.resetModules();
  return (await import('@/lib/loginLockout')) as unknown as LockoutModule;
}

/**
 * Brute-force guard logic: 6 failed attempts in 5 minutes trigger the 12-hour
 * lockout, which expires automatically or resets on successful login.
 */
describe('login lockout logic', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('tracks failed attempts below the threshold', async () => {
    const mod = await freshLockout();
    for (let i = 0; i < 5; i++) mod.recordFailedLogin('user@example.local', '192.0.2.50');

    const status = mod.getLockoutStatus('192.0.2.50');
    expect(status.locked).toBe(false);
    expect(status.failedAttemptsCount).toBe(5);
    expect(status.remainingAttempts).toBe(1);
  });

  it('triggers the lockout on the 6th failed attempt', async () => {
    const mod = await freshLockout();
    for (let i = 0; i < mod.MAX_FAILED_ATTEMPTS; i++) {
      mod.recordFailedLogin('user@example.local', '192.0.2.50');
    }

    const status = mod.getLockoutStatus('192.0.2.50');
    expect(status.locked).toBe(true);
    expect(status.remainingAttempts).toBe(0);
  });

  it('unlocks after the 12-hour window elapses', async () => {
    const mod = await freshLockout();
    for (let i = 0; i < mod.MAX_FAILED_ATTEMPTS; i++) {
      mod.recordFailedLogin('user@example.local', '192.0.2.50');
    }

    vi.useFakeTimers();
    vi.advanceTimersByTime(12 * 60 * 60 * 1000 + 1000);

    const status = mod.getLockoutStatus('192.0.2.50');
    expect(status.locked).toBe(false);
    expect(status.failedAttemptsCount).toBe(0);
  });

  it('resets the counter on successful login', async () => {
    const mod = await freshLockout();
    for (let i = 0; i < 3; i++) mod.recordFailedLogin('user@example.local', '192.0.2.50');
    mod.recordSuccessfulLogin('user@example.local', '192.0.2.50');

    const status = mod.getLockoutStatus('192.0.2.50');
    expect(status.locked).toBe(false);
    expect(status.failedAttemptsCount).toBe(0);
  });
});