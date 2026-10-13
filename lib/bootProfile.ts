import { addAppLog } from './memoryLogger';

export interface PendingBootProfile {
  profile: string; // '1' | '2' | '3' | '4' | '5'
  profileName: string;
  timestamp: number;
  triggeredBy: string;
}

// TTL di validità della prenotazione (10 minuti)
const BOOT_PROFILE_TTL_MS = 10 * 60 * 1000;

let pendingProfile: PendingBootProfile | null = null;

export const VALID_BOOT_PROFILE_IDS = ['1', '2', '3', '4', '5'] as const;
export type BootProfileId = (typeof VALID_BOOT_PROFILE_IDS)[number];

const PROFILE_NAMES: Record<string, string> = {
  '1': 'Windows Stable (Solo VM 100 - GPU + 16 Core)',
  '2': 'Windows Stable & Gaming (Dual VM 100 + 105)',
  '3': 'Desktop Linux Host (GUI LightDM)',
  '4': 'Solo Shell Proxmox CLI',
  '5': 'Nessuna VM (Arresto preventivo)',
};

/**
 * Registra un profilo di boot prenotato in attesa che il nodo si accenda
 */
export function setPendingBootProfile(
  profile: string,
  triggeredBy: string = 'admin'
): PendingBootProfile {
  const profileStr = String(profile).trim();
  const profileName = PROFILE_NAMES[profileStr] || `Opzione ${profileStr}`;

  pendingProfile = {
    profile: profileStr,
    profileName,
    timestamp: Date.now(),
    triggeredBy,
  };

  addAppLog({
    category: 'WOL',
    level: 'info',
    action: 'BOOT_PROFILE_STAGED',
    details: `Profilo di avvio prenotato: [${profileStr}] ${profileName}`,
    triggeredBy,
  });

  return pendingProfile;
}

/**
 * Recupera il profilo prenotato.
 * Se consume === true, il profilo viene consumato (cancellato) da Proxmox.
 */
export function getPendingBootProfile(consume: boolean = false): {
  profile: string | null;
  profileName: string | null;
  active: boolean;
  ageSeconds: number;
} {
  if (!pendingProfile) {
    return { profile: null, profileName: null, active: false, ageSeconds: 0 };
  }

  const ageMs = Date.now() - pendingProfile.timestamp;
  if (ageMs > BOOT_PROFILE_TTL_MS) {
    pendingProfile = null;
    return { profile: null, profileName: null, active: false, ageSeconds: 0 };
  }

  const result = {
    profile: pendingProfile.profile,
    profileName: pendingProfile.profileName,
    active: true,
    ageSeconds: Math.floor(ageMs / 1000),
  };

  if (consume) {
    addAppLog({
      category: 'NODE',
      level: 'success',
      action: 'BOOT_PROFILE_CONSUMED',
      details: `Profilo [${pendingProfile.profile}] prelevato e applicato da Proxmox VE al boot`,
      triggeredBy: 'proxmox-boot-script',
    });
    pendingProfile = null;
  }

  return result;
}

/**
 * Cancella manualmente un profilo prenotato
 */
export function clearPendingBootProfile(): void {
  pendingProfile = null;
}
