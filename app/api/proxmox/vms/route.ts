import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getProxmoxVMs } from '@/lib/proxmox';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Non autorizzato. Effettua il login.' }, { status: 401 });
  }

  try {
    const result = await getProxmoxVMs();
    return NextResponse.json(result);
  } catch (error: any) {
    return NextResponse.json(
      {
        error: `Impossibile recuperare la lista delle VM: ${error.message}`,
        details: error.message,
        vms: [],
      },
      { status: 502 }
    );
  }
}
