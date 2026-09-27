import { defineConfig } from 'drizzle-kit';
import { env } from './src/env';

const baseUrl = env.DATABASE_URL.endsWith('/')
  ? env.DATABASE_URL
  : `${env.DATABASE_URL}/`;

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: `${baseUrl}${env.PROJECT_DB_NAME}`,
  },
});
