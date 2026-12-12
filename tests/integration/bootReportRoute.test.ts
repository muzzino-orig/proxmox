import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { db } from '@/src/db';
import { POST } from '@/app/api/proxmox/boot-report/route';

const TOKEN = 'test-sync-token-0123456789abcdef';

function makeRequest(body: unknown, token: string | null): NextRequest {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new NextRequest('http://localhost:3000/api/proxmox/boot-report', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

/**
 * A3 integration coverage for `POST /api/proxmox/boot-report`: the full
 * auth -> validation -> durable persistence chain, including the unconfigured
 * 503 path (token disabled at module-import time via a fresh registry).
 */
describe('POST /api/proxmox/boot-report (A3)', () => {
  it('rejects missing or invalid tokens with 401', async () => {
    const noToken = await POST(makeRequest({ profileId: '3', outcome: 'executed' }, null));
    expect(noToken.status).toBe(401);

    const badToken = await POST(makeRequest({ profileId: '3', outcome: 'executed' }, 'wrong-token'));
    expect(badToken.status).toBe(401);
  });

  it('rejects invalid payloads with 400', async () => {
    const res = await POST(makeRequest({ profileId: '3', outcome: 'oops' }, TOKEN));
    expect(res.status).toBe(400);
  });

  it('persists a valid report as a durable BOOT_REPORT event', async () => {
    const res = await POST(
      makeRequest(
        {
          profileId: '3',
          outcome: 'executed',
          source: 'remote',
          detail: 'remote state-pull profile',
        },
        TOKEN
      )
    );
    expect(res.status).toBe(200);

    const body = (await res.json()) as { success: boolean; received: boolean; profileId: string; outcome: string };
    expect(body).toMatchObject({ success: true, received: true, profileId: '3', outcome: 'executed' });

    const rows = await db.query.activityLogs.findMany();
    const row = rows.find((entry) => entry.action === 'BOOT_REPORT');
    expect(row).toBeDefined();
    expect(row?.details).toContain("'3'");
    expect(row?.details).toContain('executed');
    expect(row?.triggeredBy).toBe('proxmox-boot-script');
  });

  it('answers 503 when the sync token is not configured', async () => {
    // Re-import the route with an empty token so env.ts captures the
    // unconfigured state (env is parsed once at module import time).
    vi.resetModules();
    vi.stubEnv('BOOT_PROFILES_SYNC_TOKEN', '');
    const { POST: isolatedPOST } = await import('@/app/api/proxmox/boot-report/route');

    const res = await isolatedPOST(makeRequest({ profileId: '3', outcome: 'executed' }, TOKEN));
    expect(res.status).toBe(503);

    vi.unstubAllEnvs();
    vi.resetModules();
  });
});