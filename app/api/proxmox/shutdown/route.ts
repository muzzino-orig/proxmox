import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { shutdownProxmoxNode } from '@/lib/proxmox';
import { env } from '@/src/env';
import { addAppLog } from '@/lib/memoryLogger';

export const dynamic = 'force-dynamic';

export async function POST() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Non autorizzato. Effettua il login.' }, { status: 401 });
  }

  try {
    const res = await shutdownProxmoxNode();

    // In-memory log only (strictly RAM, max 1h TTL, no disk write)
    addAppLog({
      level: 'warn',
      category: 'SHUTDOWN',
      action: 'SHUTDOWN_REQUESTED',
      details: `Comando di spegnimento inviato al nodo ${env.PROXMOX_NODE}`,
      triggeredBy: session.email,
    });

    return NextResponse.json(res);
  } catch (error: any) {
    console.error('[API SHUTDOWN] Error:', error);
    addAppLog({
      level: 'error',
      category: 'SHUTDOWN',
      action: 'SHUTDOWN_FAILED',
      details: `Errore durante lo spegnimento del nodo: ${error.message}`,
      triggeredBy: session.email,
      error: error.message,
    });
    return NextResponse.json(
      { error: `Errore durante lo spegnimento del nodo: ${error.message}` },
      { status: 500 }
    );
  }
}
