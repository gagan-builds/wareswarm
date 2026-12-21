/**
 * Purpose: Top navigation header with grouped robotics platform routes, mobile drawer,
 * dark/light theme toggle, and optional user session menu.
 */
'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '../lib/useAuth';
import { THEME_CHANGE_EVENT, THEME_STORAGE_KEY, ThemeMode } from '../lib/theme';
import clsx from 'clsx';

const links = [
  { href: '/', label: 'Home' },
  { href: '/simulator', label: 'Simulator' },
  { href: '/builder', label: 'Designer' },
  { href: '/operations', label: 'Operations' },
  { href: '/compare', label: 'Algorithm Lab' },
  { href: '/optimizer', label: 'Optimizers' },
  { href: '/stress-lab', label: 'Stress Lab' },
  { href: '/dashboard', label: 'Analytics' },
  { href: '/assistant', label: 'AI Assistant' },
  { href: '/history', label: 'History' },
  { href: '/reports', label: 'Reports' },
  { href: '/docs', label: 'Docs' },
];

export default function NavBar() {
  const pathname = usePathname();
  const { user, isAuthenticated, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>('dark');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let saved: ThemeMode = 'dark';
    try {
      const raw = localStorage.getItem(THEME_STORAGE_KEY);
      if (raw === 'light' || raw === 'dark') {
        saved = raw;
      } else if (document.documentElement.classList.contains('light')) {
        saved = 'light';
      } else if (window.matchMedia?.('(prefers-color-scheme: light)').matches) {
        saved = 'light';
      }
    } catch {
      saved = document.documentElement.classList.contains('light') ? 'light' : 'dark';
    }
    setTheme(saved);
    document.documentElement.classList.toggle('light', saved === 'light');
    document.documentElement.classList.toggle('dark', saved === 'dark');

    const onExternalThemeChange = (e: Event) => {
      const next = (e as CustomEvent<ThemeMode>).detail;
      if (next === 'light' || next === 'dark') setTheme(next);
    };
    window.addEventListener(THEME_CHANGE_EVENT, onExternalThemeChange);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onExternalThemeChange);
  }, []);

  const setThemeMode = (next: ThemeMode) => {
    setTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
    document.documentElement.classList.toggle('light', next === 'light');
    document.documentElement.classList.toggle('dark', next === 'dark');
    window.dispatchEvent(new CustomEvent<ThemeMode>(THEME_CHANGE_EVENT, { detail: next }));
  };

  const toggleTheme = () => setThemeMode(theme === 'dark' ? 'light' : 'dark');

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 h-16 bg-surface border-b border-surface-2 flex items-center justify-between px-4 sm:px-5 print:hidden transform-gpu">
      {/* Left: Brand & Navigation links */}
      <div className="flex items-center gap-2 sm:gap-4 overflow-hidden">
        <button
          type="button"
          onClick={() => setMobileNavOpen((o) => !o)}
          aria-label="Toggle navigation menu"
          aria-expanded={mobileNavOpen}
          className="xl:hidden p-2 -ml-1 rounded-lg text-gray-300 hover:text-white hover:bg-surface-2 transition-colors shrink-0"
        >
          <span className="text-base leading-none">{mobileNavOpen ? '✕' : '☰'}</span>
        </button>

        <Link href="/" className="flex items-center gap-1.5 text-accent font-bold text-lg tracking-wide shrink-0 mr-1">
          <span>⬡</span>
          <span className="text-white font-extrabold">WareSwarm</span>
        </Link>

        <div className="hidden xl:flex items-center gap-3 overflow-x-auto">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className={clsx(
                'text-[11px] font-semibold tracking-wide transition-colors whitespace-nowrap px-1.5 py-1 rounded',
                pathname === l.href
                  ? 'text-accent bg-accent/10'
                  : 'text-gray-400 hover:text-white'
              )}
            >
              {l.label}
            </Link>
          ))}
        </div>
      </div>

      {/* Mobile / Tablet Navigation Drawer */}
      {mobileNavOpen && (
        <div className="xl:hidden fixed top-16 left-0 right-0 bg-surface border-b border-surface-2 shadow-xl px-4 py-3 z-50 space-y-3 max-h-[75vh] overflow-y-auto transform-gpu">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
            {links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                onClick={() => setMobileNavOpen(false)}
                className={clsx(
                  'px-3 py-2 rounded-xl text-xs font-semibold transition-colors',
                  pathname === l.href
                    ? 'bg-accent/15 text-accent border border-accent/30'
                    : 'text-gray-300 hover:bg-surface-2 hover:text-white'
                )}
              >
                {l.label}
              </Link>
            ))}
          </div>
          <div className="pt-2 border-t border-surface-2 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-gray-400">Appearance</span>
            <div className="inline-flex rounded-lg bg-surface-2 p-0.5 border border-gray-700 text-xs">
              <button
                type="button"
                onClick={() => setThemeMode('light')}
                className={clsx(
                  'px-2.5 py-1 rounded-md font-semibold transition-colors',
                  theme === 'light' ? 'bg-accent text-white shadow' : 'text-gray-300 hover:text-white'
                )}
              >
                ☀ Light
              </button>
              <button
                type="button"
                onClick={() => setThemeMode('dark')}
                className={clsx(
                  'px-2.5 py-1 rounded-md font-semibold transition-colors',
                  theme === 'dark' ? 'bg-accent text-white shadow' : 'text-gray-300 hover:text-white'
                )}
              >
                🌙 Dark
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Right: Theme Toggle & Optional User Session */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
          title={theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
          className="px-2.5 py-1.5 rounded-lg bg-surface-2 hover:bg-gray-700 border border-gray-700 text-xs font-semibold text-gray-200 transition-colors flex items-center gap-1.5 whitespace-nowrap"
        >
          <span>{theme === 'dark' ? '☀' : '🌙'}</span>
          <span className="hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
        </button>

        {isAuthenticated && user ? (
          <div className="relative flex items-center gap-2">
            <div
              onClick={() => setMenuOpen(!menuOpen)}
              className="flex items-center gap-2 bg-surface-2/80 px-2.5 py-1.5 rounded-full border border-gray-700/60 cursor-pointer hover:border-gray-600 transition-all"
            >
              <div className="w-5 h-5 rounded-full bg-gradient-to-tr from-accent to-emerald-400 flex items-center justify-center text-[10px] font-bold text-white uppercase">
                {(user.full_name || user.username).slice(0, 2)}
              </div>
              <span className="text-xs font-medium text-gray-200 hidden sm:inline">
                {user.full_name || user.username}
              </span>
              <span className="text-[10px] text-gray-400">▾</span>
            </div>

            {menuOpen && (
              <div
                className="absolute right-0 top-11 w-48 bg-surface border border-surface-2 rounded-2xl shadow-2xl py-2 z-50"
                onMouseLeave={() => setMenuOpen(false)}
              >
                <div className="px-4 py-2 border-b border-surface-2 text-xs">
                  <div className="font-bold text-white truncate">{user.full_name || user.username}</div>
                  <div className="text-[11px] text-gray-400 truncate">{user.email}</div>
                </div>
                <Link href="/settings/api" onClick={() => setMenuOpen(false)} className="block px-4 py-2 text-xs text-gray-300 hover:bg-surface-2 hover:text-white">
                  API Keys & Settings
                </Link>
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    logout();
                  }}
                  className="w-full text-left px-4 py-2 text-xs text-rose-400 hover:bg-surface-2 font-medium"
                >
                  Log Out
                </button>
              </div>
            )}
          </div>
        ) : (
          <Link
            href="/login"
            className="text-xs font-semibold text-gray-300 hover:text-white px-2.5 py-1.5 rounded-lg bg-surface-2 border border-gray-700 transition-colors whitespace-nowrap"
          >
            Sign In
          </Link>
        )}
      </div>
    </nav>
  );
}
