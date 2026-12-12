import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  __resetLiveCommandStoreForTests,
  recordAgentHeartbeat,
} from '@/lib/liveCommand';
import * as bootProfileMod from '@/lib/bootProfile';
import {
  DELETE as liveCommandDELETE,
  GET as liveCommandGET,
  POST as liveCommandPOST,
} from '@/app/api/proxmox/live-command/route';
import { POST as bootProfilePOST } from '@/app/api/proxmox/boot-profile/route';
import { POST as vmActionPOST } from '@/app/api/proxmox/vms/[vmid]/action/route';
import { bootReportSchema } from '@/lib/bootProfileTypes';

const TOKEN = 'test-sync-token-0123456789abcdef';

vi.mock('@/lib/auth', () => ({
  requireAuthSession: async () => ({ success: true, session: { email: 'admin@example.local' } }),
  getSession: async () => ({ email: 'admin@example.local', role: 'admin' }),
}));

function hostReq(url: string, init?: { method?: string; body?: string }): NextRequest {
  return new NextRequest(url, {
    method: init?.method ?? 'GET',
    body: init?.body,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
}

describe('Live host orchestration & single-VM BFF routes', () => {
  const prevSim = process.env.ENABLE_SIMULATION;
  const prevDbUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    __resetLiveCommandStoreForTests();
  });

  afterEach(() => {
    process.env.ENABLE_SIMULATION = prevSim;
    process.env.DATABASE_URL = prevDbUrl;
    __resetLiveCommandStoreForTests();
  });

  it('rejects host long-poll requests without a valid Bearer sync token', async () => {
    const res = await liveCommandGET(
      new NextRequest('http://localhost/api/proxmox/live-command?consume=true&wait=0')
    );
    expect(res.status).toBe(401);
  });

  it('completes end-to-end live profile switch without host reboot (Plane A <-> Plane B)', async () => {
    process.env.ENABLE_SIMULATION = 'false';
    const sampleEntry = {
      id: '1',
      label: 'Workstation Primary',
      type: 'vm_profile' as const,
      vms: [
        {
          vmid: 100,
          name: 'Workstation Primary',
          cores: 8,
          affinity: '1-4,9-12',
          ram_pct: 100,
          ram_gib: 58,
          ram_mib: 59392,
          gpu: true,
          bluetooth: false,
          vga: 'none',
        },
      ],
    };
    const spy = vi.spyOn(bootProfileMod, 'findProfileInCatalog').mockResolvedValueOnce({
      entry: sampleEntry,
      catalog: {
        snapshot: {
          ram_pool_gib: 58,
          ram_pool_mib: 59392,
          ram_pool_source: 'HugePages (/proc/meminfo)',
          default_profile: '1',
          profiles: [sampleEntry],
        },
        syncedAt: new Date().toISOString(),
        sourceNode: 'pve',
        isSimulated: false,
      },
    });
    recordAgentHeartbeat();

    const applyRes = await bootProfilePOST(
      new NextRequest('http://localhost/api/proxmox/boot-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile: '1', applyNow: true, executionMode: 'live' }),
      })
    );
    expect(applyRes.status).toBe(200);
    const applyJson = (await applyRes.json()) as {
      liveQueued: boolean;
      rebootRequested: boolean;
      staged: boolean;
      command: { id: string };
    };
    expect(applyJson.liveQueued).toBe(true);
    expect(applyJson.rebootRequested).toBe(false);
    expect(applyJson.staged).toBe(false);

    // Host agent claims the command over outbound poll
    const claimRes = await liveCommandGET(
      hostReq('http://localhost/api/proxmox/live-command?consume=true&wait=0')
    );
    expect(claimRes.status).toBe(200);
    const claimJson = (await claimRes.json()) as {
      active: boolean;
      command: { id: string; kind: string; profileId: string; status: string };
    };
    expect(claimJson.active).toBe(true);
    expect(claimJson.command.id).toBe(applyJson.command.id);
    expect(claimJson.command.kind).toBe('apply_profile');
    expect(claimJson.command.status).toBe('running');

    // Host agent reports completion
    const reportRes = await liveCommandPOST(
      hostReq('http://localhost/api/proxmox/live-command', {
        method: 'POST',
        body: JSON.stringify({
          commandId: applyJson.command.id,
          outcome: 'succeeded',
          detail: "Profilo '1' applicato a caldo con successo.",
        }),
      })
    );
    expect(reportRes.status).toBe(200);

    // Dashboard reads final status and dismisses banner
    const uiStatusRes = await liveCommandGET(
      new NextRequest('http://localhost/api/proxmox/live-command')
    );
    const uiStatus = (await uiStatusRes.json()) as {
      agentOnline: boolean;
      currentCommand: { status: string; detail: string } | null;
    };
    expect(uiStatus.agentOnline).toBe(true);
    expect(uiStatus.currentCommand?.status).toBe('succeeded');

    const delRes = await liveCommandDELETE();
    expect(delRes.status).toBe(200);
    spy.mockRestore();
  });

  it('returns 503 for QEMU single-VM start when live agent is offline, and queues when online', async () => {
    process.env.ENABLE_SIMULATION = 'false';

    const offlineRes = await vmActionPOST(
      new NextRequest('http://localhost/api/proxmox/vms/105/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start', type: 'qemu', name: 'Workstation Secondary' }),
      }),
      { params: Promise.resolve({ vmid: '105' }) }
    );
    expect(offlineRes.status).toBe(503);

    recordAgentHeartbeat();
    const onlineRes = await vmActionPOST(
      new NextRequest('http://localhost/api/proxmox/vms/105/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start', type: 'qemu', name: 'Workstation Secondary' }),
      }),
      { params: Promise.resolve({ vmid: '105' }) }
    );
    expect(onlineRes.status).toBe(200);
    const onlineJson = (await onlineRes.json()) as { liveQueued: boolean };
    expect(onlineJson.liveQueued).toBe(true);
  });

  it('executes single-VM shutdown/reboot and simulated QEMU start in simulation mode', async () => {
    process.env.ENABLE_SIMULATION = 'true';

    const shutdownRes = await vmActionPOST(
      new NextRequest('http://localhost/api/proxmox/vms/100/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'shutdown', type: 'qemu', name: 'Workstation Primary' }),
      }),
      { params: Promise.resolve({ vmid: '100' }) }
    );
    expect(shutdownRes.status).toBe(200);

    const startRes = await vmActionPOST(
      new NextRequest('http://localhost/api/proxmox/vms/105/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start', type: 'qemu', name: 'Workstation Secondary' }),
      }),
      { params: Promise.resolve({ vmid: '105' }) }
    );
    expect(startRes.status).toBe(200);
  });

  it('accepts source="live" in bootReportSchema', () => {
    const parsed = bootReportSchema.safeParse({
      profileId: '1',
      outcome: 'executed',
      source: 'live',
      detail: 'live agent hot-switch',
    });
    expect(parsed.success).toBe(true);
  });
});
