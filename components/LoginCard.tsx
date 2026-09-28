'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Lock,
  Mail,
  KeyRound,
  ArrowRight,
  AlertCircle,
  ShieldAlert,
  Clock,
  RotateCcw,
} from 'lucide-react';

interface LoginCardProps {
  onSuccess: (email: string) => void;
  isSimulated?: boolean;
}

interface LockoutInfo {
  locked: boolean;
  lockedUntil: number | null;
  remainingSeconds: number;
  remainingHours: string;
  remainingAttempts?: number;
  maxAttempts?: number;
  reason?: string | null;
}

function formatRemainingTime(seconds: number): string {
  if (seconds <= 0) return 'Scaduto (in fase di sblocco)';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0 || hours > 0) parts.push(`${minutes}m`);
  parts.push(`${secs}s`);
  return parts.join(' ');
}

export function LoginCard({ onSuccess, isSimulated }: LoginCardProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // 12-Hour / 6-attempt lockout state
  const [lockout, setLockout] = useState<LockoutInfo>({
    locked: false,
    lockedUntil: null,
    remainingSeconds: 0,
    remainingHours: '0',
    remainingAttempts: 6,
    maxAttempts: 6,
  });

  // Query server for current lockout status on mount
  useEffect(() => {
    let isMounted = true;

    const fetchStatus = async () => {
      try {
        const res = await fetch('/api/auth/login');
        if (res.ok) {
          const data = await res.json();
          if (isMounted) {
            setLockout({
              locked: Boolean(data.locked),
              lockedUntil: data.lockedUntil || null,
              remainingSeconds: data.remainingSeconds || 0,
              remainingHours: data.remainingHours || '0',
              remainingAttempts: data.remainingAttempts ?? 6,
              maxAttempts: data.maxAttempts || 6,
              reason: data.reason,
            });
          }
        }
      } catch {
        // Safe fallback
      }
    };

    fetchStatus();

    return () => {
      isMounted = false;
    };
  }, []);

  // Live countdown timer for active lockout
  useEffect(() => {
    if (!lockout.locked || lockout.remainingSeconds <= 0) return;

    const timer = setInterval(() => {
      setLockout((prev) => {
        if (prev.remainingSeconds <= 1) {
          // Time expired: unlock form
          return {
            ...prev,
            locked: false,
            remainingSeconds: 0,
            remainingAttempts: 6,
          };
        }
        return {
          ...prev,
          remainingSeconds: prev.remainingSeconds - 1,
        };
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [lockout.locked, lockout.remainingSeconds]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockout.locked) return;

    setErrorMessage(null);
    setLoading(true);

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });

      const data = await res.json();

      if (res.status === 429 || data.locked) {
        // 12-hour lockout triggered or in effect
        setLockout({
          locked: true,
          lockedUntil: data.lockedUntil || Date.now() + 12 * 60 * 60 * 1000,
          remainingSeconds: data.remainingSeconds || 12 * 3600,
          remainingHours: data.remainingHours || '12.0',
          remainingAttempts: 0,
          maxAttempts: 6,
          reason: data.error,
        });
        setErrorMessage(
          data.error ||
            'Accesso bloccato per motivi di sicurezza: 6 tentativi falliti in 5 minuti. Riprova tra 12 ore o riavvia il container.'
        );
        return;
      }

      if (!res.ok) {
        if (typeof data.remainingAttempts === 'number') {
          setLockout((prev) => ({
            ...prev,
            remainingAttempts: data.remainingAttempts,
          }));
        }
        throw new Error(data.error || 'Credenziali non valide');
      }

      onSuccess(data.user.email);
    } catch (err: any) {
      setErrorMessage(err.message || "Errore durante l'autenticazione");
    } finally {
      setLoading(false);
    }
  };

  const isFormDisabled = lockout.locked || loading;

  return (
    <div className="w-full max-w-md mx-auto">
      <div
        className={`rounded-2xl border transition-all duration-300 shadow-2xl p-6 sm:p-8 backdrop-blur-xl ${
          lockout.locked
            ? 'border-rose-600/50 bg-slate-950/95 shadow-rose-950/30'
            : 'border-slate-800 bg-slate-900/90'
        }`}
      >
        {/* Header Icon & Title */}
        <div className="text-center mb-6">
          <div
            className={`inline-flex items-center justify-center w-12 h-12 rounded-2xl mb-3 shadow-inner ${
              lockout.locked
                ? 'bg-rose-500/15 border border-rose-500/30 text-rose-400 animate-pulse'
                : 'bg-orange-500/10 border border-orange-500/20 text-orange-400'
            }`}
          >
            {lockout.locked ? <ShieldAlert className="w-6 h-6" /> : <Lock className="w-6 h-6" />}
          </div>
          <h3 className="text-xl font-bold text-white tracking-tight">Accesso Amministratore</h3>
          <p className="text-xs text-slate-400 mt-1">
            Autenticati per gestire l&apos;alimentazione del nodo ed ispezionare le VM attive
          </p>
        </div>

        {/* 12-Hour Security Lockout Alert Banner */}
        {lockout.locked && (
          <div className="mb-5 p-4 rounded-xl bg-gradient-to-b from-rose-950/80 to-slate-950/90 border border-rose-500/40 text-rose-200 text-xs space-y-2.5 animate-in fade-in slide-in-from-top-1">
            <div className="flex items-center gap-2 font-bold text-rose-300 text-sm">
              <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
              <span>Inserimento Credenziali Bloccato (12h)</span>
            </div>
            <p className="text-[12px] leading-relaxed text-slate-300">
              Rilevati <strong>6 tentativi di accesso falliti</strong> nell&apos;arco di 5 minuti.
              L&apos;inserimento di nome utente e password è sospeso per <strong>12 ore</strong>.
            </p>
            <div className="pt-2 border-t border-rose-900/50 flex flex-col gap-1.5 font-mono text-[11px]">
              <div className="flex items-center justify-between text-rose-300">
                <span className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-rose-400" />
                  Tempo rimanente:
                </span>
                <span className="font-bold text-white bg-rose-900/60 px-2 py-0.5 rounded border border-rose-700/50">
                  {formatRemainingTime(lockout.remainingSeconds)}
                </span>
              </div>
              <div className="text-[10px] text-slate-400">
                • Lo sblocco avverrà allo scadere del tempo oppure al riavvio del container.
              </div>
            </div>
          </div>
        )}

        {/* Standard Error Notice (if not in full lockout) */}
        {!lockout.locked && errorMessage && (
          <div className="mb-5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
            <div className="space-y-1">
              <span>{errorMessage}</span>
              {typeof lockout.remainingAttempts === 'number' && lockout.remainingAttempts < 6 && (
                <div className="text-[11px] font-mono text-amber-300">
                  ⚠️ Attenzione: {lockout.remainingAttempts} tentativi rimanenti prima del blocco di 12 ore.
                </div>
              )}
            </div>
          </div>
        )}

        {/* Credentials Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5 uppercase tracking-wider">
              Email Amministratore
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
                <Mail className="w-4 h-4" />
              </div>
              <input
                type="email"
                required
                disabled={isFormDisabled}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={lockout.locked ? 'Inserimento bloccato per sicurezza' : 'es. admin@lan.local'}
                className={`w-full pl-10 pr-4 py-2.5 rounded-xl border text-sm outline-none transition ${
                  lockout.locked
                    ? 'bg-slate-950/60 border-rose-900/40 text-slate-500 cursor-not-allowed placeholder-slate-600'
                    : 'bg-slate-950 border-slate-800 focus:border-orange-500 focus:ring-1 focus:ring-orange-500 text-white placeholder-slate-600'
                }`}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5 uppercase tracking-wider">
              Password
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
                <KeyRound className="w-4 h-4" />
              </div>
              <input
                type="password"
                required
                disabled={isFormDisabled}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={lockout.locked ? '••••••••••••' : '••••••••'}
                className={`w-full pl-10 pr-4 py-2.5 rounded-xl border text-sm outline-none transition ${
                  lockout.locked
                    ? 'bg-slate-950/60 border-rose-900/40 text-slate-500 cursor-not-allowed placeholder-slate-600'
                    : 'bg-slate-950 border-slate-800 focus:border-orange-500 focus:ring-1 focus:ring-orange-500 text-white placeholder-slate-600'
                }`}
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isFormDisabled}
            className={`w-full flex items-center justify-center gap-2 mt-2 py-3 px-4 rounded-xl text-sm font-semibold transition-all ${
              lockout.locked
                ? 'bg-rose-950/60 border border-rose-800/40 text-rose-300 cursor-not-allowed opacity-80'
                : 'bg-gradient-to-r from-orange-600 to-orange-500 hover:from-orange-500 hover:to-orange-400 text-white shadow-lg shadow-orange-600/25 hover:scale-[1.01] active:scale-[0.99] disabled:opacity-60'
            }`}
          >
            {loading ? (
              <span className="inline-block w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : lockout.locked ? (
              <>
                <ShieldAlert className="w-4 h-4 text-rose-400" />
                <span>Accesso Bloccato (12 Ore)</span>
              </>
            ) : (
              <>
                <span>Accedi al Pannello</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

        {/* Security Rule Information Footer */}
        <div className="mt-5 pt-3.5 border-t border-slate-800/70 text-[11px] text-slate-500 text-center flex items-center justify-center gap-1.5">
          <Lock className="w-3 h-3 text-slate-600" />
          <span>Protezione Brute-Force: Blocco di 12 ore dopo 6 tentativi errati in 5 min</span>
        </div>
      </div>
    </div>
  );
}
