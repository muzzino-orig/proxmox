/**
 * Trace Anchor Pattern (v5.1 Ultra-Minimalist Footprint)
 * Explicitly imports critical runtime dependencies (pg, bcryptjs, drizzle-orm)
 * so the Next.js Node File Trace (NFT) engine bundles them into .next/standalone/node_modules
 * without requiring the copying of the root node_modules directory.
 */
import * as pg from 'pg';
import * as bcrypt from 'bcryptjs';
import * as drizzleOrm from 'drizzle-orm';
import * as drizzleNodePg from 'drizzle-orm/node-postgres';
import * as drizzleMigrator from 'drizzle-orm/node-postgres/migrator';
import { db, getPool, isDatabaseConfigured } from './index';

export {
  pg,
  bcrypt,
  drizzleOrm,
  drizzleNodePg,
  drizzleMigrator,
  db,
  getPool,
  isDatabaseConfigured,
};

export default db;
