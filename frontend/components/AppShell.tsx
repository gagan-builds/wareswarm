'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutGrid,
  Grid3X3,
  Bot,
  ListChecks,
  Route,
  Network,
  BarChart3,
  Database,
  GitCompare,
  FlaskConical,
  FolderKanban,
  ShieldAlert,
  Sliders,
  FileText,
  BookOpen,
  Info,
  Wrench,
  Activity,
  MessageSquare,
  ChevronDown,
  ChevronRight,
  Menu,
  X,
  Sun,
  Moon,
  Cpu,
  Wifi,
  WifiOff,
  LogIn,
  UserCheck,
  Settings2,
} from 'lucide-react';
import { useSimContext } from '../lib/SimContext';
import { applyThemeMode, useThemeMode } from '../lib/theme';

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  matches?: string[];
}

const MAIN_NAV: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutGrid, matches: ['/', '/dashboard'] },
  { href: '/simulator', label: 'Warehouse Simulation', icon: Grid3X3 },
  { href: '/robots', label: 'Robot Management', icon: Bot },
  { href: '/tasks', label: 'Task Management', icon: ListChecks },
  { href: '/path-planning', label: 'Path Planning', icon: Route },
  { href: '/swarm-coordination', label: 'Swarm Coordination', icon: Network },
  { href: '/performance', label: 'Performance Analysis', icon: BarChart3 },
  { href: '/database', label: 'Database / Records', icon: Database, matches: ['/database', '/history'] },
];

const RESEARCH_NAV: NavItem[] = [
  { href: '/compare', label: 'Algorithm Comparison', icon: GitCompare },
  { href: '/ml-lab', label: 'ML Research Lab', icon: FlaskConical },
  { href: '/datasets', label: 'Dataset Management', icon: FolderKanban },
  { href: '/stress-lab', label: 'Benchmark & Stress Lab', icon: ShieldAlert },
  { href: '/optimizer', label: 'Fleet & Layout Optimizer', icon: Sliders },
  { href: '/builder', label: 'Warehouse Map Builder', icon: Wrench },
  { href: '/operations', label: 'Orders & Battery Ops', icon: Activity },
  { href: '/reports', label: 'Research Reports', icon: FileText },
  { href: '/assistant', label: 'Warehouse Assistant', icon: MessageSquare },
];

const INFO_NAV: NavItem[] = [
  { href: '/docs', label: 'Algorithms Used', icon: BookOpen },
  { href: '/about', label: 'About Project', icon: Info },
];

