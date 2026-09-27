import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getProxmoxLogs, clearProxmoxLogs } from '@/lib/proxmox';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Non autorizzato. Effettua il login.' }, { status: 401 });
  }

  const logs = getProxmoxLogs();
  return NextResponse.json({
    logs,
    totalCount: logs.length,
    timestamp: new Date().toISOString(),
  });
}

export async function DELETE() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Non autorizzato' }, { status: 401 });
  }

  clearProxmoxLogs();
  return NextResponse.json({ success: true, message: 'Log resettati con successo' });
}
