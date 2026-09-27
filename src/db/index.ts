import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { env } from '../env';
import * as schema from './schema';

const baseUrl = env.DATABASE_URL.endsWith('/')
  ? env.DATABASE_URL
  : `${env.DATABASE_URL}/`;
const connectionString = `${baseUrl}${env.PROJECT_DB_NAME}`;

// Connection pool hardened with max: 10 per Master Instructions v4.7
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
        console.warn('⚠️ Postgres Pool Warning (non-fatal):', err.message);
      });
    } catch {
      console.warn('[AI Studio] Postgres Pool not connected — mock active');
      pool = {
        query: async () => ({ rows: [] }),
        connect: async () => ({ query: async () => ({ rows: [] }), release: () => {} }),
      } as unknown as Pool;
    }
  }
  return pool;
}

function createMockDb() {
  const noOp = {
    findMany: async () => [],
    findFirst: async () => null,
    findUnique: async () => null,
    create: async (d: any) => d?.data ?? {},
    update: async (d: any) => d?.data ?? {},
    delete: async () => ({}),
  };
  const chainable: any = {
    from: () => chainable,
    where: () => chainable,
    limit: async () => [],
    values: async () => ([]),
    returning: async () => ([]),
    then: (resolve: any) => Promise.resolve([]).then(resolve),
  };
  return new Proxy({} as ReturnType<typeof drizzle<typeof schema>>, {
    get: (_, prop) => {
      if (prop === 'query') {
        return new Proxy({}, { get: () => noOp });
      }
      return () => chainable;
    },
  });
}

let db: ReturnType<typeof drizzle<typeof schema>>;
try {
  if (!process.env.DATABASE_URL) {
    console.warn('[AI Studio] DATABASE_URL not set — using in-memory mock database');
    db = createMockDb();
  } else {
    db = drizzle(getPool(), { schema });
  }
} catch {
  console.warn('[AI Studio] Database not connected — using mock');
  db = createMockDb();
}

export { db };
