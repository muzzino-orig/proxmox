import { integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { BootProfileEntry } from '@/lib/bootProfileTypes';

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default('admin'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const activityLogs = pgTable('activity_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  action: text('action').notNull(), // 'WOL_SENT' | 'SHUTDOWN_REQUESTED' | 'LOGIN' | 'LOGOUT'
  details: text('details').notNull(),
  triggeredBy: text('triggered_by').notNull().default('system'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

/**
 * Single-row store holding the last v2.1 catalog snapshot pushed by the Proxmox
 * host (`vm-boot-menu.sh --sync`). The primary key stays `'default'` so every
 * Push-Sync upserts the same authoritative row, keeping the dashboard functional
 * while the hypervisor is powered off.
 */
export const bootProfileSnapshots = pgTable('boot_profile_snapshots', {
  id: text('id').primaryKey().default('default'),
  sourceNode: text('source_node').notNull().default('pve'),
  ramPoolGib: integer('ram_pool_gib').notNull(),
  ramPoolMib: integer('ram_pool_mib').notNull(),
  ramPoolSource: text('ram_pool_source').notNull(),
  defaultProfile: text('default_profile').notNull(),
  profiles: jsonb('profiles').$type<BootProfileEntry[]>().notNull(),
  syncedAt: timestamp('synced_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type ActivityLog = typeof activityLogs.$inferSelect;
export type BootProfileSnapshotRow = typeof bootProfileSnapshots.$inferSelect;
export type NewBootProfileSnapshotRow = typeof bootProfileSnapshots.$inferInsert;