'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import clsx from 'clsx';
import {
  Activity,
  BarChart3,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Cpu,
  FileText,
  FlaskConical,
  History,
  Home,
  LogOut,
  Menu,
  Moon,
  PencilRuler,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import { useAuth } from '../lib/useAuth';
import { THEME_CHANGE_EVENT, THEME_STORAGE_KEY, ThemeMode } from '../lib/theme';

interface NavItem {
  href: string;
  label: string;
  group: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_GROUPS: Array<{ title: string; items: Omit<NavItem, 'group'>[] }> = [
  {
    title: 'Workspace',
    items: [
      { href: '/', label: 'Overview', icon: Home },
      { href: '/simulator', label: 'Simulator', icon: Activity },
      { href: '/builder', label: 'Warehouse Designer', icon: PencilRuler },
      { href: '/operations', label: 'Operations', icon: ClipboardList },
    ],
  },
  {
    title: 'Research',
    items: [
      { href: '/compare', label: 'Algorithm Lab', icon: FlaskConical },
      { href: '/optimizer', label: 'Optimizers', icon: SlidersHorizontal },
      { href: '/stress-lab', label: 'Stress Lab', icon: ShieldAlert },
    ],
  },
  {
    title: 'Insights',
    items: [
      { href: '/dashboard', label: 'Analytics', icon: BarChart3 },
      { href: '/history', label: 'Run History', icon: History },
      { href: '/reports', label: 'Reports', icon: FileText },
    ],
  },
  {
    title: 'Resources',
    items: [
      { href: '/assistant', label: 'AI Assistant', icon: Terminal },
      { href: '/docs', label: 'Documentation', icon: BookOpen },
      { href: '/settings/api', label: 'Settings', icon: Settings },
    ],
  },
];

const ROUTE_META: Record<string, { group: string; label: string }> = Object.fromEntries(
  NAV_GROUPS.flatMap((g) => g.items.map((item) => [item.href, { group: g.title, label: item.label }]))
);

const PUBLIC_ROUTES = new Set(['/', '/login', '/signup']);

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/';
  const { user, isAuthenticated, logout } = useAuth();

  const [theme, setTheme] = useState<ThemeMode>('dark');
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
      const active: ThemeMode =
        savedTheme === 'light' || savedTheme === 'dark'
          ? savedTheme
          : document.documentElement.classList.contains('light')
            ? 'light'
            : 'dark';
      setTheme(active);
      document.documentElement.classList.toggle('light', active === 'light');
      document.documentElement.classList.toggle('dark', active === 'dark');

      if (localStorage.getItem('wareswarm_sidebar_collapsed') === '1') {
        setCollapsed(true);
      }
    } catch {
      // ignore storage errors
    }

    const onExtTheme = (e: Event) => {
      const next = (e as CustomEvent<ThemeMode>).detail;
      if (next === 'light' || next === 'dark') setTheme(next);
    };
    window.addEventListener(THEME_CHANGE_EVENT, onExtTheme);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onExtTheme);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
    setUserMenuOpen(false);
  }, [pathname]);

  const toggleTheme = () => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore
    }
    document.documentElement.classList.toggle('light', next === 'light');
    document.documentElement.classList.toggle('dark', next === 'dark');
    window.dispatchEvent(new CustomEvent<ThemeMode>(THEME_CHANGE_EVENT, { detail: next }));
  };

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('wareswarm_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Public minimal header shell for /, /login, /signup
  if (PUBLIC_ROUTES.has(pathname)) {
    return (
      <div className="min-h-screen flex flex-col bg-background text-ink">
        <header className="sticky top-0 z-40 h-14 border-b border-subtle bg-surface/95 backdrop-blur print:hidden">
          <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4">
            <div className="flex items-center gap-6">
              <Link href="/" className="flex items-center gap-2 text-ink font-semibold text-sm tracking-tight">
                <span className="w-6 h-6 rounded-sm bg-accent/15 border border-accent/40 flex items-center justify-center text-accent">
                  <Cpu className="w-3.5 h-3.5" />
                </span>
                <span>WareSwarm</span>
              </Link>

              <nav className="hidden md:flex items-center gap-5 text-[13px] text-muted" aria-label="Primary navigation">
                <Link href="/simulator" className="hover:text-ink transition-colors duration-150">
                  Simulator
                </Link>
                <Link href="/compare" className="hover:text-ink transition-colors duration-150">
                  Algorithm Lab
                </Link>
                <Link href="/builder" className="hover:text-ink transition-colors duration-150">
                  Designer
                </Link>
                <Link href="/docs" className="hover:text-ink transition-colors duration-150">
                  Documentation
                </Link>
              </nav>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                className="p-1.5 rounded border border-subtle bg-surface-2 hover:bg-gray-700 text-muted hover:text-ink transition-colors duration-150"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              {isAuthenticated && user ? (
                <Link
                  href="/simulator"
                  className="px-3 py-1.5 rounded bg-accent hover:opacity-90 text-white text-xs font-medium transition-opacity duration-150"
                >
                  Open Workspace
                </Link>
              ) : (
                <>
                  <Link
                    href="/login"
                    className="hidden sm:inline-flex px-3 py-1.5 rounded border border-subtle bg-surface-2 hover:bg-gray-700 text-ink text-xs font-medium transition-colors duration-150"
                  >
                    Sign in
                  </Link>
                  <Link
                    href="/simulator"
                    className="px-3 py-1.5 rounded bg-accent hover:opacity-90 text-white text-xs font-medium transition-opacity duration-150"
                  >
                    Launch Simulator
                  </Link>
                </>
              )}
            </div>
          </div>
        </header>
        <main className="flex-1">{children}</main>
      </div>
    );
  }

  const meta = ROUTE_META[pathname] ?? { group: 'Workspace', label: 'Console' };

  const SidebarNavContent = ({ isMobile = false }: { isMobile?: boolean }) => {
    const isCompact = !isMobile && collapsed;
    return (
      <div className="flex flex-col h-full">
        {/* Brand Header */}
        <div className={clsx('h-12 border-b border-subtle flex items-center shrink-0', isCompact ? 'justify-center px-2' : 'justify-between px-3')}>
          <Link href="/" className="flex items-center gap-2 text-ink font-semibold text-sm tracking-tight truncate">
            <span className="w-6 h-6 rounded-sm bg-accent/15 border border-accent/40 flex items-center justify-center text-accent shrink-0">
              <Cpu className="w-3.5 h-3.5" />
            </span>
            {!isCompact && <span>WareSwarm</span>}
          </Link>
          {isMobile ? (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="p-1 rounded text-muted hover:text-ink hover:bg-surface-2"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={toggleCollapsed}
              title={isCompact ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={isCompact ? 'Expand sidebar' : 'Collapse sidebar'}
              className="p-1 rounded text-muted hover:text-ink hover:bg-surface-2 transition-colors duration-150"
            >
              {isCompact ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>

        {/* Grouped Navigation Items */}
        <nav className="flex-1 overflow-y-auto py-3 px-2 space-y-4" aria-label="Application navigation">
          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1">
              {!isCompact && (
                <div className="px-2 pb-0.5 text-[11px] font-medium text-muted">
                  {group.title}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active =
                    pathname === item.href ||
                    (item.href === '/settings/api' && pathname.startsWith('/settings'));
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      title={isCompact ? item.label : undefined}
                      className={clsx(
                        'relative flex items-center gap-2.5 rounded text-[13px] font-medium transition-colors duration-150',
                        isCompact ? 'justify-center px-2 py-2' : 'px-2.5 py-1.5',
                        active
                          ? 'bg-accent/12 text-accent'
                          : 'text-muted hover:text-ink hover:bg-surface-2'
                      )}
                    >
                      {active && (
                        <span className="absolute left-0 top-1 bottom-1 w-0.5 rounded-r bg-accent" aria-hidden="true" />
                      )}
                      <Icon className="w-4 h-4 shrink-0" />
                      {!isCompact && <span className="truncate">{item.label}</span>}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Bottom Theme & Auth Utility */}
        <div className="border-t border-subtle p-2 shrink-0 space-y-1">
          <button
            type="button"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className={clsx(
              'w-full flex items-center gap-2.5 rounded text-xs font-medium text-muted hover:text-ink hover:bg-surface-2 transition-colors duration-150',
              isCompact ? 'justify-center px-2 py-2' : 'px-2.5 py-1.5'
            )}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4 shrink-0" /> : <Moon className="w-4 h-4 shrink-0" />}
            {!isCompact && <span>{theme === 'dark' ? 'Light theme' : 'Dark theme'}</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen flex bg-background text-ink overflow-x-hidden">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={clsx(
          'hidden lg:flex flex-col shrink-0 border-r border-subtle bg-surface transition-[width] duration-150 print:hidden sticky top-0 h-screen',
          collapsed ? 'w-14' : 'w-56'
        )}
      >
        <SidebarNavContent />
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-black/60" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-64 max-w-[80vw] h-full bg-surface border-r border-subtle z-10">
            <SidebarNavContent isMobile />
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {/* Compact Top Bar */}
        <header className="h-12 shrink-0 border-b border-subtle bg-surface px-3 sm:px-4 flex items-center justify-between gap-3 print:hidden">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation sidebar"
              className="lg:hidden p-1.5 rounded border border-subtle bg-surface-2 text-muted hover:text-ink"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-1.5 text-xs truncate">
              <span className="text-muted">{meta.group}</span>
              <span className="text-subtle">/</span>
              <span className="font-medium text-ink truncate">{meta.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="lg:hidden p-1.5 rounded border border-subtle bg-surface-2 text-muted hover:text-ink"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>

            {isAuthenticated && user ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setUserMenuOpen((o) => !o)}
                  className="flex items-center gap-2 px-2.5 py-1 rounded border border-subtle bg-surface-2 hover:bg-gray-700 text-xs text-ink transition-colors duration-150"
                >
                  <span className="w-4 h-4 rounded-sm bg-accent/20 text-accent font-mono text-[10px] font-semibold flex items-center justify-center uppercase">
                    {user.username.slice(0, 2)}
                  </span>
                  <span className="hidden sm:inline font-medium">{user.full_name || user.username}</span>
                </button>
                {userMenuOpen && (
                  <div
                    className="absolute right-0 top-9 w-48 bg-surface border border-subtle rounded py-1.5 shadow-lg z-50 text-xs"
                    onMouseLeave={() => setUserMenuOpen(false)}
                  >
                    <div className="px-3 py-1.5 border-b border-subtle">
                      <div className="font-medium text-ink truncate">{user.full_name || user.username}</div>
                      <div className="text-[11px] text-muted truncate">{user.email}</div>
                    </div>
                    <Link
                      href="/settings/api"
                      className="block px-3 py-1.5 text-muted hover:text-ink hover:bg-surface-2"
                    >
                      API Keys &amp; Settings
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        logout();
                      }}
                      className="w-full text-left px-3 py-1.5 text-danger hover:bg-surface-2 flex items-center gap-1.5"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sign out</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <Link
                href="/login"
                className="px-2.5 py-1 rounded border border-subtle bg-surface-2 hover:bg-gray-700 text-xs text-muted hover:text-ink transition-colors duration-150"
              >
                Sign in
              </Link>
            )}
          </div>
        </header>

        <main className="flex-1 min-w-0">{children}</main>
      </div>
    </div>
  );
}
