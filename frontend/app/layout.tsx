/**
 * Purpose: Root HTML layout, typography loading (Inter + JetBrains Mono), pre-hydration theme sync,
 * and shared AppShell navigation container.
 */

import type { Metadata } from 'next';
import './globals.css';
import AppShell from '../components/AppShell';

export const metadata: Metadata = {
  title: 'WareSwarm — Warehouse Robotics Simulation & Optimization',
  description:
    'Multi-agent autonomous warehouse robotics simulation, space-time path planning, deadlock recovery, and fleet optimization platform.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap"
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var s=localStorage.getItem('wareswarm_theme');var m=(s==='light'||s==='dark')?s:(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');var r=document.documentElement;r.classList.toggle('light',m==='light');r.classList.toggle('dark',m==='dark');}catch(e){}})();`,
          }}
        />
      </head>
      <body className="min-h-screen bg-background text-ink font-sans antialiased">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
