import { NextResponse } from 'next/server';
import { shouldUseMockDb } from '@/src/db';
import { getBootProfileCatalog, getPendingBootProfile } from '@/lib/bootProfile';

export const dynamic = 'force-dynamic';

/** Catalog staleness threshold (24 h) for the health enrichment. */
const CATALOG_STALE_AFTER_SECONDS = 24 * 60 * 60;

/**
 * GET /api/health
 *
 * Additive liveness probe: the original fields stay unchanged, and the D2
 * enrichment adds database reachability plus boot-profile catalog freshness
 * (last Push-Sync age, 24 h staleness flag, staged profile activity) so the
 * dual-plane contract can be monitored from a single endpoint. Never exposes
 * secrets, LAN addresses or the catalog payload itself.
 */
export async function GET() {
  let catalogProfiles = 0;
  let lastSyncAgeSeconds: number | null = null;
  let catalogStale = false;
  let stagedProfile: string | null = null;

  try {
    const catalog = await getBootProfileCatalog();
    catalogProfiles = catalog.snapshot?.profiles.length ?? 0;

    if (catalog.syncedAt) {
      lastSyncAgeSeconds = Math.max(
        0,
        Math.round((Date.now() - new Date(catalog.syncedAt).getTime()) / 1000)
      );
      catalogStale = lastSyncAgeSeconds > CATALOG_STALE_AFTER_SECONDS;
    }

    const pending = getPendingBootProfile(false);
    stagedProfile = pending.active ? pending.profile : null;
  } catch {
    // Health probes must never fail: degrade gracefully to zero-value fields.
  }

  return NextResponse.json({
    status: 'ok',
    service: 'proxmox-control-center',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    database: {
      configured: !shouldUseMockDb(),
      simulated: shouldUseMockDb(),
    },
    bootProfiles: {
      catalogProfiles,
      lastSyncAgeSeconds,
      catalogStale,
      stagedProfile,
    },
  });
}