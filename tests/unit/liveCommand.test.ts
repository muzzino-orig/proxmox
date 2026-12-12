import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BootProfileEntry } from '@/lib/bootProfileTypes';
import {
  __resetLiveCommandStoreForTests,
  clearLiveCommand,
  completeLiveCommand,
  enqueueLiveCommand,
  getLiveAgentStatus,
  recordAgentHeartbeat,
  waitForNextLiveCommand,
} from '@/lib/liveCommand';

const sampleProfile: BootProfileEntry = {
  id: '1',
  label: 'Workstation Primary',
  type: 'vm_profile',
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

describe('lib/liveCommand broker (live mode & simulation parity)', () => {
  const prevSim = process.env.ENABLE_SIMULATION;

  beforeEach(() => {
    __resetLiveCommandStoreForTests();
  });

  afterEach(() => {
    process.env.ENABLE_SIMULATION = prevSim;
    __resetLiveCommandStoreForTests();
  });

  it('tracks agent heartbeat liveness in live mode', () => {
    process.env.ENABLE_SIMULATION = 'false';
    expect(getLiveAgentStatus().agentOnline).toBe(false);

    recordAgentHeartbeat();
    const after = getLiveAgentStatus();
    expect(after.agentOnline).toBe(true);
    expect(after.lastHeartbeatAt).not.toBeNull();
  });

  it('wakes up an active outbound long-poll immediately when a command is enqueued', async () => {
    process.env.ENABLE_SIMULATION = 'false';

    const pollPromise = waitForNextLiveCommand(10);
    // While long-polling, activePollCount > 0 marks the agent online immediately
    expect(getLiveAgentStatus().agentOnline).toBe(true);

    const queued = enqueueLiveCommand(
      {
        kind: 'apply_profile',
        profileId: '1',
        profileName: 'Workstation Primary',
        entry: sampleProfile,
      },
      'admin@example.local'
    );

    const claimed = await pollPromise;
    expect(claimed.active).toBe(true);
    expect(claimed.command?.id).toBe(queued.id);
    expect(claimed.command?.status).toBe('running');

    const completed = completeLiveCommand(queued.id, 'succeeded', 'Profilo 1 applicato a caldo');
    expect(completed?.status).toBe('succeeded');
    expect(completed?.detail).toContain('applicato a caldo');
  });

  it('rejects concurrent live commands while one is already queued or running', async () => {
    process.env.ENABLE_SIMULATION = 'false';
    enqueueLiveCommand({ kind: 'start_vm', vmid: 105, vmName: 'Dev' }, 'admin@example.local');

    expect(() =>
      enqueueLiveCommand({ kind: 'start_vm', vmid: 110, vmName: 'Compute' }, 'admin@example.local')
    ).toThrow(/già in coda o in esecuzione/);
  });

  it('cancels queued commands, blocks cancellation while running, and dismisses completed ones', async () => {
    process.env.ENABLE_SIMULATION = 'false';
    const cmd = enqueueLiveCommand({ kind: 'start_vm', vmid: 105 }, 'admin@example.local');
    expect(clearLiveCommand('admin@example.local').cleared).toBe(true);
    expect(getLiveAgentStatus().currentCommand).toBeNull();

    const cmd2 = enqueueLiveCommand({ kind: 'start_vm', vmid: 105 }, 'admin@example.local');
    const claimed = await waitForNextLiveCommand(0);
    expect(claimed.command?.id).toBe(cmd2.id);

    const cancelWhileRunning = clearLiveCommand('admin@example.local');
    expect(cancelWhileRunning.cleared).toBe(false);
    expect(cancelWhileRunning.reason).toContain('già in esecuzione');

    completeLiveCommand(cmd2.id, 'failed', '[E-HW-09] Conflitto GPU');
    expect(clearLiveCommand('admin@example.local').cleared).toBe(true);
    expect(getLiveAgentStatus().currentCommand).toBeNull();
    expect(cmd.id).not.toBe(cmd2.id);
  });

  it('executes synchronously against simulated Proxmox state when ENABLE_SIMULATION=true', () => {
    process.env.ENABLE_SIMULATION = 'true';
    const res = enqueueLiveCommand(
      {
        kind: 'apply_profile',
        profileId: '1',
        profileName: 'Workstation Primary',
        entry: sampleProfile,
      },
      'admin@example.local'
    );
    expect(res.status).toBe('succeeded');
    expect(res.detail).toContain('[Simulazione]');
  });
});
