import { describe, expect, it } from 'vitest';
import { db, shouldUseMockDb } from '@/src/db';
import { recordActivityEvent } from '@/lib/activityLog';

/**
 * Directive 6 parity for durable events: in simulation mode the mock
 * repository must actually record `activity_logs` inserts so the dashboard
 * (and tests) observe the same lifecycle rows as against PostgreSQL.
 */
describe('mock repository activity inserts (Directive 6 parity)', () => {
  it('runs against the mock repository in simulation mode', () => {
    expect(shouldUseMockDb()).toBe(true);
  });

  it('persists an event and surfaces it through the query API', async () => {
    const before = (await db.query.activityLogs.findMany()).length;

    await recordActivityEvent('WOL_SENT', 'parity check details', 'tester');

    const after = await db.query.activityLogs.findMany();
    expect(after.length).toBe(before + 1);

    const row = after.find((entry) => entry.details === 'parity check details');
    expect(row).toBeDefined();
    expect(row?.action).toBe('WOL_SENT');
    expect(row?.triggeredBy).toBe('tester');
    expect(row?.createdAt).toBeInstanceOf(Date);
  });

  it('defaults triggeredBy to system', async () => {
    await recordActivityEvent('BOOT_PROFILE_CONSUMED', 'default actor check');

    const rows = await db.query.activityLogs.findMany();
    const row = rows.find((entry) => entry.details === 'default actor check');
    expect(row?.triggeredBy).toBe('system');
  });
});