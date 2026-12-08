/**
 * Purpose: Real-time WebSocket connection manager, backend health monitor, and auto-reconnecting subscriber.
 * Role in the project: Connects the browser UI to the backend /ws/sim stream and /api/health endpoint.
 * Key contents: getWsUrl, useSimWebSocket hook, backend health probing, exponential back-off reconnection loop.
 * Talks to: backend/app/api/ws.py, backend/app/main.py (/api/health), frontend/lib/api.ts.
 */

'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import type { SimState } from './types';
import { api, getApiUrl } from './api';
import { createOfflineDemoState } from './offlineDemo';

/**
 * Resolves the WebSocket endpoint URL using environment variables or window location.
 * Uses wss:// if current connection is HTTPS, otherwise ws://.
 */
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

export type WsStatus = 'connecting' | 'connected' | 'disconnected' | 'error';
export type HealthStatus = 'checking' | 'healthy' | 'waking' | 'unreachable';

/**
 * Custom React hook that maintains an active WebSocket connection to the simulation backend,
 * monitors /api/health, handles Render cold-start wakeups, and reconnects automatically.
 */
export function useSimWebSocket() {
  const [state, setState] = useState<SimState | null>(null);
  const [status, setStatus] = useState<WsStatus>('connecting');
  const [healthStatus, setHealthStatus] = useState<HealthStatus>('checking');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [elapsedWaitSec, setElapsedWaitSec] = useState(0);
  const [isOfflineDemo, setIsOfflineDemo] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryDelay = useRef(1000);
  const unmountedRef = useRef(false);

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

  // Track elapsed wait seconds while backend has not yet supplied live state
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

  // Initial HTTP bootstrap + health check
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
      // WebSocket or next retry will hydrate
    }
  }, [checkHealth]);

  // Establishes WebSocket connection and configures auto-reconnect listeners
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

    // Periodic lightweight health heartbeat every 20s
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
      // Ignore fetch errors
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

  return {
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
  };
}
