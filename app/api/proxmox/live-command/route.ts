import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuthSession } from '@/lib/auth';
import { extractSyncToken, verifySyncToken } from '@/lib/bootProfile';
import { liveCommandReportSchema } from '@/lib/bootProfileTypes';
import {
  clearLiveCommand,
  completeLiveCommand,
  getLiveAgentStatus,
  MAX_LONG_POLL_WAIT_SECONDS,
  waitForNextLiveCommand,
} from '@/lib/liveCommand';
import { addProxmoxLog } from '@/lib/proxmox';
import { getErrorMessage } from '@/lib/utils';
import { env } from '@/src/env';

export const dynamic = 'force-dynamic';

/**
 * GET /api/proxmox/live-command
 *
 * Dual-role endpoint:
 *  1. `?consume=true&wait=<0..25>`: Outbound Long-Polling channel consumed by
 *     `vm-boot-agent.service` (`vm-boot-menu.sh --daemon`) on the Proxmox host,
 *     authenticated with `Authorization: Bearer <BOOT_PROFILES_SYNC_TOKEN>`.
 *  2. Without `consume=true`: Browser UI status & heartbeat poll authenticated
 *     via user JWT session cookie.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const consume = searchParams.get('consume') === 'true';

  if (consume) {
    if (!env.BOOT_PROFILES_SYNC_TOKEN) {
      addProxmoxLog({
        category: 'SYSTEM',
        level: 'error',
        action: 'LIVE_COMMAND_UNCONFIGURED',
        details: 'Host agent long-poll rejected: BOOT_PROFILES_SYNC_TOKEN is not configured.',
        triggeredBy: 'proxmox-live-agent',
      });
      return NextResponse.json(
        { error: 'Canale live host non configurato sul server.' },
        { status: 503 }
      );
    }

    if (!verifySyncToken(extractSyncToken(req))) {
      addProxmoxLog({
        category: 'SYSTEM',
        level: 'error',
        action: 'LIVE_COMMAND_UNAUTHORIZED',
        details: 'Host agent long-poll rejected: invalid or missing sync token.',
        httpStatus: 401,
        triggeredBy: 'proxmox-live-agent',
      });
      return NextResponse.json({ error: 'Non autorizzato.' }, { status: 401 });
    }

    const rawWait = Number(searchParams.get('wait') ?? String(MAX_LONG_POLL_WAIT_SECONDS));
    const waitSec = Number.isFinite(rawWait)
      ? Math.max(0, Math.min(MAX_LONG_POLL_WAIT_SECONDS, Math.floor(rawWait)))
      : MAX_LONG_POLL_WAIT_SECONDS;

    const next = await waitForNextLiveCommand(waitSec, req.signal);
    return NextResponse.json({
      active: next.active,
      command: next.command,
      timestamp: new Date().toISOString(),
    });
  }

  const auth = await requireAuthSession();
  if (!auth.success) return auth.response;

  return NextResponse.json({
    ...getLiveAgentStatus(),
    timestamp: new Date().toISOString(),
  });
}

/**
 * POST /api/proxmox/live-command
 *
 * Completion callback sent by `vm-boot-agent.service` after executing a claimed
 * live command (`apply_profile` or `start_vm`).
 */
export async function POST(req: NextRequest) {
  if (!env.BOOT_PROFILES_SYNC_TOKEN) {
    return NextResponse.json(
      { error: 'Canale live host non configurato sul server.' },
      { status: 503 }
    );
  }

  if (!verifySyncToken(extractSyncToken(req))) {
    addProxmoxLog({
      category: 'SYSTEM',
      level: 'error',
      action: 'LIVE_COMMAND_REPORT_UNAUTHORIZED',
      details: 'Live command report rejected: invalid or missing sync token.',
      httpStatus: 401,
      triggeredBy: 'proxmox-live-agent',
    });
    return NextResponse.json({ error: 'Non autorizzato.' }, { status: 401 });
  }

  try {
    const payload: unknown = await req.json();
    const parsed = liveCommandReportSchema.safeParse(payload);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Payload report comando live non valido.', issues: z.prettifyError(parsed.error) },
        { status: 400 }
      );
    }

    const updated = completeLiveCommand(
      parsed.data.commandId,
      parsed.data.outcome,
      parsed.data.detail
    );

    return NextResponse.json({
      success: true,
      matched: Boolean(updated),
      command: updated,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: getErrorMessage(err, 'Errore registrazione esito comando live') },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/proxmox/live-command
 *
 * Cancels a queued live command (before agent pickup) or dismisses a completed
 * status banner from the dashboard.
 */
export async function DELETE() {
  const auth = await requireAuthSession();
  if (!auth.success) return auth.response;

  const res = clearLiveCommand(auth.session.email);
  if (!res.cleared && res.reason) {
    return NextResponse.json({ error: res.reason }, { status: 409 });
  }

  return NextResponse.json({
    success: true,
    cleared: res.cleared,
  });
}
