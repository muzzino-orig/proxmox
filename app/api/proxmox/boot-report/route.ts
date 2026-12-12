import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { env } from '@/src/env';
import { bootReportSchema } from '@/lib/bootProfileTypes';
import { extractSyncToken, verifySyncToken } from '@/lib/bootProfile';
import { recordActivityEvent } from '@/lib/activityLog';
import { addProxmoxLog } from '@/lib/proxmox';
import { getErrorMessage } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * POST /api/proxmox/boot-report
 *
 * Best-effort execution report (Directive 9 companion channel). The Proxmox
 * boot script (`vm-boot-menu.sh`) notifies the Web App after a profile run so
 * the dashboard can keep an auditable boot history even when the host is
 * later powered off.
 *
 * Authentication: identical to the Push-Sync channel —
 * `Authorization: Bearer <BOOT_PROFILES_SYNC_TOKEN>` (with `X-Sync-Token`
 * fallback), verified in constant time.
 *
 * The endpoint never blocks the boot flow: the script treats it as
 * fire-and-forget, and persistence failures are downgraded to RAM warnings.
 */
export async function POST(req: NextRequest) {
  if (!env.BOOT_PROFILES_SYNC_TOKEN) {
    addProxmoxLog({
      category: 'SYSTEM',
      level: 'error',
      action: 'BOOT_REPORT_UNCONFIGURED',
      details: 'Boot report rejected: BOOT_PROFILES_SYNC_TOKEN is not configured.',
      triggeredBy: 'proxmox-boot-script',
    });
    return NextResponse.json(
      { error: 'Report profili non configurato sul server.' },
      { status: 503 }
    );
  }

  if (!verifySyncToken(extractSyncToken(req))) {
    addProxmoxLog({
      category: 'SYSTEM',
      level: 'error',
      action: 'BOOT_REPORT_UNAUTHORIZED',
      details: 'Boot report rejected: invalid or missing sync token.',
      httpStatus: 401,
      triggeredBy: 'proxmox-boot-script',
    });
    return NextResponse.json({ error: 'Non autorizzato.' }, { status: 401 });
  }

  try {
    const payload: unknown = await req.json();
    const parsed = bootReportSchema.safeParse(payload);

    if (!parsed.success) {
      addProxmoxLog({
        category: 'SYSTEM',
        level: 'error',
        action: 'BOOT_REPORT_INVALID_PAYLOAD',
        details: z.prettifyError(parsed.error),
        httpStatus: 400,
        triggeredBy: 'proxmox-boot-script',
      });
      return NextResponse.json(
        { error: 'Report profilo non valido.', issues: z.prettifyError(parsed.error) },
        { status: 400 }
      );
    }

    const { profileId, outcome, source, detail } = parsed.data;
    const suffix = [source ? `source=${source}` : null, detail].filter(Boolean).join(' — ');
    const details = `Boot profile '${profileId}' ${outcome}${suffix ? ` (${suffix})` : ''}`;

    await recordActivityEvent('BOOT_REPORT', details, 'proxmox-boot-script');

    addProxmoxLog({
      category: 'SYSTEM',
      level: outcome === 'executed' ? 'success' : 'warn',
      action: 'BOOT_REPORT_RECEIVED',
      details,
      triggeredBy: 'proxmox-boot-script',
    });

    return NextResponse.json({ success: true, received: true, profileId, outcome });
  } catch (err: unknown) {
    addProxmoxLog({
      category: 'SYSTEM',
      level: 'error',
      action: 'BOOT_REPORT_FAILED',
      error: getErrorMessage(err),
      triggeredBy: 'proxmox-boot-script',
    });
    return NextResponse.json(
      { error: getErrorMessage(err, 'Errore durante la registrazione del report') },
      { status: 500 }
    );
  }
}