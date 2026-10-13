import { NextResponse } from 'next/server';
import { checkProxmoxPublicStatus } from '@/lib/proxmox';
import { getSession } from '@/lib/auth';
import { env } from '@/src/env';
import { getErrorMessage } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  const isAuthenticated = !!session;

  try {
    const status = await checkProxmoxPublicStatus();

    // If not authenticated, redact sensitive network parameters (MAC, Broadcast) but provide host/port
    if (!isAuthenticated) {
      return NextResponse.json({
        online: status.online,
        host: env.PROXMOX_HOST,
        port: env.PROXMOX_PORT,
        node: status.node,
        latencyMs: status.latencyMs,
        lastChecked: status.lastChecked,
        statusMessage: status.statusMessage,
        isSimulated: status.isSimulated,
        isAuthenticated: false,
      });
    }

    // Authenticated response includes full network details
    return NextResponse.json({
      ...status,
      host: env.PROXMOX_HOST,
      port: env.PROXMOX_PORT,
      macAddress: env.PROXMOX_MAC_ADDRESS,
      broadcastAddress: env.PROXMOX_WOL_BROADCAST,
      isAuthenticated: true,
    });
  } catch (error: unknown) {
    const errorMsg = getErrorMessage(error, 'Offline');
    if (!isAuthenticated) {
      return NextResponse.json(
        {
          online: false,
          node: env.PROXMOX_NODE,
          latencyMs: null,
          lastChecked: new Date().toISOString(),
          statusMessage: `Nodo non raggiungibile (${errorMsg})`,
          isAuthenticated: false,
        },
        { status: 200 }
      );
    }

    return NextResponse.json(
      {
        online: false,
        host: env.PROXMOX_HOST,
        port: env.PROXMOX_PORT,
        node: env.PROXMOX_NODE,
        latencyMs: null,
        lastChecked: new Date().toISOString(),
        statusMessage: `Errore verifica stato: ${errorMsg}`,
        macAddress: env.PROXMOX_MAC_ADDRESS,
        broadcastAddress: env.PROXMOX_WOL_BROADCAST,
        isAuthenticated: true,
      },
      { status: 200 }
    );
  }
}
