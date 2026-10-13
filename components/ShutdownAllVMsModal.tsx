'use client';

import React, { useState } from 'react';
import { Square, X, AlertCircle, Info, Cpu, Activity } from 'lucide-react';
import { getErrorMessage } from '@/lib/utils';
import type { ProxmoxVM } from '@/lib/proxmox';

interface ShutdownAllVMsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  nodeName: string;
  runningVms: ProxmoxVM[];
}

export function ShutdownAllVMsModal({
  isOpen,
  onClose,
  onConfirm,
  nodeName,
  runningVms,
}: ShutdownAllVMsModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const count = runningVms.length;

  const handleShutdownAll = async () => {
    setError(null);
    setLoading(true);
    try {
      await onConfirm();
      onClose();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Errore durante lo spegnimento delle macchine virtuali'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/85 backdrop-blur-md animate-fade-in overflow-y-auto">
      <div className="relative w-full max-w-lg rounded-2xl bg-slate-900 border border-amber-500/30 shadow-2xl p-5 sm:p-6 text-white max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
              <Square className="w-5 h-5 fill-amber-400/20" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-bold text-white tracking-tight">
                Spegni Tutte le Macchine Virtuali
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Arresto ACPI delle VM • <strong className="text-emerald-400">Il nodo {nodeName} rimane ACCESO</strong>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto py-4 space-y-4 text-xs text-slate-300">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          {/* Reassurance Callout Box */}
          <div className="p-3.5 rounded-xl bg-amber-950/20 border border-amber-500/30 text-amber-200 flex items-start gap-3">
            <Info className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
            <div className="space-y-1">
              <span className="font-semibold block text-white text-xs">
                Nessun arresto hardware del server
              </span>
              <p className="text-[11px] text-amber-200/90 leading-relaxed">
                Verrà inviato un segnale di spegnimento soft-off (ACPI) a tutte le{' '}
                <strong>{count}</strong> macchine virtuali con attesa rilascio risorse (HugePages e GPU fino a 60s, con arresto forzato di sicurezza se il guest non risponde) e pausa di assestamento driver PCI di 3s per ripulire i registri <code>vfio-pci</code>. Il server Proxmox rimarrà
                acceso, operativo e raggiungibile in rete.
              </p>
            </div>
          </div>

          {/* List of active VMs to be stopped */}
          <div>
            <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-400 block mb-2">
              Macchine Virtuali che verranno arrestate ({count}):
            </span>
            <div className="max-h-48 overflow-y-auto space-y-2 pr-1">
              {runningVms.map((vm) => (
                <div
                  key={vm.vmid}
                  className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between text-xs"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-800 text-orange-400 border border-slate-700">
                      #{vm.vmid}
                    </span>
                    <div>
                      <span className="font-semibold text-white block">{vm.name}</span>
                      <span className="text-[10px] text-slate-400 font-mono uppercase">{vm.type}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono">
                    <span className="flex items-center gap-1">
                      <Cpu className="w-3 h-3 text-orange-400" />
                      {vm.cpus || 1} vCPU
                    </span>
                    <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <p className="text-slate-400 text-[11px] leading-relaxed">
            💡 Una volta spente tutte le VM, comparirà automaticamente il pulsante{' '}
            <strong className="text-emerald-300">Avvia VM (Scegli Profilo)</strong> per permetterti di
            avviare una nuova combinazione di macchine virtuali desiderata (es. Windows Stable o Gaming).
          </p>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800 bg-slate-900">
          <button
            onClick={onClose}
            disabled={loading}
            className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition"
          >
            Annulla
          </button>
          <button
            onClick={handleShutdownAll}
            disabled={loading}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold shadow-lg shadow-amber-600/30 transition disabled:opacity-60 active:scale-95"
          >
            {loading ? (
              <span className="inline-block w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <>
                <Square className="w-3.5 h-3.5 fill-white" />
                <span>Conferma e Spegni {count} VM</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
