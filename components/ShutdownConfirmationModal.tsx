'use client';

import React, { useState } from 'react';
import { Power, X, AlertTriangle, AlertCircle } from 'lucide-react';
import { getErrorMessage } from '@/lib/utils';

interface ShutdownConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  nodeName: string;
  hostIp: string;
}

export function ShutdownConfirmationModal({
  isOpen,
  onClose,
  onConfirm,
  nodeName,
  hostIp,
}: ShutdownConfirmationModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleShutdown = async () => {
    setError(null);
    setLoading(true);
    try {
      await onConfirm();
      onClose();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Errore durante l\'arresto del nodo'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-rose-500/30 shadow-2xl p-6 text-white">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center">
              <Power className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-white">Conferma Arresto Server</h3>
              <p className="text-xs text-slate-400">Spegnimento ordinato ACPI del nodo Proxmox</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        <div className="space-y-3 mb-6 text-xs text-slate-300">
          <div className="p-3.5 rounded-xl bg-rose-950/20 border border-rose-500/20 text-rose-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
            <span>
              Attenzione: il comando invierà una richiesta ACPI di arresto sicuro al nodo <strong>{nodeName}</strong> ({hostIp}).
              Tutte le macchine virtuali e i servizi attivi verranno terminati in modo controllato prima dello spegnimento dell&apos;hardware.
            </span>
          </div>

          <p className="text-slate-400">
            Per riaccendere il server successivamente, potrai utilizzare il pulsante <strong>Wake-on-LAN</strong> da questa stessa schermata.
          </p>
        </div>

        <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
          <button
            onClick={onClose}
            disabled={loading}
            className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition"
          >
            Annulla
          </button>
          <button
            onClick={handleShutdown}
            disabled={loading}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-lg shadow-rose-600/30 transition disabled:opacity-60"
          >
            {loading ? (
              <span className="inline-block w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <>
                <Power className="w-3.5 h-3.5" />
                <span>Conferma e Spegni Nodo</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
