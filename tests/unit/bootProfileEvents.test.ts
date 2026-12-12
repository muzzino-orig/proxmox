import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/src/db';
import {
  setPendingBootProfile,
  getPendingBootProfile,
  clearPendingBootProfile,
} from '@/lib/bootProfile';

interface BootProfileGlobalState {
  __proxmoxPendingBootProfile?: unknown;
}

const globalState = globalThis as BootProfileGlobalState;

async function durableRows(action: string) {
  const rows = await db.query.activityLogs.findMany();
  return rows.filter((row) => row.action === action);
}

/**
 * D1 coverage: every boot-profile lifecycle moment must produce a durable
 * `activity_logs` row alongside the existing RAM trace.
 */
describe('durable boot-profile lifecycle events (D1)', () => {
  beforeEach(() => {
    globalState.__proxmoxPendingBootProfile = null;
  });

  it('records BOOT_PROFILE_STAGED when a profile is staged', async () => {
    const status = setPendingBootProfile('3', 'admin', 'Dual Workstation');
    expect(status.active).toBe(true);

    const rows = await durableRows('BOOT_PROFILE_STAGED');
    expect(rows.some((row) => row.details.includes('[3]'))).toBe(true);
    expect(rows.some((row) => row.triggeredBy === 'admin')).toBe(true);
  });

  it('records BOOT_PROFILE_CONSUMED on atomic consume', async () => {
    setPendingBootProfile('3', 'admin');

    const consumedStatus = getPendingBootProfile(true);
    expect(consumedStatus.active).toBe(true);
    expect(getPendingBootProfile(false).active).toBe(false);

    const rows = await durableRows('BOOT_PROFILE_CONSUMED');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((row) => row.triggeredBy === 'proxmox-boot-script')).toBe(true);
  });

  it('records BOOT_PROFILE_CLEARED when staging is cancelled', async () => {
    setPendingBootProfile('5', 'admin');

    expect(clearPendingBootProfile('admin')).toBe(true);

    const rows = await durableRows('BOOT_PROFILE_CLEARED');
    expect(rows.some((row) => row.details.includes('[5]'))).toBe(true);
  });

  it('does not record lifecycle rows for an empty staging state', async () => {
    // The RAM mock table accumulates within the file, so assert no growth.
    const before = (await durableRows('BOOT_PROFILE_CONSUMED')).length;

    expect(getPendingBootProfile(false).active).toBe(false);
    expect(clearPendingBootProfile('admin')).toBe(false);

    const after = await durableRows('BOOT_PROFILE_CONSUMED');
    expect(after.length).toBe(before);
  });
});