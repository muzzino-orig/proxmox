'use client';

import React, { useState } from 'react';
import { Radio, X, AlertCircle, CheckCircle2, Server, Wifi } from 'lucide-react';

interface WoLConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  macAddress: string;
  hostIp: string;
  broadcastIp: string;
}

export function WoLConfirmationModal({
  isOpen,
  onClose,
  onConfirm,
  macAddress,
  hostIp,
  broadcastIp,
}: WoLConfirmationModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSend = async () => {
    setError(null);
    setLoading(true);
    try {
      await onConfirm();
      onClose();
    } catch (err: any) {
      setError(err.message || 'Errore durante l\'invio del pacchetto Wake-on-LAN');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl p-6 sm:p-7 text-white">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-500/10 border border-orange-500/30 text-orange-400 flex items-center justify-center">
              <Radio className="w-5 h-5 animate-pulse" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-white">Accensione Server (Wake-on-LAN)</h3>
              <p className="text-xs text-slate-400">Invio del Magic Packet UDP alla scheda di rete fisica</p>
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
          <p className="leading-relaxed">
            Stai per trasmettere il <strong>Magic Packet Wake-on-LAN</strong> per risvegliare il server Proxmox VE. 
            Il pacchetto viene indirizzato alla subnet locale con multi-dispatch per garantire la consegna attraverso la rete Docker:
          </p>

          <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2 font-mono">
            <div className="flex justify-between items-center">
              <span className="text-slate-500">Indirizzo Fisico (MAC):</span>
              <span className="text-orange-400 font-bold">{macAddress}</span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-slate-500">Subnet Broadcast:</span>
              <span className="text-slate-200">{broadcastIp} (Porte UDP 9 e 7)</span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-slate-500">Target IP Host:</span>
              <span className="text-slate-200">{hostIp}</span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-slate-500">Docker Network Mode:</span>
              <span className="text-emerald-400">bridge (Subnet-directed broadcast)</span>
            </div>
          </div>

          <p className="text-slate-400 text-[11px]">
            * Una volta ricevuto il segnale, l&apos;hardware Proxmox impiegherà generalmente tra i 45 e i 90 secondi per completare il POST BIOS e avviare il kernel Linux con le API.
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
            onClick={handleSend}
            disabled={loading}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-orange-600 to-orange-500 hover:from-orange-500 hover:to-orange-400 text-white text-xs font-bold shadow-lg shadow-orange-600/30 transition disabled:opacity-60"
          >
            {loading ? (
              <span className="inline-block w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <>
                <Radio className="w-3.5 h-3.5" />
                <span>Trasmetti Magic Packet WoL</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
