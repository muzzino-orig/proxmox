import { describe, expect, it } from 'vitest';
import { bootReportSchema } from '@/lib/bootProfileTypes';

/**
 * A3 contract gate: the boot execution report payload accepted by
 * `POST /api/proxmox/boot-report` must stay hardware-agnostic (Directive 9).
 */
describe('bootReportSchema (A3 contract)', () => {
  it('accepts a minimal executed report', () => {
    const parsed = bootReportSchema.safeParse({ profileId: '3', outcome: 'executed' });
    expect(parsed.success).toBe(true);
  });

  it('accepts a full report with source, detail and timestamp', () => {
    const parsed = bootReportSchema.safeParse({
      profileId: '1',
      outcome: 'failed',
      source: 'remote',
      detail: 'remote state-pull profile',
      reportedAt: '2026-12-12T10:00:00Z',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.source).toBe('remote');
    }
  });

  it('rejects unknown outcomes', () => {
    expect(bootReportSchema.safeParse({ profileId: '3', outcome: 'oops' }).success).toBe(false);
  });

  it('rejects payloads without an outcome', () => {
    expect(bootReportSchema.safeParse({ profileId: '3' }).success).toBe(false);
  });

  it('rejects empty profile ids', () => {
    expect(bootReportSchema.safeParse({ profileId: '', outcome: 'executed' }).success).toBe(false);
  });

  it('rejects profile ids containing whitespace', () => {
    expect(
      bootReportSchema.safeParse({ profileId: 'my profile', outcome: 'executed' }).success
    ).toBe(false);
  });

  it('rejects oversized detail strings', () => {
    expect(
      bootReportSchema.safeParse({
        profileId: '3',
        outcome: 'executed',
        detail: 'x'.repeat(501),
      }).success
    ).toBe(false);
  });

  it('rejects malformed timestamps', () => {
    expect(
      bootReportSchema.safeParse({
        profileId: '3',
        outcome: 'executed',
        reportedAt: 'not-a-date',
      }).success
    ).toBe(false);
  });
});