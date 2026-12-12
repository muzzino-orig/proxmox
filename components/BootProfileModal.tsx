'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Bluetooth,
  Check,
  Clock,
  Cpu,
  Monitor,
  Power,
  Radio,
  RefreshCw,
  Server,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import type {
  BootProfileEntry,
  BootProfileSnapshot,
  LiveAgentStatus,
  PendingBootProfileStatus,
} from '@/lib/bootProfileTypes';

export interface BootProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (
    profileId: string,
    profileType: BootProfileEntry['type'],
    options?: { forceReboot?: boolean; useLiveAgent?: boolean }
  ) => Promise<void>;
  onColdStartWol?: () => Promise<void>;
  onCancelPending?: () => Promise<void>;
  pendingProfile?: PendingBootProfileStatus | null;
  liveAgentOnline?: boolean;
  macAddress: string;
  isServerOnline?: boolean;
  runningVmsCount?: number;
  nodeName?: string;
}

/** Renders a TTL in `mm:ss` form. */
function formatRemaining(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

/** Small monospace metadata chip used across the modal header and cards. */
function Chip({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'emerald' | 'amber' | 'orange' }) {
  const tones: Record<string, string> = {
    slate: 'bg-slate-900/90 border-slate-800 text-slate-300',
    emerald: 'bg-emerald-950/30 border-emerald-800/40 text-emerald-300',
    amber: 'bg-amber-950/30 border-amber-800/40 text-amber-300',
    orange: 'bg-orange-950/30 border-orange-800/40 text-orange-300',
  };
  return (
    <span className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono ${tones[tone]}`}>
      {children}
    </span>
  );
}

/** Type badge for a boot profile entry. */
function typeBadge(entry: BootProfileEntry): { label: string; className: string; icon: React.ReactNode } {
  switch (entry.type) {
    case 'vm_profile':
      return {
        label: 'Profilo VM',
        className: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30',
        icon: <Cpu className="w-4 h-4" />,
      };
    case 'host_gui':
      return {
        label: 'Host GUI',
        className: 'bg-purple-500/15 text-purple-400 border-purple-500/30',
        icon: <Monitor className="w-4 h-4" />,
      };
    case 'host_shell':
      return {
        label: 'Host CLI',
        className: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
        icon: <Terminal className="w-4 h-4" />,
      };
    case 'shutdown_all':
      return {
        label: 'Arresto VM',
        className: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
        icon: <Ban className="w-4 h-4" />,
      };
  }
}

/** Hardware / resource detail rows rendered inside a `vm_profile` card. */
function VmDetailRows({ entry }: { entry: Extract<BootProfileEntry, { type: 'vm_profile' }> }) {
  return (
    <div className="space-y-2 pt-2 border-t border-slate-800/80">
      {entry.vms.map((vm) => (
        <div
          key={vm.vmid}
          className="flex flex-wrap items-center gap-2 text-[11px] font-mono bg-slate-900/60 border border-slate-800 rounded-xl px-3 py-2"
        >
          <span className="text-white font-semibold">
            #{vm.vmid} {vm.name ?? ''}
          </span>
          <Chip>
            {vm.cores} vCPU [{vm.affinity}]
          </Chip>
          <Chip tone="emerald">
            {vm.ram_gib} GiB ({vm.ram_pct}%)
          </Chip>
          {vm.gpu && <Chip tone="orange">GPU: {vm.gpu}</Chip>}
          {vm.bluetooth && (
            <Chip tone="orange">
              <Bluetooth className="w-3 h-3 inline mr-1" />
              Bluetooth
            </Chip>
          )}
          {vm.vga && <Chip>VGA: {vm.vga}</Chip>}
        </div>
      ))}
    </div>
  );
}

/** Shape of the `GET /api/proxmox/boot-profiles` envelope. */
interface CatalogPayload {
  catalog?: {
    snapshot?: BootProfileSnapshot | null;
    syncedAt?: string | null;
    isSimulated?: boolean;
  };
  liveAgent?: LiveAgentStatus;
}

export function BootProfileModal({
  isOpen,
  onClose,
  onConfirm,
  onColdStartWol,
  onCancelPending,
  pendingProfile,
  liveAgentOnline = false,
  macAddress,
  isServerOnline = false,
  runningVmsCount = 0,
  nodeName,
}: BootProfileModalProps) {
  const [snapshot, setSnapshot] = useState<BootProfileSnapshot | null>(null);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const [isSimulated, setIsSimulated] = useState<boolean>(false);
  const [catalogAgentOnline, setCatalogAgentOnline] = useState<boolean>(false);
  const [forceReboot, setForceReboot] = useState<boolean>(false);
  const [selectedProfile, setSelectedProfile] = useState<string>('');
  const [loadingCatalog, setLoadingCatalog] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [confirmedProfile, setConfirmedProfile] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Pure fetch: resolves to the parsed envelope and never touches state, so the
  // open-time effect can subscribe without triggering cascading renders.
  const fetchCatalog = useCallback(async (): Promise<CatalogPayload> => {
    const res = await fetch('/api/proxmox/boot-profiles', { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`Catalogo non disponibile (HTTP ${res.status})`);
    }
    const data: unknown = await res.json();
    if (typeof data !== 'object' || data === null) {
      throw new Error('Risposta non valida dal catalogo profili');
    }
    return data as CatalogPayload;
  }, []);

  const applyCatalog = useCallback((payload: CatalogPayload) => {
    const nextSnapshot = payload.catalog?.snapshot ?? null;
    setSnapshot(nextSnapshot);
    setSyncedAt(payload.catalog?.syncedAt ?? null);
    setIsSimulated(Boolean(payload.catalog?.isSimulated));
    setCatalogAgentOnline(Boolean(payload.liveAgent?.agentOnline));

    setSelectedProfile((current) => {
      if (!nextSnapshot) return '';
      if (nextSnapshot.profiles.some((p) => p.id === current)) return current;
      return nextSnapshot.default_profile ?? nextSnapshot.profiles[0]?.id ?? '';
    });
  }, []);

  const applyCatalogError = useCallback((err: unknown) => {
    setError(err instanceof Error ? err.message : 'Errore durante il caricamento del catalogo');
    setSnapshot(null);
  }, []);

  // Manual refresh path (invoked from click handlers, so it may set loading state).
  const loadCatalog = useCallback(() => {
    setLoadingCatalog(true);
    setError(null);
    return fetchCatalog()
      .then(applyCatalog)
      .catch(applyCatalogError)
      .finally(() => setLoadingCatalog(false));
  }, [fetchCatalog, applyCatalog, applyCatalogError]);

  // Load the catalog every time the modal opens (Directive 9: data-driven UI).
  // State is only written from promise callbacks, never synchronously in the effect.
  useEffect(() => {
    if (!isOpen) return;

    let cancelled = false;
    void fetchCatalog()
      .then((payload) => {
        if (!cancelled) applyCatalog(payload);
      })
      .catch((err: unknown) => {
        if (!cancelled) applyCatalogError(err);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, fetchCatalog, applyCatalog, applyCatalogError]);

  // The reboot acknowledgement is derived, so it resets automatically whenever the
  // selection changes and can never leak across a different profile.
  const rebootConfirmed = confirmedProfile !== null && confirmedProfile === selectedProfile;

  const profiles = useMemo(() => snapshot?.profiles ?? [], [snapshot]);
  const selectedEntry = useMemo(
    () => profiles.find((p) => p.id === selectedProfile) ?? null,
    [profiles, selectedProfile]
  );

  if (!isOpen) return null;

  const handleClose = () => {
    setConfirmedProfile(null);
    setForceReboot(false);
    onClose();
  };

  const effectiveAgentOnline = Boolean(liveAgentOnline || catalogAgentOnline);
  const isShutdownAll = selectedEntry?.type === 'shutdown_all';
  const useLiveSwitch = isServerOnline && !isShutdownAll && effectiveAgentOnline && !forceReboot;
  const needsRebootAck = isServerOnline && !isShutdownAll && runningVmsCount > 0;
  const canSubmit =
    Boolean(selectedEntry) && !submitting && !loadingCatalog && (!needsRebootAck || rebootConfirmed);

  const handleLaunch = async () => {
    if (!selectedEntry) return;
    setSubmitting(true);
    try {
      await onConfirm(selectedEntry.id, selectedEntry.type, {
        forceReboot,
        useLiveAgent: useLiveSwitch,
      });
      handleClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleColdStart = async () => {
    if (!onColdStartWol) return;
    setSubmitting(true);
    try {
      await onColdStartWol();
      handleClose();
    } finally {
      setSubmitting(false);
    }
  };

  const busy = submitting || loadingCatalog;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/85 backdrop-blur-md overflow-y-auto">
      <div className="relative w-full max-w-2xl rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl flex flex-col max-h-[92vh] overflow-hidden text-white">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-800 flex items-start justify-between gap-4 bg-slate-950/40">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`p-2.5 rounded-xl border shrink-0 ${
                isServerOnline
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                  : 'bg-orange-500/10 border-orange-500/20 text-orange-400'
              }`}
            >
              <Zap className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold tracking-tight">
                {isServerOnline ? 'Cambia Profilo di Avvio' : 'Avvio con Profilo Proxmox'}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {isServerOnline
                  ? effectiveAgentOnline
                    ? `Nodo ${nodeName || 'Proxmox'} online: applicazione diretta a caldo senza riavvio tramite Live Agent.`
                    : `Nodo ${nodeName || 'Proxmox'} online: la selezione viene prenotata e applicata al riavvio.`
                  : 'Nodo spento: la selezione viene prenotata e accesa tramite Wake-on-LAN.'}
              </p>
              <div className="flex flex-wrap gap-2 mt-2">
                {snapshot && (
                  <Chip tone="emerald">
                    Pool RAM: {snapshot.ram_pool_gib} GiB ({snapshot.ram_pool_source})
                  </Chip>
                )}
                {isServerOnline && (
                  <Chip tone={effectiveAgentOnline ? 'emerald' : 'amber'}>
                    {effectiveAgentOnline ? 'Live Agent Online' : 'Live Agent Offline (Reboot)'}
                  </Chip>
                )}
                {syncedAt && <Chip>Ultimo sync: {new Date(syncedAt).toLocaleString('it-IT')}</Chip>}
                {isSimulated && <Chip tone="amber">Catalogo simulato</Chip>}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => void loadCatalog()}
              disabled={loadingCatalog}
              title="Ricarica catalogo"
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loadingCatalog ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={handleClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Active pending reservation banner */}
        {pendingProfile?.active && pendingProfile.profile && (
          <div className="px-4 py-3 border-b border-slate-800 bg-orange-950/30 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <Clock className="w-4 h-4 text-orange-400" />
              <span className="text-orange-200">
                Profilo prenotato <strong>[{pendingProfile.profile}] {pendingProfile.profileName}</strong> —
                scaduto tra {formatRemaining(pendingProfile.remainingSeconds)}
              </span>
            </div>
            {onCancelPending && (
              <button
                onClick={() => void onCancelPending()}
                disabled={busy}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold transition disabled:opacity-50"
              >
                Annulla prenotazione
              </button>
            )}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3">
          {error && (
            <div className="rounded-xl border border-rose-800/50 bg-rose-950/30 p-3 text-xs text-rose-200">
              {error}
            </div>
          )}

          {/* Empty / cold-start state */}
          {!loadingCatalog && profiles.length === 0 && (
            <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Server className="w-4 h-4 text-orange-400" />
                Catalogo profili non sincronizzato
              </div>
              {isServerOnline ? (
                <p className="text-xs text-slate-300 leading-relaxed">
                  Il nodo è acceso ma non è mai stato inviato un catalogo di profili. Esegui
                  <code className="mx-1 px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-orange-300">
                    /usr/local/bin/vm-boot-menu.sh --sync
                  </code>
                  sul nodo Proxmox per pubblicare il catalogo, poi ricarica questa finestra.
                </p>
              ) : (
                <p className="text-xs text-slate-300 leading-relaxed">
                  Il nodo è spento, quindi il catalogo non è leggibile. Accendilo con Wake-on-LAN:
                  allo startup lo script del nodo pubblicherà automaticamente il catalogo e il
                  profilo eventualmente prenotato verrà applicato.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {!isServerOnline && onColdStartWol && (
                  <button
                    onClick={() => void handleColdStart()}
                    disabled={busy}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-orange-600 to-orange-500 hover:from-orange-500 hover:to-orange-400 text-white text-xs font-bold shadow-lg shadow-orange-600/30 transition active:scale-95 disabled:opacity-60"
                  >
                    <Power className="w-4 h-4" />
                    Accendi con Profilo Default dell&apos;Host (Solo WoL)
                  </button>
                )}
                <button
                  onClick={() => void loadCatalog()}
                  disabled={busy}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition disabled:opacity-60"
                >
                  Ricarica Catalogo
                </button>
              </div>
            </div>
          )}

          {/* Dynamic profile cards */}
          {profiles.map((entry) => {
            const isSelected = entry.id === selectedProfile;
            const badge = typeBadge(entry);
            const isDefault = snapshot?.default_profile === entry.id;
            return (
              <div
                key={entry.id}
                onClick={() => setSelectedProfile(entry.id)}
                className={`cursor-pointer rounded-2xl border p-4 transition-all duration-200 ${
                  isSelected
                    ? isShutdownAll
                      ? 'bg-slate-800/80 border-amber-500 shadow-lg shadow-amber-950/30 ring-1 ring-amber-500/50'
                      : 'bg-slate-800/80 border-orange-500 shadow-lg shadow-orange-950/30 ring-1 ring-orange-500/50'
                    : 'bg-slate-950/60 border-slate-800 hover:border-slate-700 hover:bg-slate-900/50'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`p-2 rounded-xl border shrink-0 ${
                        isSelected
                          ? 'bg-orange-500/20 border-orange-500/40 text-orange-400'
                          : 'bg-slate-900 border-slate-800'
                      }`}
                    >
                      {badge.icon}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-white tracking-tight">
                          [{entry.id}] {entry.label}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider border ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        {isDefault && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider border bg-emerald-500/15 text-emerald-400 border-emerald-500/30">
                            Default
                          </span>
                        )}
                        {entry.type === 'host_gui' && entry.bluetooth && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider border bg-orange-500/15 text-orange-400 border-orange-500/30">
                            Bluetooth Host
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-slate-400 block mt-0.5">
                        {entry.type === 'vm_profile'
                          ? `${entry.vms.length} VM da avviare`
                          : entry.type === 'shutdown_all'
                          ? 'Arresto pulito di tutte le VM attive'
                          : 'Nessuna VM avviata al boot'}
                      </span>
                    </div>
                  </div>

                  <div
                    className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                      isSelected
                        ? 'bg-orange-500 border-orange-500 text-white'
                        : 'border-slate-700 bg-slate-900'
                    }`}
                  >
                    {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                  </div>
                </div>

                {entry.type === 'vm_profile' && (
                  <div className="mt-3">
                    <VmDetailRows entry={entry} />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-800 bg-slate-950/80 space-y-3">
          {selectedEntry && isServerOnline && !isShutdownAll && (
            <div
              className={`rounded-xl border p-3 space-y-2 ${
                useLiveSwitch
                  ? 'border-emerald-800/50 bg-emerald-950/25'
                  : 'border-amber-800/50 bg-amber-950/30'
              }`}
            >
              <div
                className={`flex items-start gap-2 text-xs ${
                  useLiveSwitch ? 'text-emerald-200' : 'text-amber-200'
                }`}
              >
                {useLiveSwitch ? (
                  <Zap className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>
                  {useLiveSwitch
                    ? 'Applicazione dinamica a caldo tramite vm-boot-agent: nessun riavvio del server fisico Proxmox.'
                    : 'Il nodo Proxmox verrà riavviato per applicare il profilo selezionato al boot tramite State-Pull.'}
                </span>
              </div>
              {needsRebootAck && (
                <label
                  className={`flex items-start gap-2 text-xs cursor-pointer ${
                    useLiveSwitch ? 'text-emerald-100' : 'text-amber-100'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={rebootConfirmed}
                    onChange={(e) => setConfirmedProfile(e.target.checked ? selectedProfile : null)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 accent-emerald-500"
                  />
                  <span>
                    {useLiveSwitch
                      ? `Confermo l'arresto ACPI pulito delle ${runningVmsCount} VM attualmente attive per riallocare l'hardware e avviare il nuovo profilo senza riavviare l'host.`
                      : `Confermo il riavvio del nodo con ${runningVmsCount} VM attualmente in esecuzione (Proxmox eseguirà lo spegnimento ACPI prima del riavvio).`}
                  </span>
                </label>
              )}
              {effectiveAgentOnline && (
                <label className="flex items-start gap-2 text-[11px] text-slate-300 cursor-pointer pt-1 border-t border-slate-800/70">
                  <input
                    type="checkbox"
                    checked={forceReboot}
                    onChange={(e) => {
                      setForceReboot(e.target.checked);
                      setConfirmedProfile(null);
                    }}
                    className="mt-0.5 h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 accent-amber-500"
                  />
                  <span>
                    Forza riavvio completo del nodo Proxmox (consigliato solo se un driver PCIe/VFIO richiede un reset hardware completo)
                  </span>
                </label>
              )}
            </div>
          )}

          {selectedEntry && isServerOnline && isShutdownAll && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-800/50 bg-amber-950/30 p-3 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Arresta in modo pulito tutte le VM attive via API Proxmox senza riavviare l&apos;host.
              </span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
            {isServerOnline ? (
              <div className="flex items-center gap-2 text-emerald-400 font-mono text-[11px]">
                <Zap className="w-3.5 h-3.5" />
                <span>
                  Nodo {nodeName || 'PVE'} Online •{' '}
                  {isShutdownAll
                    ? 'Arresto Diretto VM'
                    : useLiveSwitch
                    ? 'Switch Live (Zero Riavvio)'
                    : 'Stage + Riavvio Nodo'}
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-slate-400 font-mono text-[11px]">
                <Radio className="w-3.5 h-3.5 text-orange-400" />
                <span>Target WoL: {macAddress || 'MAC nodo non configurata'}</span>
              </div>
            )}

            <div className="flex items-center gap-2.5 w-full sm:w-auto">
              <button
                onClick={handleClose}
                disabled={busy}
                className="flex-1 sm:flex-initial px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition disabled:opacity-50"
              >
                Annulla
              </button>
              <button
                onClick={() => void handleLaunch()}
                disabled={!canSubmit}
                className={`flex-1 sm:flex-initial flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-white text-xs font-bold shadow-lg transition active:scale-95 disabled:opacity-50 ${
                  isShutdownAll
                    ? 'bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 shadow-amber-950/40'
                    : isServerOnline
                    ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 shadow-emerald-950/40'
                    : 'bg-gradient-to-r from-orange-600 to-orange-500 hover:from-orange-500 hover:to-orange-400 shadow-orange-600/30'
                }`}
              >
                {busy ? (
                  <span className="inline-block w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <>
                    {isShutdownAll ? <Ban className="w-4 h-4" /> : <Power className="w-4 h-4" />}
                    <span>
                      {isShutdownAll
                        ? 'Spegni Tutte le VM (Senza Riavvio)'
                        : isServerOnline
                        ? useLiveSwitch
                          ? 'Applica Ora (Senza Riavvio)'
                          : 'Prenota e Riavvia Nodo'
                        : 'Prenota e Avvia con WoL'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}