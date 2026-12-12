import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  formatUptime,
  formatCpuPercent,
  formatRemainingTime,
  formatLoadAvg,
} from '@/lib/formatters';

describe('formatBytes', () => {
  it('formats undefined, zero and NaN safely', () => {
    expect(formatBytes()).toBe('0 B');
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(NaN)).toBe('0 B');
  });

  it('scales to the right unit', () => {
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(1073741824)).toBe('1 GB');
  });
});

describe('formatUptime', () => {
  it('formats zero and minute-only uptimes', () => {
    expect(formatUptime()).toBe('0m');
    expect(formatUptime(0)).toBe('0m');
    expect(formatUptime(30)).toBe('0m');
    expect(formatUptime(900)).toBe('15m');
  });

  it('formats hours, days and combinations', () => {
    expect(formatUptime(3661)).toBe('1h 1m');
    // Italian UI label per Directive 1: 'g' = giorni (days).
    expect(formatUptime(90061)).toBe('1g 1h 1m');
  });
});

describe('formatCpuPercent', () => {
  it('formats ratios and guards undefined', () => {
    expect(formatCpuPercent()).toBe('0%');
    expect(formatCpuPercent(0.5)).toBe('50.0%');
    expect(formatCpuPercent(1)).toBe('100.0%');
  });
});

describe('formatRemainingTime', () => {
  it('marks expired reservations', () => {
    expect(formatRemainingTime(0)).toBe('Scaduto (in fase di sblocco)');
  });

  it('formats h/m/s combinations', () => {
    expect(formatRemainingTime(65)).toBe('1m 5s');
    expect(formatRemainingTime(3661)).toBe('1h 1m 1s');
  });
});

describe('formatLoadAvg (Directive 13 defensive parsing)', () => {
  it('handles missing and empty values', () => {
    expect(formatLoadAvg(null)).toBe('N/D');
    expect(formatLoadAvg(undefined)).toBe('N/D');
    expect(formatLoadAvg([])).toBe('N/D');
    expect(formatLoadAvg(5)).toBe('N/D');
  });

  it('formats numeric arrays', () => {
    expect(formatLoadAvg([0.5, 1.2, 0.3])).toBe('0.50 , 1.20 , 0.30');
  });

  it('formats string arrays defensively', () => {
    expect(formatLoadAvg(['0.5', '1.2', '0.3'])).toBe('0.50 , 1.20 , 0.30');
    expect(formatLoadAvg(['abc'])).toBe('0.00');
  });

  it('passes through scalar strings', () => {
    expect(formatLoadAvg(' 0.42 ')).toBe('0.42');
  });
});