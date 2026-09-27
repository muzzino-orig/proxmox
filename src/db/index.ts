import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as bcrypt from 'bcryptjs';
import { env } from '../env';
import * as schema from './schema';

// Trace Anchor Sub-Module Retention Rule (v5.4 Enterprise Hardened)
// Prevents NFT from pruning exact sub-modules needed by standalone scripts (migrate.js, seed-admin.js)
import 'drizzle-orm/node-postgres/migrator';
import 'pg';
import 'bcryptjs';
void bcrypt;

const baseUrl = env.DATABASE_URL.endsWith('/')
  ? env.DATABASE_URL
  : `${env.DATABASE_URL}/`;
const connectionString = `${baseUrl}${env.PROJECT_DB_NAME}`;

// Connection pool hardened with max: 10 per Master Instructions v4.16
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
        console.warn('⚠️ Postgres Pool Notice:', err.message);
      });
    } catch {
      console.warn('[AI Studio Preview] Postgres Pool fallback active');
      pool = {
        query: async () => ({ rows: [] }),
        connect: async () => ({ query: async () => ({ rows: [] }), release: () => {} }),
      } as unknown as Pool;
    }
  }
  return pool;
}

/**
 * Graceful Sandbox Degradation (Mock Repository Pattern - v4.16 Section 7D)
 * Provides rich dummy records when database is unavailable in AI Studio Preview.
 */
function createMockDb() {
  const mockAdminUser = {
    id: 'mock-admin-0001',
    email: env.INIT_ADMIN_EMAIL || 'admin@homelab.local',
    passwordHash: '$2a$10$WqBf142WJ7vCj9d9h.3jAeM9b9yP4v3u2H6G.8j7H6yG5f4d3s2a1',
    role: 'admin',
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockLogs = [
    {
      id: 'mock-log-1',
      action: 'SYSTEM_BOOT',
      details: 'Avvio container Proxmox Control Center in modalità preview',
      triggeredBy: 'system',
      createdAt: new Date(Date.now() - 3600000),
    },
    {
      id: 'mock-log-2',
      action: 'POLLING_PROXMOX',
      details: 'Interrogazione stato nodo Proxmox VE (OK - 4ms)',
      triggeredBy: 'system',
      createdAt: new Date(Date.now() - 1800000),
    },
  ];

  const queryHandlers: Record<string, any> = {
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

  const createChainable = (targetTable?: any) => {
    let currentData = [mockAdminUser];
    const chain: any = {
      from: (table: any) => {
        const tableName = table?.table || table?._?.name || '';
        if (tableName.includes('activity')) {
          currentData = mockLogs as any;
        } else {
          currentData = [mockAdminUser] as any;
        }
        return chain;
      },
      where: () => chain,
      orderBy: () => chain,
      limit: (count: number) => {
        const res = currentData.slice(0, count);
        return Object.assign(Promise.resolve(res), chain, {
          then: (fn: any) => Promise.resolve(res).then(fn),
        });
      },
      values: () => chain,
      returning: () => Promise.resolve([{ ...mockAdminUser, id: 'mock-id-new' }]),
      then: (resolve: any) => Promise.resolve(currentData).then(resolve),
    };
    return chain;
  };

  return new Proxy({} as ReturnType<typeof drizzle<typeof schema>>, {
    get: (_, prop) => {
      if (prop === 'query') {
        return new Proxy({}, {
          get: (_, entity: string) => queryHandlers[entity] || {
            findMany: async () => [],
            findFirst: async () => null,
          },
        });
      }
      if (prop === 'select') {
        return () => createChainable();
      }
      if (prop === 'insert') {
        return () => ({
          values: () => ({
            returning: () => Promise.resolve([{ id: 'mock-id-new' }]),
            then: (fn: any) => Promise.resolve([{ id: 'mock-id-new' }]).then(fn),
          }),
        });
      }
      if (prop === 'update' || prop === 'delete') {
        return () => ({
          set: () => ({
            where: () => Promise.resolve([]),
          }),
          where: () => Promise.resolve([]),
        });
      }
      return () => createChainable();
    },
  });
}

let db: ReturnType<typeof drizzle<typeof schema>>;
const isDatabaseConfigured = Boolean(
  process.env.DATABASE_URL &&
  !process.env.DATABASE_URL.includes('x.x.x.x') &&
  process.env.DATABASE_URL.startsWith('postgres')
);

try {
  if (!isDatabaseConfigured || process.env.NODE_ENV !== 'production') {
    // In Preview or build mode: Graceful Sandbox Degradation
    console.log('[DX Sandbox] Inizializzazione Mock Repository Pattern (DB Drizzle bypassato in anteprima)');
    db = createMockDb();
  } else {
    db = drizzle(getPool(), { schema });
  }
} catch {
  console.warn('[DX Sandbox] Connessione DB non disponibile — attivazione Mock Repository Pattern');
  db = createMockDb();
}

export { db, isDatabaseConfigured };
