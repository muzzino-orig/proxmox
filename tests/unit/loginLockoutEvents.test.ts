import { describe, expect, it } from 'vitest';
import { db } from '@/src/db';
import { recordFailedLogin, recordSuccessfulLogin } from '@/lib/loginLockout';

/**
 * D1 coverage: authentication outcomes must produce durable audit rows so
 * login history survives container restarts (RAM traces stay unchanged).
 */
describe('durable auth events (D1)', () => {
  it('records LOGIN_FAILED on a failed attempt', async () => {
    recordFailedLogin('user@example.local', '192.0.2.50');

    const rows = await db.query.activityLogs.findMany();
    const row = rows.find((entry) => entry.action === 'LOGIN_FAILED');
    expect(row).toBeDefined();
    expect(row?.details).toContain('user@example.local');
    expect(row?.triggeredBy).toBe('user@example.local');
  });

  it('records LOGIN_SUCCESS on successful authentication', async () => {
    recordSuccessfulLogin('admin@example.local', '192.0.2.50');

    const rows = await db.query.activityLogs.findMany();
    const row = rows.find((entry) => entry.action === 'LOGIN_SUCCESS');
    expect(row).toBeDefined();
    expect(row?.details).toContain('admin@example.local');
    expect(row?.triggeredBy).toBe('admin@example.local');
  });
});