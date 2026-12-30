'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { SimState } from './types';
import { api, getApiUrl } from './api';
import { createOfflineDemoState } from './offlineDemo';

export type WsStatus = 'connecting' | 'connected' | 'disconnected' | 'error';
export type HealthStatus = 'checking' | 'healthy' | 'waking' | 'unreachable';

export interface PlannerOption {
  id: string;
  label: string;
  shortDesc: string;
  extended?: boolean;
}

export const CORE_PLANNERS: PlannerOption[] = [
  { id: 'astar', label: 'Standard A*', shortDesc: 'Heuristic-guided shortest path search (f = g + h)' },
  { id: 'dijkstra', label: 'Standard Dijkstra', shortDesc: 'Uninformed guaranteed optimal shortest-cost search' },
  { id: 'ai_astar', label: 'AI-Assisted A*', shortDesc: 'Risk- and congestion-aware adaptive A* (f = g_adaptive + h)' },
  { id: 'ai_dijkstra', label: 'AI-Assisted Dijkstra', shortDesc: 'Risk- and congestion-aware adaptive Dijkstra (no heuristic)' },
  { id: 'space_time_astar', label: 'Space-Time A*', shortDesc: 'Time-expanded 3D (row, col, t) reservation-aware planner' },
  { id: 'cbs', label: 'Conflict-Based Search (CBS)', shortDesc: 'Two-level multi-agent optimal conflict solver' },
];

export const EXTENDED_PLANNERS: PlannerOption[] = [
  { id: 'bfs', label: 'Breadth-First Search (BFS)', shortDesc: 'Layer-by-layer unweighted shortest hop search', extended: true },
  { id: 'weighted_astar', label: 'Weighted A*', shortDesc: 'Bounded suboptimal fast heuristic search (f = g + w·h)', extended: true },
  { id: 'dstar_lite', label: 'D* Lite', shortDesc: 'Incremental dynamic replanner for changing obstacles', extended: true },
];

export const CORE_ALLOCATORS = [
  { id: 'nearest', label: 'Nearest Available' },
  { id: 'priority', label: 'Priority-Based' },
  { id: 'cost_optimized', label: 'Multi-Objective Cost' },
  { id: 'battery_aware', label: 'Battery-Aware' },
  { id: 'congestion_aware', label: 'Congestion-Aware' },
  { id: 'fcfs', label: 'First Come First Served' },
  { id: 'round_robin', label: 'Round Robin' },
  { id: 'workload_balanced', label: 'Workload Balanced' },
];

export const EXTENDED_ALLOCATORS = [
  { id: 'hungarian', label: 'Hungarian Optimal', extended: true },
];

function getWsUrl(): string {
  if (typeof window !== 'undefined') {
    const customApi = localStorage.getItem('wareswarm_api_url');
    if (customApi) {
      const clean = customApi.trim().replace(/\/+$/, '');
      return clean.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:');
    }
  }
  if (process.env.NEXT_PUBLIC_WS_URL) {
    return process.env.NEXT_PUBLIC_WS_URL.trim().replace(/\/+$/, '');
  }
  if (process.env.NEXT_PUBLIC_API_URL) {
    const clean = process.env.NEXT_PUBLIC_API_URL.trim().replace(/\/+$/, '');
    return clean.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:');
  }
  if (typeof window !== 'undefined') {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const hostname = window.location.hostname || 'localhost';
    return `${protocol}//${hostname}:8000`;
  }
  return 'ws://localhost:8000';
}

const EXTENDED_STORAGE_KEY = 'wareswarm_extended_algos';

export interface SimContextValue {
  state: SimState | null;
  status: WsStatus;
  healthStatus: HealthStatus;
  latencyMs: number | null;
  reconnectAttempt: number;
  elapsedWaitSec: number;
  isOfflineDemo: boolean;
  setState: React.Dispatch<React.SetStateAction<SimState | null>>;
  refresh: () => Promise<void>;
  retryNow: () => void;
  loadOfflineDemo: () => void;

  // Shared UI selection & configuration across all routes
  selectedRobotId: number | null;
  setSelectedRobotId: (id: number | null) => void;
  extendedAlgorithms: boolean;
  setExtendedAlgorithms: (v: boolean) => void;
  toggleExtendedAlgorithms: () => void;
  plannerOptions: PlannerOption[];
  allocatorOptions: Array<{ id: string; label: string; extended?: boolean }>;

