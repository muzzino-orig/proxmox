import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getBootProfileCatalog } from '@/lib/bootProfile';
import { POST, GET } from '@/app/api/proxmox/boot-profiles/sync/route';

const TOKEN = 'test-sync-token-0123456789abcdef';

const validPayload = {
  schema_version: '2.1',
  ram_pool_gib: 58,
  ram_pool_mib: 59392,
  ram_pool_source: 'test pool',
  default_profile: '1',
  profiles: [{ id: '1', label: 'Test shell profile', type: 'host_shell' }],
};

function makeSyncRequest(body: unknown, token: string | null): NextRequest {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new NextRequest('http://localhost:3000/api/proxmox/boot-profiles/sync', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

/**
 * Push-Sync contract gate (Directive 9): strict `schema_version: "2.1"`,
 * duplicate-id and default_profile consistency checks, and the persisted
 * snapshot round-trip in simulation parity.
 */
describe('POST /api/proxmox/boot-profiles/sync', () => {
  it('rejects invalid tokens with 401', async () => {
    expect((await POST(makeSyncRequest(validPayload, null))).status).toBe(401);
    expect((await POST(makeSyncRequest(validPayload, 'wrong-token'))).status).toBe(401);
  });

  it('rejects a wrong schema version with 400', async () => {
    const res = await POST(makeSyncRequest({ ...validPayload, schema_version: '2.0' }, TOKEN));
    expect(res.status).toBe(400);
  });

  it('rejects duplicate profile ids with 400', async () => {
    const duplicated = {
      ...validPayload,
      profiles: [
        { id: '1', label: 'Profile A', type: 'host_shell' },
        { id: '1', label: 'Profile B', type: 'host_shell' },
      ],
    };
    expect((await POST(makeSyncRequest(duplicated, TOKEN))).status).toBe(400);
  });

  it('rejects a default_profile missing from the catalog with 400', async () => {
    const res = await POST(makeSyncRequest({ ...validPayload, default_profile: '42' }, TOKEN));
    expect(res.status).toBe(400);
  });

  it('persists a valid v2.1 snapshot (simulation parity)', async () => {
    const res = await POST(makeSyncRequest(validPayload, TOKEN));
    expect(res.status).toBe(200);

    const body = (await res.json()) as { success: boolean; profileCount: number; isSimulated: boolean };
    expect(body).toMatchObject({ success: true, profileCount: 1, defaultProfile: '1', ramPoolGib: 58, isSimulated: true });

    const catalog = await getBootProfileCatalog();
    expect(catalog.snapshot?.profiles.length).toBe(1);
    expect(catalog.syncedAt).toBeTruthy();
  });

  it('answers 503 when the sync token is not configured', async () => {
    vi.resetModules();
    vi.stubEnv('BOOT_PROFILES_SYNC_TOKEN', '');
    const { POST: isolatedPOST } = await import('@/app/api/proxmox/boot-profiles/sync/route');

    const res = await isolatedPOST(makeSyncRequest(validPayload, TOKEN));
    expect(res.status).toBe(503);

    vi.unstubAllEnvs();
    vi.resetModules();
  });
});

describe('GET /api/proxmox/boot-profiles/sync', () => {
  it('reports the channel configuration without exposing the catalog', async () => {
    const body = (await (await GET()).json()) as { configured: boolean; timestamp: string };
    expect(body.configured).toBe(true);
    expect(body.timestamp).toBeTruthy();
  });
});