/**
 * Database Entrypoint (v5.5 Enterprise Hardened)
 * Clean typed re-exports of PostgreSQL connection pool, Drizzle ORM instance,
 * and database configuration utilities.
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
