import { NextResponse } from 'next/server';
import { requireAuthSession } from '@/lib/auth';
import { getProxmoxVMs } from '@/lib/proxmox';
import { getErrorMessage } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireAuthSession();
  if (!auth.success) return auth.response;

  try {
    const result = await getProxmoxVMs();
    return NextResponse.json(result);
  } catch (error: unknown) {
    const errorMsg = getErrorMessage(error);
    return NextResponse.json(
      {
        error: `Impossibile recuperare la lista delle VM: ${errorMsg}`,
        details: errorMsg,
        vms: [],
      },
      { status: 502 }
    );
  }
}
