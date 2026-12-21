/**
 * Purpose: Main live warehouse simulation view and interactive orchestration console.
 * Role in the project: Connects the live WebSocket stream to the canvas renderer, control panel,
 * robot inspector, replay timeline, metrics HUD, and event feed.
 */

'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import { useSimWebSocket } from '../../lib/useSimWebSocket';
import { api } from '../../lib/api';
import WarehouseCanvas from '../../components/WarehouseCanvas';

const Warehouse3D = dynamic(() => import('../../components/Warehouse3D'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center text-xs text-gray-400 font-mono">
      Initializing 60 FPS 3D Warehouse...
    </div>
  ),
});
import ControlPanel from '../../components/ControlPanel';
import MetricsPanel from '../../components/MetricsPanel';
import EventFeed from '../../components/EventFeed';
import RobotInspector from '../../components/RobotInspector';
import clsx from 'clsx';
import type { ManualPickDraft, ScenarioMeta, SimState } from '../../lib/types';

const HEALTH_BADGE: Record<string, { dot: string; label: string; cls: string }> = {
  healthy: { dot: 'bg-emerald-500', label: 'Backend Healthy', cls: 'text-emerald-300 border-emerald-700/60 bg-emerald-950/40' },
  checking: { dot: 'bg-yellow-400 animate-pulse', label: 'Checking Backend', cls: 'text-yellow-300 border-yellow-700/60 bg-yellow-950/40' },
  waking: { dot: 'bg-amber-400 animate-pulse', label: 'Waking Server...', cls: 'text-amber-300 border-amber-700/60 bg-amber-950/40' },
  unreachable: { dot: 'bg-rose-500', label: 'Server Offline', cls: 'text-rose-300 border-rose-700/60 bg-rose-950/40' },
};

const MAX_REPLAY_FRAMES = 250;

const DEMO_PHASES: Array<{
  id: 'naive_collisions' | 'swarm_avoidance' | 'deadlock_recovery';
  title: string;
  durationSec: number;
  summary: string;
}> = [
  {
    id: 'naive_collisions',
    title: '1/3 · NAIVE Uncoordinated',
    durationSec: 20,
    summary: 'Independent A* without reservations — watch vertex & swap collisions occur in real time.',
  },
  {
    id: 'swarm_avoidance',
    title: '2/3 · SWARM Space-Time Avoidance',
    durationSec: 20,
    summary: 'Space-Time A* + reservation table reserves future (r, c, t) cells to prevent collisions.',
  },
  {
    id: 'deadlock_recovery',
    title: '3/3 · Deadlock Cycle Recovery',
    durationSec: 20,
    summary: 'Narrow-aisle cycle detector breaks wait-for graphs and pushes yielding robots out of deadlocks.',
  },
];

function validateSharedScenarioPayload(raw: any): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const numRobots = Number(raw.num_robots);
  if (!Number.isFinite(numRobots) || numRobots < 1 || numRobots > 30) return null;
  const planner = typeof raw.planner === 'string' ? raw.planner : 'astar';
  const coordination = raw.coordination === 'naive' ? 'naive' : 'swarm';
  const out: Record<string, unknown> = {
    num_robots: Math.round(numRobots),
    planner,
    coordination,
    allocation: typeof raw.allocation === 'string' ? raw.allocation : 'nearest',
    heuristic: typeof raw.heuristic === 'string' ? raw.heuristic : 'manhattan',
    connectivity: raw.connectivity === 8 ? 8 : 4,
    map_preset: typeof raw.map_preset === 'string' ? raw.map_preset : 'warehouse',
  };
  if (raw.seed !== null && raw.seed !== undefined && Number.isFinite(Number(raw.seed))) {
    out.seed = Math.round(Number(raw.seed));
  }
  if (Array.isArray(raw.cells) && raw.cells.length >= 5 && raw.cells.length <= 40) {
    const firstRow = raw.cells[0];
    if (Array.isArray(firstRow) && firstRow.length >= 5 && firstRow.length <= 60) {
      out.cells = raw.cells;
      out.grid_height = raw.cells.length;
      out.grid_width = firstRow.length;
      out.preserve_grid = true;
    }
  }
  if (typeof raw.battery_enabled === 'boolean') out.battery_enabled = raw.battery_enabled;
  if (Number.isFinite(Number(raw.energy_drain_move_wh))) out.energy_drain_move_wh = Number(raw.energy_drain_move_wh);
  if (Number.isFinite(Number(raw.energy_drain_wait_wh))) out.energy_drain_wait_wh = Number(raw.energy_drain_wait_wh);
  if (Number.isFinite(Number(raw.battery_safety_margin_pct))) out.battery_safety_margin_pct = Number(raw.battery_safety_margin_pct);
  if (Number.isFinite(Number(raw.charging_speed_pct))) out.charging_speed_pct = Number(raw.charging_speed_pct);
  return out;
}

