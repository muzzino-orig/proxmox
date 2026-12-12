/**
 * Canonical v2.1 Boot Profile contract.
 *
 * This module is pure and client-safe (no Node-only imports) so it can be shared
 * between the browser bundle, the BFF API routes and the Drizzle schema.
 * It is the single source of truth for the hardware-agnostic snapshot pushed by
 * `/usr/local/bin/vm-boot-menu.sh --sync` and consumed by the dashboard.
 */
import { z } from 'zod';

/** Profile IDs are non-empty strings without whitespace (hardware-agnostic). */
export const profileIdSchema = z
  .string()
  .trim()
  .min(1, 'Profile ID cannot be empty')
  .refine((val) => !/\s/.test(val), 'Profile ID must not contain whitespace');

export const bootProfileVmSchema = z.object({
  vmid: z.number().int().positive(),
  name: z.string().trim().min(1).optional(),
  cores: z.number().int().positive(),
  affinity: z.string().trim().min(1),
  ram_pct: z.number().int().min(1).max(100),
  ram_gib: z.number().int().positive(),
  ram_mib: z.number().int().positive(),
  gpu: z.boolean(),
  bluetooth: z.boolean(),
  vga: z.string().trim().min(1),
});

export const vmBootProfileSchema = z.object({
  id: profileIdSchema,
  label: z.string().trim().min(1),
  type: z.literal('vm_profile'),
  vms: z.array(bootProfileVmSchema).min(1),
});

export const hostGuiBootProfileSchema = z.object({
  id: profileIdSchema,
  label: z.string().trim().min(1),
  type: z.literal('host_gui'),
  bluetooth: z.boolean().optional().default(false),
});

export const hostShellBootProfileSchema = z.object({
  id: profileIdSchema,
  label: z.string().trim().min(1),
  type: z.literal('host_shell'),
});

export const shutdownAllBootProfileSchema = z.object({
  id: profileIdSchema,
  label: z.string().trim().min(1),
  type: z.literal('shutdown_all'),
});

export const bootProfileEntrySchema = z.discriminatedUnion('type', [
  vmBootProfileSchema,
  hostGuiBootProfileSchema,
  hostShellBootProfileSchema,
  shutdownAllBootProfileSchema,
]);

export const bootProfileSnapshotSchema = z
  .object({
    ram_pool_gib: z.number().int().positive(),
    ram_pool_mib: z.number().int().positive(),
    ram_pool_source: z.string().trim().min(1),
    default_profile: profileIdSchema,
    profiles: z.array(bootProfileEntrySchema).min(1),
  })
  .superRefine((data, ctx) => {
    const ids = new Set<string>();
    for (let i = 0; i < data.profiles.length; i++) {
      const id = data.profiles[i].id;
      if (ids.has(id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['profiles', i, 'id'],
          message: `Duplicate profile id "${id}"`,
        });
      }
      ids.add(id);
    }
    if (!ids.has(data.default_profile)) {
      ctx.addIssue({
        code: 'custom',
        path: ['default_profile'],
        message: `default_profile "${data.default_profile}" does not match any profile id`,
      });
    }
  });

/**
 * Strict Push-Sync payload contract (Directive 9). The Proxmox host must emit
 * `schema_version: "2.1"`; the sync route rejects any other version. Kept separate
 * from `bootProfileSnapshotSchema` so the persisted snapshot shape (and the
 * dashboard) stays unchanged — no new DB column is required.
 */
export const syncPayloadSchema = bootProfileSnapshotSchema.extend({
  schema_version: z.literal('2.1'),
});

export type BootProfileVm = z.infer<typeof bootProfileVmSchema>;
export type BootProfileEntry = z.infer<typeof bootProfileEntrySchema>;
export type BootProfileSnapshot = z.infer<typeof bootProfileSnapshotSchema>;
export type SyncPayload = z.infer<typeof syncPayloadSchema>;

/** Persisted catalog envelope returned to the dashboard. */
export interface StoredBootProfileCatalog {
  snapshot: BootProfileSnapshot | null;
  syncedAt: string | null;
  sourceNode: string | null;
  isSimulated: boolean;
}

/** Volatile RAM-only staged profile status (10-minute TTL). */
export interface PendingBootProfileStatus {
  profile: string | null;
  profileName: string | null;
  active: boolean;
  ageSeconds: number;
  remainingSeconds: number;
  ttlSeconds: number;
}

/** Result envelope of the authenticated Push-Sync endpoint. */
export interface BootProfilesSyncResult {
  success: true;
  profileCount: number;
  defaultProfile: string;
  ramPoolGib: number;
  syncedAt: string;
  isSimulated: boolean;
}

/**
 * Best-effort execution report pushed by the boot script after a profile run
 * (`POST /api/proxmox/boot-report`, same sync-token auth as Push-Sync).
 * Hardware-agnostic by contract (Directive 9): it carries only the profile id
 * and the outcome, never concrete VM ids, hostnames or LAN addresses.
 */
export const bootReportSchema = z.object({
  profileId: profileIdSchema,
  outcome: z.enum(['executed', 'failed']),
  source: z.enum(['remote', 'default', 'cli', 'manual', 'live']).optional(),
  detail: z.string().trim().max(500).optional(),
  reportedAt: z.string().datetime().optional(),
});

export type BootReport = z.infer<typeof bootReportSchema>;

export type LiveCommandKind = 'apply_profile' | 'start_vm';
export type LiveCommandLifecycle = 'queued' | 'running' | 'succeeded' | 'failed';

export interface LiveCommandStatus {
  id: string;
  kind: LiveCommandKind;
  status: LiveCommandLifecycle;
  profileId?: string;
  profileName?: string;
  vmid?: number;
  vmName?: string;
  triggeredBy: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  detail: string | null;
}

export interface LiveAgentStatus {
  agentOnline: boolean;
  lastHeartbeatAt: string | null;
  currentCommand: LiveCommandStatus | null;
  isSimulated: boolean;
}

export const liveCommandReportSchema = z.object({
  commandId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[A-Za-z0-9._-]+$/, 'commandId contains invalid characters'),
  outcome: z.enum(['succeeded', 'failed']),
  detail: z.string().trim().max(500).optional(),
});

export type LiveCommandReport = z.infer<typeof liveCommandReportSchema>;