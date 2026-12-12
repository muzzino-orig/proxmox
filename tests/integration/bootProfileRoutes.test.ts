import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/src/db';
import { setPendingBootProfile } from '@/lib/bootProfile';
import {
  GET as bootProfileGET,
  POST as bootProfilePOST,
  DELETE as bootProfileDELETE,
} from '@/app/api/proxmox/boot-profile/route';
import { GET as catalogGET } from '@/app/api/proxmox/boot-profiles/route';

const TOKEN = 'test-sync-token-0123456789abcdef';

interface RebootFailGlobal {
  __rebootFails?: boolean;
}

// Auth, WoL and the Proxmox client are mocked: tests exercise the route
// handlers without sessions, UDP broadcast or live hypervisor calls.
vi.mock('@/lib/auth', () => ({
  requireAuthSession: async () => ({ success: true, session: { email: 'admin@example.local' } }),
  getSession: async () => null,
}));
vi.mock('@/lib/wol', () => ({
  sendWakeOnLan: async () => ({ success: true }),
}));
vi.mock('@/lib/proxmox', () => ({
  rebootProxmoxNode: async () => {
    if ((globalThis as RebootFailGlobal).__rebootFails) {
      throw new Error('reboot dispatch failed');
    }
    return { message: 'reboot requested' };
  },
  shutdownAllProxmoxVMs: async () => ({ stoppedVmids: [100, 105], message: 'all VMs stopped' }),
  simulateServerPowerOn: () => {},
  simulateApplyLiveProfile: () => ({ success: true, detail: 'simulated apply' }),
  simulateStartSingleVm: () => ({ success: true, detail: 'simulated start' }),
  addProxmoxLog: (log: unknown) => log,
}));

interface PendingGlobal {
  __proxmoxPendingBootProfile?: unknown;
}

const pendingGlobal = globalThis as PendingGlobal;

function hostRequest(url: string): NextRequest {
  return new NextRequest(url, { headers: { Authorization: `Bearer ${TOKEN}` } });
}

/**
 * State-Pull (Directive 9) coverage: atomic consume, auth gates, dashboard
 * staging branches (cold-start Stage+WoL, live switch reboot, shutdown-all)
 * and the authenticated catalog read.
 */
describe('GET /api/proxmox/boot-profile (State-Pull)', () => {
  beforeEach(() => {
    pendingGlobal.__proxmoxPendingBootProfile = null;
  });

  it('rejects consume requests without a valid token', async () => {
    const res = await bootProfileGET(
      new NextRequest('http://localhost/api/proxmox/boot-profile?consume=true')
    );
    expect(res.status).toBe(401);
  });

  it('consumes the staged profile atomically', async () => {
    setPendingBootProfile('3', 'admin', 'Dual Workstation');

    const res = await bootProfileGET(hostRequest('http://localhost/api/proxmox/boot-profile?consume=true'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { profile: string | null; consumed: boolean };
    expect(body.profile).toBe('3');
    expect(body.consumed).toBe(true);

    // Second peek: the entry must be gone.
    const peekBody = (await (await bootProfileGET(hostRequest('http://localhost/api/proxmox/boot-profile'))).json()) as {
      active: boolean;
    };
    expect(peekBody.active).toBe(false);

    // Durable lifecycle event recorded alongside the RAM trace.
    const rows = await db.query.activityLogs.findMany();
    expect(rows.some((row) => row.action === 'BOOT_PROFILE_CONSUMED')).toBe(true);
  });

  it('rejects unauthenticated peeks', async () => {
    const res = await bootProfileGET(new NextRequest('http://localhost/api/proxmox/boot-profile'));
    expect(res.status).toBe(401);
  });
});

describe('POST /api/proxmox/boot-profile', () => {
  beforeEach(() => {
    pendingGlobal.__proxmoxPendingBootProfile = null;
  });

  function postRequest(body: unknown): NextRequest {
    return new NextRequest('http://localhost/api/proxmox/boot-profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  it('rejects invalid profile ids with 400', async () => {
    const res = await bootProfilePOST(postRequest({ profile: 'my profile' }));
    expect(res.status).toBe(400);
  });

  it('rejects profiles missing from the catalog with 404', async () => {
    const res = await bootProfilePOST(postRequest({ profile: '99' }));
    expect(res.status).toBe(404);
  });

  it('stages and sends WoL on cold start', async () => {
    const res = await bootProfilePOST(postRequest({ profile: '1' }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; staged: boolean; wolSent: boolean; rebootRequested: boolean };
    expect(body).toMatchObject({ success: true, staged: true, wolSent: true, rebootRequested: false });
    expect(pendingGlobal.__proxmoxPendingBootProfile).toBeTruthy();
  });

  it('applies shutdown_all without staging (applyNow)', async () => {
    const res = await bootProfilePOST(postRequest({ profile: '8', applyNow: true }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; staged: boolean; stoppedVmids: number[] };
    expect(body).toMatchObject({ success: true, staged: false, rebootRequested: false, wolSent: false });
    expect(body.stoppedVmids).toEqual([100, 105]);
  });

  it('stages and reboots for live switching (applyNow)', async () => {
    const res = await bootProfilePOST(postRequest({ profile: '1', applyNow: true }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; staged: boolean; rebootRequested: boolean };
    expect(body).toMatchObject({ success: true, staged: true, rebootRequested: true });
  });

  it('cancels the reservation when the reboot fails (502)', async () => {
    (globalThis as RebootFailGlobal).__rebootFails = true;
    try {
      const res = await bootProfilePOST(postRequest({ profile: '1', applyNow: true }));
      expect(res.status).toBe(502);
      expect(pendingGlobal.__proxmoxPendingBootProfile).toBeFalsy();
    } finally {
      (globalThis as RebootFailGlobal).__rebootFails = false;
    }
  });
});

describe('DELETE /api/proxmox/boot-profile', () => {
  beforeEach(() => {
    pendingGlobal.__proxmoxPendingBootProfile = null;
  });

  it('reports nothing to clear when no profile is staged', async () => {
    const body = (await (await bootProfileDELETE()).json()) as { success: boolean; cleared: boolean };
    expect(body).toMatchObject({ success: true, cleared: false });
  });

  it('clears a staged reservation', async () => {
    setPendingBootProfile('5', 'admin');
    const body = (await (await bootProfileDELETE()).json()) as { success: boolean; cleared: boolean };
    expect(body).toMatchObject({ success: true, cleared: true });
  });
});

describe('GET /api/proxmox/boot-profiles', () => {
  beforeEach(() => {
    pendingGlobal.__proxmoxPendingBootProfile = null;
  });

  it('returns the simulated catalog and pending status', async () => {
    const body = (await (await catalogGET()).json()) as {
      catalog: { isSimulated: boolean; snapshot: { profiles: unknown[] } | null };
      pending: { active: boolean };
    };
    expect(body.catalog.isSimulated).toBe(true);
    expect(body.catalog.snapshot?.profiles.length).toBeGreaterThan(0);
    expect(body.pending.active).toBe(false);
  });
});