/**
 * Purpose: Unified Industrial Color System & Semantic Cell Palette for WareSwarm.
 * Shared across 2D Canvas, 3D Warehouse, Map Builder, Compare Lab, Layout Optimizer, and Home Demo.
 */
'use client';

import { useEffect, useState } from 'react';

export type ThemeMode = 'dark' | 'light';
export const THEME_CHANGE_EVENT = 'wareswarm-theme-change';
export const THEME_STORAGE_KEY = 'wareswarm_theme';

export interface CellThemeColors {
  floor: string;
  gridLine: string;
  shelf: string;
  shelfBorder: string;
  pickup: string;
  pickupBorder: string;
  dropoff: string;
  dropoffBorder: string;
  charging: string;
  chargingBorder: string;
  labelLight: string;
}

export const CELL_THEME: Record<'dark' | 'light', CellThemeColors> = {
  dark: {
    floor: '#0c0e12',
    gridLine: '#1b1f26',
    shelf: '#272d38',
    shelfBorder: '#374050',
    pickup: '#d97706',
    pickupBorder: '#f59e0b',
    dropoff: '#16a34a',
    dropoffBorder: '#22c55e',
    charging: '#2563eb',
    chargingBorder: '#3b82f6',
    labelLight: '#ffffff',
  },
  light: {
    floor: '#f8fafc',
    gridLine: '#e2e8f0',
    shelf: '#94a3b8',
    shelfBorder: '#64748b',
    pickup: '#f59e0b',
    pickupBorder: '#b45309',
    dropoff: '#16a34a',
    dropoffBorder: '#15803d',
    charging: '#2563eb',
    chargingBorder: '#1d4ed8',
    labelLight: '#ffffff',
  },
};

export function isLightThemeActive(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.classList.contains('light');
}

export function getActiveThemeMode(): ThemeMode {
  return isLightThemeActive() ? 'light' : 'dark';
}

export function applyThemeMode(mode: ThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('light', mode === 'light');
  document.documentElement.classList.toggle('dark', mode === 'dark');
  try {
    localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // ignore storage quota errors
  }
  window.dispatchEvent(new CustomEvent<ThemeMode>(THEME_CHANGE_EVENT, { detail: mode }));
}

export function useThemeMode(): ThemeMode {
  const [mode, setMode] = useState<ThemeMode>('dark');

  useEffect(() => {
    setMode(getActiveThemeMode());
    const onThemeChange = (e: Event) => {
      const detail = (e as CustomEvent<ThemeMode>).detail;
      setMode(detail === 'light' || detail === 'dark' ? detail : getActiveThemeMode());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY && (e.newValue === 'light' || e.newValue === 'dark')) {
        applyThemeMode(e.newValue);
      }
    };
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return mode;
}

export function getActiveCellTheme(): CellThemeColors {
  return isLightThemeActive() ? CELL_THEME.light : CELL_THEME.dark;
}

/**
 * Returns '#0f172a' or '#ffffff' depending on perceived luminance of hex background color.
 */
export function getContrastLabelColor(hex: string): string {
  const clean = hex.replace('#', '');
  if (clean.length < 6) return '#ffffff';
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return lum > 0.6 ? '#0f172a' : '#ffffff';
}
