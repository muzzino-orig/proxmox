export function formatBytes(bytes?: number, decimals = 1): string {
  if (bytes === undefined || bytes === null || isNaN(bytes) || bytes === 0) return '0 B';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  if (i < 0) return '0 B';
  const val = parseFloat((bytes / Math.pow(k, i)).toFixed(dm));
  return `${val} ${sizes[i] || 'B'}`;
}

export function formatUptime(seconds?: number): string {
  if (!seconds || seconds <= 0) return '0m';
  const d = Math.floor(seconds / (3600 * 24));
  const h = Math.floor((seconds % (3600 * 24)) / 3600);
  const m = Math.floor((seconds % 3600) / 60);

  const parts: string[] = [];
  if (d > 0) parts.push(`${d}g`);
  if (h > 0) parts.push(`${h}h`);
  if (m > 0 || parts.length === 0) parts.push(`${m}m`);

  return parts.join(' ');
}

export function formatCpuPercent(cpu?: number): string {
  if (cpu === undefined || cpu === null || isNaN(cpu)) return '0%';
  return `${(cpu * 100).toFixed(1)}%`;
}

export function formatRemainingTime(seconds: number): string {
  if (seconds <= 0) return 'Scaduto (in fase di sblocco)';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0 || hours > 0) parts.push(`${minutes}m`);
  parts.push(`${secs}s`);
  return parts.join(' ');
}

export function formatLoadAvg(loadavg: unknown): string {
  if (!loadavg) return 'N/D';
  if (Array.isArray(loadavg)) {
    if (loadavg.length === 0) return 'N/D';
    return loadavg
      .map((item) => {
        const num = typeof item === 'number' ? item : parseFloat(String(item));
        return isNaN(num) ? '0.00' : num.toFixed(2);
      })
      .join(' , ');
  }
  if (typeof loadavg === 'string' && loadavg.trim().length > 0) {
    return loadavg.trim();
  }
  return 'N/D';
}

