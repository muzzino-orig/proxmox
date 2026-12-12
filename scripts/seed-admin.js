const { Client } = require('pg');
const bcrypt = require('bcryptjs');

async function seedAdmin() {
  const databaseUrl = process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/';
  const targetDbName = process.env.PROJECT_DB_NAME || 'proxmox_vm_boot_manager';
  const email = process.env.INIT_ADMIN_EMAIL || 'admin@example.local';
  const password = process.env.INIT_ADMIN_PASSWORD || 'change-me-admin';

  console.log(`[SEED-ADMIN] Starting Zero-Touch Provisioning for admin: "${email}"`);

  const baseUrl = databaseUrl.endsWith('/') ? databaseUrl : `${databaseUrl}/`;
  const connectionString = `${baseUrl}${targetDbName}`;

  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 5000,
  });

  try {
    await client.connect();

    // Ensure the users table exists (safeguard before seeding)
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'admin',
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS activity_logs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        action TEXT NOT NULL,
        details TEXT NOT NULL,
        triggered_by TEXT NOT NULL DEFAULT 'system',
        created_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS boot_profile_snapshots (
        id TEXT PRIMARY KEY DEFAULT 'default' NOT NULL,
        source_node TEXT NOT NULL DEFAULT 'pve',
        ram_pool_gib INTEGER NOT NULL,
        ram_pool_mib INTEGER NOT NULL,
        ram_pool_source TEXT NOT NULL,
        default_profile TEXT NOT NULL,
        profiles JSONB NOT NULL,
        synced_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      );
    `);

    // Hash the password securely
    const saltRounds = 10;
    const passwordHash = await bcrypt.hash(password, saltRounds);

    const query = `
      INSERT INTO users (id, email, password_hash, role, created_at, updated_at)
      VALUES (gen_random_uuid(), $1, $2, 'admin', NOW(), NOW())
      ON CONFLICT (email) DO NOTHING;
    `;

    const res = await client.query(query, [email, passwordHash]);
    if (res.rowCount > 0) {
      console.log(`[SEED-ADMIN] Admin user "${email}" provisioned successfully.`);
    } else {
      console.log(`[SEED-ADMIN] Admin user "${email}" already exists. (Idempotency verified).`);
    }
  } catch (err) {
    console.error(`[SEED-ADMIN] Admin seeding notice:`, err.message);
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

seedAdmin().catch((err) => {
  console.error('[SEED-ADMIN] Fatal error during seeding:', err);
  if (process.env.NODE_ENV === 'production') process.exit(1);
});
