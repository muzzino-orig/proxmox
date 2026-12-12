import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col items-center justify-center p-6 text-center">
      <div className="max-w-md space-y-4">
        <h1 className="text-6xl font-extrabold text-orange-500 font-mono">404</h1>
        <h2 className="text-xl font-bold tracking-tight">Pagina Non Trovata</h2>
        <p className="text-sm text-slate-400">
          La risorsa richiesta non è presente nel Proxmox VM Boot Manager.
        </p>
        <div className="pt-2">
          <Link
            href="/"
            className="inline-flex items-center px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-sm font-semibold transition"
          >
            Torna alla Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
