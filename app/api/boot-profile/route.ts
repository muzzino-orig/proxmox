import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { setPendingBootProfile, getPendingBootProfile, clearPendingBootProfile } from '@/lib/bootProfile';
import { sendWakeOnLan } from '@/lib/wol';
import { env } from '@/src/env';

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

    const staged = setPendingBootProfile(String(profile), session.email);

    let wolResult = null;
    if (sendWol) {
      wolResult = await sendWakeOnLan({
        macAddress: env.PROXMOX_MAC_ADDRESS,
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

export async function DELETE() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Non autorizzato' }, { status: 401 });
  }
  clearPendingBootProfile();
  return NextResponse.json({ success: true, message: 'Profilo prenotato rimosso' });
}
