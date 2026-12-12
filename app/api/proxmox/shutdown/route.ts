import { NextResponse } from 'next/server';
import { requireAuthSession } from '@/lib/auth';
import { shutdownProxmoxNode } from '@/lib/proxmox';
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
    const res = await shutdownProxmoxNode();

    // In-memory log only (strictly RAM, max 1h TTL, no disk write)
    addAppLog({
      level: 'warn',
      category: 'SHUTDOWN',
      action: 'SHUTDOWN_REQUESTED',
      details: `Comando di spegnimento inviato al nodo ${env.PROXMOX_NODE}`,
      triggeredBy: session.email,
    });

    // Durable lifecycle event (Directive 10 exception): RAM trace stays as-is.
    void recordActivityEvent(
      'SHUTDOWN_REQUESTED',
      `ACPI shutdown command sent to node ${env.PROXMOX_NODE}`,
      session.email
    );

    return NextResponse.json(res);
  } catch (error: unknown) {
    const errorMsg = getErrorMessage(error);
    console.error('[API SHUTDOWN] Error:', errorMsg);
    addAppLog({
      level: 'error',
      category: 'SHUTDOWN',
      action: 'SHUTDOWN_FAILED',
      details: `Errore durante lo spegnimento del nodo: ${errorMsg}`,
      triggeredBy: session.email,
      error: errorMsg,
    });
    return NextResponse.json(
      { error: `Errore durante lo spegnimento del nodo: ${errorMsg}` },
      { status: 500 }
    );
  }
}
