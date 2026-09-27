import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getProxmoxNodeStatus } from '@/lib/proxmox';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Non autorizzato. Effettua il login.' }, { status: 401 });
  }

  try {
    const stats = await getProxmoxNodeStatus();
    return NextResponse.json(stats);
  } catch (error: any) {
    return NextResponse.json(
      { error: `Errore recupero metriche nodo: ${error.message}` },
      { status: 502 }
    );
  }
}
