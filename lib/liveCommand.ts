/**
 * In-memory outbound Long-Polling command broker & heartbeat tracker for the
 * Proxmox host daemon (`vm-boot-agent.service` -> `vm-boot-menu.sh --daemon`).
 *
 * Security & architecture guarantees (Directives 6, 9, 10):
 *  - Outbound State-Pull only: zero SSH inside the container and zero inbound
 *    ports opened on the physical Proxmox VE hypervisor.
 *  - Attached to `globalThis` so all Next.js App Router route bundles share the
 *    exact same command slot, active-poll counter, and waiter set.
 *  - Strictly separated from `lib/bootProfile.ts`'s early-boot reservation slot
 *    (`GET /api/proxmox/boot-profile?consume=true`), preventing a running live
 *    daemon from accidentally consuming a profile staged for a cold boot/reboot.
 *  - Full `ENABLE_SIMULATION=true` parity without requiring a real host daemon.
 */
import crypto from 'node:crypto';
import type {
  BootProfileEntry,
  LiveAgentStatus,
  LiveCommandStatus,
} from './bootProfileTypes';
import { recordActivityEvent } from './activityLog';
import { addAppLog } from './memoryLogger';
import { simulateApplyLiveProfile, simulateStartSingleVm } from './proxmox';

export const AGENT_HEARTBEAT_TTL_MS = 45_000;
export const LIVE_COMMAND_QUEUE_TTL_MS = 2 * 60 * 1000;
export const LIVE_COMMAND_RESULT_RETENTION_MS = 5 * 60 * 1000;
export const MAX_LONG_POLL_WAIT_SECONDS = 25;

interface InternalLiveCommand extends LiveCommandStatus {
  createdAtMs: number;
  startedAtMs: number | null;
  completedAtMs: number | null;
}

interface LiveCommandStore {
  lastHeartbeatAtMs: number | null;
  activePollCount: number;
  currentCommand: InternalLiveCommand | null;
  waiters: Set<() => void>;
}

const globalForLive = globalThis as unknown as {
  __proxmoxLiveCommandStore?: LiveCommandStore;
};

function getStore(): LiveCommandStore {
  if (!globalForLive.__proxmoxLiveCommandStore) {
    globalForLive.__proxmoxLiveCommandStore = {
      lastHeartbeatAtMs: null,
      activePollCount: 0,
      currentCommand: null,
      waiters: new Set(),
    };
  }
  return globalForLive.__proxmoxLiveCommandStore;
}

function toPublicCommand(cmd: InternalLiveCommand | null): LiveCommandStatus | null {
  if (!cmd) return null;
  return {
    id: cmd.id,
    kind: cmd.kind,
    status: cmd.status,
    profileId: cmd.profileId,
    profileName: cmd.profileName,
    vmid: cmd.vmid,
    vmName: cmd.vmName,
    triggeredBy: cmd.triggeredBy,
    createdAt: cmd.createdAt,
    startedAt: cmd.startedAt,
    completedAt: cmd.completedAt,
    detail: cmd.detail,
  };
}

function pruneStaleCommand(store: LiveCommandStore, now: number = Date.now()): void {
  const cmd = store.currentCommand;
  if (!cmd) return;

  if (cmd.status === 'queued' && now - cmd.createdAtMs > LIVE_COMMAND_QUEUE_TTL_MS) {
    cmd.status = 'failed';
    cmd.completedAtMs = now;
    cmd.completedAt = new Date(now).toISOString();
    cmd.detail =
      'Timeout: il servizio vm-boot-agent sull\'host Proxmox non ha prelevato il comando entro 2 minuti.';
    return;
  }

  if (
    (cmd.status === 'succeeded' || cmd.status === 'failed') &&
    cmd.completedAtMs !== null &&
    now - cmd.completedAtMs > LIVE_COMMAND_RESULT_RETENTION_MS
  ) {
    store.currentCommand = null;
  }
}

function wakeWaiters(store: LiveCommandStore): void {
  for (const wake of Array.from(store.waiters)) {
    wake();
  }
}

export function recordAgentHeartbeat(): void {
  getStore().lastHeartbeatAtMs = Date.now();
}

