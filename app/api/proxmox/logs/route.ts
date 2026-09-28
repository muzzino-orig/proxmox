import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getProxmoxLogs, clearProxmoxLogs } from '@/lib/proxmox';
import { getLogRetentionMeta } from '@/lib/memoryLogger';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Non autorizzato. Effettua il login.' }, { status: 401 });
  }

  const logs = getProxmoxLogs();
  const retentionMeta = getLogRetentionMeta();

  return NextResponse.json({
    logs,
    totalCount: logs.length,
    retention: {
      storage: 'RAM only (zero disk persistence)',
      maxDepthHours: 1,
      policy: 'I log vengono conservati esclusivamente in memoria con profondità massima di 1 ora',
      ...retentionMeta,
    },
    timestamp: new Date().toISOString(),
  });
}

export async function DELETE() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Non autorizzato' }, { status: 401 });
  }

  clearProxmoxLogs();
  return NextResponse.json({
    success: true,
    message: 'Memoria log ripulita con successo (RAM flushed)',
  });
}
