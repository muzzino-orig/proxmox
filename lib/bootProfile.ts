/**
 * Boot Profile dual-plane orchestration (v2.1 contract).
 *
 * Responsibilities:
 *  1. Volatile RAM-only staged profile (10-minute TTL) shared across route bundles.
 *  2. Persisted hardware-agnostic catalog snapshot pushed by the Proxmox host.
 *  3. Constant-time Bearer token authentication for host <-> Web App traffic.
 *
 * Directive 6 parity: every path has a live (PostgreSQL) and a simulated
 * (`ENABLE_SIMULATION=true`) branch, both backed by `globalThis`.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, shouldUseMockDb } from '@/src/db';
import { bootProfileSnapshots } from '@/src/db/schema';
import { env } from '@/src/env';
import { addAppLog } from './memoryLogger';
import { recordActivityEvent } from './activityLog';
import {
  bootProfileSnapshotSchema,
  profileIdSchema,
  type BootProfileEntry,
  type BootProfileSnapshot,
  type PendingBootProfileStatus,
  type StoredBootProfileCatalog,
} from './bootProfileTypes';

/** Staged profile validity window (10 minutes). */
export const BOOT_PROFILE_TTL_MS = 10 * 60 * 1000;
export const BOOT_PROFILE_TTL_SECONDS = BOOT_PROFILE_TTL_MS / 1000;

/** Single-row primary key used by the snapshot upsert. */
export const BOOT_PROFILE_SNAPSHOT_ID = 'default';

interface PendingBootProfile {
  profile: string;
  profileName: string;
  timestamp: number;
  triggeredBy: string;
}

interface SimulatedCatalog {
  snapshot: BootProfileSnapshot;
  syncedAt: string;
  sourceNode: string;
}

interface BootProfileGlobal {
  __proxmoxPendingBootProfile?: PendingBootProfile | null;
  __proxmoxSimulatedBootCatalog?: SimulatedCatalog | null;
}

const bootProfileGlobal = globalThis as unknown as BootProfileGlobal;

// ---------------------------------------------------------------------------
// Hardware-agnostic simulated catalog (Directive 6 / Directive 9)
// ---------------------------------------------------------------------------

function buildSimulatedCatalog(): SimulatedCatalog {
  const now = new Date().toISOString();
  return {
    syncedAt: now,
    sourceNode: env.PROXMOX_NODE,
    snapshot: {
      ram_pool_gib: 58,
      ram_pool_mib: 59392,
      ram_pool_source: 'simulated HugePages pool',
      default_profile: '1',
      profiles: [
        {
          id: '1',
          label: 'Workstation Primary (full power)',
          type: 'vm_profile',
          vms: [
            {
              vmid: 100,
              name: 'Workstation Primary',
              cores: 14,
              affinity: '1-7,9-15',
              ram_pct: 100,
              ram_gib: 58,
              ram_mib: 59392,
              gpu: true,
              bluetooth: true,
              vga: 'none',
            },
          ],
        },
        {
          id: '2',
          label: 'Workstation Secondary (full power)',
          type: 'vm_profile',
          vms: [
            {
              vmid: 105,
              name: 'Workstation Secondary',
              cores: 14,
              affinity: '1-7,9-15',
              ram_pct: 100,
              ram_gib: 58,
              ram_mib: 59392,
              gpu: true,
              bluetooth: true,
              vga: 'none',
            },
          ],
        },
        {
          id: '3',
          label: 'Dual Workstation (split pool)',
          type: 'vm_profile',
          vms: [
            {
              vmid: 100,
              name: 'Workstation Primary',
              cores: 2,
              affinity: '1,9',
              ram_pct: 10,
              ram_gib: 6,
              ram_mib: 6144,
              gpu: false,
              bluetooth: false,
              vga: 'virtio',
            },
            {
              vmid: 105,
              name: 'Workstation Secondary',
              cores: 12,
              affinity: '2-7,10-15',
              ram_pct: 90,
              ram_gib: 52,
              ram_mib: 53248,
              gpu: true,
              bluetooth: true,
              vga: 'none',
            },
          ],
        },
        {
          id: '4',
          label: 'Compute Node (GPU only)',
          type: 'vm_profile',
          vms: [
            {
              vmid: 110,
              name: 'Compute Node',
              cores: 14,
              affinity: '1-7,9-15',
              ram_pct: 100,
              ram_gib: 58,
              ram_mib: 59392,
              gpu: true,
              bluetooth: false,
              vga: 'none',
            },
          ],
        },
        { id: '5', label: 'Proxmox GUI (with Bluetooth)', type: 'host_gui', bluetooth: true },
        { id: '6', label: 'Proxmox GUI', type: 'host_gui', bluetooth: false },
        { id: '7', label: 'Proxmox Shell', type: 'host_shell' },
        { id: '8', label: 'Shut down all VMs', type: 'shutdown_all' },
      ],
    },
  };
}

