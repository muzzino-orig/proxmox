#!/bin/bash
set -e

echo "🚀 [ENTRYPOINT] Booting Proxmox Control Center Container (v4.12 Enterprise Hardened)..."

# 1. Database Auto-Provisioning (Connect to 'postgres' and CREATE DATABASE if absent)
echo "📦 [ENTRYPOINT] Step 1/4: Checking database auto-provisioning..."
node scripts/init-db.js

# 2. Native Enterprise Migrations (Native drizzle-orm/node-postgres/migrator)
echo "🔄 [ENTRYPOINT] Step 2/4: Applying database migrations (Native Enterprise Migrator)..."
node scripts/migrate.js

# 3. Admin Account Zero-Touch Provisioning (Auto-Seeding)
echo "👤 [ENTRYPOINT] Step 3/4: Seeding initial administrator account..."
node scripts/seed-admin.js

# 4. Start Next.js Production Server
echo "🌐 [ENTRYPOINT] Step 4/4: Starting Next.js Standalone Server on port 3000..."
exec node server.js
