import { NextResponse } from 'next/server';
import { requireAuthSession } from '@/lib/auth';
import { getBootProfileCatalog, getPendingBootProfile } from '@/lib/bootProfile';
import { getLiveAgentStatus } from '@/lib/liveCommand';

export const dynamic = 'force-dynamic';

/**
 * GET /api/proxmox/boot-profiles
 *
 * Authenticated read of the persisted boot-profile catalog (Directive 9
 * State-Pull source for the dashboard). The catalog is fully data-driven:
 * the UI renders whatever the Proxmox host pushed, with no hardcoded profile
 * table or VM ids in application code.
 *
 * Also returns the volatile staged profile so the dashboard can show the
 * "pending reservation" banner with its remaining TTL.
 */
export async function GET() {
  const auth = await requireAuthSession();
  if (!auth.success) return auth.response;

  const catalog = await getBootProfileCatalog();
  const pending = getPendingBootProfile(false);

  return NextResponse.json({
    catalog: {
      snapshot: catalog.snapshot,
      syncedAt: catalog.syncedAt,
      sourceNode: catalog.sourceNode,
      isSimulated: catalog.isSimulated,
    },
    pending: {
      profile: pending.profile,
      profileName: pending.profileName,
      active: pending.active,
      ageSeconds: pending.ageSeconds,
      remainingSeconds: pending.remainingSeconds,
      ttlSeconds: pending.ttlSeconds,
    },
    liveAgent: getLiveAgentStatus(),
    timestamp: new Date().toISOString(),
  });
}