function getSimulatedCatalog(): SimulatedCatalog {
  if (!bootProfileGlobal.__proxmoxSimulatedBootCatalog) {
    bootProfileGlobal.__proxmoxSimulatedBootCatalog = buildSimulatedCatalog();
  }
  return bootProfileGlobal.__proxmoxSimulatedBootCatalog;
}

// ---------------------------------------------------------------------------
// 1. Volatile staged profile (RAM only, 10-minute TTL)
// ---------------------------------------------------------------------------

/** Stages a boot profile awaiting the hypervisor State-Pull consume. */
export function setPendingBootProfile(
  profile: string,
  triggeredBy: string = 'admin',
  profileLabel?: string
): PendingBootProfileStatus {
  const parsed = profileIdSchema.safeParse(profile);
  const profileStr = parsed.success ? parsed.data : String(profile).trim();
  const profileName = profileLabel?.trim() || `Profilo ${profileStr}`;

  bootProfileGlobal.__proxmoxPendingBootProfile = {
    profile: profileStr,
    profileName,
    timestamp: Date.now(),
    triggeredBy,
  };

  addAppLog({
    category: 'WOL',
    level: 'info',
    action: 'BOOT_PROFILE_STAGED',
    details: `Boot profile staged: [${profileStr}] ${profileName}`,
    triggeredBy,
  });

  void recordActivityEvent(
    'BOOT_PROFILE_STAGED',
    `Boot profile staged: [${profileStr}] ${profileName}`,
    triggeredBy
  );

  return getPendingBootProfile(false);
}

/**
 * Reads the staged profile.
 * When `consume` is true the entry is atomically removed on read (State-Pull).
 */
export function getPendingBootProfile(consume: boolean = false): PendingBootProfileStatus {
  const pending = bootProfileGlobal.__proxmoxPendingBootProfile;

  if (!pending) {
    return {
      profile: null,
      profileName: null,
      active: false,
      ageSeconds: 0,
      remainingSeconds: 0,
      ttlSeconds: BOOT_PROFILE_TTL_SECONDS,
    };
  }

  const ageMs = Date.now() - pending.timestamp;
  if (ageMs > BOOT_PROFILE_TTL_MS) {
    bootProfileGlobal.__proxmoxPendingBootProfile = null;
    return {
      profile: null,
      profileName: null,
      active: false,
      ageSeconds: 0,
      remainingSeconds: 0,
      ttlSeconds: BOOT_PROFILE_TTL_SECONDS,
    };
  }

  const status: PendingBootProfileStatus = {
    profile: pending.profile,
    profileName: pending.profileName,
    active: true,
    ageSeconds: Math.floor(ageMs / 1000),
    remainingSeconds: Math.max(0, Math.ceil((BOOT_PROFILE_TTL_MS - ageMs) / 1000)),
    ttlSeconds: BOOT_PROFILE_TTL_SECONDS,
  };

  if (consume) {
    addAppLog({
      category: 'NODE',
      level: 'success',
      action: 'BOOT_PROFILE_CONSUMED',
      details: `Profile [${pending.profile}] atomically consumed by the Proxmox VE boot script`,
      triggeredBy: 'proxmox-boot-script',
    });
    void recordActivityEvent(
      'BOOT_PROFILE_CONSUMED',
      `Profile [${pending.profile}] atomically consumed by the Proxmox VE boot script`,
      'proxmox-boot-script'
    );
    bootProfileGlobal.__proxmoxPendingBootProfile = null;
  }

  return status;
}

/** Cancels an active staged profile. */
export function clearPendingBootProfile(triggeredBy: string = 'admin'): boolean {
  const pending = bootProfileGlobal.__proxmoxPendingBootProfile;
  if (!pending) return false;

  bootProfileGlobal.__proxmoxPendingBootProfile = null;
  addAppLog({
    category: 'WOL',
    level: 'warn',
    action: 'BOOT_PROFILE_CLEARED',
    details: `Staged profile [${pending.profile}] cancelled before consumption`,
    triggeredBy,
  });
  void recordActivityEvent(
    'BOOT_PROFILE_CLEARED',
    `Staged profile [${pending.profile}] cancelled before consumption`,
    triggeredBy
  );
  return true;
}

// ---------------------------------------------------------------------------
// 2. Persisted v2.1 catalog snapshot
// ---------------------------------------------------------------------------

