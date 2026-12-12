/**
 * CI-only dual-plane contract validator.
 *
 * Feeds the host orchestrator's resolved snapshot (`vm-boot-menu.sh --list-json`)
 * through the Web App's strict sync payload schema (`syncPayloadSchema`,
 * schema_version "2.1") so CI fails loudly if the two planes drift — before the
 * strict sync gate ever rejects a real host push (AGENTS.md Directive 9).
 *
 * No runtime dependency and no build step: Node >= 22.6 strips the TypeScript
 * types of lib/bootProfileTypes.ts on the fly, so the Zod schema is imported
 * directly. Run from anywhere; paths resolve relative to the repository root.
 *
 *   node .github/scripts/validate-boot-contract.mjs
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { syncPayloadSchema } from '../../lib/bootProfileTypes.ts';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const script = path.join(repoRoot, 'proxmox', 'vm-boot-menu.sh');
const config = path.join(repoRoot, 'proxmox', 'vm-boot-menu.json.example');

// Pin the online-CPU topology so the production-shaped example config validates
// on any runner regardless of its real core count (Directive 9: hardware-agnostic).
const env = { ...process.env, VM_BOOT_ONLINE_CPUS_OVERRIDE: '0-15' };

let raw;
try {
  raw = execFileSync('bash', [script, '--config', config, '--list-json'], {
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
} catch {
  console.error('FAIL: vm-boot-menu.sh --list-json exited non-zero.');
  process.exit(1);
}

let payload;
try {
  payload = JSON.parse(raw);
} catch {
  console.error('FAIL: --list-json emitted invalid JSON.');
  process.exit(1);
}

const parsed = syncPayloadSchema.safeParse(payload);
if (!parsed.success) {
  console.error('FAIL: --list-json payload violates syncPayloadSchema (schema_version "2.1").');
  console.error(JSON.stringify(parsed.error.issues, null, 2));
  process.exit(1);
}

console.log(
  `OK: schema_version=${parsed.data.schema_version}, ` +
    `profiles=${parsed.data.profiles.length}, ` +
    `default_profile=${parsed.data.default_profile}.`,
);