  // Cached timeline / log buffer preserved across route navigation
  timeline: Array<{
    tick: number;
    tasks_completed: number;
    throughput: number;
    collisions_prevented: number;
    total_distance: number;
    utilisation_moving: number;
  }>;
  runDemoScenario: (scenarioId?: string) => Promise<void>;
}

const SimContext = createContext<SimContextValue | null>(null);

export function SimProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<SimState | null>(null);
  const [status, setStatus] = useState<WsStatus>('connecting');
  const [healthStatus, setHealthStatus] = useState<HealthStatus>('checking');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [elapsedWaitSec, setElapsedWaitSec] = useState(0);
  const [isOfflineDemo, setIsOfflineDemo] = useState(false);

  const [selectedRobotId, setSelectedRobotId] = useState<number | null>(null);
  const [extendedAlgorithms, setExtendedAlgorithmsState] = useState<boolean>(false);
  const [timeline, setTimeline] = useState<SimContextValue['timeline']>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryDelay = useRef(1000);
  const unmountedRef = useRef(false);

  // Hydrate persisted hidden toggle setting
  useEffect(() => {
    try {
      const saved = localStorage.getItem(EXTENDED_STORAGE_KEY);
      if (saved === '1' || saved === 'true') {
        setExtendedAlgorithmsState(true);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const setExtendedAlgorithms = useCallback((v: boolean) => {
    setExtendedAlgorithmsState(v);
    try {
      localStorage.setItem(EXTENDED_STORAGE_KEY, v ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleExtendedAlgorithms = useCallback(() => {
    setExtendedAlgorithmsState((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(EXTENDED_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  // Append timeline points when simulation advances; reset on tick 0
  useEffect(() => {
    if (!state) return;
    if (state.tick === 0) {
      setTimeline([{
        tick: 0,
        tasks_completed: state.metrics?.tasks_completed ?? 0,
        throughput: state.metrics?.throughput ?? 0,
        collisions_prevented: state.metrics?.collisions_prevented ?? 0,
        total_distance: state.metrics?.total_distance ?? 0,
        utilisation_moving: state.metrics?.utilisation_moving ?? 0,
      }]);
      return;
    }
    setTimeline((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.tick === state.tick) return prev;
      const point = {
        tick: state.tick,
        tasks_completed: state.metrics?.tasks_completed ?? 0,
        throughput: state.metrics?.throughput ?? 0,
        collisions_prevented: state.metrics?.collisions_prevented ?? 0,
        total_distance: state.metrics?.total_distance ?? 0,
        utilisation_moving: state.metrics?.utilisation_moving ?? 0,
      };
      return prev.length >= 120 ? [...prev.slice(1), point] : [...prev, point];
    });
  }, [state]);

  const checkHealth = useCallback(async (): Promise<boolean> => {
    const baseUrl = getApiUrl();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const t0 = performance.now();
    try {
      const res = await fetch(`${baseUrl}/api/health`, {
        signal: controller.signal,
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const dt = Math.round(performance.now() - t0);
      if (!unmountedRef.current) {
        setLatencyMs(dt);
        setHealthStatus('healthy');
      }
      return true;
    } catch {
      if (!unmountedRef.current) {
        setLatencyMs(null);
        setHealthStatus((prev) => (prev === 'healthy' ? 'waking' : prev));
      }
      return false;
    } finally {
      clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    if (state !== null) {
      setElapsedWaitSec(0);
      return;
    }
    const id = setInterval(() => {
      setElapsedWaitSec((s) => {
        const next = s + 1;
        if (next >= 18) {
          setHealthStatus((h) => (h === 'healthy' ? h : 'unreachable'));
        } else if (next >= 3) {
          setHealthStatus((h) => (h === 'checking' ? 'waking' : h));
        }
        return next;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [state]);

  const bootstrapState = useCallback(async () => {
    const ok = await checkHealth();
    if (!ok) return;
    try {
      const data = (await api.getState()) as SimState;
      if (!unmountedRef.current && data) {
        setIsOfflineDemo(false);
        setState((prev) => prev ?? data);
      }
    } catch {
      // handled on WS stream
    }
  }, [checkHealth]);

  const connect = useCallback(() => {
    if (unmountedRef.current) return;
    if (
      wsRef.current?.readyState === WebSocket.OPEN ||
      wsRef.current?.readyState === WebSocket.CONNECTING
    ) {
      return;
    }
    setStatus('connecting');
    const wsUrl = getWsUrl();

    let ws: WebSocket;
    try {
      ws = new WebSocket(`${wsUrl}/ws/sim`);
    } catch {
      setStatus('error');
      return;
    }
    wsRef.current = ws;

    ws.onopen = () => {
      if (unmountedRef.current) return;
      setStatus('connected');
      setHealthStatus('healthy');
      setReconnectAttempt(0);
      setIsOfflineDemo(false);
      retryDelay.current = 1000;
      bootstrapState();
    };

    ws.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data as string);
        if (data.type === 'ping') return;
        setIsOfflineDemo(false);
        setState(data as SimState);
      } catch {
        // Ignore malformed packets
      }
    };

    ws.onerror = () => {
      if (!unmountedRef.current) setStatus('error');
    };

    ws.onclose = () => {
      if (unmountedRef.current) return;
      setStatus('disconnected');
      wsRef.current = null;
      setReconnectAttempt((a) => a + 1);
      retryRef.current = setTimeout(() => {
        retryDelay.current = Math.min(retryDelay.current * 1.5, 10_000);
        checkHealth();
        connect();
      }, retryDelay.current);
    };
  }, [bootstrapState, checkHealth]);

  useEffect(() => {
    unmountedRef.current = false;
    bootstrapState();
    connect();

    const healthInterval = setInterval(() => {
      checkHealth();
    }, 20_000);

    return () => {
      unmountedRef.current = true;
      clearInterval(healthInterval);
      if (retryRef.current) clearTimeout(retryRef.current);
      wsRef.current?.close();
    };
  }, [bootstrapState, connect, checkHealth]);

  const refresh = useCallback(async () => {
    try {
      const s = (await api.getState()) as SimState;
      setIsOfflineDemo(false);
      setState(s);
    } catch {
      // ignore fetch errors
    }
  }, []);

  const retryNow = useCallback(() => {
    if (retryRef.current) clearTimeout(retryRef.current);
    retryDelay.current = 1000;
    setHealthStatus('checking');
    setElapsedWaitSec(0);
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    bootstrapState();
    connect();
  }, [bootstrapState, connect]);

  const loadOfflineDemo = useCallback(() => {
    setIsOfflineDemo(true);
    setState(createOfflineDemoState(42));
  }, []);

  const runDemoScenario = useCallback(async (scenarioId = 'small_warehouse_demo') => {
    try {
      await api.loadScenario(scenarioId);
      await api.start();
      await refresh();
    } catch {
      // fallback if backend unreachable
      loadOfflineDemo();
    }
  }, [loadOfflineDemo, refresh]);

  const plannerOptions = useMemo(
    () => (extendedAlgorithms ? [...CORE_PLANNERS, ...EXTENDED_PLANNERS] : CORE_PLANNERS),
    [extendedAlgorithms]
  );

  const allocatorOptions = useMemo(
    () => (extendedAlgorithms ? [...CORE_ALLOCATORS, ...EXTENDED_ALLOCATORS] : CORE_ALLOCATORS),
    [extendedAlgorithms]
  );

  const value: SimContextValue = {
    state,
    status,
    healthStatus,
    latencyMs,
    reconnectAttempt,
    elapsedWaitSec,
    isOfflineDemo,
    setState,
    refresh,
    retryNow,
    loadOfflineDemo,
    selectedRobotId,
    setSelectedRobotId,
    extendedAlgorithms,
    setExtendedAlgorithms,
    toggleExtendedAlgorithms,
    plannerOptions,
    allocatorOptions,
    timeline,
    runDemoScenario,
  };

  return <SimContext.Provider value={value}>{children}</SimContext.Provider>;
}

export function useSimContext(): SimContextValue {
  const ctx = useContext(SimContext);
  if (!ctx) {
    throw new Error('useSimContext must be used inside <SimProvider>');
  }
  return ctx;
}
