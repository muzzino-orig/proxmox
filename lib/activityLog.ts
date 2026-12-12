/**
 * Durable activity-event persistence (agreed Directive 10 exception).
 *
 * Live operational traces stay strictly RAM-only (`lib/memoryLogger.ts`), but a
 * small set of low-frequency, high-value lifecycle events (WOL, boot-profile
 * staging/consumption/clearing, host shutdown, login outcomes, boot reports)
 * is also persisted into the `activity_logs` table so the dashboard keeps an
 * auditable history across container restarts.
 *
 * Directive 6 parity: `db` transparently resolves to the mock repository when
 * PostgreSQL is unavailable or `ENABLE_SIMULATION=true`, so the same insert
 * path works in CI and offline previews.
 *
 * Fire-and-forget contract: `recordActivityEvent` never throws and never blocks
 * the caller — persistence failures are downgraded to a RAM warning so a
 * degraded database can never break an API response or a boot flow.
 */
import { db } from '@/src/db';
import { activityLogs } from '@/src/db/schema';
import { addAppLog } from './memoryLogger';
import { getErrorMessage } from './utils';

export type DurableActivityAction =
  | 'WOL_SENT'
  | 'BOOT_PROFILE_STAGED'
  | 'BOOT_PROFILE_CONSUMED'
  | 'BOOT_PROFILE_CLEARED'
  | 'SHUTDOWN_REQUESTED'
  | 'LOGIN_SUCCESS'
  | 'LOGIN_FAILED'
  | 'BOOT_REPORT'
  | 'LIVE_COMMAND_QUEUED'
  | 'LIVE_COMMAND_EXECUTED'
  | 'LIVE_COMMAND_FAILED'
  | 'VM_ACTION_REQUESTED';

/**
 * Persists one lifecycle event into `activity_logs`.
 * Call sites use `void recordActivityEvent(...)` to stay non-blocking.
 */
export async function recordActivityEvent(
  action: DurableActivityAction,
  details: string,
  triggeredBy: string = 'system'
): Promise<void> {
  try {
    await db.insert(activityLogs).values({ action, details, triggeredBy });
  } catch (err: unknown) {
    addAppLog({
      category: 'SYSTEM',
      level: 'warn',
      action: 'ACTIVITY_PERSIST_FAILED',
      details: `Activity event [${action}] not persisted: ${getErrorMessage(err)}`,
      triggeredBy: 'system',
    });
  }
}