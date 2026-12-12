import { describe, expect, it, vi } from 'vitest';
import { db } from '@/src/db';

// Auth, WoL and Proxmox client are mocked: the tests exercise the route
// handlers and their durable event side effects without a session cookie,
// UDP broadcast or live hypervisor.
vi.mock('@/lib/auth', () => ({
  requireAuthSession: async () => ({ success: true, session: { email: 'admin@example.local' } }),
}));
vi.mock('@/lib/wol', () => ({
  sendWakeOnLan: async () => ({ ok: true }),
}));
vi.mock('@/lib/proxmox', () => ({
  simulateServerPowerOn: () => {},
  shutdownProxmoxNode: async () => ({ success: true }),
}));

import { POST as wolPOST } from '@/app/api/proxmox/wol/route';
import { POST as shutdownPOST } from '@/app/api/proxmox/shutdown/route';

/**
 * D1 coverage on the power-action routes: WOL and ACPI shutdown requests must
 * produce durable audit rows while the endpoints keep their original shape.
 */
describe('durable events on power actions (D1)', () => {
  it('records WOL_SENT when the Magic Packet is dispatched', async () => {
    const res = await wolPOST();
    expect(res.status).toBe(200);

    const rows = await db.query.activityLogs.findMany();
    const row = rows.find((entry) => entry.action === 'WOL_SENT');
    expect(row).toBeDefined();
    expect(row?.triggeredBy).toBe('admin@example.local');
  });

  it('records SHUTDOWN_REQUESTED when ACPI shutdown is requested', async () => {
    const res = await shutdownPOST();
    expect(res.status).toBe(200);

    const rows = await db.query.activityLogs.findMany();
    const row = rows.find((entry) => entry.action === 'SHUTDOWN_REQUESTED');
    expect(row).toBeDefined();
    expect(row?.triggeredBy).toBe('admin@example.local');
  });
});