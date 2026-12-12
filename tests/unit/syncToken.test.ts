import { describe, expect, it } from 'vitest';
import { extractSyncToken, verifySyncToken } from '@/lib/bootProfile';

const TOKEN = 'test-sync-token-0123456789abcdef';

function makeRequest(headers: Record<string, string>): Request {
  return new Request('http://localhost/api/proxmox/boot-profile', { headers });
}

/**
 * Host-channel credential handling shared by Push-Sync, State-Pull and the
 * boot-report endpoint (A3 reuses this auth unchanged).
 */
describe('extractSyncToken', () => {
  it('extracts the Bearer token (case-insensitive scheme)', () => {
    expect(extractSyncToken(makeRequest({ Authorization: `Bearer ${TOKEN}` }))).toBe(TOKEN);
    expect(extractSyncToken(makeRequest({ Authorization: `bearer ${TOKEN}` }))).toBe(TOKEN);
  });

  it('falls back to the X-Sync-Token header', () => {
    expect(extractSyncToken(makeRequest({ 'X-Sync-Token': TOKEN }))).toBe(TOKEN);
  });

  it('prefers the Bearer header over the fallback', () => {
    const req = makeRequest({ Authorization: `Bearer ${TOKEN}`, 'X-Sync-Token': 'other' });
    expect(extractSyncToken(req)).toBe(TOKEN);
  });

  it('returns null when no credential is present', () => {
    expect(extractSyncToken(makeRequest({}))).toBeNull();
  });
});

describe('verifySyncToken', () => {
  it('accepts the configured token', () => {
    expect(verifySyncToken(TOKEN)).toBe(true);
  });

  it('rejects a wrong token', () => {
    expect(verifySyncToken('wrong-token')).toBe(false);
  });

  it('rejects a null token', () => {
    expect(verifySyncToken(null)).toBe(false);
  });

  it('rejects an empty token', () => {
    expect(verifySyncToken('')).toBe(false);
  });
});