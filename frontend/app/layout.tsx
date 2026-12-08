/**
 * Purpose: Root HTML document layout and global shell for the WareSwarm frontend.
 * Role in the project: Wraps every page with HTML meta tags, global CSS styling, dark-theme classes,
 * persistent top navigation, test mode & trial banner, and global upgrade modal.
 * Talks to: frontend/app/globals.css, frontend/components/NavBar.tsx,
 * frontend/components/GlobalBanner.tsx, frontend/components/UpgradeModal.tsx.
 */

import type { Metadata } from 'next';
import './globals.css';
import NavBar from '../components/NavBar';

export const metadata: Metadata = {
  title: 'WareSwarm – Autonomous Warehouse Robotics & MAPF Platform',
  description: 'AI-powered swarm coordination, path planning, fleet optimization, and 2D/3D simulation for warehouse robots.',
};

/**
 * Top-level application layout wrapping all Next.js route children.
 */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var s=localStorage.getItem('wareswarm_theme');var m=(s==='light'||s==='dark')?s:(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');var r=document.documentElement;r.classList.toggle('light',m==='light');r.classList.toggle('dark',m==='dark');}catch(e){}})();`,
          }}
        />
      </head>
      <body className="min-h-screen bg-background text-white font-sans antialiased transition-colors duration-200">
        <NavBar />
        <div className="pt-16">
          <main>{children}</main>
        </div>
      </body>
    </html>
  );
}
