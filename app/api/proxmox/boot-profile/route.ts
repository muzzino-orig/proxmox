import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { setPendingBootProfile, getPendingBootProfile, clearPendingBootProfile } from '@/lib/bootProfile';
import { sendWakeOnLan } from '@/lib/wol';
import { env } from '@/src/env';

/**
 * GET /api/proxmox/boot-profile
 * Interrogato dallo script bash di Proxmox (vm-boot-menu.sh) al boot.
 * Parametro ?consume=true per rimuovere il profilo dopo la lettura.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const shouldConsume = searchParams.get('consume') === 'true';

  const status = getPendingBootProfile(shouldConsume);

  return NextResponse.json({
    profile: status.profile,
    profileName: status.profileName,
    active: status.active,
    ageSeconds: status.ageSeconds,
    timestamp: new Date().toISOString(),
  });
}

/**
 * POST /api/proxmox/boot-profile
 * Chiamato dal frontend autenticato per selezionare la combinazione e inviare il WoL.
 */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Non autorizzato' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { profile, sendWol = true } = body;

    if (!profile || !['1', '2', '3', '4', '5'].includes(String(profile))) {
      return NextResponse.json(
        { error: 'Profilo non valido. Valori ammessi: 1, 2, 3, 4, 5.' },
        { status: 400 }
      );
    }

    // 1. Memorizza il profilo di avvio prenotato
    const staged = setPendingBootProfile(String(profile), session.email);

    let wolResult = null;
    // 2. Invia contemporaneamente il pacchetto Wake-on-LAN se richiesto
    if (sendWol) {
      const macAddress = env.PROXMOX_MAC_ADDRESS;
      if (!macAddress || macAddress.includes('xx')) {
        return NextResponse.json(
          { error: 'PROXMOX_MAC_ADDRESS non configurato o non valido in progetti.env' },
          { status: 400 }
        );
      }

      wolResult = await sendWakeOnLan({
        macAddress,
        broadcastAddress: env.PROXMOX_WOL_BROADCAST,
        targetIp: env.PROXMOX_HOST,
        ports: [9, 7],
      });
    }

    return NextResponse.json({
      success: true,
      profile: staged.profile,
      profileName: staged.profileName,
      wolSent: Boolean(wolResult?.success),
      message: `Profilo "${staged.profileName}" prenotato con successo. Magic Packet inviato!`,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Errore durante la prenotazione del profilo' },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/proxmox/boot-profile
 * Consente di annullare una prenotazione prima che il server si avvii.
 */
export async function DELETE() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Non autorizzato' }, { status: 401 });
  }

  clearPendingBootProfile();
  return NextResponse.json({ success: true, message: 'Profilo prenotato rimosso' });
}
