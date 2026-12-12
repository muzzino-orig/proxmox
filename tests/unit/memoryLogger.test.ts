import { beforeEach, describe, expect, it } from 'vitest';
import {
  addAppLog,
  getAppLogs,
  clearAppLogs,
  pruneExpiredLogs,
  getLogRetentionMeta,
  MAX_RAM_ENTRIES,
  LOG_TTL_MS,
} from '@/lib/memoryLogger';

function makeEntry(action: string, timestampMs?: number) {
  return addAppLog({
    level: 'info',
    category: 'SYSTEM',
    action,
    details: `test entry ${action}`,
    ...(timestampMs !== undefined ? { timestampMs } : {}),
  });
}

/**
 * Directive 10 ring-buffer guarantees: RAM-only storage, newest-first order,
 * 1-hour TTL pruning and the 1000-entry safety cap.
 */
describe('in-memory logger (Directive 10)', () => {
  beforeEach(() => {
    clearAppLogs();
  });

  it('stores newest entries first and returns a copy', () => {
    makeEntry('FIRST');
    makeEntry('SECOND');

    const logs = getAppLogs();
    expect(logs[0]?.action).toBe('SECOND');
    expect(logs[1]?.action).toBe('FIRST');

    logs.pop();
    expect(getAppLogs().length).toBe(2); // returned copy, buffer untouched
  });

  it('enforces the 1000-entry safety cap', () => {
    for (let i = 0; i < MAX_RAM_ENTRIES + 5; i++) makeEntry(`CAP_${i}`);

    expect(getAppLogs().length).toBe(MAX_RAM_ENTRIES);
    expect(getAppLogs()[0]?.action).toBe(`CAP_${MAX_RAM_ENTRIES + 4}`);
  });

  it('prunes entries older than the 1-hour TTL', () => {
    const staleMs = Date.now() - LOG_TTL_MS - 1000;
    makeEntry('STALE', staleMs);
    makeEntry('FRESH');

    pruneExpiredLogs();
    const actions = getAppLogs().map((entry) => entry.action);
    expect(actions).toContain('FRESH');
    expect(actions).not.toContain('STALE');
  });

  it('reports retention metadata', () => {
    makeEntry('META');
    const meta = getLogRetentionMeta();
    expect(meta.totalEntries).toBe(1);
    expect(meta.maxRetentionHours).toBe(1);
    expect(meta.storageType).toContain('RAM');
  });

  it('flushes on demand', () => {
    makeEntry('FLUSH');
    clearAppLogs();
    expect(getAppLogs().length).toBe(0);
  });
});