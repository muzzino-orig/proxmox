import { NextResponse } from 'next/server';
import { requireAuthSession } from '@/lib/auth';
import { sendWakeOnLan } from '@/lib/wol';
import { simulateServerPowerOn } from '@/lib/proxmox';
import { env } from '@/src/env';
import { addAppLog } from '@/lib/memoryLogger';
import { recordActivityEvent } from '@/lib/activityLog';
import { getErrorMessage } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export async function POST() {
  const auth = await requireAuthSession();
  if (!auth.success) return auth.response;
  const session = auth.session;

  try {
    const result = await sendWakeOnLan({
      macAddress: env.PROXMOX_MAC_ADDRESS,
      broadcastAddress: env.PROXMOX_WOL_BROADCAST,
      targetIp: env.PROXMOX_HOST,
      ports: [9, 7],
    });

    if (process.env.ENABLE_SIMULATION === 'true') {
      simulateServerPowerOn();
    }

    // In-memory log only (strictly RAM, max 1h TTL, no disk write)
    addAppLog({
      level: 'success',
      category: 'WOL',
      action: 'WOL_SENT',
      details: `Magic Packet WoL inviato a ${env.PROXMOX_MAC_ADDRESS} (Broadcast: ${env.PROXMOX_WOL_BROADCAST}, IP: ${env.PROXMOX_HOST})`,
      triggeredBy: session.email,
    });

    // Durable lifecycle event (Directive 10 exception): RAM trace stays as-is.
    void recordActivityEvent(
      'WOL_SENT',
      `Magic Packet Wake-on-LAN sent to ${env.PROXMOX_MAC_ADDRESS}`,
      session.email
    );

    return NextResponse.json({
      success: true,
      message: `Magic Packet Wake-on-LAN inviato alla scheda di rete ${env.PROXMOX_MAC_ADDRESS}. Il server si sta avviando.`,
      result,
    });
  } catch (error: unknown) {
    const errorMsg = getErrorMessage(error);
    console.error('[API WOL] Error:', errorMsg);
    addAppLog({
      level: 'error',
      category: 'WOL',
      action: 'WOL_FAILED',
      details: `Fallimento invio WoL a ${env.PROXMOX_MAC_ADDRESS}: ${errorMsg}`,
      triggeredBy: session.email,
      error: errorMsg,
    });
    return NextResponse.json(
      { error: `Errore durante l'invio del pacchetto WoL: ${errorMsg}` },
      { status: 500 }
    );
  }
}
