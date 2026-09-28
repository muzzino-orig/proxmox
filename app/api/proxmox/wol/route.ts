import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { sendWakeOnLan } from '@/lib/wol';
import { simulateServerPowerOn } from '@/lib/proxmox';
import { env } from '@/src/env';
import { addAppLog } from '@/lib/memoryLogger';

export const dynamic = 'force-dynamic';

export async function POST() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Non autorizzato. Effettua il login.' }, { status: 401 });
  }

  try {
    const result = await sendWakeOnLan({
      macAddress: env.PROXMOX_MAC_ADDRESS,
      broadcastAddress: env.PROXMOX_WOL_BROADCAST,
      targetIp: env.PROXMOX_HOST,
      ports: [9, 7],
    });

    if (process.env.NODE_ENV !== 'production') {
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

    return NextResponse.json({
      success: true,
      message: `Magic Packet Wake-on-LAN inviato alla scheda di rete ${env.PROXMOX_MAC_ADDRESS}. Il server si sta avviando.`,
      result,
    });
  } catch (error: any) {
    console.error('[API WOL] Error:', error);
    addAppLog({
      level: 'error',
      category: 'WOL',
      action: 'WOL_FAILED',
      details: `Fallimento invio WoL a ${env.PROXMOX_MAC_ADDRESS}: ${error.message}`,
      triggeredBy: session.email,
      error: error.message,
    });
    return NextResponse.json(
      { error: `Errore durante l'invio del pacchetto WoL: ${error.message}` },
      { status: 500 }
    );
  }
}
