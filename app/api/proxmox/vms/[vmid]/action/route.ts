import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuthSession } from '@/lib/auth';
import { recordActivityEvent } from '@/lib/activityLog';
import { enqueueLiveCommand, getLiveAgentStatus } from '@/lib/liveCommand';
import { executeProxmoxVmAction, getProxmoxVMs } from '@/lib/proxmox';
import { getErrorMessage } from '@/lib/utils';

export const dynamic = 'force-dynamic';

const vmActionBodySchema = z.object({
  action: z.enum(['start', 'shutdown', 'stop', 'reboot']),
  type: z.enum(['qemu', 'lxc']).optional(),
  name: z.string().trim().max(120).optional(),
});

/**
 * POST /api/proxmox/vms/[vmid]/action
 *
 * Dynamic single-guest lifecycle controls without requiring a host reboot:
 *  - `shutdown` (ACPI), `stop` (force), and `reboot` execute directly via the
 *    Proxmox VE REST API (`pveproxy`, explicit `Content-Length`) for both QEMU
 *    and LXC guests, because stopping/restarting an already-allocated guest
 *    never introduces new passthrough or HugePages conflicts.
 *  - `start` on `lxc` executes directly via Proxmox REST API.
 *  - `start` on `qemu` is routed through `vm-boot-agent.service`
 *    (`vm-boot-menu.sh --start-vm <vmid>`) so the host performs a non-destructive
 *    pre-check on VFIO GPU, USB Bluetooth, free HugePages, and CPU `affinity`
 *    overlap before starting the VM.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ vmid: string }> }
) {
  const auth = await requireAuthSession();
  if (!auth.success) return auth.response;

  const { vmid: rawVmid } = await context.params;
  if (!/^[1-9][0-9]*$/.test(rawVmid)) {
    return NextResponse.json({ error: 'VMID non valido.' }, { status: 400 });
  }
  const vmid = Number(rawVmid);

  try {
    const body: unknown = await req.json();
    const parsed = vmActionBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Azione VM non valida.', issues: z.prettifyError(parsed.error) },
        { status: 400 }
      );
    }

    const { action } = parsed.data;
    let guestType: 'qemu' | 'lxc' = parsed.data.type ?? 'qemu';
    let guestName: string | undefined = parsed.data.name;

    if (!parsed.data.type) {
      const vmList = await getProxmoxVMs().catch(() => null);
      const found = vmList?.vms.find((v) => v.vmid === vmid);
      if (found) {
        guestType = found.type ?? guestType;
        guestName = guestName ?? found.name;
      }
    }

    if (action === 'start' && guestType === 'qemu') {
      const agentStatus = getLiveAgentStatus();
      if (!agentStatus.agentOnline) {
        return NextResponse.json(
          {
            error:
              'Live Agent (vm-boot-agent.service) non rilevato sul nodo Proxmox: impossibile verificare i conflitti hardware (GPU/Bluetooth/HugePages/SMT) per avviare in sicurezza la singola VM QEMU.',
          },
          { status: 503 }
        );
      }

      try {
        const command = enqueueLiveCommand(
          { kind: 'start_vm', vmid, vmName: guestName },
          auth.session.email
        );

        const failedImmediately = command.status === 'failed';
        if (failedImmediately) {
          return NextResponse.json(
            {
              error: command.detail ?? `Avvio VM #${vmid} bloccato dal pre-check hardware.`,
              command,
            },
            { status: 409 }
          );
        }

        return NextResponse.json({
          success: true,
          liveQueued: true,
          command,
          message:
            command.status === 'succeeded'
              ? (command.detail ?? `VM #${vmid} avviata.`)
              : `Richiesta di avvio sicuro per VM #${vmid} inviata al Live Agent sull'host...`,
        });
      } catch (err: unknown) {
        return NextResponse.json(
          { error: getErrorMessage(err, 'Impossibile accodare avvio VM live.') },
          { status: 409 }
        );
      }
    }

    const result = await executeProxmoxVmAction(vmid, action, guestType);
    void recordActivityEvent(
      'VM_ACTION_REQUESTED',
      `Action '${action}' executed via REST on ${guestType.toUpperCase()} #${vmid}${guestName ? ` (${guestName})` : ''}`,
      auth.session.email
    );

    return NextResponse.json({
      success: true,
      liveQueued: false,
      message: result.message,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: getErrorMessage(err, `Errore durante l'azione sulla VM #${vmid}`) },
      { status: 502 }
    );
  }
}
