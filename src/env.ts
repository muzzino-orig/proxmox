import { z } from 'zod';

const isBuildTime =
  process.env.NEXT_PHASE === 'phase-production-build' ||
  process.env.npm_lifecycle_event === 'build' ||
  process.argv.some((arg) => arg.includes('next') && arg.includes('build'));

const isStrictProduction =
  process.env.NODE_ENV === 'production' &&
  !isBuildTime &&
  Boolean(process.env.STRICT_ENV_VALIDATION === 'true');

// Strict schema for Production boot, resilient fallbacks for Build time and Development/Preview
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),

  // Database configuration
  DATABASE_URL: isStrictProduction
    ? z.string().min(1, 'DATABASE_URL is required in production')
    : z.string().default('postgresql://postgres:postgres@localhost:5432/'),
  PROJECT_DB_NAME: z.string().default('proxmox_manager'),

  // Auth Configuration
  AUTH_SECRET: isStrictProduction
    ? z.string().min(16, 'AUTH_SECRET must be at least 16 chars in production')
    : z.string().default('super-secret-auth-key-proxmox-pve-3008-dev-mode-key'),

  // Admin Auto-Seeding (Strict in production, fallback in dev/preview)
  INIT_ADMIN_EMAIL: isStrictProduction
    ? z.string().email('INIT_ADMIN_EMAIL must be a valid email in production')
    : z.string().default('aaa@aaa.it'),
  INIT_ADMIN_PASSWORD: isStrictProduction
    ? z.string().min(8, 'INIT_ADMIN_PASSWORD must be at least 8 chars in production')
    : z.string().default('12345678'),

  // Proxmox Configuration
  PROXMOX_HOST: z.string().default('192.168.1.248'),
  PROXMOX_PORT: z.coerce.number().default(8006),
  PROXMOX_NODE: z.string().default('proxmox'),
  PROXMOX_USER: z.string().default('root@pam'),
  PROXMOX_PASSWORD: isStrictProduction
    ? z.string().min(1, 'PROXMOX_PASSWORD is required in production')
    : z.string().default(''),
  PROXMOX_MAC_ADDRESS: z.string().default('C8:7F:54:A9:1D:12'),
  PROXMOX_WOL_BROADCAST: z.string().default('192.168.1.255'),
  PROXMOX_SSL_INSECURE: z.coerce.boolean().default(true),

  // Simulation Mode Flag (default false: development & production connect to live LAN resources)
  ENABLE_SIMULATION: z.coerce.boolean().default(false),
});

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  console.error('❌ FATAL: Environment variable validation failed:');
  console.error(JSON.stringify(parsedEnv.error.format(), null, 2));
  if (isStrictProduction) {
    throw new Error('Fatal Environment Configuration Error: Exiting process');
  }
}

export const env = parsedEnv.success ? parsedEnv.data : envSchema.parse({});
