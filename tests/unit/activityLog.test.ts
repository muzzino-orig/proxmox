import { describe, expect, it, vi } from 'vitest';

/**
 * Failure-path coverage for the durable activity helper: when the database
 * insert throws, `recordActivityEvent` must never propagate the error (it is
 * fire-and-forget) and must downgrade to a RAM warning instead.
 */
vi.mock('@/src/db', () => ({
  db: {
    insert: () => {
      throw new Error('simulated database outage');
    },
  },
}));

import { recordActivityEvent } from '@/lib/activityLog';
import { getAppLogs } from '@/lib/memoryLogger';

describe('recordActivityEvent failure path', () => {
  it('never throws when persistence fails', async () => {
    await expect(recordActivityEvent('WOL_SENT', 'test details', 'tester')).resolves.toBeUndefined();
  });

  it('downgrades persistence failures to a RAM warning', async () => {
    await recordActivityEvent('BOOT_REPORT', 'test details', 'tester');
    const warning = getAppLogs().find((entry) => entry.action === 'ACTIVITY_PERSIST_FAILED');
    expect(warning).toBeDefined();
    expect(warning?.details).toContain('simulated database outage');
    expect(warning?.level).toBe('warn');
  });
});