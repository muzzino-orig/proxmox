import { NextResponse } from 'next/server';
import { requireAuthSession } from '@/lib/auth';
import { getProxmoxNodeStatus } from '@/lib/proxmox';
import { getErrorMessage } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireAuthSession();
  if (!auth.success) return auth.response;

  try {
    const stats = await getProxmoxNodeStatus();
    return NextResponse.json(stats);
  } catch (error: unknown) {
    return NextResponse.json(
      { error: `Errore recupero metriche nodo: ${getErrorMessage(error)}` },
      { status: 502 }
    );
  }
}
