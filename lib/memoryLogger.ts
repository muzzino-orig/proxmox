/**
 * In-Memory Application & Diagnostics Logger.
 *
 * SPECIFICATION COMPLIANCE (Directive 10):
 * 1. Strictly in-memory (RAM only). NO disk writes (no fs operations, no DB writes).
 * 2. Automatic 1-hour retention depth (TTL: 3,600,000 ms).
 * 3. Low memory footprint with active pruning on append, query, and periodic timer.
 * 4. Ring buffer lives on `globalThis` so every Next.js App Router route bundle
 *    shares the exact same buffer across isolated server chunks.
 */

export interface AppLogEntry {
  id: string;
  timestamp: string; // ISO 8601 string
  timestampMs: number; // Unix epoch ms for fast TTL filtering
  level: 'info' | 'warn' | 'error' | 'success';
  category: 'AUTH' | 'CONNECTIVITY' | 'VMS' | 'NODE' | 'WOL' | 'SHUTDOWN' | 'DIAGNOSTICS' | 'SYSTEM';
  action: string;
  details?: string;
  endpoint?: string;
  httpStatus?: number;
  durationMs?: number;
  error?: string;
  triggeredBy?: string;
}

// 1 hour TTL in milliseconds
export const LOG_TTL_MS = 60 * 60 * 1000; // 3,600,000 ms = 1 hour
export const MAX_RAM_ENTRIES = 1000; // Safety cap within the 1-hour window

interface LoggerGlobal {
  __proxmoxAppLogs?: AppLogEntry[];
  __proxmoxLogCleanupTimer?: ReturnType<typeof setInterval>;
}

const loggerGlobal = globalThis as unknown as LoggerGlobal;

// Shared ring buffer (wiped cleanly on container restart)
const inMemoryLogs: AppLogEntry[] = (loggerGlobal.__proxmoxAppLogs ??= []);

/**
 * Removes any log entries older than 1 hour.
 */
export function pruneExpiredLogs(): void {
  const cutoff = Date.now() - LOG_TTL_MS;
  // Logs are unshifted, so the oldest entries sit at the tail.
  while (inMemoryLogs.length > 0 && inMemoryLogs[inMemoryLogs.length - 1].timestampMs < cutoff) {
    inMemoryLogs.pop();
  }
}

/**
 * Adds an application log entry strictly in RAM with automatic 1-hour TTL enforcement.
 */
export function addAppLog(
  log: Omit<AppLogEntry, 'id' | 'timestamp' | 'timestampMs'> & {
    timestamp?: string;
    timestampMs?: number;
  }
): AppLogEntry {
  const now = Date.now();
  pruneExpiredLogs();

  const entry: AppLogEntry = {
    id: `${now}-${Math.random().toString(36).substring(2, 8)}`,
    timestamp: log.timestamp || new Date(now).toISOString(),
    timestampMs: log.timestampMs || now,
    ...log,
  };

  inMemoryLogs.unshift(entry);

  // Enforce the memory safety cap
  if (inMemoryLogs.length > MAX_RAM_ENTRIES) {
    inMemoryLogs.pop();
  }

  return entry;
}

/**
 * Retrieves all valid in-memory logs (strictly within the 1-hour window).
 */
export function getAppLogs(): AppLogEntry[] {
  pruneExpiredLogs();
  return [...inMemoryLogs];
}

/**
 * Manually flushes in-memory logs.
 */
export function clearAppLogs(): void {
  inMemoryLogs.length = 0;
}

/**
 * Returns memory retention metadata.
 */
export function getLogRetentionMeta() {
  pruneExpiredLogs();
  return {
    totalEntries: inMemoryLogs.length,
    maxRetentionHours: 1,
    storageType: 'RAM only (no disk persistence)',
    oldestLogTimestamp: inMemoryLogs.length > 0 ? inMemoryLogs[inMemoryLogs.length - 1].timestamp : null,
    newestLogTimestamp: inMemoryLogs.length > 0 ? inMemoryLogs[0].timestamp : null,
  };
}

// Background cleanup every 60 seconds (guarded so route bundles never double-arm it)
if (typeof setInterval !== 'undefined' && !loggerGlobal.__proxmoxLogCleanupTimer) {
  const cleanupTimer = setInterval(pruneExpiredLogs, 60 * 1000);
  if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
  }
  loggerGlobal.__proxmoxLogCleanupTimer = cleanupTimer;
}