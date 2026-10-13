'use client';

import React, { useState } from 'react';
import {
  X,
  Power,
  Radio,
  Monitor,
  Terminal,
  Gamepad2,
  Check,
  Zap,
} from 'lucide-react';

interface BootProfileOption {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  icon: React.ReactNode;
  badge: string;
  badgeColor: string;
  details: {
    vmStable?: string;
    vmGaming?: string;
    gpu?: string;
  };
  isDefault?: boolean;
}

const BOOT_PROFILES: BootProfileOption[] = [
  {
    id: '1',
    title: 'Windows Stable (Esclusivo)',
    subtitle: 'Massime risorse di lavoro',
    description: 'Avvia unicamente la VM 100 assegnandole tutte le risorse dedicate e la scheda video fisica.',
    icon: <Monitor className="w-5 h-5 text-emerald-400" />,
    badge: 'Consigliato / Default',
    badgeColor: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    details: {
      vmStable: '16 vCPU • 54 GB RAM • Nessun display virtuale',
      gpu: 'RTX 5070 Ti + USB Bluetooth su VM 100',
    },
    isDefault: true,
  },
  {
    id: '2',
    title: 'Windows Stable + Gaming (Dual VM)',
    subtitle: 'Lavoro in background + Gaming',
    description: 'Esegue contemporaneamente la VM 100 (profilo light) e la VM 105 (profilo gaming con GPU) con sequenza temporizzata di 4s per assestamento bus PCIe e driver VFIO.',
    icon: <Gamepad2 className="w-5 h-5 text-cyan-400" />,
    badge: 'Dual Workload',
    badgeColor: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30',
    details: {
      vmStable: 'VM 100: 4 vCPU • 8 GB RAM (Display VirtIO)',
      vmGaming: 'VM 105: 12 vCPU • 46 GB RAM',
      gpu: 'RTX 5070 Ti + USB Bluetooth su VM 105',
    },
  },
  {
    id: '3',
    title: 'Desktop Linux Host (GUI)',
    subtitle: 'Accesso diretto all’host',
    description: 'Avvia l’ambiente desktop grafico dell’host Proxmox (LightDM) su monitor fisico.',
    icon: <Monitor className="w-5 h-5 text-purple-400" />,
    badge: 'Host GUI',
    badgeColor: 'bg-purple-500/15 text-purple-400 border-purple-500/30',
    details: {
      vmStable: 'Nessuna VM avviata al boot',
      gpu: 'GUI Host attiva',
    },
  },
  {
    id: '4',
    title: 'Solo Shell Proxmox CLI',
    subtitle: 'Nessuna VM / Nessuna GUI',
    description: 'Avvia solo il nodo host senza caricare macchine virtuali o display manager.',
    icon: <Terminal className="w-5 h-5 text-slate-400" />,
    badge: 'Manutenzione',
    badgeColor: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
    details: {
      vmStable: 'Nessuna VM avviata (massimo risparmio risorse)',
    },
  },
];

interface BootProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (profileId: string) => Promise<void>;
  macAddress: string;
  isServerOnline?: boolean;
  nodeName?: string;
}

