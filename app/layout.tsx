import type { Metadata, Viewport } from 'next';
import './globals.css';
import { SWRegister } from '@/components/SWRegister';

export const viewport: Viewport = {
  themeColor: '#e04e17',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export const metadata: Metadata = {
  title: 'Proxmox VM Boot Manager',
  description: 'Pannello di controllo remoto per Proxmox VE con Wake-on-LAN, monitoraggio stato nodo e visualizzazione VM in tempo reale.',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'ProxmoxVBM',
  },
  icons: {
    icon: '/icon.svg',
    apple: '/apple-touch-icon.png',
  },
  openGraph: {
    title: 'Proxmox VM Boot Manager',
    description: 'Pannello di controllo remoto per Proxmox VE con Wake-on-LAN, monitoraggio stato nodo e visualizzazione VM in tempo reale.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Proxmox VM Boot Manager',
    description: 'Pannello di controllo remoto per Proxmox VE con Wake-on-LAN, monitoraggio stato nodo e visualizzazione VM in tempo reale.',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="it" className="dark">
      <body
        className="bg-slate-950 text-slate-100 antialiased min-h-screen selection:bg-orange-500 selection:text-white"
        suppressHydrationWarning
      >
        <SWRegister />
        {children}
      </body>
    </html>
  );
}
