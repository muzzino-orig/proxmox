/**
 * Shared test environment (runs before every test file).
 *
 * - Simulation parity (Directive 6): no live database and no LAN reachability
 *   are required, so CI and offline runs exercise the mock repository pattern.
 * - A deterministic sync token lets the host-channel routes (boot-report,
 *   sync, State-Pull) be tested end to end without real secrets.
 * - NODE_ENV=test keeps `src/env.ts` out of strict production validation.
 */
// @types/node types NODE_ENV as read-only; pin it explicitly for env.ts.
(process.env as Record<string, string | undefined>).NODE_ENV = 'test';
process.env.ENABLE_SIMULATION = 'true';
process.env.BOOT_PROFILES_SYNC_TOKEN = 'test-sync-token-0123456789abcdef';
// Sanitized placeholder MAC so the cold-start Stage+WoL branch is testable
// (isUsableMacAddress rejects the 00:00:00:00:00:00 default).
process.env.PROXMOX_MAC_ADDRESS = 'aa:bb:cc:dd:ee:ff';
process.env.DATABASE_URL = 'postgresql://postgres:postgres@localhost:5432/';