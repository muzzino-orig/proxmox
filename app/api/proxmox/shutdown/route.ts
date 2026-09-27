import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { shutdownProxmoxNode } from '@/lib/proxmox';
import { env } from '@/src/env';
import { db } from '@/src/db';
import { activityLogs } from '@/src/db/schema';

export const dynamic = 'force-dynamic';

export async function POST() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Non autorizzato. Effettua il login.' }, { status: 401 });
  }

  try {
    const res = await shutdownProxmoxNode();

    try {
      await db.insert(activityLogs).values({
        action: 'SHUTDOWN_REQUESTED',
        details: `Comando di spegnimento inviato al nodo ${env.PROXMOX_NODE}`,
        triggeredBy: session.email,
      });
    } catch {
      // safe fallback
    }

    return NextResponse.json(res);
  } catch (error: any) {
    console.error('[API SHUTDOWN] Error:', error);
    return NextResponse.json(
      { error: `Errore durante lo spegnimento del nodo: ${error.message}` },
      { status: 500 }
    );
  }
}