const ROUTE_META: Array<{ match: (p: string) => boolean; title: string; subtitle: string }> = [
  { match: (p) => p === '/' || p === '/dashboard', title: 'Dashboard', subtitle: 'AI-Based Path Planning & Swarm Coordination for Warehouse Robots' },
  { match: (p) => p.startsWith('/simulator'), title: 'Warehouse Simulation', subtitle: 'Real-time 2D & 3D autonomous multi-robot control center' },
  { match: (p) => p.startsWith('/robots'), title: 'Robot Management', subtitle: 'Fleet telemetry, live status tracking, and unit lifecycle controls' },
  { match: (p) => p.startsWith('/tasks'), title: 'Task Management', subtitle: 'Pickup-to-delivery order dispatching, queueing, and priority scheduling' },
  { match: (p) => p.startsWith('/path-planning'), title: 'Path Planning', subtitle: 'Single-agent optimal search analysis and search-tree inspection' },
  { match: (p) => p.startsWith('/swarm-coordination'), title: 'Swarm Coordination', subtitle: 'Space-time cell reservations, conflict prevention, and deadlock recovery' },
  { match: (p) => p.startsWith('/performance'), title: 'Performance Analysis', subtitle: 'Multi-dimensional throughput, travel distance, and utilization telemetry' },
  { match: (p) => p.startsWith('/database') || p.startsWith('/history'), title: 'Database / Records', subtitle: 'Structured runtime tables, saved simulation snapshots, and exports' },
  { match: (p) => p.startsWith('/compare'), title: 'Algorithm Comparison', subtitle: 'Side-by-side single-agent, multi-agent MAPF, and scaling experiments' },
  { match: (p) => p.startsWith('/ml-lab'), title: 'ML Research Lab', subtitle: 'Empirical conflict prediction telemetry and model integration status' },
  { match: (p) => p.startsWith('/datasets'), title: 'Dataset Management', subtitle: 'Synthetic warehouse traces and standard MAPF benchmark integration' },
  { match: (p) => p.startsWith('/stress-lab'), title: 'Benchmark Testing & Stress Lab', subtitle: 'Disruption fault injection, resilience analysis, and stress scenarios' },
  { match: (p) => p.startsWith('/optimizer'), title: 'Fleet & Layout Optimizer', subtitle: 'Pareto fleet sizing and genetic warehouse topology optimization' },
  { match: (p) => p.startsWith('/builder'), title: 'Warehouse Map Builder', subtitle: 'Interactive CAD grid editor with connectivity and constraint validation' },
  { match: (p) => p.startsWith('/operations'), title: 'Fleet Operations', subtitle: 'Inventory SKUs, bulk order queues, battery health, and allocators' },
  { match: (p) => p.startsWith('/reports'), title: 'Research Reports', subtitle: 'Reproducible experimental tables and academic export artifacts' },
  { match: (p) => p.startsWith('/assistant'), title: 'Warehouse Assistant', subtitle: 'Simulation-grounded operational Q&A and bottleneck diagnostics' },
  { match: (p) => p.startsWith('/docs'), title: 'Algorithms Used', subtitle: 'Mathematical foundations, complexity, and WareSwarm data flow architecture' },
  { match: (p) => p.startsWith('/about'), title: 'About Project', subtitle: 'System overview, objectives, methodology, and engineering architecture' },
  { match: (p) => p.startsWith('/login'), title: 'Account Access', subtitle: 'Sign in to persist custom warehouse maps and experimental runs' },
  { match: (p) => p.startsWith('/settings') || p.startsWith('/billing') || p.startsWith('/admin') || p.startsWith('/pricing'), title: 'Workspace Settings', subtitle: 'Account configuration and saved workspace preferences' },
];

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/';
  const {
    state,
    status,
    isOfflineDemo,
    retryNow,
    loadOfflineDemo,
    extendedAlgorithms,
    toggleExtendedAlgorithms,
  } = useSimContext();

  const themeMode = useThemeMode();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [researchOpen, setResearchOpen] = useState(false);
  const [showHiddenPanel, setShowHiddenPanel] = useState(false);
  const [username, setUsername] = useState<string | null>(null);

  // Auto-open Research group if user visits a research route
  useEffect(() => {
    if (RESEARCH_NAV.some((item) => pathname.startsWith(item.href))) {
      setResearchOpen(true);
    }
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    try {
      const stored = localStorage.getItem('wareswarm_user');
      if (stored) {
        const parsed = JSON.parse(stored);
        setUsername(parsed?.full_name || parsed?.username || 'Admin');
      }
    } catch {
      // ignore storage parse failure
    }
  }, [pathname]);

  const pageMeta =
    ROUTE_META.find((r) => r.match(pathname)) || {
      title: 'WareSwarm',
      subtitle: 'AI-Based Path Planning & Swarm Coordination for Warehouse Robots',
    };

  const robots = state?.robots ?? [];
  const totalRobots = robots.length;
  const activeRobots = robots.filter((r) => r.state !== 'idle' && r.state !== 'done' && !r.failed).length;
  const tick = state?.tick ?? 0;

  // Overall coordination efficiency = moving ticks / (moving + wait ticks), 100% at tick 0
  const moveTicks = state?.metrics?.total_move_ticks ?? 0;
  const waitTicks = state?.metrics?.total_wait_ticks ?? 0;
  const efficiency =
    moveTicks + waitTicks > 0 ? Math.round((moveTicks / (moveTicks + waitTicks)) * 100) : 100;

  const simStatus = (() => {
    if (!state) return { label: 'Stopped', cls: 'bg-slate-100 text-slate-600 border-slate-200', dot: 'bg-slate-400' };
    if (state.running) return { label: 'Running', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' };
    if (state.paused) return { label: 'Paused', cls: 'bg-slate-100 text-slate-700 border-slate-200', dot: 'bg-slate-500' };
    const allDone =
      robots.length > 0 &&
      (state.tasks?.length ?? 0) > 0 &&
      (state.metrics?.tasks_pending ?? 0) === 0 &&
      (state.metrics?.tasks_in_flight ?? 0) === 0 &&
      robots.every((r) => r.state === 'idle' || r.state === 'done');
    if (allDone && tick > 0) {
      return { label: 'Completed', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200', dot: 'bg-indigo-500' };
    }
    return { label: tick > 0 ? 'Paused' : 'Paused', cls: 'bg-slate-100 text-slate-700 border-slate-200', dot: 'bg-slate-500' };
  })();

  const isNavActive = (item: NavItem) => {
    if (item.matches) return item.matches.includes(pathname);
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  };

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col bg-white dark:bg-[#11141C] border-r border-slate-200 dark:border-slate-800 select-none">
      {/* Top Brand */}
      <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200/80 dark:border-slate-800">
        <Link href="/dashboard" className="flex items-center gap-3 group">
          <div className="h-10 w-10 rounded-xl bg-[#4F46E5] flex items-center justify-center shadow-sm shrink-0">
            <Cpu className="w-5 h-5 text-white keep-white" />
          </div>
          <div className="leading-tight">
            <div className="text-[15px] font-bold tracking-tight text-slate-900 dark:text-slate-100">
              WareSwarm
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              AI Path Planning &amp; Coordination
            </div>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {/* MAIN */}
        <div>
          <div className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Main
          </div>
          <div className="space-y-0.5">
            {MAIN_NAV.map((item) => {
              const Icon = item.icon;
              const active = isNavActive(item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] transition-colors duration-150 ${
                    active
                      ? 'bg-[#EEF2FF] text-[#4F46E5] font-semibold dark:bg-indigo-950/60 dark:text-indigo-300'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-[#4F46E5] dark:text-indigo-300' : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>

        {/* COLLAPSIBLE RESEARCH */}
        <div>
          <button
            type="button"
            onClick={() => setResearchOpen((v) => !v)}
            className="w-full flex items-center justify-between px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 hover:text-slate-600"
          >
            <span>Research &amp; Tools</span>
            {researchOpen ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
          {researchOpen && (
            <div className="space-y-0.5 mt-1">
              {RESEARCH_NAV.map((item) => {
                const Icon = item.icon;
                const active = isNavActive(item);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-3 px-3 py-2 rounded-xl text-[13px] transition-colors duration-150 ${
                      active
                        ? 'bg-[#EEF2FF] text-[#4F46E5] font-semibold dark:bg-indigo-950/60 dark:text-indigo-300'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active ? 'text-[#4F46E5] dark:text-indigo-300' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {/* INFORMATION */}
        <div>
          <div className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Information
          </div>
          <div className="space-y-0.5">
            {INFO_NAV.map((item) => {
              const Icon = item.icon;
              const active = isNavActive(item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] transition-colors duration-150 ${
                    active
                      ? 'bg-[#EEF2FF] text-[#4F46E5] font-semibold dark:bg-indigo-950/60 dark:text-indigo-300'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-[#4F46E5] dark:text-indigo-300' : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      </nav>

      {/* Bottom Live Stats & Hidden Extended Algorithm Toggle */}
      <div className="border-t border-slate-200 dark:border-slate-800 px-5 py-3.5 text-[12px] bg-slate-50/70 dark:bg-slate-900/40">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-slate-500">
            <span>Live robots</span>
            <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">
              {activeRobots}/{totalRobots}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-500">
            <span>Efficiency</span>
            <span className="font-mono font-semibold text-[#059669]">{efficiency}%</span>
          </div>
          <div className="flex items-center justify-between text-slate-500">
            <span>Tick</span>
            <div className="flex items-center gap-2">
              <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">{tick}</span>
              <button
                type="button"
                onClick={() => setShowHiddenPanel((v) => !v)}
                title="Advanced algorithm suite toggle"
                className={`p-1 rounded-md transition-colors ${
                  extendedAlgorithms
                    ? 'text-[#4F46E5] bg-[#EEF2FF]'
                    : 'text-slate-400 hover:text-slate-600 hover:bg-slate-200/60'
                }`}
                aria-label="Toggle extended algorithm options"
              >
                <Settings2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Hidden Extended Algorithms Suite Drawer */}
        {showHiddenPanel && (
          <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-700 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  Extended Suite
                </div>
                <div className="text-[10px] text-slate-500">
                  BFS, Weighted A*, D* Lite, Hungarian
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={extendedAlgorithms}
                onClick={toggleExtendedAlgorithms}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                  extendedAlgorithms
                    ? 'bg-[#4F46E5] text-white keep-white border-[#4F46E5]'
                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {extendedAlgorithms ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B0E14] text-[#1E293B] dark:text-slate-100">
      {/* Desktop Fixed Sidebar (280px) */}
      <aside className="hidden lg:block fixed inset-y-0 left-0 w-[280px] z-30">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative w-[280px] max-w-[85vw] h-full z-10">
            {renderSidebarContent()}
          </div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="lg:pl-[280px] flex flex-col min-h-screen">
        {/* Sticky Top Header (~76px) */}
        <header className="sticky top-0 z-20 h-[76px] bg-white/95 dark:bg-[#11141C]/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-[20px] sm:text-[22px] font-semibold tracking-tight text-slate-900 dark:text-slate-100 truncate">
                {pageMeta.title}
              </h1>
              <p className="text-[12px] sm:text-[13px] text-slate-500 dark:text-slate-400 truncate">
                {pageMeta.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Connection / Demo indicator */}
            {isOfflineDemo ? (
              <button
                type="button"
                onClick={retryNow}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100"
                title="Running in local demonstration mode. Click to reconnect to backend."
              >
                <WifiOff className="w-3.5 h-3.5" />
                <span>Demo Mode</span>
              </button>
            ) : status === 'connected' ? (
              <span
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium bg-slate-50 text-slate-600 border border-slate-200"
                title="Connected to WareSwarm simulation engine"
              >
                <Wifi className="w-3.5 h-3.5 text-emerald-500" />
                <span>Live Engine</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={loadOfflineDemo}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600 border border-slate-200 hover:bg-slate-200"
                title="Backend waking or offline — click to load local demo snapshot"
              >
                <WifiOff className="w-3.5 h-3.5 text-amber-500" />
                <span>Connecting...</span>
              </button>
            )}

            {/* Theme toggle */}
            <button
              type="button"
              onClick={() => applyThemeMode(themeMode === 'light' ? 'dark' : 'light')}
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              title={`Switch to ${themeMode === 'light' ? 'dark' : 'light'} theme`}
              aria-label="Toggle color theme"
            >
              {themeMode === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>

            {/* User Auth Shortcut */}
            <Link
              href={username ? '/settings/api' : '/login'}
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              {username ? (
                <>
                  <UserCheck className="w-3.5 h-3.5 text-[#4F46E5]" />
                  <span>{username}</span>
                </>
              ) : (
                <>
                  <LogIn className="w-3.5 h-3.5 text-slate-500" />
                  <span>Sign In</span>
                </>
              )}
            </Link>

            {/* Right Simulation Status Badge matching reference screenshots */}
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border ${simStatus.cls}`}
            >
              <span className={`w-2 h-2 rounded-full ${simStatus.dot}`} />
              <span>{simStatus.label}</span>
            </span>
          </div>
        </header>

        {/* Centered Main Workspace Container (~1340px max-width) */}
        <main className="flex-1 w-full max-w-[1340px] mx-auto px-4 sm:px-6 py-6">
          {children}
        </main>
      </div>
    </div>
  );
}
