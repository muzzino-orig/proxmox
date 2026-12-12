import { beforeEach, describe, expect, it } from 'vitest';
import { saveBootProfileSnapshot, getBootProfileCatalog } from '@/lib/bootProfile';
import type { BootProfileSnapshot } from '@/lib/bootProfileTypes';

interface SimCatalogGlobal {
  __proxmoxSimulatedBootCatalog?: unknown;
}

const simGlobal = globalThis as SimCatalogGlobal;

const validSnapshot: BootProfileSnapshot = {
  ram_pool_gib: 32,
  ram_pool_mib: 32768,
  ram_pool_source: 'test pool',
  default_profile: 'gui',
  profiles: [
    { id: 'gui', label: 'GUI profile', type: 'host_gui', bluetooth: false },
    { id: 'shell', label: 'Shell profile', type: 'host_shell' },
  ],
};

/**
 * Catalog persistence round-trip in simulation parity, plus the strict
 * snapshot validation guards (Directive 9 contract).
 */
describe('boot-profile catalog persistence (mock parity)', () => {
  beforeEach(() => {
    simGlobal.__proxmoxSimulatedBootCatalog = undefined;
  });

  it('stores and reads back a valid snapshot', async () => {
    const result = await saveBootProfileSnapshot(validSnapshot, 'test-node');
    expect(result.isSimulated).toBe(true);
    expect(result.syncedAt).toBeTruthy();

    const catalog = await getBootProfileCatalog();
    expect(catalog.snapshot?.profiles.length).toBe(2);
    expect(catalog.snapshot?.default_profile).toBe('gui');
    expect(catalog.sourceNode).toBe('test-node');
    expect(catalog.isSimulated).toBe(true);
  });

  it('defaults sourceNode to the configured node name', async () => {
    await saveBootProfileSnapshot(validSnapshot);
    const catalog = await getBootProfileCatalog();
    expect(catalog.sourceNode).toBe('pve');
  });

  it('rejects snapshots whose default_profile is unknown', async () => {
    await expect(saveBootProfileSnapshot({ ...validSnapshot, default_profile: 'ghost' })).rejects.toThrow();
  });

  it('rejects empty profile lists', async () => {
    await expect(saveBootProfileSnapshot({ ...validSnapshot, profiles: [] })).rejects.toThrow();
  });
});