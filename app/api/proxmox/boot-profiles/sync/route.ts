import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { env } from '@/src/env';
import { syncPayloadSchema, type BootProfilesSyncResult } from '@/lib/bootProfileTypes';
import {
  extractSyncToken,
  verifySyncToken,
  saveBootProfileSnapshot,
} from '@/lib/bootProfile';
import { addProxmoxLog } from '@/lib/proxmox';
import { getErrorMessage } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * POST /api/proxmox/boot-profiles/sync
 *
 * Push-Sync entry point (Directive 9). The Proxmox host pushes the snapshot
 * resolved by `vm-boot-menu.sh --list-json` so the dashboard keeps a fully
 * functional catalog even while the hypervisor is powered off.
 *
 * Authentication: `Authorization: Bearer <BOOT_PROFILES_SYNC_TOKEN>`
 * (the `X-Sync-Token` header is accepted as a fallback).
 *
 * Contract gate: the payload must carry `schema_version: "2.1"`; any other
 * version is rejected so host and Web App stay version-locked (Directive 9).
 */
export async function POST(req: NextRequest) {
  if (!env.BOOT_PROFILES_SYNC_TOKEN) {
    addProxmoxLog({
      category: 'SYSTEM',
      level: 'error',
      action: 'BOOT_PROFILES_SYNC_UNCONFIGURED',
      details: 'Snapshot push rejected: BOOT_PROFILES_SYNC_TOKEN is not configured.',
      triggeredBy: 'proxmox-boot-script',
    });
    return NextResponse.json(
      { error: 'Sincronizzazione profili non configurata sul server.' },
      { status: 503 }
    );
  }

  if (!verifySyncToken(extractSyncToken(req))) {
    addProxmoxLog({
      category: 'SYSTEM',
      level: 'error',
      action: 'BOOT_PROFILES_SYNC_UNAUTHORIZED',
      details: 'Snapshot push rejected: invalid or missing sync token.',
      httpStatus: 401,
      triggeredBy: 'proxmox-boot-script',
    });
    return NextResponse.json({ error: 'Non autorizzato.' }, { status: 401 });
  }

  try {
    const payload: unknown = await req.json();
    const parsed = syncPayloadSchema.safeParse(payload);

    if (!parsed.success) {
      addProxmoxLog({
        category: 'SYSTEM',
        level: 'error',
        action: 'BOOT_PROFILES_SYNC_INVALID_PAYLOAD',
        details: z.prettifyError(parsed.error),
        httpStatus: 400,
        triggeredBy: 'proxmox-boot-script',
      });
      return NextResponse.json(
        { error: 'Snapshot profili non valido.', issues: z.prettifyError(parsed.error) },
        { status: 400 }
      );
    }

    const sourceNode = req.headers.get('x-proxmox-node') ?? undefined;
    const { syncedAt, isSimulated } = await saveBootProfileSnapshot(parsed.data, sourceNode);

    return NextResponse.json({
      success: true,
      profileCount: parsed.data.profiles.length,
      defaultProfile: parsed.data.default_profile,
      ramPoolGib: parsed.data.ram_pool_gib,
      syncedAt,
      isSimulated,
    } satisfies BootProfilesSyncResult);
  } catch (err: unknown) {
    addProxmoxLog({
      category: 'SYSTEM',
      level: 'error',
      action: 'BOOT_PROFILES_SYNC_FAILED',
      error: getErrorMessage(err),
      triggeredBy: 'proxmox-boot-script',
    });
    return NextResponse.json(
      { error: getErrorMessage(err, 'Errore durante la sincronizzazione dei profili') },
      { status: 500 }
    );
  }
}

/**
 * GET /api/proxmox/boot-profiles/sync
 * Lightweight health probe for the host push channel (never exposes the catalog).
 */
export async function GET() {
  return NextResponse.json({
    configured: Boolean(env.BOOT_PROFILES_SYNC_TOKEN),
    timestamp: new Date().toISOString(),
  });
}