export default function SimulatorPage() {
  const {
    state,
    status,
    healthStatus,
    latencyMs,
    reconnectAttempt,
    elapsedWaitSec,
    isOfflineDemo,
    refresh,
    retryNow,
    loadOfflineDemo,
    setState,
  } = useSimWebSocket();

  const [clickMode, setClickMode] = useState<string>('none');
  const [selectedRobotId, setSelectedRobotId] = useState<number | null>(null);
  const [manualDraft, setManualDraft] = useState<ManualPickDraft>({
    pickup: null,
    dest: null,
    step: 'pickup',
  });
  const [rightTab, setRightTab] = useState<'metrics' | 'inspector'>('metrics');
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');
  const [heatmapMode, setHeatmapMode] = useState<
    'none' | 'movement' | 'waiting' | 'deadlock' | 'energy' | 'charging' | 'congestion' | 'conflicts'
  >('none');
  const [heatmapOpacity, setHeatmapOpacity] = useState(0.6);
  const [hoverCellInfo, setHoverCellInfo] = useState<{
    row: number;
    col: number;
    heatValue: number;
    waitTicks: number;
    conflictCount: number;
  } | null>(null);
  const [showDebugger, setShowDebugger] = useState(false);
  const [showTrail, setShowTrail] = useState(true);

  // Shareable scenario feedback
  const [shareStatus, setShareStatus] = useState<string | null>(null);

  // 60-second Guided Demo state (real simulation phases)
  const [demoActive, setDemoActive] = useState(false);
  const [demoPaused, setDemoPaused] = useState(false);
  const [demoPhaseIndex, setDemoPhaseIndex] = useState(0);
  const [demoSecondsLeft, setDemoSecondsLeft] = useState(60);

  // 15-Scenario Library modal state
  const [showScenarios, setShowScenarios] = useState(false);
  const [scenarios, setScenarios] = useState<ScenarioMeta[]>([]);
  const [activeScenario, setActiveScenario] = useState<ScenarioMeta | null>(null);
  const [loadingScenarioId, setLoadingScenarioId] = useState<string | null>(null);

  // Canvas Zoom, Pan, Fullscreen
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panMode, setPanMode] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const canvasBoxRef = useRef<HTMLDivElement | null>(null);

  // Modals & Inline notices
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showDevSettings, setShowDevSettings] = useState(false);
  const [customApiInput, setCustomApiInput] = useState('');
  const [editWarning, setEditWarning] = useState<string | null>(null);

  // Replay timeline state
  const [replayFrames, setReplayFrames] = useState<SimState[]>([]);
  const [replayIndex, setReplayIndex] = useState<number | null>(null);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState(1);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setCustomApiInput(localStorage.getItem('wareswarm_api_url') || '');

      const params = new URLSearchParams(window.location.search);
      const inlineShare = params.get('share');
      const shortId = params.get('s');
      if (inlineShare) {
        try {
          const b64 = inlineShare.replace(/-/g, '+').replace(/_/g, '/');
          const jsonStr = decodeURIComponent(escape(atob(b64)));
          const parsed = validateSharedScenarioPayload(JSON.parse(jsonStr));
          if (!parsed) {
            setEditWarning('Invalid shared scenario data in URL.');
          } else {
            api.configure(parsed).then(() => {
              refresh();
              setShareStatus('Restored shared scenario from URL');
              setTimeout(() => setShareStatus(null), 4000);
            }).catch(() => {});
          }
        } catch {
          setEditWarning('Corrupted shared scenario link.');
        }
      } else if (shortId) {
        api.getSharedScenario(shortId).then((res) => {
          const parsed = validateSharedScenarioPayload(res?.scenario);
          if (!parsed) {
            setEditWarning('Invalid shared scenario payload on server.');
            return;
          }
          return api.configure(parsed).then(() => {
            refresh();
            setShareStatus(`Restored shared scenario #${shortId}`);
            setTimeout(() => setShareStatus(null), 4000);
          });
        }).catch(() => {
          setEditWarning(`Shared scenario #${shortId} was not found.`);
        });
      }
    }
    api.getScenarios()
      .then((res) => setScenarios(res.scenarios || []))
      .catch(() => {});
  }, []);

  const handleLoadScenario = async (scenarioId: string) => {
    setLoadingScenarioId(scenarioId);
    try {
      const res: any = await api.loadScenario(scenarioId);
      if (res?.scenario) setActiveScenario(res.scenario);
      await refresh();
      setShowScenarios(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load scenario';
      setEditWarning(msg);
      setTimeout(() => setEditWarning(null), 3500);
    } finally {
      setLoadingScenarioId(null);
    }
  };

  // Capture state snapshots for replay timeline
  useEffect(() => {
    if (!state || replayIndex !== null) return;
    setReplayFrames((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.tick === state.tick && last.robots.length === state.robots.length) {
        return prev;
      }
      const next = [...prev, state];
      return next.length > MAX_REPLAY_FRAMES ? next.slice(next.length - MAX_REPLAY_FRAMES) : next;
    });
  }, [state, replayIndex]);

  // Replay auto-advance when user clicks Play in replay mode
  useEffect(() => {
    if (!replayPlaying || replayIndex === null) return;
    const id = setInterval(() => {
      setReplayIndex((idx) => {
        if (idx === null) return null;
        if (idx >= replayFrames.length - 1) {
          setReplayPlaying(false);
          return idx;
        }
        return idx + 1;
      });
    }, Math.max(80, Math.round(300 / replaySpeed)));
    return () => clearInterval(id);
  }, [replayPlaying, replayIndex, replayFrames.length, replaySpeed]);

  const activeState = replayIndex !== null ? replayFrames[replayIndex] ?? state : state;

  // Default selected robot if not set
  useEffect(() => {
    if (activeState?.robots && activeState.robots.length > 0) {
      if (selectedRobotId === null || !activeState.robots.some((r) => r.id === selectedRobotId)) {
        setSelectedRobotId(activeState.robots[0].id);
      }
    }
  }, [activeState?.robots, selectedRobotId]);

  const toggleFullscreen = useCallback(() => {
    const el = canvasBoxRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen?.().then(() => setIsFullscreen(false)).catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const handleSelectRobotFromCanvas = useCallback((id: number | null) => {
    setSelectedRobotId(id);
    if (id !== null) setRightTab('inspector');
  }, []);

  const handleManualAssign = async (params: {
    robot_id: number;
    start_row?: number;
    start_col?: number;
    pickup_row?: number;
    pickup_col?: number;
    dest_row?: number;
    dest_col?: number;
    priority?: number;
  }) => {
    try {
      await api.assignRobotRoute(params);
      await refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to manually assign robot route';
      setEditWarning(msg);
      setTimeout(() => setEditWarning(null), 3500);
      console.error('Failed to manually assign robot route:', err);
    }
  };

  const handleSetPriority = async (robot_id: number, priority: number) => {
    try {
      await api.setRobotPriority(robot_id, priority);
      await refresh();
    } catch (err) {
      console.error('Failed to set robot priority:', err);
    }
  };

  const handleSetCustomApi = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = customApiInput.trim().replace(/\/+$/, '');
    if (clean) {
      localStorage.setItem('wareswarm_api_url', clean);
    } else {
      localStorage.removeItem('wareswarm_api_url');
    }
    setShowDevSettings(false);
    window.location.reload();
  };

  const handleStart = async () => {
    setReplayIndex(null);
    setReplayPlaying(false);
    try {
      await api.start();
      await refresh();
    } catch (err) {
      console.error('Failed to start simulation:', err);
    }
  };

  const handlePause = async () => {
    try {
      await api.pause();
      await refresh();
    } catch (err) {
      console.error('Failed to pause simulation:', err);
    }
  };

  const handleResume = async () => {
    setReplayIndex(null);
    setReplayPlaying(false);
    try {
      await api.resume();
      await refresh();
    } catch (err) {
      console.error('Failed to resume simulation:', err);
    }
  };

  const handleStep = async () => {
    setReplayIndex(null);
    try {
      const s = await api.step();
      if (s) setState(s as SimState);
    } catch (err) {
      console.error('Failed to step simulation:', err);
    }
  };

  const handleReset = async (newConfig?: Record<string, unknown>) => {
    setReplayIndex(null);
    setReplayPlaying(false);
    setReplayFrames([]);
    try {
      if (newConfig) {
        await api.configure(newConfig);
      } else {
        await api.reset();
      }
      await refresh();
    } catch (err) {
      console.error('Failed to reset simulation:', err);
    }
  };

  // Global Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(target?.tagName)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (!state?.running) handleStart();
        else if (state.paused) handleResume();
        else handlePause();
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        handleStep();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        handleReset();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts((s) => !s);
      } else if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        setZoom((z) => Math.min(3, Number((z + 0.2).toFixed(2))));
      } else if (e.key === '-') {
        e.preventDefault();
        setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))));
      } else if (e.key === 'Escape' && clickMode === 'assign_robot') {
        e.preventDefault();
        setManualDraft({ pickup: null, dest: null, step: 'pickup' });
      } else if (e.key === 'ArrowLeft' && (!state?.running || state?.paused) && replayFrames.length > 0) {
        e.preventDefault();
        setReplayPlaying(false);
        setReplayIndex((idx) => (idx === null ? Math.max(0, replayFrames.length - 2) : Math.max(0, idx - 1)));
      } else if (e.key === 'ArrowRight' && replayIndex !== null) {
        e.preventDefault();
        setReplayPlaying(false);
        setReplayIndex((idx) => {
          if (idx === null) return null;
          if (idx >= replayFrames.length - 1) return null;
          return idx + 1;
        });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [state?.running, state?.paused, replayFrames.length, replayIndex, toggleFullscreen, clickMode]);

  const startGuidedDemo = async () => {
    try {
      setDemoActive(true);
      setDemoPaused(false);
      setDemoPhaseIndex(0);
      setDemoSecondsLeft(60);
      setReplayIndex(null);
      await api.startDemoPhase(DEMO_PHASES[0].id, true);
      await refresh();
    } catch (err) {
      setDemoActive(false);
      setEditWarning(err instanceof Error ? err.message : 'Failed to start guided demo');
    }
  };

  const skipDemoPhase = async () => {
    const nextIdx = demoPhaseIndex + 1;
    if (nextIdx >= DEMO_PHASES.length) {
      setDemoActive(false);
      setDemoPaused(false);
      await api.pause().catch(() => {});
      await refresh();
      return;
    }
    setDemoPhaseIndex(nextIdx);
    setDemoSecondsLeft((DEMO_PHASES.length - nextIdx) * 20);
    setDemoPaused(false);
    await api.startDemoPhase(DEMO_PHASES[nextIdx].id, true).catch(() => {});
    await refresh();
  };

  const toggleDemoPause = async () => {
    if (!demoActive) return;
    if (demoPaused) {
      setDemoPaused(false);
      await api.resume().catch(() => {});
    } else {
      setDemoPaused(true);
      await api.pause().catch(() => {});
    }
    await refresh();
  };

  const exitGuidedDemo = async () => {
    setDemoActive(false);
    setDemoPaused(false);
    await api.pause().catch(() => {});
    await refresh();
  };

  useEffect(() => {
    if (!demoActive || demoPaused) return;
    const timer = setInterval(() => {
      setDemoSecondsLeft((prev) => {
        if (prev <= 1) {
          setDemoActive(false);
          api.pause().catch(() => {});
          return 0;
        }
        const next = prev - 1;
        const targetPhase = next > 40 ? 0 : next > 20 ? 1 : 2;
        if (targetPhase !== demoPhaseIndex) {
          setDemoPhaseIndex(targetPhase);
          api.startDemoPhase(DEMO_PHASES[targetPhase].id, true).catch(() => {});
        }
        return next;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [demoActive, demoPaused, demoPhaseIndex]);

  const handleShareScenario = async () => {
    if (!activeState) return;
    const cfg = activeState.config;
    const payload: Record<string, unknown> = {
      map_preset: cfg?.map_preset ?? 'warehouse',
      num_robots: cfg?.num_robots ?? activeState.robots.length,
      planner: cfg?.planner ?? 'astar',
      coordination: activeState.coordination ?? cfg?.coordination ?? 'swarm',
      allocation: cfg?.allocation ?? 'nearest',
      heuristic: cfg?.heuristic ?? 'manhattan',
      connectivity: cfg?.connectivity ?? 4,
      seed: cfg?.seed ?? 42,
      cells: activeState.grid?.cells,
      battery_enabled: cfg?.battery_enabled ?? true,
      energy_drain_move_wh: cfg?.energy_drain_move_wh ?? 0.45,
      energy_drain_wait_wh: cfg?.energy_drain_wait_wh ?? 0.05,
      battery_safety_margin_pct: cfg?.battery_safety_margin_pct ?? 12,
      charging_speed_pct: cfg?.charging_speed_pct ?? 8,
    };
    try {
      const jsonStr = JSON.stringify(payload);
      const b64 = btoa(unescape(encodeURIComponent(jsonStr)))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
      let shareUrl = '';
      if (b64.length <= 1600) {
        shareUrl = `${window.location.origin}/simulator?share=${b64}`;
      } else {
        const res = await api.shareScenario(payload);
        shareUrl = `${window.location.origin}/simulator?s=${res.short_id}`;
      }
      window.history.replaceState(null, '', shareUrl);
      await navigator.clipboard?.writeText(shareUrl).catch(() => {});
      setShareStatus('Share link copied & updated in address bar');
      setTimeout(() => setShareStatus(null), 4000);
    } catch (err) {
      setEditWarning(err instanceof Error ? err.message : 'Failed to create share link');
      setTimeout(() => setEditWarning(null), 3500);
    }
  };

  const handleDisableRobot = async (robotId: number, disabled: boolean) => {
    try {
      const res = await api.disableRobot(robotId, disabled);
      setShareStatus(
        disabled
          ? `R${robotId} disabled (static obstacle)${res.handoff_task_id ? ` · task #${res.handoff_task_id} reassigned` : ''}`
          : `R${robotId} re-enabled`
      );
      setTimeout(() => setShareStatus(null), 4000);
      await refresh();
    } catch (err) {
      setEditWarning(err instanceof Error ? err.message : 'Failed to toggle robot state');
      setTimeout(() => setEditWarning(null), 3500);
    }
  };

  const handleCellClick = useCallback(async (row: number, col: number) => {
    // Allow dynamic obstacle toggles even while simulation is running
    const editModes = new Set(['robot', 'task_pickup', 'dropoff', 'free']);
    if (editModes.has(clickMode) && state?.running && !state?.paused) {
      setEditWarning('Pause the simulation before editing this zone.');
      setTimeout(() => setEditWarning(null), 3000);
      return;
    }

    try {
      if (clickMode === 'obstacle') {
        const currVal = activeState?.grid?.cells?.[row]?.[col] ?? 0;
        const nextVal = currVal === 1 ? 0 : 1;
        if (state?.grid?.cells) {
          const newCells = state.grid.cells.map(r => [...r]);
          newCells[row][col] = nextVal;
          setState({ ...state, grid: { ...state.grid, cells: newCells } });
        }
        await api.toggleCell(row, col, nextVal);
        await refresh();
      } else if (clickMode === 'robot') {
        await api.addRobot(row, col);
        await refresh();
      } else if (clickMode === 'task_pickup') {
        if (state?.grid?.cells) {
          const newCells = state.grid.cells.map(r => [...r]);
          newCells[row][col] = newCells[row][col] === 2 ? 0 : 2;
          setState({ ...state, grid: { ...state.grid, cells: newCells } });
        }
        await api.toggleCell(row, col, 2);
        await refresh();
      } else if (clickMode === 'dropoff') {
        if (state?.grid?.cells) {
          const newCells = state.grid.cells.map(r => [...r]);
          newCells[row][col] = newCells[row][col] === 3 ? 0 : 3;
          setState({ ...state, grid: { ...state.grid, cells: newCells } });
        }
        await api.toggleCell(row, col, 3);
        await refresh();
      } else if (clickMode === 'free') {
        if (state?.grid?.cells) {
          const newCells = state.grid.cells.map(r => [...r]);
          newCells[row][col] = 0;
          setState({ ...state, grid: { ...state.grid, cells: newCells } });
        }
        await api.toggleCell(row, col, 0);
        await refresh();
      } else if (clickMode === 'assign_robot') {
        const targetRobotId = selectedRobotId ?? activeState?.robots?.[0]?.id ?? null;
        if (targetRobotId === null) {
          setEditWarning('Spawn at least one robot before assigning a route.');
          setTimeout(() => setEditWarning(null), 3000);
          return;
        }
        const cellVal = activeState?.grid?.cells?.[row]?.[col] ?? 0;
        if (cellVal === 1) {
          setEditWarning('Cannot pick a shelf/obstacle cell — click a Pickup (P) station or open floor.');
          setTimeout(() => setEditWarning(null), 3000);
          return;
        }
        if (manualDraft.step === 'pickup' || !manualDraft.pickup) {
          setManualDraft({
            pickup: [row, col],
            dest: null,
            step: 'dest',
          });
        } else {
          const [pr, pc] = manualDraft.pickup;
          await handleManualAssign({
            robot_id: targetRobotId,
            pickup_row: pr,
            pickup_col: pc,
            dest_row: row,
            dest_col: col,
          });
          setManualDraft({
            pickup: null,
            dest: null,
            step: 'pickup',
          });
        }
      }
    } catch (err) {
      console.error('Failed to update cell:', err);
      await refresh();
    }
  }, [clickMode, refresh, state, setState, selectedRobotId, activeState, manualDraft]);

  const m = activeState?.metrics;
  const healthMeta = isOfflineDemo
    ? { dot: 'bg-sky-400', label: 'Offline Demo Preview', cls: 'text-sky-300 border-sky-700/60 bg-sky-950/40' }
    : HEALTH_BADGE[healthStatus] ?? HEALTH_BADGE.checking;

  const progressPct = Math.min(95, Math.max(12, Math.round((elapsedWaitSec / 20) * 100)));

  return (
    <div className="min-h-[calc(100vh-4rem)] lg:h-[calc(100vh-4rem)] flex flex-col">
      {/* Status & Key Metrics Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-surface border-b border-surface-2 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Backend Health Indicator */}
          <div className={clsx('inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-medium', healthMeta.cls)}>
            <span className={clsx('h-2 w-2 rounded-full', healthMeta.dot)} />
            <span>{healthMeta.label}</span>
            {latencyMs !== null && healthStatus === 'healthy' && !isOfflineDemo && (
              <span className="text-[10px] opacity-75 font-mono">{latencyMs}ms</span>
            )}
            {status !== 'connected' && reconnectAttempt > 0 && !isOfflineDemo && (
              <span className="text-[10px] opacity-80 font-mono">· retry #{reconnectAttempt}</span>
            )}
          </div>

          <span>
            Tick: <b className="text-white font-mono">{activeState?.tick ?? 0}</b>
            {replayIndex !== null && (
              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-purple-950 text-purple-300 border border-purple-700 text-[10px] font-bold">
                REPLAY
              </span>
            )}
          </span>

          <span
            className={clsx(
              'font-semibold uppercase px-2 py-0.5 rounded text-[11px]',
              activeState?.coordination === 'swarm'
                ? 'bg-blue-900/40 text-blue-400 border border-blue-800'
                : 'bg-red-900/40 text-red-400 border border-red-800'
            )}
          >
            {activeState?.coordination ?? 'SWARM'}
          </span>

          <span className="font-medium text-gray-300">
            {activeState?.running ? (activeState.paused ? '⏸ Paused' : '▶ Running') : '⏹ Stopped'}
          </span>
        </div>

        {/* Highlighted Key Metrics Bar + Utility Triggers */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-3 bg-surface-2/80 px-3 py-1 rounded-lg border border-gray-700/60">
            <div className="flex items-center gap-1">
              <span className="text-gray-400">Tasks:</span>
              <span className="font-bold text-emerald-400 font-mono">{m?.tasks_completed ?? 0}</span>
            </div>
            <div className="flex items-center gap-1">
              <span className="text-gray-400">Collisions:</span>
              <span className={clsx('font-bold font-mono', (m?.collision_count ?? 0) > 0 ? 'text-rose-400' : 'text-emerald-400')}>
                {m?.collision_count ?? 0}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <span className="text-gray-400">Deadlocks:</span>
              <span className="font-bold text-amber-400 font-mono">
                {m?.deadlocks_detected ?? 0}
                {m && m.deadlocks_resolved > 0 && <span className="text-[10px] text-gray-400 ml-0.5">({m.deadlocks_resolved}✓)</span>}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <span className="text-gray-400">Dist:</span>
              <span className="font-bold text-blue-400 font-mono">{Math.round(m?.total_distance ?? 0)}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={startGuidedDemo}
            title="Run 60-second guided demo (Naive collisions → Swarm avoidance → Deadlock recovery)"
            className={clsx(
              'px-2.5 py-1 rounded-lg border font-semibold text-xs flex items-center gap-1 whitespace-nowrap',
              demoActive
                ? 'bg-emerald-700 border-emerald-400 text-white'
                : 'bg-surface-2 hover:bg-gray-700 border-gray-700 text-emerald-300'
            )}
          >
            <span>▶</span>
            <span>60-second demo</span>
          </button>

          <button
            type="button"
            onClick={handleShareScenario}
            title="Create shareable scenario link"
            className="px-2.5 py-1 rounded-lg bg-surface-2 hover:bg-gray-700 border border-gray-700 text-indigo-300 font-semibold text-xs flex items-center gap-1 whitespace-nowrap"
          >
            <span>🔗</span>
            <span>Share</span>
          </button>

          <button
            type="button"
            onClick={() => setShowScenarios(true)}
            title="Launch one of 15 built-in warehouse scenarios"
            className="px-2.5 py-1 rounded-lg bg-surface-2 hover:bg-gray-700 border border-gray-700 text-sky-300 font-semibold text-xs flex items-center gap-1 whitespace-nowrap"
          >
            <span>📚</span>
            <span>Scenarios (15)</span>
          </button>

          <button
            type="button"
            onClick={() => setShowShortcuts(true)}
            title="Keyboard shortcuts (?)"
            className="px-2 py-1 rounded-lg bg-surface-2 hover:bg-gray-700 border border-gray-700 text-gray-300 font-bold"
          >
            ?
          </button>

          <button
            type="button"
            onClick={() => setShowDevSettings(true)}
            title="Connection & Developer Settings"
            className="px-2 py-1 rounded-lg bg-surface-2 hover:bg-gray-700 border border-gray-700 text-gray-300"
          >
            ⚙
          </button>
        </div>
      </div>

      {/* Main layout (stacks vertically on mobile, 3 columns on desktop) */}
      <div className="flex-1 flex flex-col lg:flex-row lg:overflow-hidden gap-2 p-2">
        {/* Left: control panel */}
        <div className="w-full lg:w-64 shrink-0 lg:h-full">
          <ControlPanel
            running={state?.running ?? false}
            paused={state?.paused ?? false}
            onStart={handleStart}
            onPause={handlePause}
            onResume={handleResume}
            onStep={handleStep}
            onReset={handleReset}
            clickMode={clickMode}
            setClickMode={setClickMode}
            state={activeState}
            selectedRobotId={selectedRobotId}
            setSelectedRobotId={handleSelectRobotFromCanvas}
            onManualAssign={handleManualAssign}
            onSetPriority={handleSetPriority}
            manualDraft={manualDraft}
            setManualDraft={setManualDraft}
          />
        </div>

        {/* Centre: canvas + zoom/pan toolbar + replay timeline */}
        <div
          ref={canvasBoxRef}
          className="flex-1 min-h-[380px] lg:min-h-0 bg-surface rounded-xl overflow-hidden border border-surface-2 relative flex flex-col"
        >
          {/* Floating Canvas Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-surface-2/70 border-b border-gray-800 text-[11px] z-10">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* 2D / 3D Switch */}
              <div className="inline-flex rounded bg-surface border border-gray-700 p-0.5 mr-1">
                <button
                  type="button"
                  onClick={() => setViewMode('2d')}
                  className={clsx('px-2 py-0.5 rounded font-bold', viewMode === '2d' ? 'bg-accent text-white' : 'text-gray-400 hover:text-white')}
                >
                  2D
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('3d')}
                  className={clsx('px-2 py-0.5 rounded font-bold', viewMode === '3d' ? 'bg-indigo-600 text-white' : 'text-gray-400 hover:text-white')}
                >
                  3D
                </button>
              </div>

              {viewMode === '2d' && (
                <>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))))}
                    className="px-2 py-0.5 rounded bg-surface hover:bg-gray-700 border border-gray-700 text-gray-200 font-bold"
                    title="Zoom Out (-)"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setZoom(1);
                      setPan({ x: 0, y: 0 });
                    }}
                    className="px-2 py-0.5 rounded bg-surface hover:bg-gray-700 border border-gray-700 text-gray-300 font-mono"
                    title="Reset Zoom & Pan"
                  >
                    {Math.round(zoom * 100)}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(3, Number((z + 0.2).toFixed(2))))}
                    className="px-2 py-0.5 rounded bg-surface hover:bg-gray-700 border border-gray-700 text-gray-200 font-bold"
                    title="Zoom In (+)"
                  >
                    +
                  </button>
                  <button
                    type="button"
                    onClick={() => setPanMode((p) => !p)}
                    className={clsx(
                      'px-2 py-0.5 rounded border font-semibold transition-colors',
                      panMode
                        ? 'bg-accent text-white border-blue-400'
                        : 'bg-surface text-gray-300 border-gray-700 hover:bg-gray-700'
                    )}
                    title="Drag to pan canvas (or hold Shift + drag)"
                  >
                    ✋ Pan
                  </button>

                  {/* Congestion Heatmap Controls */}
                  <select
                    value={heatmapMode}
                    onChange={(e) => setHeatmapMode(e.target.value as any)}
                    className="ml-1 bg-surface text-gray-200 rounded px-2 py-0.5 border border-gray-700 text-[11px]"
                    title="Congestion Heatmap Overlay"
                  >
                    <option value="none">Heatmap: Off</option>
                    <option value="congestion">Heat: Congestion (Waits+Conflicts)</option>
                    <option value="waiting">Heat: Waiting Only</option>
                    <option value="conflicts">Heat: Prevented Conflicts</option>
                    <option value="movement">Heat: Movement</option>
                    <option value="deadlock">Heat: Deadlocks</option>
                    <option value="energy">Heat: Energy</option>
                    <option value="charging">Heat: Charging</option>
                  </select>
                  {heatmapMode !== 'none' && (
                    <input
                      type="range"
                      min={0.2}
                      max={0.9}
                      step={0.1}
                      value={heatmapOpacity}
                      onChange={(e) => setHeatmapOpacity(Number(e.target.value))}
                      className="w-16 accent-amber-500 cursor-pointer"
                      title="Heatmap Opacity"
                    />
                  )}

                  <button
                    type="button"
                    onClick={() => setShowTrail((t) => !t)}
                    className={clsx(
                      'px-2 py-0.5 rounded border font-semibold transition-colors',
                      showTrail
                        ? 'bg-emerald-600/90 text-white border-emerald-400'
                        : 'bg-surface text-gray-300 border-gray-700 hover:bg-gray-700'
                    )}
                    title="Toggle completed robot path trail overlay"
                  >
                    👣 Trails
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowDebugger((d) => !d)}
                    className={clsx(
                      'px-2 py-0.5 rounded border font-semibold transition-colors',
                      showDebugger
                        ? 'bg-purple-600 text-white border-purple-400'
                        : 'bg-surface text-gray-300 border-gray-700 hover:bg-gray-700'
                    )}
                    title="Visualize Space-Time reservations & wait-for conflict edges"
                  >
                    🔬 Debugger
                  </button>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              {shareStatus && (
                <span className="text-emerald-300 font-semibold">{shareStatus}</span>
              )}
              {editWarning && (
                <span className="text-amber-400 font-semibold animate-pulse">{editWarning}</span>
              )}
              <button
                type="button"
                onClick={toggleFullscreen}
                className="px-2 py-0.5 rounded bg-surface hover:bg-gray-700 border border-gray-700 text-gray-200 font-semibold"
                title="Toggle Fullscreen (F)"
              >
                {isFullscreen ? '⤢ Exit Fullscreen' : '⛶ Fullscreen'}
              </button>
            </div>
          </div>

          {/* Canvas Area */}
          <div className="flex-1 relative overflow-hidden">
            {!activeState && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center z-20 bg-surface/95 backdrop-blur">
                <div className="w-12 h-12 rounded-2xl bg-blue-950/70 border border-blue-700/60 flex items-center justify-center text-2xl mb-3">
                  {healthStatus === 'unreachable' ? '🛰️' : '⚡'}
                </div>
                <h3 className="text-lg font-bold text-white mb-1.5">
                  {healthStatus === 'unreachable'
                    ? 'Simulation Server Currently Unavailable'
                    : 'Waking Up Simulation Engine...'}
                </h3>
                <p className="text-xs text-gray-400 max-w-md mb-4 leading-relaxed">
                  {healthStatus === 'unreachable'
                    ? 'Auto-reconnection is running in the background. You can retry immediately or launch the interactive offline demo preview.'
                    : `Connecting automatically to the WareSwarm simulation backend${elapsedWaitSec > 3 ? ` (cold start: ${elapsedWaitSec}s)` : ''}...`}
                </p>

                {/* Startup Progress Bar */}
                <div className="w-full max-w-xs h-2 bg-surface-2 rounded-full overflow-hidden border border-gray-700 mb-4">
                  <div
                    className={clsx(
                      'h-full transition-all duration-500 rounded-full',
                      healthStatus === 'unreachable' ? 'bg-rose-500' : 'bg-gradient-to-r from-blue-500 to-emerald-400'
                    )}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={retryNow}
                    className="px-4 py-2 bg-accent hover:bg-blue-500 text-white text-xs font-bold rounded-lg transition-colors"
                  >
                    ↻ Retry Connection
                  </button>
                  <button
                    type="button"
                    onClick={loadOfflineDemo}
                    className="px-4 py-2 bg-surface-2 hover:bg-gray-700 border border-gray-600 text-gray-200 text-xs font-semibold rounded-lg transition-colors"
                  >
                    ▶ Load Offline Demo Preview
                  </button>
                </div>
              </div>
            )}

            {demoActive && (
              <div className="px-3 py-2 bg-emerald-950/85 border-b border-emerald-500/50 flex flex-wrap items-center justify-between gap-2 text-xs z-10">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold text-[10px] font-mono">
                      {DEMO_PHASES[demoPhaseIndex]?.title} · {demoSecondsLeft}s left
                    </span>
                    <span className="text-[11px] font-mono text-emerald-200">
                      Live: Collisions {m?.collision_count ?? 0} · Prevented {m?.collisions_prevented ?? 0} · Deadlocks Resolved {m?.deadlocks_resolved ?? 0}
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-200">{DEMO_PHASES[demoPhaseIndex]?.summary}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={toggleDemoPause}
                    className="px-2.5 py-1 rounded bg-surface border border-gray-600 hover:bg-gray-700 text-white font-semibold text-[11px]"
                  >
                    {demoPaused ? '▶ Resume' : '⏸ Pause'}
                  </button>
                  <button
                    type="button"
                    onClick={skipDemoPhase}
                    className="px-2.5 py-1 rounded bg-sky-700 hover:bg-sky-600 text-white font-semibold text-[11px]"
                  >
                    ⏭ Skip
                  </button>
                  <button
                    type="button"
                    onClick={exitGuidedDemo}
                    className="px-2.5 py-1 rounded bg-rose-900/80 hover:bg-rose-800 border border-rose-500/40 text-rose-200 font-semibold text-[11px]"
                  >
                    ✕ Exit
                  </button>
                </div>
              </div>
            )}

            {heatmapMode !== 'none' && (
              <div className="px-3 py-1.5 bg-surface-2/90 border-b border-gray-800 flex flex-wrap items-center justify-between gap-2 text-[10px] z-10">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-bold text-gray-300 uppercase tracking-wider">Legend:</span>
                  <span className="flex items-center gap-1 text-gray-300"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />Low</span>
                  <span className="flex items-center gap-1 text-gray-300"><span className="w-2.5 h-2.5 rounded-sm bg-yellow-500" />Med</span>
                  <span className="flex items-center gap-1 text-gray-300"><span className="w-2.5 h-2.5 rounded-sm bg-orange-500" />High</span>
                  <span className="flex items-center gap-1 text-gray-300"><span className="w-2.5 h-2.5 rounded-sm bg-rose-500" />Hotspot</span>
                  {hoverCellInfo && (
                    <span className="px-2 py-0.5 rounded bg-surface border border-gray-700 font-mono text-sky-300">
                      Cell ({hoverCellInfo.row},{hoverCellInfo.col}): Value {hoverCellInfo.heatValue.toFixed(1)} · Waits {hoverCellInfo.waitTicks} · Conflicts {hoverCellInfo.conflictCount}
                    </span>
                  )}
                </div>
                {activeState?.bottleneck_insights && activeState.bottleneck_insights.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 font-mono">
                    <span className="text-amber-300 font-sans font-bold">Top 5 Bottlenecks:</span>
                    {activeState.bottleneck_insights.slice(0, 5).map((b, idx) => (
                      <span
                        key={`${b.row}-${b.col}-${idx}`}
                        className="px-1.5 py-0.5 rounded bg-surface border border-amber-600/40 text-amber-200"
                      >
                        #{idx + 1} ({b.row},{b.col}): {b.wait_ticks}w/{b.conflicts_prevented ?? 0}c
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeScenario && (
              <div className="px-3 py-1 bg-surface-2/90 border-b border-gray-700/70 flex flex-wrap items-center justify-between gap-2 text-[11px] z-10">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-1.5 py-0.5 rounded bg-sky-950 border border-sky-500/40 text-sky-300 font-bold text-[10px]">
                    {activeScenario.title}
                  </span>
                  <span className="text-gray-300">{activeScenario.learning_objective}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveScenario(null)}
                  className="text-gray-400 hover:text-white text-[10px] font-semibold"
                >
                  Dismiss
                </button>
              </div>
            )}

            {viewMode === '2d' && showDebugger && activeState?.debug_overlay && (
              <div className="px-3 py-1 bg-purple-950/60 border-b border-purple-500/40 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono z-10">
                <div className="flex flex-wrap items-center gap-3 text-gray-200">
                  <span className="text-purple-300 font-bold">🔬 ALGORITHM DEBUGGER</span>
                  <span>
                    Space-Time Reservations (t..t+3):{' '}
                    <strong className="text-cyan-300">{activeState.debug_overlay.reservations.length}</strong>
                  </span>
                  <span>
                    Wait-For Edges:{' '}
                    <strong className={activeState.debug_overlay.wait_edges.length > 0 ? 'text-rose-400' : 'text-emerald-400'}>
                      {activeState.debug_overlay.wait_edges.length}
                    </strong>
                  </span>
                  <span>
                    Tick Expanded Nodes: <strong className="text-amber-300">{activeState.debug_overlay.expanded_nodes}</strong>
                  </span>
                </div>
                {activeState.bottleneck_insights && activeState.bottleneck_insights.length > 0 && (
                  <span className="text-amber-300">
                    Hotspot: ({activeState.bottleneck_insights[0].row},{activeState.bottleneck_insights[0].col}) [{activeState.bottleneck_insights[0].wait_ticks}t wait]
                  </span>
                )}
              </div>
            )}

            {viewMode === '2d' && clickMode === 'assign_robot' && !isOfflineDemo && (
              <div className="px-3 py-1.5 bg-indigo-950/85 border-b border-indigo-500/40 flex flex-wrap items-center justify-between gap-2 text-[11px] z-10">
                <div className="flex items-center gap-2">
                  <span className={clsx(
                    'px-1.5 py-0.5 rounded font-bold text-[10px]',
                    manualDraft.step === 'pickup' ? 'bg-amber-500 text-white' : 'bg-emerald-600 text-white'
                  )}>
                    {manualDraft.step === 'pickup' ? 'STEP 1/2' : 'STEP 2/2'}
                  </span>
                  <span className="text-gray-200 font-medium">
                    {manualDraft.step === 'pickup'
                      ? `Assigning R${selectedRobotId ?? activeState?.robots?.[0]?.id ?? 0}: Click a Picking Station (P) or cell on the warehouse grid to pick up object`
                      : `Pickup set at (${manualDraft.pickup?.[0]}, ${manualDraft.pickup?.[1]}) for R${selectedRobotId ?? activeState?.robots?.[0]?.id ?? 0} — Now click Destination (D) cell on the grid`}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {manualDraft.pickup && (
                    <button
                      type="button"
                      onClick={() => setManualDraft({ pickup: null, dest: null, step: 'pickup' })}
                      className="px-2 py-0.5 rounded bg-surface border border-gray-700 hover:bg-gray-700 text-gray-200 font-semibold"
                    >
                      ↺ Reset Pick
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setManualDraft({ pickup: null, dest: null, step: 'pickup' });
                      setClickMode('none');
                    }}
                    className="px-2 py-0.5 rounded bg-surface border border-gray-700 hover:bg-gray-700 text-gray-200 font-semibold"
                  >
                    Done
                  </button>
                </div>
              </div>
            )}

            {viewMode === '3d' ? (
              <Warehouse3D
                state={activeState}
                selectedRobotId={selectedRobotId}
                onSelectRobot={(id) => handleSelectRobotFromCanvas(id)}
                isFullscreen={isFullscreen}
                onToggleFullscreen={toggleFullscreen}
              />
            ) : (
              <WarehouseCanvas
                state={activeState}
                onCellClick={handleCellClick}
                clickMode={clickMode}
                selectedRobotId={selectedRobotId}
                onSelectRobot={handleSelectRobotFromCanvas}
                manualDraft={manualDraft}
                zoom={zoom}
                pan={pan}
                onZoomChange={setZoom}
                onPanChange={setPan}
                panMode={panMode}
                heatmapMode={heatmapMode}
                heatmapOpacity={heatmapOpacity}
                showDebugger={showDebugger}
                showTrail={showTrail}
                onHoverCell={setHoverCellInfo}
              />
            )}
          </div>

          {/* Replay Timeline Bar (when snapshots are recorded & simulation is paused/stopped) */}
          {replayFrames.length > 1 && (!state?.running || state?.paused) && (
            <div className="px-3 py-1.5 bg-surface-2/80 border-t border-gray-800 flex flex-wrap items-center gap-2 text-[11px]">
              <span className="font-bold text-gray-300 uppercase tracking-wider text-[10px]">
                Replay
              </span>
              <button
                type="button"
                onClick={() => {
                  setReplayPlaying(false);
                  setReplayIndex((idx) =>
                    idx === null ? Math.max(0, replayFrames.length - 2) : Math.max(0, idx - 1)
                  );
                }}
                className="px-2 py-0.5 rounded bg-surface border border-gray-700 hover:bg-gray-700 text-gray-200"
                title="Previous Recorded Tick (←)"
              >
                ⏮
              </button>
              <button
                type="button"
                onClick={() => {
                  if (replayIndex === null) setReplayIndex(0);
                  setReplayPlaying((p) => !p);
                }}
                className="px-2 py-0.5 rounded bg-surface border border-gray-700 hover:bg-gray-700 text-gray-200 font-semibold"
              >
                {replayPlaying ? '⏸' : '▶'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setReplayPlaying(false);
                  setReplayIndex((idx) => {
                    if (idx === null) return null;
                    if (idx >= replayFrames.length - 1) return null;
                    return idx + 1;
                  });
                }}
                className="px-2 py-0.5 rounded bg-surface border border-gray-700 hover:bg-gray-700 text-gray-200"
                title="Next Recorded Tick (→)"
              >
                ⏭
              </button>
              <select
                value={replaySpeed}
                onChange={(e) => setReplaySpeed(Number(e.target.value))}
                className="bg-surface border border-gray-700 rounded px-1.5 py-0.5 text-[10px] text-gray-200"
                title="Playback Speed"
              >
                <option value={0.5}>0.5x</option>
                <option value={1}>1x</option>
                <option value={2}>2x</option>
              </select>
              <input
                type="range"
                min={0}
                max={replayFrames.length - 1}
                value={replayIndex ?? replayFrames.length - 1}
                onChange={(e) => {
                  setReplayPlaying(false);
                  setReplayIndex(Number(e.target.value));
                }}
                className="flex-1 min-w-[100px] accent-purple-500 cursor-pointer"
              />
              <button
                type="button"
                onClick={() => {
                  const idx = replayFrames.findIndex((f) => f.events.some((ev) => ev.type === 'collision' || ev.type === 'deadlock_detected'));
                  if (idx >= 0) {
                    setReplayPlaying(false);
                    setReplayIndex(idx);
                  }
                }}
                className="px-2 py-0.5 rounded bg-rose-950/60 border border-rose-800 text-rose-300 text-[10px] font-semibold"
                title="Jump to first recorded collision or deadlock"
              >
                ⚠ Alert
              </button>
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([JSON.stringify(replayFrames, null, 2)], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `wareswarm_recording_${Date.now()}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="px-2 py-0.5 rounded bg-surface border border-gray-700 hover:bg-gray-700 text-gray-200 text-[10px]"
                title="Export Simulation Recording JSON"
              >
                ↓ Export
              </button>
              <span className="font-mono text-gray-400">
                T{activeState?.tick ?? 0} ({(replayIndex ?? replayFrames.length - 1) + 1}/{replayFrames.length})
              </span>
              {replayIndex !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setReplayPlaying(false);
                    setReplayIndex(null);
                  }}
                  className="px-2 py-0.5 rounded bg-purple-600 hover:bg-purple-500 text-white font-bold"
                >
                  Live
                </button>
              )}
            </div>
          )}
        </div>

        {/* Right: Tabbed Metrics / Robot Inspector + Event Feed */}
        <div className="w-full lg:w-72 shrink-0 flex flex-col gap-2 lg:h-full">
          <div className="flex-1 bg-surface border border-surface-2 rounded-xl p-3 overflow-y-auto flex flex-col">
            <div className="grid grid-cols-2 gap-1 bg-surface-2 p-1 rounded-lg mb-3 border border-gray-800">
              <button
                type="button"
                onClick={() => setRightTab('metrics')}
                className={clsx(
                  'py-1 rounded text-xs font-bold transition-colors',
                  rightTab === 'metrics' ? 'bg-accent text-white' : 'text-gray-400 hover:text-white'
                )}
              >
                Key Metrics
              </button>
              <button
                type="button"
                onClick={() => setRightTab('inspector')}
                className={clsx(
                  'py-1 rounded text-xs font-bold transition-colors',
                  rightTab === 'inspector' ? 'bg-sky-600 text-white' : 'text-gray-400 hover:text-white'
                )}
              >
                Robot Inspector
              </button>
            </div>

            {rightTab === 'metrics' ? (
              <MetricsPanel metrics={activeState?.metrics ?? null} />
            ) : (
              <RobotInspector
                robots={activeState?.robots ?? []}
                selectedRobotId={selectedRobotId}
                onSelectRobot={(id) => setSelectedRobotId(id)}
                plannerName={activeState?.config?.planner}
                onDisableRobot={handleDisableRobot}
                tasks={activeState?.tasks ?? []}
              />
            )}
          </div>

          <div className="h-48 lg:h-44">
            <EventFeed events={activeState?.events ?? []} />
          </div>
        </div>
      </div>

      {/* 15-Scenario Library Modal */}
      {showScenarios && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowScenarios(false)}
        >
          <div
            className="bg-surface border border-surface-2 rounded-2xl max-w-4xl w-full max-h-[85vh] flex flex-col shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-surface-2 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">Simulation Scenario Library (15 Industrial Scenarios)</h3>
                <p className="text-[11px] text-gray-400">
                  1-click deterministic presets with tuned maps, fault injections, and learning objectives.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowScenarios(false)}
                className="text-gray-400 hover:text-white text-sm px-2 py-1"
              >
                ✕
              </button>
            </div>
            <div className="p-4 overflow-y-auto grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {scenarios.map((sc) => (
                <div
                  key={sc.id}
                  className="bg-surface-2/60 border border-gray-700/70 rounded-xl p-3 flex flex-col justify-between gap-2.5"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white leading-tight">{sc.title}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface border border-gray-700 text-sky-300 shrink-0">
                        {sc.difficulty}
                      </span>
                    </div>
                    <div className="text-[10px] text-gray-400 font-mono">
                      {sc.grid_width}×{sc.grid_height} · {sc.num_robots} AGVs · {sc.allocation}
                    </div>
                    <p className="text-[11px] text-gray-300 leading-snug">{sc.expected_behavior}</p>
                    <p className="text-[10px] text-amber-300/90 leading-snug">Objective: {sc.learning_objective}</p>
                  </div>
                  <button
                    type="button"
                    disabled={loadingScenarioId === sc.id}
                    onClick={() => handleLoadScenario(sc.id)}
                    className="w-full py-1.5 rounded-lg bg-accent hover:bg-blue-500 text-white font-bold text-[11px] transition-colors disabled:opacity-50"
                  >
                    {loadingScenarioId === sc.id ? 'Loading...' : '▶ Load Scenario'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Keyboard Shortcuts Modal */}
      {showShortcuts && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setShowShortcuts(false)}>
          <div className="bg-surface border border-surface-2 rounded-2xl max-w-sm w-full p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-white">Keyboard Shortcuts</h3>
              <button onClick={() => setShowShortcuts(false)} className="text-gray-400 hover:text-white text-sm">✕</button>
            </div>
            <div className="space-y-2 text-xs">
              {[
                ['Space', 'Start / Pause / Resume simulation'],
                ['N', 'Step forward 1 tick (when paused)'],
                ['R', 'Stop & Reset simulation to tick 0'],
                ['F', 'Toggle canvas Fullscreen'],
                ['+ / -', 'Zoom canvas in / out'],
                ['Shift + Drag', 'Pan warehouse floor'],
                ['← / →', 'Scrub replay timeline when paused'],
                ['?', 'Toggle this shortcuts panel'],
              ].map(([k, desc]) => (
                <div key={k} className="flex items-center justify-between border-b border-gray-800 pb-1.5">
                  <kbd className="px-2 py-0.5 rounded bg-surface-2 border border-gray-700 font-mono text-[11px] text-accent">{k}</kbd>
                  <span className="text-gray-300 text-right">{desc}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Developer Connection Settings Modal (Hidden from main workflow) */}
      {showDevSettings && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setShowDevSettings(false)}>
          <div className="bg-surface border border-surface-2 rounded-2xl max-w-md w-full p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-white">Developer Backend Settings</h3>
              <button onClick={() => setShowDevSettings(false)} className="text-gray-400 hover:text-white text-sm">✕</button>
            </div>
            <p className="text-xs text-gray-400 mb-3">
              WareSwarm connects automatically to the deployed backend. Override below only if pointing to a custom or local FastAPI instance.
            </p>
            <form onSubmit={handleSetCustomApi} className="space-y-3">
              <input
                type="url"
                placeholder="Default (leave blank for automatic)"
                value={customApiInput}
                onChange={(e) => setCustomApiInput(e.target.value)}
                className="w-full bg-surface-2 border border-gray-700 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-accent"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    localStorage.removeItem('wareswarm_api_url');
                    setCustomApiInput('');
                    setShowDevSettings(false);
                    window.location.reload();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-gray-700 text-xs text-gray-300 font-semibold"
                >
                  Use Default
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-accent hover:bg-blue-500 text-xs text-white font-bold"
                >
                  Save & Reconnect
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
