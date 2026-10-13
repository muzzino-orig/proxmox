import { NextResponse } from 'next/server';
import { requireAuthSession } from '@/lib/auth';
import { shutdownAllProxmoxVMs } from '@/lib/proxmox';
import { getErrorMessage } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * POST /api/proxmox/vms/shutdown-all
 * Triggers graceful ACPI shutdown to all active VMs/containers on the Proxmox node,
 * leaving the host server powered on and responsive.
 */
export async function POST() {
  const auth = await requireAuthSession();
  if (!auth.success) return auth.response;

  try {
    const result = await shutdownAllProxmoxVMs();
    return NextResponse.json(result);
  } catch (error: unknown) {
    const errorMsg = getErrorMessage(error);
    return NextResponse.json(
      {
        error: `Errore durante lo spegnimento delle macchine virtuali: ${errorMsg}`,
        details: errorMsg,
      },
      { status: 500 }
    );
  }
}