/** Validates and upserts the catalog snapshot pushed by the hypervisor. */
export async function saveBootProfileSnapshot(
  snapshot: BootProfileSnapshot,
  sourceNode?: string
): Promise<{ syncedAt: string; isSimulated: boolean }> {
  const parsed = bootProfileSnapshotSchema.parse(snapshot);
  const syncedAt = new Date().toISOString();
  const node = sourceNode?.trim() || env.PROXMOX_NODE;

  if (shouldUseMockDb()) {
    bootProfileGlobal.__proxmoxSimulatedBootCatalog = { snapshot: parsed, syncedAt, sourceNode: node };
    addAppLog({
      category: 'SYSTEM',
      level: 'success',
      action: 'BOOT_PROFILES_SYNCED',
      details: `Simulated catalog stored (${parsed.profiles.length} profiles, RAM pool ${parsed.ram_pool_gib} GiB)`,
      triggeredBy: 'proxmox-boot-script',
    });
    return { syncedAt, isSimulated: true };
  }

  await db
    .insert(bootProfileSnapshots)
    .values({
      id: BOOT_PROFILE_SNAPSHOT_ID,
      sourceNode: node,
      ramPoolGib: parsed.ram_pool_gib,
      ramPoolMib: parsed.ram_pool_mib,
      ramPoolSource: parsed.ram_pool_source,
      defaultProfile: parsed.default_profile,
      profiles: parsed.profiles,
      syncedAt: new Date(syncedAt),
      updatedAt: new Date(syncedAt),
    })
    .onConflictDoUpdate({
      target: bootProfileSnapshots.id,
      set: {
        sourceNode: node,
        ramPoolGib: parsed.ram_pool_gib,
        ramPoolMib: parsed.ram_pool_mib,
        ramPoolSource: parsed.ram_pool_source,
        defaultProfile: parsed.default_profile,
        profiles: parsed.profiles,
        syncedAt: new Date(syncedAt),
        updatedAt: new Date(syncedAt),
      },
    });

  addAppLog({
    category: 'SYSTEM',
    level: 'success',
    action: 'BOOT_PROFILES_SYNCED',
    details: `Catalog snapshot upserted (${parsed.profiles.length} profiles, RAM pool ${parsed.ram_pool_gib} GiB)`,
    triggeredBy: 'proxmox-boot-script',
  });

  return { syncedAt, isSimulated: false };
}

/** Reads the latest persisted catalog snapshot (or the simulated one). */
export async function getBootProfileCatalog(): Promise<StoredBootProfileCatalog> {
  if (shouldUseMockDb()) {
    const sim = getSimulatedCatalog();
    return {
      snapshot: sim.snapshot,
      syncedAt: sim.syncedAt,
      sourceNode: sim.sourceNode,
      isSimulated: true,
    };
  }

  try {
    const rows = await db
      .select()
      .from(bootProfileSnapshots)
      .where(eq(bootProfileSnapshots.id, BOOT_PROFILE_SNAPSHOT_ID))
      .limit(1);

    const row = rows[0];
    if (!row) {
      return { snapshot: null, syncedAt: null, sourceNode: null, isSimulated: false };
    }

    const parsed = bootProfileSnapshotSchema.safeParse({
      ram_pool_gib: row.ramPoolGib,
      ram_pool_mib: row.ramPoolMib,
      ram_pool_source: row.ramPoolSource,
      default_profile: row.defaultProfile,
      profiles: row.profiles,
    });

    if (!parsed.success) {
      return { snapshot: null, syncedAt: null, sourceNode: row.sourceNode, isSimulated: false };
    }

    return {
      snapshot: parsed.data,
      syncedAt: row.syncedAt.toISOString(),
      sourceNode: row.sourceNode,
      isSimulated: false,
    };
  } catch (err: unknown) {
    addAppLog({
      category: 'SYSTEM',
      level: 'error',
      action: 'BOOT_PROFILES_READ_FAILED',
      details: err instanceof Error ? err.message : String(err),
    });
    return { snapshot: null, syncedAt: null, sourceNode: null, isSimulated: false };
  }
}

/** Looks up a single profile entry inside the current catalog. */
export async function findProfileInCatalog(
  profileId: string
): Promise<{ entry: BootProfileEntry | null; catalog: StoredBootProfileCatalog }> {
  const catalog = await getBootProfileCatalog();
  const entry = catalog.snapshot?.profiles.find((p) => p.id === profileId) ?? null;
  return { entry, catalog };
}

// ---------------------------------------------------------------------------
// 3. Host sync token authentication
// ---------------------------------------------------------------------------

/** Extracts the Bearer token (or the X-Sync-Token fallback) from a request. */
export function extractSyncToken(req: Request): string | null {
  const authHeader = req.headers.get('authorization');
  if (authHeader) {
    const match = /^bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1]) return match[1].trim();
  }

  const fallback = req.headers.get('x-sync-token');
  if (fallback) {
    const trimmed = fallback.trim();
    if (trimmed) return trimmed;
  }

  return null;
}

/**
 * Constant-time verification of the host sync token.
 * Both sides are hashed to fixed-length SHA-256 digests so the comparison never
 * leaks the token length through timing.
 */
export function verifySyncToken(providedToken: string | null): boolean {
  const expected = env.BOOT_PROFILES_SYNC_TOKEN;
  if (!expected || !providedToken) return false;

  const expectedHash = createHash('sha256').update(expected, 'utf8').digest();
  const providedHash = createHash('sha256').update(providedToken, 'utf8').digest();

  return expectedHash.length === providedHash.length && timingSafeEqual(expectedHash, providedHash);
}