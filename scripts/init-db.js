const { Client } = require('pg');

async function initDb() {
  const databaseUrl = process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/';
  const targetDbName = process.env.PROJECT_DB_NAME || 'proxmox_vm_boot_manager';

  console.log(`[INIT-DB] Checking database auto-provisioning for: "${targetDbName}"`);

  // Parse connection URL to connect to the administrative 'postgres' database
  const urlObj = new URL(databaseUrl);
  urlObj.pathname = '/postgres';
  const adminConnectionString = urlObj.toString();

  const client = new Client({
    connectionString: adminConnectionString,
    connectionTimeoutMillis: 5000,
  });

  try {
    await client.connect();
    const res = await client.query(
      `SELECT 1 FROM pg_database WHERE datname = $1;`,
      [targetDbName]
    );

    if (res.rowCount === 0) {
      console.log(`[INIT-DB] Database "${targetDbName}" does not exist. Creating...`);
      await client.query(`CREATE DATABASE "${targetDbName}";`);
      console.log(`[INIT-DB] Database "${targetDbName}" successfully created.`);
    } else {
      console.log(`[INIT-DB] Database "${targetDbName}" already exists. Proceeding.`);
    }
  } catch (err) {
    console.error(`[INIT-DB] Database initialization notice:`, err.message);
    if (process.env.NODE_ENV === 'production') {
      throw err;
    }
  } finally {
    try {
      await client.end();
    } catch {
      // ignore
    }
  }
}

initDb().catch((err) => {
  console.error('[INIT-DB] Fatal initialization error:', err);
  if (process.env.NODE_ENV === 'production') process.exit(1);
});
