/**
 * Purpose: Main live warehouse simulation view and interactive orchestration console.
 * Role in the project: Connects the live WebSocket stream to the canvas renderer, control panel,
 * robot inspector, replay timeline, metrics HUD, and event feed.
 */

'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  Bug,
  Download,
  Hand,
  HelpCircle,
  Layers,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  RotateCcw,
  Route,
  ServerOff,
  Settings,
  SkipBack,
  SkipForward,
  Wifi,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useSimWebSocket } from '../../lib/useSimWebSocket';
import { api } from '../../lib/api';
import WarehouseCanvas from '../../components/WarehouseCanvas';

const Warehouse3D = dynamic(() => import('../../components/Warehouse3D'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center text-xs text-muted font-mono">
      Initializing 60 FPS 3D warehouse...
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
  healthy: { dot: 'bg-success', label: 'Connected', cls: 'text-success border-success/30 bg-success/10' },
  checking: { dot: 'bg-warning', label: 'Connecting', cls: 'text-warning border-warning/30 bg-warning/10' },
  waking: { dot: 'bg-warning', label: 'Waking server', cls: 'text-warning border-warning/30 bg-warning/10' },
  unreachable: { dot: 'bg-danger', label: 'Server offline', cls: 'text-danger border-danger/30 bg-danger/10' },
};

const MAX_REPLAY_FRAMES = 250;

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
  const [heatmapMode, setHeatmapMode] = useState<'none' | 'movement' | 'waiting' | 'deadlock' | 'energy' | 'charging'>('none');
  const [heatmapOpacity, setHeatmapOpacity] = useState(0.6);
  const [showDebugger, setShowDebugger] = useState(false);
  const [showTrail, setShowTrail] = useState(true);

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

  // Modals & panel visibility
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showDevSettings, setShowDevSettings] = useState(false);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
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

  const handleCellClick = useCallback(async (row: number, col: number) => {
    const editModes = new Set(['obstacle', 'robot', 'task_pickup', 'dropoff', 'free']);
    if (editModes.has(clickMode) && state?.running && !state?.paused) {
      setEditWarning('Pause the simulation before editing grid cells.');
      setTimeout(() => setEditWarning(null), 3000);
      return;
    }

    try {
      if (clickMode === 'obstacle') {
        if (state?.grid?.cells) {
          const newCells = state.grid.cells.map(r => [...r]);
          newCells[row][col] = newCells[row][col] === 1 ? 0 : 1;
          setState({ ...state, grid: { ...state.grid, cells: newCells } });
        }
        await api.toggleCell(row, col, 1);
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
    ? { dot: 'bg-accent', label: 'Offline demo', cls: 'text-accent border-accent/30 bg-accent/10' }
    : HEALTH_BADGE[healthStatus] ?? HEALTH_BADGE.checking;

  const progressPct = Math.min(95, Math.max(12, Math.round((elapsedWaitSec / 20) * 100)));

  return (
    <div className="min-h-[calc(100vh-3rem)] lg:h-[calc(100vh-3rem)] flex flex-col">
      {/* Compact Telemetry & Utility Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-surface border-b border-subtle text-xs shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className={clsx('inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-medium', healthMeta.cls)}>
            <span className={clsx('h-1.5 w-1.5 rounded-full', healthMeta.dot)} />
            <span>{healthMeta.label}</span>
            {latencyMs !== null && healthStatus === 'healthy' && !isOfflineDemo && (
              <span className="text-[10px] opacity-80 font-mono">{latencyMs}ms</span>
            )}
            {status !== 'connected' && reconnectAttempt > 0 && !isOfflineDemo && (
              <span className="text-[10px] opacity-80 font-mono">retry {reconnectAttempt}</span>
            )}
          </div>

          <span className="text-muted">
            Tick <b className="text-ink font-mono">{activeState?.tick ?? 0}</b>
            {replayIndex !== null && (
              <span className="ml-1.5 px-1.5 py-0.5 rounded-sm bg-accent/15 text-accent border border-accent/30 text-[10px] font-mono">
                Replay
              </span>
            )}
          </span>

          <span
            className={clsx(
              'font-mono px-1.5 py-0.5 rounded-sm text-[11px] border',
              activeState?.coordination === 'swarm'
                ? 'bg-accent/10 text-accent border-accent/30'
                : 'bg-danger/10 text-danger border-danger/30'
            )}
          >
            {activeState?.coordination === 'naive' ? 'Naive' : 'Swarm'}
          </span>

          <span className="text-muted text-[11px] font-mono">
            {activeState?.running ? (activeState.paused ? 'Paused' : 'Running') : 'Stopped'}
          </span>
        </div>

        {/* Inline KPI Strip & Actions */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="hidden sm:flex items-center gap-3 bg-surface-2 px-2.5 py-1 rounded border border-subtle text-[11px]">
            <div>
              <span className="text-muted">Deliveries </span>
              <span className="font-mono font-medium text-success">{m?.tasks_completed ?? 0}</span>
            </div>
            <div>
              <span className="text-muted">Collisions </span>
              <span className={clsx('font-mono font-medium', (m?.collision_count ?? 0) > 0 ? 'text-danger' : 'text-success')}>
                {m?.collision_count ?? 0}
              </span>
            </div>
            <div>
              <span className="text-muted">Deadlocks </span>
              <span className="font-mono font-medium text-warning">
                {m?.deadlocks_detected ?? 0}
                {m && m.deadlocks_resolved > 0 && <span className="text-muted ml-0.5">({m.deadlocks_resolved})</span>}
              </span>
            </div>
            <div>
              <span className="text-muted">Dist </span>
              <span className="font-mono font-medium text-ink">{Math.round(m?.total_distance ?? 0)}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowScenarios(true)}
            title="Load one of 15 curated warehouse scenarios"
            className="px-2.5 py-1 rounded bg-surface-2 hover:bg-gray-700 border border-subtle text-ink font-medium text-xs inline-flex items-center gap-1.5 transition-colors duration-150 whitespace-nowrap"
          >
            <Layers className="w-3.5 h-3.5 text-accent" />
            <span>Scenarios (15)</span>
          </button>

          <button
            type="button"
            onClick={() => setShowShortcuts(true)}
            title="Keyboard shortcuts (?)"
            aria-label="Keyboard shortcuts"
            className="p-1.5 rounded bg-surface-2 hover:bg-gray-700 border border-subtle text-muted hover:text-ink transition-colors duration-150"
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setShowDevSettings(true)}
            title="Backend connection settings"
            aria-label="Backend connection settings"
            className="p-1.5 rounded bg-surface-2 hover:bg-gray-700 border border-subtle text-muted hover:text-ink transition-colors duration-150"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Three-Panel Industrial Workspace */}
      <div className="flex-1 flex flex-col lg:flex-row lg:overflow-hidden gap-2 p-2">
        {/* Left Control Panel */}
        {!leftCollapsed && (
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
        )}

        {/* Center Interactive Viewport + Bottom Replay Timeline */}
        <div
          ref={canvasBoxRef}
          className="flex-1 min-h-[380px] lg:min-h-0 bg-surface rounded overflow-hidden border border-subtle relative flex flex-col"
        >
          {/* Segmented Viewport Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 bg-surface-2 border-b border-subtle text-[11px] z-10">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setLeftCollapsed((c) => !c)}
                title={leftCollapsed ? 'Show control panel' : 'Hide control panel'}
                aria-label="Toggle left panel"
                className="hidden lg:inline-flex p-1 rounded bg-surface hover:bg-surface-2 border border-subtle text-muted hover:text-ink transition-colors duration-150"
              >
                {leftCollapsed ? <PanelLeftOpen className="w-3.5 h-3.5" /> : <PanelLeftClose className="w-3.5 h-3.5" />}
              </button>

              <div className="inline-flex rounded bg-surface border border-subtle p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('2d')}
                  className={clsx('px-2 py-0.5 rounded-sm font-medium transition-colors duration-150', viewMode === '2d' ? 'bg-accent text-white' : 'text-muted hover:text-ink')}
                >
                  2D
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('3d')}
                  className={clsx('px-2 py-0.5 rounded-sm font-medium transition-colors duration-150', viewMode === '3d' ? 'bg-accent text-white' : 'text-muted hover:text-ink')}
                >
                  3D
                </button>
              </div>

              {viewMode === '2d' && (
                <>
                  <div className="inline-flex items-center rounded bg-surface border border-subtle divide-x divide-subtle">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))))}
                      className="p-1 hover:bg-surface-2 text-muted hover:text-ink transition-colors duration-150"
                      title="Zoom out (-)"
                      aria-label="Zoom out"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setZoom(1);
                        setPan({ x: 0, y: 0 });
                      }}
                      className="px-2 py-0.5 hover:bg-surface-2 text-ink font-mono text-[11px]"
                      title="Reset zoom and pan"
                    >
                      {Math.round(zoom * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(3, Number((z + 0.2).toFixed(2))))}
                      className="p-1 hover:bg-surface-2 text-muted hover:text-ink transition-colors duration-150"
                      title="Zoom in (+)"
                      aria-label="Zoom in"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setPanMode((p) => !p)}
                    className={clsx(
                      'px-2 py-1 rounded border font-medium inline-flex items-center gap-1 transition-colors duration-150',
                      panMode
                        ? 'bg-accent text-white border-accent'
                        : 'bg-surface text-muted hover:text-ink border-subtle'
                    )}
                    title="Drag to pan canvas (or Shift + Drag)"
                  >
                    <Hand className="w-3 h-3" />
                    <span>Pan</span>
                  </button>

                  <select
                    value={heatmapMode}
                    onChange={(e) => setHeatmapMode(e.target.value as any)}
                    className="bg-surface text-ink rounded px-2 py-1 border border-subtle text-[11px]"
                    title="Congestion heatmap overlay"
                  >
                    <option value="none">Heatmap: Off</option>
                    <option value="movement">Heat: Movement</option>
                    <option value="waiting">Heat: Waiting</option>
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
                      className="w-16 accent-accent cursor-pointer"
                      title="Heatmap opacity"
                    />
                  )}

                  <button
                    type="button"
                    onClick={() => setShowTrail((t) => !t)}
                    className={clsx(
                      'px-2 py-1 rounded border font-medium inline-flex items-center gap-1 transition-colors duration-150',
                      showTrail
                        ? 'bg-success/15 text-success border-success/40'
                        : 'bg-surface text-muted hover:text-ink border-subtle'
                    )}
                    title="Toggle completed path trail overlay"
                  >
                    <Route className="w-3 h-3" />
                    <span>Trails</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowDebugger((d) => !d)}
                    className={clsx(
                      'px-2 py-1 rounded border font-medium inline-flex items-center gap-1 transition-colors duration-150',
                      showDebugger
                        ? 'bg-accent text-white border-accent'
                        : 'bg-surface text-muted hover:text-ink border-subtle'
                    )}
                    title="Visualize Space-Time reservations and wait-for edges"
                  >
                    <Bug className="w-3 h-3" />
                    <span>Debugger</span>
                  </button>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {editWarning && (
                <span className="text-warning font-medium">{editWarning}</span>
              )}
              <button
                type="button"
                onClick={toggleFullscreen}
                className="px-2 py-1 rounded bg-surface hover:bg-surface-2 border border-subtle text-ink font-medium inline-flex items-center gap-1 transition-colors duration-150"
                title="Toggle fullscreen (F)"
              >
                {isFullscreen ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
                <span>{isFullscreen ? 'Exit' : 'Fullscreen'}</span>
              </button>
              <button
                type="button"
                onClick={() => setRightCollapsed((c) => !c)}
                title={rightCollapsed ? 'Show telemetry panel' : 'Hide telemetry panel'}
                aria-label="Toggle right panel"
                className="hidden lg:inline-flex p-1 rounded bg-surface hover:bg-surface-2 border border-subtle text-muted hover:text-ink transition-colors duration-150"
              >
                {rightCollapsed ? <PanelRightOpen className="w-3.5 h-3.5" /> : <PanelRightClose className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {/* Canvas Area */}
          <div className="flex-1 relative overflow-hidden">
            {!activeState && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center z-20 bg-surface">
                <div className="w-10 h-10 rounded border border-subtle bg-surface-2 flex items-center justify-center text-accent mb-3">
                  {healthStatus === 'unreachable' ? <ServerOff className="w-5 h-5 text-danger" /> : <Wifi className="w-5 h-5" />}
                </div>
                <h3 className="text-base font-medium text-ink mb-1">
                  {healthStatus === 'unreachable'
                    ? 'Simulation server unavailable'
                    : 'Connecting to simulation engine...'}
                </h3>
                <p className="text-xs text-muted max-w-md mb-4 leading-relaxed">
                  {healthStatus === 'unreachable'
                    ? 'Background reconnection is active. Retry connection or load the local demo preview.'
                    : `Establishing backend telemetry link${elapsedWaitSec > 3 ? ` (${elapsedWaitSec}s)` : ''}...`}
                </p>

                <div className="w-full max-w-xs h-1.5 bg-surface-2 rounded-sm overflow-hidden border border-subtle mb-4">
                  <div
                    className={clsx(
                      'h-full transition-all duration-300',
                      healthStatus === 'unreachable' ? 'bg-danger' : 'bg-accent'
                    )}
                    style={{ width: `${progressPct}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={retryNow}
                    className="px-3.5 py-1.5 bg-accent hover:opacity-90 text-white text-xs font-medium rounded transition-opacity duration-150 inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Retry connection</span>
                  </button>
                  <button
                    type="button"
                    onClick={loadOfflineDemo}
                    className="px-3.5 py-1.5 bg-surface-2 hover:bg-gray-700 border border-subtle text-ink text-xs font-medium rounded transition-colors duration-150 inline-flex items-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Load offline preview</span>
                  </button>
                </div>
              </div>
            )}

            {activeScenario && (
              <div className="px-3 py-1.5 bg-surface-2 border-b border-subtle flex flex-wrap items-center justify-between gap-2 text-xs z-10">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-1.5 py-0.5 rounded-sm bg-accent/15 border border-accent/30 text-accent font-medium text-[11px]">
                    {activeScenario.title}
                  </span>
                  <span className="text-muted text-[11px]">{activeScenario.learning_objective}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveScenario(null)}
                  className="text-muted hover:text-ink text-[11px]"
                >
                  Dismiss
                </button>
              </div>
            )}

            {viewMode === '2d' && showDebugger && activeState?.debug_overlay && (
              <div className="px-3 py-1 bg-surface-2 border-b border-subtle flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono z-10">
                <div className="flex flex-wrap items-center gap-4 text-ink">
                  <span className="text-accent font-medium">Algorithm debugger</span>
                  <span>
                    Reservations (t..t+3): <strong>{activeState.debug_overlay.reservations.length}</strong>
                  </span>
                  <span>
                    Wait edges:{' '}
                    <strong className={activeState.debug_overlay.wait_edges.length > 0 ? 'text-danger' : 'text-success'}>
                      {activeState.debug_overlay.wait_edges.length}
                    </strong>
                  </span>
                  <span>
                    Expanded nodes: <strong>{activeState.debug_overlay.expanded_nodes}</strong>
                  </span>
                </div>
                {activeState.bottleneck_insights && activeState.bottleneck_insights.length > 0 && (
                  <span className="text-warning">
                    Hotspot: ({activeState.bottleneck_insights[0].row},{activeState.bottleneck_insights[0].col}) [{activeState.bottleneck_insights[0].wait_ticks}t]
                  </span>
                )}
              </div>
            )}

            {viewMode === '2d' && clickMode === 'assign_robot' && !isOfflineDemo && (
              <div className="px-3 py-1.5 bg-surface-2 border-b border-accent/40 flex flex-wrap items-center justify-between gap-2 text-xs z-10">
                <div className="flex items-center gap-2">
                  <span className={clsx(
                    'px-1.5 py-0.5 rounded-sm font-mono font-medium text-[10px]',
                    manualDraft.step === 'pickup' ? 'bg-warning text-white' : 'bg-success text-white'
                  )}>
                    {manualDraft.step === 'pickup' ? 'Step 1/2' : 'Step 2/2'}
                  </span>
                  <span className="text-ink text-[11px]">
                    {manualDraft.step === 'pickup'
                      ? `Assigning R${selectedRobotId ?? activeState?.robots?.[0]?.id ?? 0}: Click Picking Station (P) or aisle cell`
                      : `Pickup (${manualDraft.pickup?.[0]}, ${manualDraft.pickup?.[1]}) locked — click Destination (D) cell`}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {manualDraft.pickup && (
                    <button
                      type="button"
                      onClick={() => setManualDraft({ pickup: null, dest: null, step: 'pickup' })}
                      className="px-2 py-0.5 rounded-sm bg-surface border border-subtle hover:bg-surface-2 text-ink text-[11px] font-medium"
                    >
                      Reset pick
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setManualDraft({ pickup: null, dest: null, step: 'pickup' });
                      setClickMode('none');
                    }}
                    className="px-2 py-0.5 rounded-sm bg-surface border border-subtle hover:bg-surface-2 text-ink text-[11px] font-medium"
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
              />
            )}
          </div>

          {/* Bottom Timeline Playback & Replay Bar */}
          {replayFrames.length > 1 && (!state?.running || state?.paused) && (
            <div className="px-3 py-1.5 bg-surface-2 border-t border-subtle flex flex-wrap items-center gap-2 text-xs">
              <span className="font-medium text-muted text-[11px]">Timeline</span>
              <button
                type="button"
                onClick={() => {
                  setReplayPlaying(false);
                  setReplayIndex((idx) =>
                    idx === null ? Math.max(0, replayFrames.length - 2) : Math.max(0, idx - 1)
                  );
                }}
                className="p-1 rounded bg-surface border border-subtle hover:bg-surface-2 text-ink"
                title="Previous recorded tick (←)"
                aria-label="Previous recorded tick"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (replayIndex === null) setReplayIndex(0);
                  setReplayPlaying((p) => !p);
                }}
                className="p-1 rounded bg-surface border border-subtle hover:bg-surface-2 text-ink"
                aria-label="Play or pause replay"
              >
                {replayPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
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
                className="p-1 rounded bg-surface border border-subtle hover:bg-surface-2 text-ink"
                title="Next recorded tick (→)"
                aria-label="Next recorded tick"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
              <select
                value={replaySpeed}
                onChange={(e) => setReplaySpeed(Number(e.target.value))}
                className="bg-surface border border-subtle rounded px-1.5 py-0.5 text-[11px] text-ink font-mono"
                title="Replay speed"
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
                className="flex-1 min-w-[100px] accent-accent cursor-pointer"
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
                className="px-2 py-0.5 rounded bg-danger/10 border border-danger/30 text-danger text-[11px] font-medium inline-flex items-center gap-1"
                title="Jump to first recorded alert"
              >
                <AlertTriangle className="w-3 h-3" />
                <span>Jump alert</span>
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
                className="px-2 py-0.5 rounded bg-surface border border-subtle hover:bg-surface-2 text-ink text-[11px] inline-flex items-center gap-1"
                title="Export recording JSON"
              >
                <Download className="w-3 h-3" />
                <span>Export</span>
              </button>
              <span className="font-mono text-muted text-[11px]">
                T{activeState?.tick ?? 0} ({(replayIndex ?? replayFrames.length - 1) + 1}/{replayFrames.length})
              </span>
              {replayIndex !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setReplayPlaying(false);
                    setReplayIndex(null);
                  }}
                  className="px-2 py-0.5 rounded bg-accent text-white text-[11px] font-medium"
                >
                  Live
                </button>
              )}
            </div>
          )}
        </div>

        {/* Right Telemetry Panel */}
        {!rightCollapsed && (
          <div className="w-full lg:w-72 shrink-0 flex flex-col gap-2 lg:h-full">
            <div className="flex-1 bg-surface border border-subtle rounded p-3 overflow-y-auto flex flex-col">
              <div className="grid grid-cols-2 gap-1 bg-surface-2 p-0.5 rounded mb-3 border border-subtle">
                <button
                  type="button"
                  onClick={() => setRightTab('metrics')}
                  className={clsx(
                    'py-1 rounded-sm text-xs font-medium transition-colors duration-150',
                    rightTab === 'metrics' ? 'bg-accent text-white' : 'text-muted hover:text-ink'
                  )}
                >
                  Fleet metrics
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab('inspector')}
                  className={clsx(
                    'py-1 rounded-sm text-xs font-medium transition-colors duration-150',
                    rightTab === 'inspector' ? 'bg-accent text-white' : 'text-muted hover:text-ink'
                  )}
                >
                  Robot inspector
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
                />
              )}
            </div>

            <div className="h-48 lg:h-44">
              <EventFeed events={activeState?.events ?? []} />
            </div>
          </div>
        )}
      </div>

      {/* 15-Scenario Library Modal */}
      {showScenarios && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          onClick={() => setShowScenarios(false)}
        >
          <div
            className="bg-surface border border-subtle rounded-lg max-w-4xl w-full max-h-[85vh] flex flex-col shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-subtle flex items-center justify-between">
              <div>
                <h3 className="text-sm font-medium text-ink">Simulation scenario library (15 presets)</h3>
                <p className="text-xs text-muted">
                  Deterministic warehouse configurations, fleet densities, fault injections, and objectives.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowScenarios(false)}
                className="text-muted hover:text-ink text-sm px-2 py-1"
              >
                Close
              </button>
            </div>
            <div className="p-4 overflow-y-auto grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {scenarios.map((sc) => (
                <div
                  key={sc.id}
                  className="bg-surface-2/50 border border-subtle rounded p-3 flex flex-col justify-between gap-2.5"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-ink leading-tight">{sc.title}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-sm bg-surface border border-subtle text-accent shrink-0">
                        {sc.difficulty}
                      </span>
                    </div>
                    <div className="text-[11px] text-muted font-mono">
                      {sc.grid_width}×{sc.grid_height} · {sc.num_robots} AGVs · {sc.allocation}
                    </div>
                    <p className="text-xs text-muted leading-snug">{sc.expected_behavior}</p>
                    <p className="text-[11px] text-ink/90 leading-snug">Objective: {sc.learning_objective}</p>
                  </div>
                  <button
                    type="button"
                    disabled={loadingScenarioId === sc.id}
                    onClick={() => handleLoadScenario(sc.id)}
                    className="w-full py-1.5 rounded bg-accent hover:opacity-90 text-white font-medium text-xs transition-opacity duration-150 disabled:opacity-50"
                  >
                    {loadingScenarioId === sc.id ? 'Loading...' : 'Load scenario'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Keyboard Shortcuts Modal */}
      {showShortcuts && (
        <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4" onClick={() => setShowShortcuts(false)}>
          <div className="bg-surface border border-subtle rounded-lg max-w-sm w-full p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-medium text-ink">Keyboard shortcuts</h3>
              <button onClick={() => setShowShortcuts(false)} className="text-muted hover:text-ink text-xs">Close</button>
            </div>
            <div className="space-y-2 text-xs">
              {[
                ['Space', 'Start / pause / resume simulation'],
                ['N', 'Step forward 1 tick (when paused)'],
                ['R', 'Stop and reset simulation to tick 0'],
                ['F', 'Toggle viewport fullscreen'],
                ['+ / -', 'Zoom canvas in / out'],
                ['Shift + Drag', 'Pan warehouse floor'],
                ['Esc', 'Reset grid pick draft'],
                ['← / →', 'Scrub replay timeline when paused'],
                ['?', 'Toggle shortcuts dialog'],
              ].map(([k, desc]) => (
                <div key={k} className="flex items-center justify-between border-b border-subtle pb-1.5">
                  <kbd className="px-1.5 py-0.5 rounded-sm bg-surface-2 border border-subtle font-mono text-[11px] text-accent">{k}</kbd>
                  <span className="text-muted text-right">{desc}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Developer Connection Settings Modal */}
      {showDevSettings && (
        <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4" onClick={() => setShowDevSettings(false)}>
          <div className="bg-surface border border-subtle rounded-lg max-w-md w-full p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-medium text-ink">Backend connection override</h3>
              <button onClick={() => setShowDevSettings(false)} className="text-muted hover:text-ink text-xs">Close</button>
            </div>
            <p className="text-xs text-muted mb-3">
              Leave blank to use automatic backend resolution. Set a custom base URL only when pointing to an alternate FastAPI server.
            </p>
            <form onSubmit={handleSetCustomApi} className="space-y-3">
              <input
                type="url"
                placeholder="Default (automatic)"
                value={customApiInput}
                onChange={(e) => setCustomApiInput(e.target.value)}
                className="w-full bg-surface-2 border border-subtle rounded px-3 py-1.5 text-xs text-ink font-mono focus:outline-none focus:border-accent"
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
                  className="px-3 py-1.5 rounded bg-surface-2 hover:bg-gray-700 border border-subtle text-xs text-ink font-medium"
                >
                  Use default
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded bg-accent hover:opacity-90 text-xs text-white font-medium"
                >
                  Save &amp; reconnect
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
