import { NextResponse } from 'next/server';
import { requireAuthSession } from '@/lib/auth';
import { getProxmoxLogs, clearProxmoxLogs } from '@/lib/proxmox';
import { getLogRetentionMeta } from '@/lib/memoryLogger';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireAuthSession();
  if (!auth.success) return auth.response;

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
  const auth = await requireAuthSession();
  if (!auth.success) return auth.response;

  clearProxmoxLogs();
  return NextResponse.json({
    success: true,
    message: 'Memoria log ripulita con successo (RAM flushed)',
  });
}
