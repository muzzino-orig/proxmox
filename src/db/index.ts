import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { env } from '../env';
import * as schema from './schema';

const baseUrl = env.DATABASE_URL.endsWith('/')
  ? env.DATABASE_URL
  : `${env.DATABASE_URL}/`;
const connectionString = `${baseUrl}${env.PROJECT_DB_NAME}`;

// Connection pool bounded to 10 concurrent clients to protect the homelab DB.
let pool: Pool | null = null;

export function getPool(): Pool {
  if (!pool) {
    try {
      pool = new Pool({
        connectionString,
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
      });

      pool.on('error', (err) => {
        console.warn('Postgres Pool Notice:', err.message);
      });
    } catch {
      console.warn('Postgres Pool fallback active (unreachable database)');
      pool = {
        query: async () => ({ rows: [] }),
        connect: async () => ({ query: async () => ({ rows: [] }), release: () => {} }),
      } as unknown as Pool;
    }
  }
  return pool;
}

/**
 * Graceful sandbox degradation (mock repository pattern).
 * Provides hardware-agnostic dummy records when PostgreSQL is unavailable, so
 * previews, CI runners and offline development keep working (Directive 6).
 */
function createMockDb() {
  const mockAdminUser = {
    id: 'mock-admin-0001',
    email: env.INIT_ADMIN_EMAIL || 'admin@example.local',
    passwordHash: '$2b$10$R5Ibl2qIEa0ZeYxT1Ogh4ehhXl.9dRUX/fhUt5qFZoXayPHJbdoX.',
    role: 'admin',
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockLogs = [
    {
      id: 'mock-log-1',
      action: 'SYSTEM_BOOT',
      details: 'Proxmox VM Boot Manager started in preview mode',
      triggeredBy: 'system',
      createdAt: new Date(Date.now() - 3600000),
    },
    {
      id: 'mock-log-2',
      action: 'POLLING_PROXMOX',
      details: 'Proxmox VE node status poll (OK - 4ms)',
      triggeredBy: 'system',
      createdAt: new Date(Date.now() - 1800000),
    },
  ];

  const queryHandlers: Record<string, Record<string, unknown>> = {
    users: {
      findFirst: async () => mockAdminUser,
      findMany: async () => [mockAdminUser],
      findUnique: async () => mockAdminUser,
    },
    activityLogs: {
      findFirst: async () => mockLogs[0],
      findMany: async () => mockLogs,
    },
  };

  const createChainable = (targetTable?: unknown) => {
    let currentData: unknown[] = [mockAdminUser];
    const chain: Record<string, unknown> = {
      from: (table: { table?: string; _?: { name?: string } }) => {
        const tableName = table?.table || table?._?.name || '';
        if (tableName.includes('activity')) {
          currentData = mockLogs as unknown[];
        } else if (tableName.includes('boot_profile')) {
          currentData = [];
        } else {
          currentData = [mockAdminUser] as unknown[];
        }
        return chain;
      },
      where: () => chain,
      orderBy: () => chain,
      limit: (count: number) => {
        const res = (currentData as unknown[]).slice(0, count);
        return Object.assign(Promise.resolve(res), chain, {
          then: (fn: (v: unknown[]) => unknown) => Promise.resolve(res).then(fn),
        });
      },
      values: () => chain,
      returning: () => Promise.resolve([{ ...mockAdminUser, id: 'mock-id-new' }]),
      then: (resolve: (v: unknown[]) => unknown) => Promise.resolve(currentData as unknown[]).then(resolve),
    };
    return chain;
  };

  return new Proxy({} as ReturnType<typeof drizzle<typeof schema>>, {
    get: (_, prop) => {
      if (prop === 'query') {
        return new Proxy(
          {},
          {
            get: (_2, entity: string) =>
              queryHandlers[entity] ?? {
                findMany: async () => [],
                findFirst: async () => null,
              },
          }
        );
      }
      if (prop === 'select') {
        return () => createChainable();
      }
      if (prop === 'insert') {
        return (table?: { table?: string; _?: { name?: string } }) => {
          // Drizzle exposes the table name through Symbol.for('drizzle:Name');
          // the plain properties stay undefined on PgTable instances.
          const rawSymbolName = (table as Record<string | symbol, unknown> | undefined)?.[
            Symbol.for('drizzle:Name')
          ];
          const tableName =
            typeof rawSymbolName === 'string'
              ? rawSymbolName
              : table?.table || table?._?.name || '';
          return {
            values: (row: Record<string, unknown>) => {
              // Durable activity events (Directive 10 exception) land in the RAM mock.
              if (tableName.includes('activity')) {
                mockLogs.unshift({
                  id:
                    typeof globalThis.crypto?.randomUUID === 'function'
                      ? globalThis.crypto.randomUUID()
                      : `mock-log-${Date.now()}`,
                  action: String(row.action ?? 'UNKNOWN'),
                  details: String(row.details ?? ''),
                  triggeredBy: String(row.triggeredBy ?? 'system'),
                  createdAt: new Date(),
                });
              }
              // Supports the upsert chaining used by saveBootProfileSnapshot().
              return {
                onConflictDoUpdate: () => ({
                  returning: () => Promise.resolve([{ id: 'default' }]),
                  then: (fn: (v: unknown[]) => unknown) =>
                    Promise.resolve([{ id: 'default' }]).then(fn),
                }),
                returning: () => Promise.resolve([{ id: 'mock-id-new' }]),
                then: (fn: (v: unknown[]) => unknown) =>
                  Promise.resolve([{ id: 'mock-id-new' }]).then(fn),
              };
            },
          };
        };
      }
      if (prop === 'update' || prop === 'delete') {
        return () => ({
          set: () => ({ where: () => Promise.resolve([]) }),
          where: () => Promise.resolve([]),
        });
      }
      return () => createChainable();
    },
  });
}

export const isDatabaseConfigured = Boolean(
  process.env.DATABASE_URL &&
  !process.env.DATABASE_URL.includes('x.x.x.x') &&
  process.env.DATABASE_URL.startsWith('postgres')
);

/** True when the mock repository pattern must be used instead of PostgreSQL. */
export function shouldUseMockDb(): boolean {
  return !isDatabaseConfigured || process.env.ENABLE_SIMULATION === 'true';
}

let db: ReturnType<typeof drizzle<typeof schema>>;

try {
  if (shouldUseMockDb()) {
    console.log('[DB] Mock Repository Pattern active (no database configured or ENABLE_SIMULATION=true)');
    db = createMockDb();
  } else {
    db = drizzle(getPool(), { schema });
  }
} catch {
  console.warn('[DB] Database unavailable - falling back to Mock Repository Pattern');
  db = createMockDb();
}

export { db };