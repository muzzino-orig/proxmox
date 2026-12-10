import { NextRequest, NextResponse } from 'next/server';
import { requireAuthSession, getSession } from '@/lib/auth';
import { profileIdSchema } from '@/lib/bootProfileTypes';
import {
  setPendingBootProfile,
  getPendingBootProfile,
  clearPendingBootProfile,
  extractSyncToken,
  verifySyncToken,
  findProfileInCatalog,
} from '@/lib/bootProfile';
import { sendWakeOnLan } from '@/lib/wol';
import { env } from '@/src/env';
import { getErrorMessage } from '@/lib/utils';
import {
  rebootProxmoxNode,
  shutdownAllProxmoxVMs,
  simulateServerPowerOn,
  addProxmoxLog,
} from '@/lib/proxmox';

export const dynamic = 'force-dynamic';

/** MAC addresses that never identify a real NIC (sanitized defaults or placeholders). */
function isUsableMacAddress(mac: string): boolean {
  const trimmed = mac.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase() === '00:00:00:00:00:00') return false;
  if (/x{2}/i.test(trimmed)) return false;
  return /^[0-9a-f]{2}([:-]?[0-9a-f]{2}){5}$/i.test(trimmed);
}

/**
 * GET /api/proxmox/boot-profile
 *
 * State-Pull consumed by `vm-boot-menu.sh` at early boot (Directive 9).
 *
 * - `?consume=true` atomically removes the staged entry and is restricted to
 *   the authenticated host channel (`BOOT_PROFILES_SYNC_TOKEN`).
 * - `?consume=false` is a read-only peek accepted from the host channel or from
 *   an authenticated browser session.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const shouldConsume = searchParams.get('consume') === 'true';

  if (shouldConsume && !env.BOOT_PROFILES_SYNC_TOKEN) {
    return NextResponse.json(
      { error: 'Canale di consumo profili non configurato.' },
      { status: 503 }
    );
  }

  if (shouldConsume) {
    if (!verifySyncToken(extractSyncToken(req))) {
      addProxmoxLog({
        category: 'SYSTEM',
        level: 'error',
        action: 'BOOT_PROFILE_CONSUME_UNAUTHORIZED',
        details: 'Boot profile consume rejected: invalid or missing sync token.',
        httpStatus: 401,
        triggeredBy: 'proxmox-boot-script',
      });
      return NextResponse.json({ error: 'Non autorizzato.' }, { status: 401 });
    }
  } else {
    const syncTokenValid = verifySyncToken(extractSyncToken(req));
    const session = syncTokenValid ? null : await getSession();
    if (!syncTokenValid && !session) {
      return NextResponse.json({ error: 'Non autorizzato.' }, { status: 401 });
    }
  }

  const status = getPendingBootProfile(shouldConsume);

  return NextResponse.json({
    profile: status.profile,
    profileName: status.profileName,
    active: status.active,
    ageSeconds: status.ageSeconds,
    remainingSeconds: status.remainingSeconds,
    ttlSeconds: status.ttlSeconds,
    consumed: shouldConsume,
    timestamp: new Date().toISOString(),
  });
}

/**
 * POST /api/proxmox/boot-profile
 *
 * Authenticated dashboard action. Two mutually exclusive branches:
 *
 * 1. `applyNow: true` — the node is already powered on (live switching).
 *    - `shutdown_all` profiles bypass staging entirely and stop every guest
 *      through the pveproxy REST API (no reboot).
 *    - Every other profile stages the selection and delegates the switch to a
 *      native node reboot, letting the boot menu consume it at early boot.
 * 2. Cold start — the node is powered off, so the profile is staged and a
 *    Wake-on-LAN magic packet powers the hypervisor on (Stage + WoL).
 */
