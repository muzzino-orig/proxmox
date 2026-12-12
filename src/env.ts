import { z } from 'zod';

const isBuildTime =
  process.env.NEXT_PHASE === 'phase-production-build' ||
  process.env.npm_lifecycle_event === 'build' ||
  process.argv.some((arg) => arg.includes('next') && arg.includes('build'));

const isStrictProduction =
  process.env.NODE_ENV === 'production' &&
  !isBuildTime &&
  Boolean(process.env.STRICT_ENV_VALIDATION === 'true');

/**
 * Strict schema for the production boot, resilient sanitized fallbacks for
 * build time and development/preview runs (Directive 2 & Directive 8).
 * No private LAN address, MAC address or personal host path is ever a default.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),

  // Database configuration
  DATABASE_URL: isStrictProduction
    ? z.string().min(1, 'DATABASE_URL is required in production')
    : z.string().default('postgresql://postgres:postgres@localhost:5432/'),
  PROJECT_DB_NAME: z.string().default('proxmox_vm_boot_manager'),

  // Auth configuration
  AUTH_SECRET: isStrictProduction
    ? z.string().min(16, 'AUTH_SECRET must be at least 16 chars in production')
    : z.string().default('development-only-auth-secret-change-me'),

  // Admin auto-seeding (strict in production, sanitized fallback in dev/preview)
  INIT_ADMIN_EMAIL: isStrictProduction
    ? z.string().email('INIT_ADMIN_EMAIL must be a valid email in production')
    : z.string().default('admin@example.local'),
  INIT_ADMIN_PASSWORD: isStrictProduction
    ? z.string().min(8, 'INIT_ADMIN_PASSWORD must be at least 8 chars in production')
    : z.string().default('change-me-admin'),

  // Proxmox VE configuration (sanitized neutral defaults, injected at runtime)
  PROXMOX_HOST: z.string().default('127.0.0.1'),
  PROXMOX_PORT: z.coerce.number().default(8006),
  PROXMOX_NODE: z.string().default('pve'),
  PROXMOX_USER: z.string().default('root@pam'),
  PROXMOX_PASSWORD: isStrictProduction
    ? z.string().min(1, 'PROXMOX_PASSWORD is required in production')
    : z.string().default(''),
  PROXMOX_MAC_ADDRESS: z.string().default('00:00:00:00:00:00'),
  PROXMOX_WOL_BROADCAST: z.string().default('255.255.255.255'),
  PROXMOX_SSL_INSECURE: z.coerce.boolean().default(true),

  /**
   * Shared secret authenticating the Proxmox host <-> Web App dual-plane contract.
   * Used as a Bearer token on BOTH:
   *  - POST /api/proxmox/boot-profiles/sync  (Push-Sync of the resolved catalog)
   *  - GET  /api/proxmox/boot-profile?consume=true  (atomic State-Pull consume)
   * Empty disables host-side authentication (both endpoints then answer 503).
   */
  BOOT_PROFILES_SYNC_TOKEN: z.string().default(''),

  // Simulation mode flag (default false: dev & production target live LAN resources)
  ENABLE_SIMULATION: z.coerce.boolean().default(false),
});

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  console.error('FATAL: Environment variable validation failed:');
  console.error(JSON.stringify(parsedEnv.error.format(), null, 2));
  if (isStrictProduction) {
    throw new Error('Fatal Environment Configuration Error: Exiting process');
  }
}

export const env = parsedEnv.success ? parsedEnv.data : envSchema.parse({});