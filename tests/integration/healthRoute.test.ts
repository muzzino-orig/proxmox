import { describe, expect, it } from 'vitest';
import { GET } from '@/app/api/health/route';
import { setPendingBootProfile } from '@/lib/bootProfile';

interface BootProfileGlobalState {
  __proxmoxPendingBootProfile?: unknown;
}

const globalState = globalThis as BootProfileGlobalState;

interface HealthBody {
  status: string;
  service: string;
  timestamp: string;
  uptime: number;
  database: { configured: boolean; simulated: boolean };
  bootProfiles: {
    catalogProfiles: number;
    lastSyncAgeSeconds: number | null;
    catalogStale: boolean;
    stagedProfile: string | null;
  };
}

/**
 * D2 coverage: the health probe keeps its original liveness contract and adds
 * database reachability + boot-profile catalog freshness additively.
 */
describe('GET /api/health (D2 enrichment)', () => {
  it('keeps the original liveness fields', async () => {
    const body = (await (await GET()).json()) as HealthBody;
    expect(body.status).toBe('ok');
    expect(body.service).toBe('proxmox-control-center');
    expect(typeof body.uptime).toBe('number');
    expect(body.timestamp).toBeTruthy();
  });

  it('reports database reachability', async () => {
    const body = (await (await GET()).json()) as HealthBody;
    expect(body.database.configured).toBe(false);
    expect(body.database.simulated).toBe(true);
  });

  it('reports catalog freshness from the simulated snapshot', async () => {
    const body = (await (await GET()).json()) as HealthBody;
    expect(body.bootProfiles.catalogProfiles).toBeGreaterThan(0);
    expect(typeof body.bootProfiles.lastSyncAgeSeconds).toBe('number');
    expect(body.bootProfiles.lastSyncAgeSeconds ?? -1).toBeGreaterThanOrEqual(0);
    expect(body.bootProfiles.catalogStale).toBe(false);
  });

  it('surfaces the staged profile when one is active', async () => {
    globalState.__proxmoxPendingBootProfile = null;
    setPendingBootProfile('3', 'admin', 'Dual Workstation');

    const body = (await (await GET()).json()) as HealthBody;
    expect(body.bootProfiles.stagedProfile).toBe('3');

    globalState.__proxmoxPendingBootProfile = null;
  });
});