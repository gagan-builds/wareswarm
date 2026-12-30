import type { Metadata } from 'next';
import './globals.css';
import { SimProvider } from '../lib/SimContext';
import AppShell from '../components/AppShell';

export const metadata: Metadata = {
  title: 'WareSwarm – AI Path Planning & Swarm Coordination',
  description:
    'Autonomous warehouse robotics simulation, multi-agent path planning (A*, Dijkstra, Space-Time A*, CBS), and swarm coordination platform.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="light" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var s=localStorage.getItem('wareswarm_theme');var m=(s==='light'||s==='dark')?s:'light';var r=document.documentElement;r.classList.toggle('light',m==='light');r.classList.toggle('dark',m==='dark');}catch(e){}})();`,
          }}
        />
      </head>
      <body className="min-h-screen bg-[#F8FAFC] text-[#1E293B] font-sans antialiased transition-colors duration-150">
        <SimProvider>
          <AppShell>{children}</AppShell>
        </SimProvider>
      </body>
    </html>
  );
}