export async function POST(req: NextRequest) {
  const auth = await requireAuthSession();
  if (!auth.success) return auth.response;
  const session = auth.session;

  try {
    const body: unknown = await req.json();
    if (typeof body !== 'object' || body === null) {
      return NextResponse.json({ error: 'Corpo della richiesta non valido.' }, { status: 400 });
    }

    const { profile, applyNow = false } = body as { profile?: unknown; applyNow?: boolean };

    const parsedId = profileIdSchema.safeParse(profile);
    if (!parsedId.success) {
      return NextResponse.json(
        { error: 'Identificativo del profilo non valido.' },
        { status: 400 }
      );
    }
    const profileId = parsedId.data;

    const { entry, catalog } = await findProfileInCatalog(profileId);
    if (!entry) {
      return NextResponse.json(
        {
          error:
            'Profilo non disponibile nel catalogo corrente. Esegui la sincronizzazione dal nodo Proxmox.',
        },
        { status: 404 }
      );
    }
    const profileLabel = entry.label;

    // ---------------------------------------------------------------- Branch 1
    if (applyNow) {
      if (entry.type === 'shutdown_all') {
        const result = await shutdownAllProxmoxVMs();
        addProxmoxLog({
          category: 'SHUTDOWN',
          level: 'success',
          action: 'BOOT_PROFILE_SHUTDOWN_ALL',
          details: `Shutdown-all profile [${profileId}] applied without staging or reboot.`,
          triggeredBy: session.email,
        });
        return NextResponse.json({
          success: true,
          profile: profileId,
          profileName: profileLabel,
          staged: false,
          rebootRequested: false,
          wolSent: false,
          stoppedVmids: result.stoppedVmids,
          message: result.message,
        });
      }

      const staged = setPendingBootProfile(profileId, session.email, profileLabel);

      try {
        const reboot = await rebootProxmoxNode();
        return NextResponse.json({
          success: true,
          profile: staged.profile,
          profileName: staged.profileName,
          staged: true,
          rebootRequested: true,
          wolSent: false,
          catalogSource: catalog.isSimulated ? 'simulated' : 'database',
          message: reboot.message,
        });
      } catch (err: unknown) {
        // Never leave a stale reservation behind when the reboot could not be sent.
        clearPendingBootProfile(session.email);
        return NextResponse.json(
          {
            error: getErrorMessage(err, 'Riavvio del nodo non riuscito. Prenotazione annullata.'),
          },
          { status: 502 }
        );
      }
    }

    // ---------------------------------------------------------------- Branch 2
    const macAddress = env.PROXMOX_MAC_ADDRESS;
    if (!isUsableMacAddress(macAddress)) {
      return NextResponse.json(
        { error: 'Indirizzo MAC del nodo non configurato in modo valido.' },
        { status: 400 }
      );
    }

    const staged = setPendingBootProfile(profileId, session.email, profileLabel);

    const wolResult = await sendWakeOnLan({
      macAddress,
      broadcastAddress: env.PROXMOX_WOL_BROADCAST,
      targetIp: env.PROXMOX_HOST,
      ports: [9, 7],
    });

    // Simulation parity (Directive 6): mark the node as powered on immediately.
    if (process.env.ENABLE_SIMULATION === 'true') {
      simulateServerPowerOn();
    }

    return NextResponse.json({
      success: true,
      profile: staged.profile,
      profileName: staged.profileName,
      staged: true,
      rebootRequested: false,
      wolSent: Boolean(wolResult.success),
      catalogSource: catalog.isSimulated ? 'simulated' : 'database',
      message: `Profilo "${profileLabel}" prenotato. Pacchetto Magic Packet inviato.`,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: getErrorMessage(err, 'Errore durante la prenotazione del profilo') },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/proxmox/boot-profile
 * Cancels a staged reservation before the hypervisor boots.
 */
export async function DELETE() {
  const auth = await requireAuthSession();
  if (!auth.success) return auth.response;

  const cleared = clearPendingBootProfile(auth.session.email);
  return NextResponse.json({
    success: true,
    cleared,
    message: cleared ? 'Profilo prenotato annullato' : 'Nessun profilo prenotato da annullare',
  });
}