export function BootProfileModal({
  isOpen,
  onClose,
  onConfirm,
  macAddress,
  isServerOnline = false,
  nodeName,
}: BootProfileModalProps) {
  const [selectedProfile, setSelectedProfile] = useState<string>('1');
  const [loading, setLoading] = useState<boolean>(false);

  if (!isOpen) return null;

  const handleLaunch = async () => {
    setLoading(true);
    try {
      await onConfirm(selectedProfile);
      onClose();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/85 backdrop-blur-md overflow-y-auto">
      <div className="relative w-full max-w-2xl rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl flex flex-col max-h-[92vh] overflow-hidden text-white">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-800 flex items-center justify-between gap-4 bg-slate-950/40">
          <div className="flex items-center gap-3">
            <div
              className={`p-2.5 rounded-xl border ${
                isServerOnline
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                  : 'bg-orange-500/10 border-orange-500/20 text-orange-400'
              }`}
            >
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold tracking-tight">
                {isServerOnline
                  ? 'Seleziona Combinazione Macchine da Avviare'
                  : 'Seleziona Profilo di Avvio Proxmox'}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {isServerOnline
                  ? `Il nodo ${nodeName || 'Proxmox'} è acceso. Scegli la configurazione di macchine virtuali da eseguire.`
                  : 'Scegli la combinazione di VM e risorse hardware desiderata prima dell’avvio'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Options List */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3">
          {BOOT_PROFILES.map((option) => {
            const isSelected = selectedProfile === option.id;
            return (
              <div
                key={option.id}
                onClick={() => setSelectedProfile(option.id)}
                className={`cursor-pointer rounded-2xl border p-4 transition-all duration-200 ${
                  isSelected
                    ? 'bg-slate-800/80 border-orange-500 shadow-lg shadow-orange-950/30 ring-1 ring-orange-500/50'
                    : 'bg-slate-950/60 border-slate-800 hover:border-slate-700 hover:bg-slate-900/50'
                }`}
              >
                <div className="flex items-start justify-between gap-3 mb-2">
                  <div className="flex items-center gap-3">
                    <div
                      className={`p-2 rounded-xl border ${
                        isSelected
                          ? 'bg-orange-500/20 border-orange-500/40 text-orange-400'
                          : 'bg-slate-900 border-slate-800'
                      }`}
                    >
                      {option.icon}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-white tracking-tight">
                          {option.title}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider border ${option.badgeColor}`}
                        >
                          {option.badge}
                        </span>
                      </div>
                      <span className="text-xs text-slate-400 block">{option.subtitle}</span>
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

                <p className="text-xs text-slate-300 leading-relaxed mb-3">
                  {option.description}
                </p>

                {/* Hardware specs chips */}
                <div className="pt-2 border-t border-slate-800/80 flex flex-wrap gap-2 text-[11px] font-mono">
                  {option.details.vmStable && (
                    <span className="px-2.5 py-1 rounded-lg bg-slate-900/90 border border-slate-800 text-slate-300">
                      {option.details.vmStable}
                    </span>
                  )}
                  {option.details.vmGaming && (
                    <span className="px-2.5 py-1 rounded-lg bg-slate-900/90 border border-cyan-800/40 text-cyan-300">
                      {option.details.vmGaming}
                    </span>
                  )}
                  {option.details.gpu && (
                    <span className="px-2.5 py-1 rounded-lg bg-orange-950/30 border border-orange-800/40 text-orange-300">
                      GPU: {option.details.gpu}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-800 bg-slate-950/80 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
          {isServerOnline ? (
            <div className="flex items-center gap-2 text-emerald-400 font-mono text-[11px]">
              <Zap className="w-3.5 h-3.5" />
              <span>Nodo {nodeName || 'PVE'} Online • Avvio Diretto VM via API</span>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-slate-400 font-mono text-[11px]">
              <Radio className="w-3.5 h-3.5 text-orange-400" />
              <span>Target WoL: {macAddress || 'Scheda Madre PVE'}</span>
            </div>
          )}

          <div className="flex items-center gap-2.5 w-full sm:w-auto">
            <button
              onClick={onClose}
              disabled={loading}
              className="flex-1 sm:flex-initial px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition"
            >
              Annulla
            </button>
            <button
              onClick={handleLaunch}
              disabled={loading}
              className={`flex-1 sm:flex-initial flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-white text-xs font-bold shadow-lg transition active:scale-95 disabled:opacity-60 ${
                isServerOnline
                  ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 shadow-emerald-950/40'
                  : 'bg-gradient-to-r from-orange-600 to-orange-500 hover:from-orange-500 hover:to-orange-400 shadow-orange-600/30'
              }`}
            >
              {loading ? (
                <span className="inline-block w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <>
                  {isServerOnline ? <Zap className="w-4 h-4" /> : <Power className="w-4 h-4" />}
                  <span>
                    {isServerOnline
                      ? `Avvia Macchine (Opzione ${selectedProfile})`
                      : `Avvia con Opzione ${selectedProfile}`}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