export function getLiveAgentStatus(): LiveAgentStatus {
  const store = getStore();
  const now = Date.now();
  pruneStaleCommand(store, now);

  const isSimulated = process.env.ENABLE_SIMULATION === 'true';
  const heartbeatFresh =
    store.lastHeartbeatAtMs !== null && now - store.lastHeartbeatAtMs <= AGENT_HEARTBEAT_TTL_MS;
  const agentOnline = isSimulated || store.activePollCount > 0 || heartbeatFresh;

  return {
    agentOnline,
    lastHeartbeatAt:
      store.lastHeartbeatAtMs !== null
        ? new Date(store.lastHeartbeatAtMs).toISOString()
        : isSimulated
          ? new Date(now).toISOString()
          : null,
    currentCommand: toPublicCommand(store.currentCommand),
    isSimulated,
  };
}

export type EnqueueLiveCommandInput =
  | {
      kind: 'apply_profile';
      profileId: string;
      profileName: string;
      entry: BootProfileEntry;
    }
  | {
      kind: 'start_vm';
      vmid: number;
      vmName?: string;
    };

export function enqueueLiveCommand(
  input: EnqueueLiveCommandInput,
  triggeredBy: string = 'admin'
): LiveCommandStatus {
  const store = getStore();
  const now = Date.now();
  pruneStaleCommand(store, now);

  if (
    store.currentCommand &&
    (store.currentCommand.status === 'queued' || store.currentCommand.status === 'running')
  ) {
    throw new Error(
      'Un altro comando live è già in coda o in esecuzione sull\'host Proxmox. Attendi il completamento.'
    );
  }

  const id = `cmd_${now}_${crypto.randomBytes(4).toString('hex')}`;
  const createdIso = new Date(now).toISOString();

  const cmd: InternalLiveCommand =
    input.kind === 'apply_profile'
      ? {
          id,
          kind: 'apply_profile',
          status: 'queued',
          profileId: input.profileId,
          profileName: input.profileName,
          triggeredBy,
          createdAt: createdIso,
          createdAtMs: now,
          startedAt: null,
          startedAtMs: null,
          completedAt: null,
          completedAtMs: null,
          detail: `In attesa di presa in carico da vm-boot-agent per il profilo "${input.profileName}"...`,
        }
      : {
          id,
          kind: 'start_vm',
          status: 'queued',
          vmid: input.vmid,
          vmName: input.vmName,
          triggeredBy,
          createdAt: createdIso,
          createdAtMs: now,
          startedAt: null,
          startedAtMs: null,
          completedAt: null,
          completedAtMs: null,
          detail: `Verifica pre-check conflitti hardware in coda per VM #${input.vmid}...`,
        };

  store.currentCommand = cmd;

  const targetDesc =
    input.kind === 'apply_profile'
      ? `profile "${input.profileName}" [${input.profileId}]`
      : `VM #${input.vmid}${input.vmName ? ` (${input.vmName})` : ''}`;

  addAppLog({
    category: 'SYSTEM',
    level: 'info',
    action: 'LIVE_COMMAND_QUEUED',
    details: `Live command ${id} (${input.kind}) queued for ${targetDesc}.`,
    triggeredBy,
  });
  void recordActivityEvent(
    'LIVE_COMMAND_QUEUED',
    `Queued live ${input.kind} for ${targetDesc}`,
    triggeredBy
  );

  // Simulation parity (Directive 6): execute against in-memory Proxmox state.
  if (process.env.ENABLE_SIMULATION === 'true') {
    const startNow = Date.now();
    cmd.status = 'running';
    cmd.startedAtMs = startNow;
    cmd.startedAt = new Date(startNow).toISOString();

    const simOutcome =
      input.kind === 'apply_profile'
        ? simulateApplyLiveProfile(input.entry)
        : simulateStartSingleVm(input.vmid);

    const endNow = Date.now();
    cmd.status = simOutcome.success ? 'succeeded' : 'failed';
    cmd.completedAtMs = endNow;
    cmd.completedAt = new Date(endNow).toISOString();
    cmd.detail = simOutcome.detail;

    void recordActivityEvent(
      simOutcome.success ? 'LIVE_COMMAND_EXECUTED' : 'LIVE_COMMAND_FAILED',
      simOutcome.detail,
      triggeredBy
    );

    return toPublicCommand(cmd)!;
  }

  wakeWaiters(store);
  return toPublicCommand(cmd)!;
}

function tryClaimQueuedCommand(store: LiveCommandStore): LiveCommandStatus | null {
  const now = Date.now();
  pruneStaleCommand(store, now);

  const cmd = store.currentCommand;
  if (!cmd || cmd.status !== 'queued') {
    return null;
  }

  cmd.status = 'running';
  cmd.startedAtMs = now;
  cmd.startedAt = new Date(now).toISOString();
  cmd.detail =
    cmd.kind === 'apply_profile'
      ? `Esecuzione a caldo del profilo "${cmd.profileName ?? cmd.profileId}" in corso sull'host...`
      : `Pre-check hardware e avvio di VM #${cmd.vmid} in corso sull'host...`;

  addAppLog({
    category: 'SYSTEM',
    level: 'info',
    action: 'LIVE_COMMAND_CLAIMED',
    details: `Host agent claimed live command ${cmd.id} (${cmd.kind}).`,
    triggeredBy: 'proxmox-live-agent',
  });

  return toPublicCommand(cmd);
}

