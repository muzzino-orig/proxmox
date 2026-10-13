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
    const message = getErrorMessage(error);
    return NextResponse.json(
      {
        error: `Errore recupero metriche nodo: ${message}`,
        details: message,
      },
      { status: 502 }
    );
  }
}
