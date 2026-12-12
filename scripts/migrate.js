const path = require('path');
const { Pool } = require('pg');
const { drizzle } = require('drizzle-orm/node-postgres');
const { migrate } = require('drizzle-orm/node-postgres/migrator');

/**
 * Native database migrator.
 * Executes native migrations via drizzle-orm instead of the drizzle-kit CLI to
 * prevent Alpine zombie processes and guarantees connection pool closure on
 * completion or error.
 */
async function runMigrate() {
  const databaseUrl = process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/';
  const targetDbName = process.env.PROJECT_DB_NAME || 'proxmox_vm_boot_manager';

  console.log(`[MIGRATE] Initializing native database migration for: "${targetDbName}"`);

  const baseUrl = databaseUrl.endsWith('/') ? databaseUrl : `${databaseUrl}/`;
  const connectionString = `${baseUrl}${targetDbName}`;

  const pool = new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 5000,
  });

  try {
    const db = drizzle(pool);
    const migrationsFolder = path.resolve(__dirname, '../drizzle');

    console.log(`[MIGRATE] Applying SQL migrations from: "${migrationsFolder}"...`);
    await migrate(db, { migrationsFolder });
    console.log('[MIGRATE] ✅ All database migrations executed successfully.');
  } catch (err) {
    console.error('[MIGRATE] Migration notice/error:', err.message);
    if (process.env.NODE_ENV === 'production') {
      throw err;
    }
  } finally {
    try {
      await pool.end();
      console.log('[MIGRATE] Database connection pool safely closed.');
    } catch (closeErr) {
      console.warn('[MIGRATE] Notice while closing pool:', closeErr.message);
    }
  }
}

runMigrate().catch((err) => {
  console.error('[MIGRATE] Fatal migration failure:', err);
  if (process.env.NODE_ENV === 'production') process.exit(1);
});