export async function waitForNextLiveCommand(
  waitSeconds: number = MAX_LONG_POLL_WAIT_SECONDS,
  signal?: AbortSignal
): Promise<{ active: boolean; command: LiveCommandStatus | null }> {
  const store = getStore();
  const clampedSec = Math.max(0, Math.min(MAX_LONG_POLL_WAIT_SECONDS, Math.floor(waitSeconds)));

  store.activePollCount += 1;
  recordAgentHeartbeat();

  try {
    const immediate = tryClaimQueuedCommand(store);
    if (immediate) {
      return { active: true, command: immediate };
    }

    if (clampedSec === 0 || signal?.aborted) {
      return { active: false, command: null };
    }

    return await new Promise<{ active: boolean; command: LiveCommandStatus | null }>((resolve) => {
      let settled = false;

      const finish = (result: { active: boolean; command: LiveCommandStatus | null }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        store.waiters.delete(onWake);
        signal?.removeEventListener('abort', onAbort);
        resolve(result);
      };

      const onWake = () => {
        const claimed = tryClaimQueuedCommand(store);
        if (claimed) {
          finish({ active: true, command: claimed });
        }
      };

      const onAbort = () => {
        finish({ active: false, command: null });
      };

      const timer = setTimeout(() => {
        const claimed = tryClaimQueuedCommand(store);
        finish({ active: Boolean(claimed), command: claimed });
      }, clampedSec * 1000);

      store.waiters.add(onWake);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  } finally {
    store.activePollCount = Math.max(0, store.activePollCount - 1);
    recordAgentHeartbeat();
  }
}

export function completeLiveCommand(
  commandId: string,
  outcome: 'succeeded' | 'failed',
  detail?: string
): LiveCommandStatus | null {
  const store = getStore();
  const now = Date.now();
  recordAgentHeartbeat();

  const cmd = store.currentCommand;
  if (!cmd || cmd.id !== commandId) {
    return null;
  }

  cmd.status = outcome;
  cmd.completedAtMs = now;
  cmd.completedAt = new Date(now).toISOString();
  cmd.detail =
    detail && detail.trim().length > 0
      ? detail.trim()
      : outcome === 'succeeded'
        ? 'Comando live completato con successo.'
        : 'Esecuzione comando live fallita sull\'host Proxmox.';

  addAppLog({
    category: 'SYSTEM',
    level: outcome === 'succeeded' ? 'success' : 'error',
    action: outcome === 'succeeded' ? 'LIVE_COMMAND_SUCCEEDED' : 'LIVE_COMMAND_FAILED',
    details: `[${cmd.id}] ${cmd.detail}`,
    triggeredBy: 'proxmox-live-agent',
  });

  void recordActivityEvent(
    outcome === 'succeeded' ? 'LIVE_COMMAND_EXECUTED' : 'LIVE_COMMAND_FAILED',
    `[${cmd.kind}] ${cmd.detail}`,
    cmd.triggeredBy
  );

  return toPublicCommand(cmd);
}

export function clearLiveCommand(triggeredBy: string = 'admin'): {
  cleared: boolean;
  reason?: string;
} {
  const store = getStore();
  const cmd = store.currentCommand;
  if (!cmd) {
    return { cleared: false };
  }

  if (cmd.status === 'running') {
    return {
      cleared: false,
      reason: 'Impossibile annullare un comando già in esecuzione sull\'host Proxmox.',
    };
  }

  const wasQueued = cmd.status === 'queued';
  store.currentCommand = null;

  if (wasQueued) {
    addAppLog({
      category: 'SYSTEM',
      level: 'info',
      action: 'LIVE_COMMAND_CANCELLED',
      details: `Queued live command ${cmd.id} cancelled by ${triggeredBy}.`,
      triggeredBy,
    });
  }

  return { cleared: true };
}

export function __resetLiveCommandStoreForTests(): void {
  const store = getStore();
  wakeWaiters(store);
  store.waiters.clear();
  store.lastHeartbeatAtMs = null;
  store.activePollCount = 0;
  store.currentCommand = null;
}
