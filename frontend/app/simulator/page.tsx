'use client';

import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import dynamic from 'next/dynamic';
import {
  Play,
  Pause,
  StepForward,
  RotateCcw,
  Plus,
  Pencil,
  Eraser,
  Maximize2,
  Minimize2,
  Sliders,
  Share2,
  Layers,
  Bug,
  BatteryCharging,
  Box,
  Cpu,
  AlertTriangle,
  CheckCircle2,
  ZoomIn,
  ZoomOut,
  Hand,
  SkipForward,
  X,
  Info,
} from 'lucide-react';
import { useSimContext } from '../../lib/SimContext';
import { api } from '../../lib/api';
import WarehouseCanvas from '../../components/WarehouseCanvas';
import type { ManualPickDraft, ScenarioMeta, SimEvent, SimState } from '../../lib/types';

const Warehouse3D = dynamic(() => import('../../components/Warehouse3D'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center text-xs text-slate-500 font-mono">
      Initializing 60 FPS 3D Warehouse...
    </div>
  ),
});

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
    summary: 'Independent planning without space-time reservations — watch collisions occur.',
  },
  {
    id: 'swarm_avoidance',
    title: '2/3 · SWARM Space-Time Avoidance',
    durationSec: 20,
    summary: 'Space-Time A* + reservation table reserves future (r, c, t) cells to avoid conflicts.',
  },
  {
    id: 'deadlock_recovery',
    title: '3/3 · Deadlock Cycle Recovery',
    durationSec: 20,
    summary: 'Wait-for graph cycle detection yields lower-priority robots cleanly.',
  },
];

function validateSharedScenarioPayload(raw: any): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const numRobots = Number(raw.num_robots);
  if (!Number.isFinite(numRobots) || numRobots < 1 || numRobots > 30) return null;
  return {
    num_robots: Math.round(numRobots),
    planner: typeof raw.planner === 'string' ? raw.planner : 'astar',
    coordination: raw.coordination === 'naive' ? 'naive' : 'swarm',
    allocation: typeof raw.allocation === 'string' ? raw.allocation : 'nearest',
    heuristic: typeof raw.heuristic === 'string' ? raw.heuristic : 'manhattan',
    connectivity: raw.connectivity === 8 ? 8 : 4,
    map_preset: typeof raw.map_preset === 'string' ? raw.map_preset : 'warehouse',
    ...(raw.seed !== null && raw.seed !== undefined && Number.isFinite(Number(raw.seed))
      ? { seed: Math.round(Number(raw.seed)) }
      : {}),
  };
}

function formatEventLine(ev: SimEvent): { badgeColor: string; text: string } {
  const rCode = ev.robot_id !== undefined ? `R${String(ev.robot_id).padStart(3, '0')}` : '';
  const tCode = ev.task_id !== undefined ? `T${String(ev.task_id).padStart(3, '0')}` : '';
  const tickStr = `T+${String(ev.tick).padStart(3, '0')}`;

  switch (ev.type) {
    case 'robot_created':
      return { badgeColor: 'text-slate-400', text: `${tickStr} — ${ev.details || `${rCode} initialized`}` };
    case 'task_assigned':
      return { badgeColor: 'text-indigo-400', text: `${tickStr} — ${tCode} assigned to ${rCode}` };
    case 'task_completed':
      return { badgeColor: 'text-emerald-400', text: `${tickStr} — ${tCode} delivered by ${rCode}` };
    case 'collision':
      return { badgeColor: 'text-rose-400', text: `${tickStr} — COLLISION (${ev.collision || rCode})` };
    case 'conflict_resolved':
      return { badgeColor: 'text-amber-300', text: `${tickStr} — ${rCode} conflict prevented (yield/replan)` };
    case 'replan':
      return { badgeColor: 'text-sky-400', text: `${tickStr} — ${rCode} path replanned` };
    case 'deadlock_resolved':
      return {
        badgeColor: 'text-amber-400',
        text: `${tickStr} — Deadlock broken (${ev.cycle ? `cycle ${ev.cycle.join('->')}` : rCode})`,
      };
    case 'obstacle_added':
      return { badgeColor: 'text-orange-400', text: `${tickStr} — Dynamic obstacle injected` };
    case 'robot_disabled':
    case 'cargo_handoff':
      return { badgeColor: 'text-rose-300', text: `${tickStr} — ${ev.details || `${rCode} event (${ev.type})`}` };
    default:
      return {
        badgeColor: 'text-slate-300',
        text: `${tickStr} — ${ev.details || `${ev.type}${rCode ? ` (${rCode})` : ''}`}`,
      };
  }
}

export default function SimulatorPage() {
  const {
    state,
    refresh,
    selectedRobotId,
    setSelectedRobotId,
    plannerOptions,
    allocatorOptions,
  } = useSimContext();

  const [clickMode, setClickMode] = useState<'none' | 'obstacle' | 'erase_obstacle' | 'assign_robot'>('none');
  const [manualDraft, setManualDraft] = useState<ManualPickDraft>({ pickup: null, dest: null, step: 'pickup' });
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');
  const [showAdvancedDrawer, setShowAdvancedDrawer] = useState(false);

  // Layers & Debuggers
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
  const [showAiLog, setShowAiLog] = useState(false);

  // Zoom, Pan, Fullscreen
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panMode, setPanMode] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const canvasBoxRef = useRef<HTMLDivElement | null>(null);

  // Scenarios, Share, Notice, Replay
  const [scenarios, setScenarios] = useState<ScenarioMeta[]>([]);
  const [selectedScenarioId, setSelectedScenarioId] = useState('small_warehouse_demo');
  const [notice, setNotice] = useState<string | null>(null);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [taskForm, setTaskForm] = useState({
    robot_id: '',
    pickup_row: '1',
    pickup_col: '1',
    dest_row: '18',
    dest_col: '1',
    priority: 2,
  });

  // Bulk Order Queue inside Advanced Drawer
  const [bulkCount, setBulkCount] = useState(5);
  const [bulkMode, setBulkMode] = useState<'queue' | 'when_each_free' | 'when_all_free'>('when_each_free');

  // 60s Guided Demo state
  const [demoActive, setDemoActive] = useState(false);
  const [demoPaused, setDemoPaused] = useState(false);
  const [demoPhaseIndex, setDemoPhaseIndex] = useState(0);
  const [demoSecondsLeft, setDemoSecondsLeft] = useState(60);

  // Replay frame cache
  const [replayFrames, setReplayFrames] = useState<SimState[]>([]);
  const [replayIndex, setReplayIndex] = useState<number | null>(null);

  // Load scenarios & shared link parameters once
  useEffect(() => {
    api.getScenarios()
      .then((res) => setScenarios(res.scenarios || []))
      .catch(() => {});

    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const inlineShare = params.get('share');
      const shortId = params.get('s');
      if (inlineShare) {
        try {
          const b64 = inlineShare.replace(/-/g, '+').replace(/_/g, '/');
          const parsed = validateSharedScenarioPayload(JSON.parse(decodeURIComponent(escape(atob(b64)))));
          if (parsed) {
            api.configure(parsed).then(() => {
              refresh();
              setNotice('Restored shared scenario from URL');
            });
          }
        } catch {
          setNotice('Invalid share link payload');
        }
      } else if (shortId) {
        api.getSharedScenario(shortId)
          .then((res) => {
            const parsed = validateSharedScenarioPayload(res?.scenario);
            if (parsed) return api.configure(parsed).then(() => refresh());
          })
          .then(() => setNotice(`Restored shared scenario #${shortId}`))
          .catch(() => {});
      }
    }
  }, [refresh]);

  // Cache replay frames cleanly
  useEffect(() => {
    if (!state || replayIndex !== null) return;
    setReplayFrames((prev) => {
      if (state.tick === 0) return [state];
      const last = prev[prev.length - 1];
      if (last && last.tick === state.tick) return prev;
      return prev.length >= 180 ? [...prev.slice(1), state] : [...prev, state];
    });
  }, [state, replayIndex]);

  const activeState = replayIndex !== null && replayFrames[replayIndex] ? replayFrames[replayIndex] : state;

  // Guided 60s demo timer
  useEffect(() => {
    if (!demoActive || demoPaused) return;
    const timer = setInterval(() => {
      setDemoSecondsLeft((sec) => {
        const next = sec - 1;
        if (next === 40) {
          setDemoPhaseIndex(1);
          api.startDemoPhase('swarm_avoidance', true).then(refresh).catch(() => {});
        } else if (next === 20) {
          setDemoPhaseIndex(2);
          api.startDemoPhase('deadlock_recovery', true).then(refresh).catch(() => {});
        } else if (next <= 0) {
          setDemoActive(false);
          return 0;
        }
        return next;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [demoActive, demoPaused, refresh]);

  const showToast = useCallback((msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((curr) => (curr === msg ? null : curr)), 3500);
  }, []);

  const handleConfigure = async (patch: Record<string, unknown>) => {
    try {
      await api.configure(patch);
      await refresh();
    } catch (e: any) {
      showToast(e?.message || 'Configuration update failed');
    }
  };

  const handleCellClick = useCallback(
    async (row: number, col: number) => {
      if (!activeState) return;
      const cell = activeState.grid.cells[row]?.[col];

      if (clickMode === 'assign_robot') {
        if (manualDraft.step === 'pickup') {
          if (cell === 1) {
            showToast('Cannot set pickup on a storage shelf or wall');
            return;
          }
          setManualDraft({ pickup: [row, col], dest: null, step: 'dest' });
          return;
        }
        if (manualDraft.pickup) {
          if (cell === 1) {
            showToast('Destination cell must be reachable');
            return;
          }
          const targetRobot = selectedRobotId ?? activeState.robots[0]?.id;
          if (!targetRobot) return;
          try {
            await api.assignRobotRoute({
              robot_id: targetRobot,
              pickup_row: manualDraft.pickup[0],
              pickup_col: manualDraft.pickup[1],
              dest_row: row,
              dest_col: col,
            });
            setManualDraft({ pickup: null, dest: null, step: 'pickup' });
            setClickMode('none');
            await refresh();
            showToast(`Task assigned to R${String(targetRobot).padStart(3, '0')}`);
          } catch (e: any) {
            showToast(e?.message || 'Failed to assign task');
          }
        }
        return;
      }

      if (clickMode === 'obstacle') {
        if (cell === 0) {
          await api.addObstacle(row, col);
          await refresh();
          showToast(`Dynamic obstacle placed at (${row}, ${col}) — routes replanned`);
        }
        return;
      }

      if (clickMode === 'erase_obstacle') {
        if (cell === 1) {
          await api.addObstacle(row, col); // toggles existing obstacle back to FREE
          await refresh();
          showToast(`Cleared obstacle at (${row}, ${col})`);
        }
        return;
      }

      // Default mode: click FREE cell toggles dynamic obstacle if empty, or selects robot via onSelectRobot
      if (cell === 0 || (activeState.obstacles || []).some(([r, c]) => r === row && c === col)) {
        await api.addObstacle(row, col);
        await refresh();
      }
    },
    [activeState, clickMode, manualDraft, selectedRobotId, refresh, showToast]
  );

  const handleSpeedPreset = async (speedVal: number) => {
    await handleConfigure({ speed: speedVal });
  };

  const handleLoadScenario = async (scenarioId: string) => {
    setSelectedScenarioId(scenarioId);
    try {
      await api.loadScenario(scenarioId);
      setReplayIndex(null);
      await refresh();
      showToast('Scenario loaded');
    } catch {
      showToast('Failed to load scenario');
    }
  };

  const handleShare = async () => {
    if (!activeState?.config) return;
    const payload = {
      num_robots: activeState.config.num_robots,
      planner: activeState.config.planner,
      coordination: activeState.config.coordination,
      allocation: activeState.config.allocation,
      heuristic: activeState.config.heuristic,
      connectivity: activeState.config.connectivity,
      map_preset: activeState.config.map_preset,
      seed: activeState.config.seed,
    };
    const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(payload))))
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
    let url = `${window.location.origin}/simulator?share=${encoded}`;
    if (encoded.length > 1500) {
      try {
        const res = await api.shareScenario(payload);
        url = `${window.location.origin}/simulator?s=${res.short_id}`;
      } catch {
        // fallback inline
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      showToast('Shareable scenario link copied to clipboard');
    } catch {
      showToast(url);
    }
  };

  const handleStartGuidedDemo = async () => {
    setDemoActive(true);
    setDemoPaused(false);
    setDemoPhaseIndex(0);
    setDemoSecondsLeft(60);
    setReplayIndex(null);
    try {
      await api.startDemoPhase('naive_collisions', true);
      await refresh();
    } catch {
      showToast('Could not start live guided demo');
    }
  };

  const handleToggleFullscreen = () => {
    const el = canvasBoxRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen?.().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  const handleQuickAssignModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeState) return;
    const pr = Number(taskForm.pickup_row);
    const pc = Number(taskForm.pickup_col);
    const dr = Number(taskForm.dest_row);
    const dc = Number(taskForm.dest_col);

    if (
      !Number.isInteger(pr) ||
      !Number.isInteger(pc) ||
      !Number.isInteger(dr) ||
      !Number.isInteger(dc) ||
      pr < 0 ||
      pr >= activeState.grid.height ||
      pc < 0 ||
      pc >= activeState.grid.width ||
      dr < 0 ||
      dr >= activeState.grid.height ||
      dc < 0 ||
      dc >= activeState.grid.width
    ) {
      showToast('Pickup or Destination coordinates are out of grid bounds');
      return;
    }

    try {
      if (taskForm.robot_id) {
        await api.assignRobotRoute({
          robot_id: Number(taskForm.robot_id),
          pickup_row: pr,
          pickup_col: pc,
          dest_row: dr,
          dest_col: dc,
          priority: taskForm.priority,
        });
      } else {
        await api.addTask(pr, pc, dr, dc);
      }
      setAssignModalOpen(false);
      await refresh();
      showToast(`Assigned task: (${pr},${pc}) -> (${dr},${dc})`);
    } catch (err: any) {
      showToast(err?.message || 'Task assignment failed');
    }
  };

  const robots = activeState?.robots ?? [];
  const selectedRobot = robots.find((r) => r.id === selectedRobotId) || null;
  const activeSpeed = activeState?.config?.speed ?? 1.0;
  const currentPlanner = activeState?.config?.planner ?? 'astar';

  // Pickups & Dropoffs list for manual modal dropdown
  const stationOptions = useMemo(() => {
    if (!activeState?.grid) return { pickups: [] as [number, number][], dropoffs: [] as [number, number][] };
    const pickups: [number, number][] = [];
    const dropoffs: [number, number][] = [];
    for (let r = 0; r < activeState.grid.height; r++) {
      for (let c = 0; c < activeState.grid.width; c++) {
        const ct = activeState.grid.cells[r][c];
        if (ct === 2) pickups.push([r, c]);
        if (ct === 3) dropoffs.push([r, c]);
      }
    }
    return { pickups, dropoffs };
  }, [activeState?.grid]);

  // Combined initial + live log lines for dark navy log panel matching Screenshot 3
  const logEntries = useMemo(() => {
    const evs = activeState?.events ?? [];
    const formatted = evs.slice().reverse().map((ev, i) => ({
      id: `${ev.tick}-${ev.type}-${i}`,
      ...formatEventLine(ev),
    }));
    if (formatted.length === 0 && activeState) {
      const boot: Array<{ id: string; badgeColor: string; text: string }> = [
        {
          id: 'boot-init',
          badgeColor: 'text-slate-300',
          text: `Warehouse initialized. Loaded ${robots.length} robots (${activeState.grid.width}x${activeState.grid.height}).`,
        },
        ...(activeState.tasks || []).slice(-6).reverse().map((t, idx) => ({
          id: `boot-t-${idx}`,
          badgeColor: 'text-indigo-400',
          text: `T${String(t.task_id).padStart(3, '0')} queued -> (${t.dropoff[0]},${t.dropoff[1]})`,
        })),
        ...robots.slice(0, 6).map((r) => ({
          id: `boot-r-${r.id}`,
          badgeColor: 'text-slate-400',
          text: `R${String(r.id).padStart(3, '0')} ready at (${r.row},${r.col})`,
        })),
      ];
      return boot;
    }
    return formatted;
  }, [activeState, robots]);

  return (
    <div className="space-y-4">
      {/* Toast Notice */}
      {notice && (
        <div className="px-4 py-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-xs font-medium text-[#4F46E5] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Guided 60s Demo Banner */}
      {demoActive && (
        <div className="ws-card px-4 py-3 border-l-4 border-l-[#4F46E5] flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-[#4F46E5]">
              {DEMO_PHASES[demoPhaseIndex]?.title} ({demoSecondsLeft}s remaining)
            </div>
            <div className="text-xs text-slate-600">{DEMO_PHASES[demoPhaseIndex]?.summary}</div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDemoPaused((p) => !p)}
              className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50"
            >
              {demoPaused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              onClick={() => {
                const nextIdx = (demoPhaseIndex + 1) % DEMO_PHASES.length;
                setDemoPhaseIndex(nextIdx);
                api.startDemoPhase(DEMO_PHASES[nextIdx].id, true).then(refresh).catch(() => {});
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50"
            >
              <SkipForward className="w-3.5 h-3.5" />
              Skip Phase
            </button>
            <button
              type="button"
              onClick={() => setDemoActive(false)}
              className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium hover:bg-slate-200"
            >
              Exit Demo
            </button>
          </div>
        </div>
      )}

      {/* Top Control Bar matching Screenshot 3 */}
      <div className="ws-card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Start / Pause */}
          {activeState?.running && !activeState?.paused ? (
            <button
              type="button"
              onClick={() =>
                api.pause()
                  .then(refresh)
                  .catch((e: any) => showToast(e?.message || 'Unable to pause simulation (check backend connection)'))
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white keep-white text-xs font-semibold shadow-sm transition-colors"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>Pause</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setReplayIndex(null);
                (activeState?.paused ? api.resume() : api.start())
                  .then(refresh)
                  .catch((e: any) => showToast(e?.message || 'Unable to start simulation (backend server offline or unreachable)'));
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#059669] hover:bg-emerald-700 text-white keep-white text-xs font-semibold shadow-sm transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Start</span>
            </button>
          )}

          {/* Step & Reset */}
          <button
            type="button"
            onClick={() => {
              setReplayIndex(null);
              api.step()
                .then(refresh)
                .catch((e: any) => showToast(e?.message || 'Unable to step simulation (backend unreachable)'));
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <StepForward className="w-3.5 h-3.5" />
            <span>Step</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setReplayIndex(null);
              setReplayFrames([]);
              api.reset()
                .then(refresh)
                .catch((e: any) => showToast(e?.message || 'Unable to reset simulation (backend unreachable)'));
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>

          {/* Divider + Speed */}
          <div className="h-6 w-px bg-slate-200 mx-1 hidden sm:block" />
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
            <span className="text-[11px] font-medium text-slate-500 px-2">Speed</span>
            {[
              { label: 'Slow', val: 0.5 },
              { label: 'Normal', val: 1.0 },
              { label: 'Fast', val: 2.5 },
            ].map((sp) => {
              const active = Math.abs(activeSpeed - sp.val) < 0.35;
              return (
                <button
                  key={sp.label}
                  type="button"
                  onClick={() => handleSpeedPreset(sp.val)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[#4F46E5] text-white keep-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {sp.label}
                </button>
              );
            })}
          </div>

          <div className="h-6 w-px bg-slate-200 mx-1 hidden sm:block" />

          {/* Algorithm Selector */}
          <select
            value={currentPlanner}
            onChange={(e) => handleConfigure({ planner: e.target.value })}
            aria-label="Pathfinding Algorithm"
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/30"
          >
            {plannerOptions.map((p) => (
              <option key={p.id} value={p.id}>
                Algo: {p.label}
              </option>
            ))}
          </select>

          {/* Scenario Preset Selector */}
          <select
            value={selectedScenarioId}
            onChange={(e) => handleLoadScenario(e.target.value)}
            aria-label="Scenario Selector"
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 max-w-[180px] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/30"
          >
            {scenarios.length > 0 ? (
              scenarios.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.title}
                </option>
              ))
            ) : (
              <>
                <option value="small_warehouse_demo">Normal Operations</option>
                <option value="high_traffic_warehouse">High Traffic</option>
                <option value="deadlock_recovery_challenge">Deadlock Challenge</option>
              </>
            )}
          </select>

          {/* Auto vs Manual Task Input Toggle */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
            <span className="text-[11px] font-medium text-slate-500 px-1.5">Tasks</span>
            <button
              type="button"
              onClick={() => handleConfigure({ auto_assign_tasks: true, task_rate: 0.45 })}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                (activeState?.config?.auto_assign_tasks ?? true)
                  ? 'bg-[#4F46E5] text-white keep-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Automatically generate and assign warehouse orders"
            >
              Auto
            </button>
            <button
              type="button"
              onClick={() => handleConfigure({ auto_assign_tasks: false, task_rate: 0.0 })}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                !(activeState?.config?.auto_assign_tasks ?? true)
                  ? 'bg-[#4F46E5] text-white keep-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Manual user input only — robots wait for your Pickup and Destination"
            >
              Manual
            </button>
          </div>

          {/* Dark Assign Task Button */}
          <button
            type="button"
            onClick={() => {
              const p0 = stationOptions.pickups[0] || [1, 1];
              const d0 = stationOptions.dropoffs[0] || [
                (activeState?.grid.height ?? 20) - 2,
                1,
              ];
              setTaskForm((prev) => ({
                ...prev,
                pickup_row: String(p0[0]),
                pickup_col: String(p0[1]),
                dest_row: String(d0[0]),
                dest_col: String(d0[1]),
              }));
              setAssignModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white keep-white text-xs font-semibold transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Assign Task</span>
          </button>

          {/* Add / Remove Obstacle */}
          <button
            type="button"
            onClick={() => setClickMode((m) => (m === 'obstacle' ? 'none' : 'obstacle'))}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium transition-colors ${
              clickMode === 'obstacle'
                ? 'bg-amber-50 border-amber-400 text-amber-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>Add Obstacle</span>
          </button>
          <button
            type="button"
            onClick={() => setClickMode((m) => (m === 'erase_obstacle' ? 'none' : 'erase_obstacle'))}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium transition-colors ${
              clickMode === 'erase_obstacle'
                ? 'bg-rose-50 border-rose-400 text-rose-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Eraser className="w-3.5 h-3.5" />
            <span>Remove</span>
          </button>
        </div>

        {/* Right Utilities & Counters */}
        <div className="flex items-center gap-2.5 ml-auto">
          <div className="flex bg-slate-100 p-0.5 rounded-lg text-xs font-medium">
            <button
              type="button"
              onClick={() => setViewMode('2d')}
              className={`px-2.5 py-1 rounded-md ${
                viewMode === '2d' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
              }`}
            >
              2D
            </button>
            <button
              type="button"
              onClick={() => setViewMode('3d')}
              className={`px-2.5 py-1 rounded-md ${
                viewMode === '3d' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
              }`}
            >
              3D
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowAdvancedDrawer((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium ${
              showAdvancedDrawer
                ? 'bg-[#EEF2FF] border-indigo-300 text-[#4F46E5]'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Advanced</span>
          </button>

          <button
            type="button"
            onClick={handleShare}
            title="Copy shareable scenario URL"
            className="p-2 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
          >
            <Share2 className="w-3.5 h-3.5" />
          </button>

          <div className="flex items-center gap-3 pl-2 text-xs text-slate-500 font-medium">
            <span>
              Tick: <strong className="font-mono text-slate-900">{activeState?.tick ?? 0}</strong>
            </span>
            <span>
              Robots: <strong className="font-mono text-slate-900">{robots.length}</strong>
            </span>
          </div>
        </div>
      </div>

      {/* Main 65% / 35% Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT SECTION: Warehouse Grid + Legend */}
        <div className="lg:col-span-8 space-y-2.5">
          <div ref={canvasBoxRef} className="ws-card p-4 relative bg-white dark:bg-[#11141C]">
            {/* Legend Strip matching Screenshot 3 */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-2 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-[#F1F5F9] border border-slate-300" /> Empty
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-[#1E293B]" /> Wall
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-[#F59E0B]" /> Obstacle
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-[#CBD5E1]" /> Storage
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-[#34D399]" /> Pickup
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-[#38BDF8]" /> Delivery
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-[#A5B4FC]" /> Path
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-full bg-[#8B5CF6]" /> Robot
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-rose-500/30 border border-rose-500" /> Risk Zone
                </span>
              </div>

              {/* Compact Canvas Controls */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(2.5, z + 0.2))}
                  className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"
                  title="Zoom In"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.6, z - 0.2))}
                  className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"
                  title="Zoom Out"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setPanMode((p) => !p)}
                  className={`p-1.5 rounded-lg border text-xs ${
                    panMode ? 'bg-[#EEF2FF] border-indigo-300 text-[#4F46E5]' : 'border-slate-200 text-slate-500'
                  }`}
                  title="Pan Canvas"
                >
                  <Hand className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="px-2 py-1 rounded-lg border border-slate-200 text-[11px] font-mono text-slate-600 hover:bg-slate-50"
                >
                  1:1
                </button>
                <button
                  type="button"
                  onClick={handleToggleFullscreen}
                  className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"
                  title="Toggle Fullscreen"
                >
                  {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            {/* Interactive 2-Click Pick Guide */}
            {clickMode === 'assign_robot' && (
              <div className="mb-3 px-3.5 py-2 rounded-xl bg-[#EEF2FF] border border-indigo-200 flex items-center justify-between text-xs text-[#4F46E5] font-medium">
                <span>
                  {manualDraft.step === 'pickup'
                    ? 'Step 1: Click any traversable Pickup cell on the grid.'
                    : `Step 2: Pickup set at (${manualDraft.pickup?.[0]}, ${manualDraft.pickup?.[1]}). Now click the Destination cell on the grid.`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setClickMode('none');
                    setManualDraft({ pickup: null, dest: null, step: 'pickup' });
                  }}
                  className="text-slate-600 hover:text-slate-900 underline"
                >
                  Cancel
                </button>
              </div>
            )}

            {/* Canvas Container */}
            <div className="relative w-full h-[500px] sm:h-[540px] rounded-xl overflow-hidden bg-slate-50">
              {viewMode === '2d' ? (
                <WarehouseCanvas
                  state={activeState}
                  onCellClick={handleCellClick}
                  clickMode={clickMode}
                  selectedRobotId={selectedRobotId}
                  onSelectRobot={(id) => setSelectedRobotId(id)}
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
              ) : (
                <Warehouse3D
                  state={activeState}
                  selectedRobotId={selectedRobotId}
                  onSelectRobot={(id) => setSelectedRobotId(id)}
                  isFullscreen={isFullscreen}
                  onToggleFullscreen={handleToggleFullscreen}
                />
              )}

              {/* Hover coordinate / heatmap tooltip */}
              {hoverCellInfo && (
                <div className="pointer-events-none absolute bottom-3 left-3 px-2.5 py-1.5 rounded-lg bg-slate-900/90 text-white keep-white text-[11px] font-mono">
                  Cell ({hoverCellInfo.row}, {hoverCellInfo.col})
                  {heatmapMode !== 'none' &&
                    ` · heat=${hoverCellInfo.heatValue.toFixed(1)} · waits=${hoverCellInfo.waitTicks}`}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-500">
            <span>
              Click any robot to view its details and path. Use Add/Remove Obstacle to edit the map live; affected paths re-plan automatically.
            </span>
            {replayFrames.length > 1 && (
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px]">Replay:</span>
                <input
                  type="range"
                  min={0}
                  max={replayFrames.length - 1}
                  value={replayIndex ?? replayFrames.length - 1}
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    setReplayIndex(idx === replayFrames.length - 1 ? null : idx);
                  }}
                  className="w-28 accent-[#4F46E5]"
                />
                {replayIndex !== null && (
                  <button
                    type="button"
                    onClick={() => setReplayIndex(null)}
                    className="text-[11px] font-semibold text-[#4F46E5]"
                  >
                    Live
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT SECTION: Selected Robot Panel + Dark Navy Live Simulation Log */}
        <div className="lg:col-span-4 space-y-4">
          {/* Selected Robot Inspector Card */}
          <div className="ws-card p-5">
            {!selectedRobot ? (
              <div className="py-5 text-center text-xs text-slate-500">
                Select a robot on the map to view its details, path, and live stats.
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold text-white keep-white"
                      style={{ backgroundColor: selectedRobot.failed ? '#64748B' : '#4F46E5' }}
                    >
                      {String(selectedRobot.id).padStart(3, '0')}
                    </span>
                    <div>
                      <div className="text-sm font-semibold text-slate-900">
                        R{String(selectedRobot.id).padStart(3, '0')}
                      </div>
                      <div className="text-[11px] text-slate-500 capitalize">
                        {selectedRobot.failed ? 'Disabled (Static Obstacle)' : selectedRobot.state.replace(/_/g, ' ')}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.disableRobot(selectedRobot.id, !selectedRobot.failed);
                      await refresh();
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                      selectedRobot.failed
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100'
                    }`}
                  >
                    {selectedRobot.failed ? 'Re-enable' : 'Disable Robot'}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs pt-2 border-t border-slate-100">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Position</span>
                    <span className="font-mono font-medium">
                      ({selectedRobot.row}, {selectedRobot.col})
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Destination</span>
                    <span className="font-mono font-medium">
                      {selectedRobot.goal ? `(${selectedRobot.goal[0]}, ${selectedRobot.goal[1]})` : '—'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Task</span>
                    <span className="font-medium">
                      {selectedRobot.task_id ? `T${String(selectedRobot.task_id).padStart(3, '0')}` : '—'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Remaining</span>
                    <span className="font-mono font-medium">{selectedRobot.path?.length ?? 0} cells</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Battery</span>
                    <span className="font-mono font-medium">
                      {(selectedRobot.battery_pct ?? 100).toFixed(0)}%
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Wait Ticks</span>
                    <span className="font-mono font-medium">{selectedRobot.metrics?.total_wait ?? 0}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Re-plans</span>
                    <span className="font-mono font-medium">{selectedRobot.replan_count ?? 0}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Distance</span>
                    <span className="font-mono font-medium">
                      {Math.round(selectedRobot.metrics?.total_distance ?? 0)}
                    </span>
                  </div>
                </div>

                {/* Explainable Decision / Why Did It Wait */}
                {selectedRobot.decision && (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                    <div className="font-semibold text-slate-800 flex items-center justify-between">
                      <span>Planner Decision</span>
                      {selectedRobot.last_replan_ms ? (
                        <span className="font-mono text-[10px] text-[#4F46E5]">
                          replan {selectedRobot.last_replan_ms.toFixed(2)} ms
                        </span>
                      ) : null}
                    </div>
                    <p className="text-slate-600">{selectedRobot.decision.summary}</p>
                    {selectedRobot.decision.reason && (
                      <p className="text-[11px] text-slate-500">Reason: {selectedRobot.decision.reason}</p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Compact AI-Assisted Adaptive Path Planning & Decision Log Card */}
          <div className="ws-card p-4 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-[#4F46E5]" />
                <span className="font-semibold text-slate-900">AI-Assisted Adaptive Planning</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                    activeState?.ai_assistance?.enabled
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {activeState?.ai_assistance?.enabled ? 'ON' : 'OFF'}
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  handleConfigure({
                    ml_enabled: !Boolean(activeState?.ai_assistance?.enabled),
                  })
                }
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                  activeState?.ai_assistance?.enabled
                    ? 'bg-slate-900 border-slate-900 text-white keep-white'
                    : 'bg-[#4F46E5] border-[#4F46E5] text-white keep-white'
                }`}
              >
                {activeState?.ai_assistance?.enabled ? 'Disable AI' : 'Enable AI'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] pt-1 border-t border-slate-100">
              <div className="flex justify-between">
                <span className="text-slate-500">Algorithm</span>
                <span className="font-mono font-medium text-slate-800">
                  {activeState?.config?.planner ?? 'astar'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">ML Model</span>
                <span className="font-mono font-medium text-slate-800">
                  {activeState?.ai_assistance?.loaded_model ?? 'random_forest'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Readiness</span>
                <span className="font-mono text-[#059669]">
                  {activeState?.ai_assistance?.model_ready === false ? 'Fallback' : 'Loaded (5t)'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Latency / Replans</span>
                <span className="font-mono text-slate-800">
                  {(activeState?.ai_assistance?.prediction_latency_ms ?? 0).toFixed(2)}ms ·{' '}
                  {activeState?.ml_warnings_count ?? 0}
                </span>
              </div>
            </div>

            {(() => {
              const topPred = activeState?.ml_predictions?.[0];
              const latestDec = activeState?.ai_assistance?.latest_decision;
              if (!topPred && !latestDec) {
                return (
                  <div className="text-[11px] text-slate-400">
                    {activeState?.ai_assistance?.enabled
                      ? 'Monitoring nearby trajectories (5-tick horizon) — no elevated risk.'
                      : 'Switch Algo to AI-Assisted A*/Dijkstra or click Enable AI.'}
                  </div>
                );
              }
              return (
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1 text-[11px]">
                  <div className="flex items-center justify-between font-semibold text-slate-800">
                    <span>
                      {latestDec
                        ? `${latestDec.robot_ids} · ${latestDec.selected_action}`
                        : `R${String(topPred?.robot_a_id).padStart(3, '0')} & R${String(topPred?.robot_b_id).padStart(3, '0')}`}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono text-[10px] ${
                        (latestDec?.conflict_probability ?? topPred?.conflict_probability ?? 0) >= 0.5
                          ? 'bg-rose-100 text-rose-700'
                          : 'bg-amber-100 text-amber-700'
                      }`}
                    >
                      {(((latestDec?.conflict_probability ?? topPred?.conflict_probability ?? 0) as number) * 100).toFixed(0)}% risk
                    </span>
                  </div>
                  {(latestDec?.conflict_cell || topPred?.estimated_conflict_cell) && (
                    <div className="font-mono text-[10.5px] text-slate-500">
                      Conflict cell: ({(latestDec?.conflict_cell || topPred?.estimated_conflict_cell).join(', ')}) &middot;{' '}
                      {latestDec?.conflict_type || topPred?.conflict_type}
                    </div>
                  )}
                  {latestDec?.reason && (
                    <div className="text-slate-600 leading-snug">{latestDec.reason}</div>
                  )}
                </div>
              );
            })()}

            {/* Expandable AI Decision Log */}
            <div className="pt-1 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowAiLog((v) => !v)}
                className="w-full flex items-center justify-between text-[11px] font-semibold text-[#4F46E5] hover:underline"
              >
                <span>AI Decision Log ({activeState?.ai_decision_log?.length ?? 0} entries)</span>
                <span>{showAiLog ? 'Hide' : 'Expand'}</span>
              </button>
              {showAiLog && (
                <div className="mt-2 max-h-[180px] overflow-y-auto space-y-1.5 pr-1">
                  {(activeState?.ai_decision_log ?? []).length === 0 ? (
                    <div className="text-[11px] text-slate-400">No AI intervention decisions recorded yet.</div>
                  ) : (
                    [...(activeState?.ai_decision_log ?? [])].reverse().slice(0, 15).map((d, i) => (
                      <div key={`${d.tick}-${i}`} className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-[10.5px] space-y-0.5">
                        <div className="flex items-center justify-between font-mono font-semibold text-slate-800">
                          <span>Tick {d.tick} &middot; {d.robot_ids}</span>
                          <span className="text-[#4F46E5]">{d.selected_action}</span>
                        </div>
                        <div className="text-slate-500">
                          Risk {(d.conflict_probability * 100).toFixed(0)}% ({d.conflict_type})
                        </div>
                        <div className="text-slate-600">{d.reason}</div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Dark Navy Live Simulation Log Panel matching Screenshot 3 */}
          <div className="rounded-2xl bg-[#0F172A] border border-slate-800 p-4 shadow-sm text-slate-200 dark-terminal keep-dark">
            <div className="flex items-center justify-between pb-3 mb-2 border-b border-slate-800">
              <span className="text-sm font-semibold text-white keep-white">
                Live Simulation Log
              </span>
              <span className="text-xs font-mono text-slate-400">
                {logEntries.length} events
              </span>
            </div>
            <div className="h-[340px] overflow-y-auto space-y-1.5 font-mono text-[11.5px] leading-relaxed pr-1">
              {logEntries.map((item) => (
                <div key={item.id} className={item.badgeColor}>
                  {item.text}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Collapsible Advanced Configuration & Labs Drawer */}
      {showAdvancedDrawer && (
        <div className="ws-card p-5 grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Fleet & Coordination */}
          <div className="space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-[#4F46E5]" /> Coordination &amp; Fleet
            </div>
            <label className="block text-xs text-slate-600">
              Fleet Size ({activeState?.config?.num_robots ?? 4} robots)
              <input
                type="range"
                min={1}
                max={30}
                value={activeState?.config?.num_robots ?? 4}
                onChange={(e) => handleConfigure({ num_robots: Number(e.target.value) })}
                className="w-full mt-1 accent-[#4F46E5]"
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-slate-600">
                Coordination
                <select
                  value={activeState?.config?.coordination ?? 'swarm'}
                  onChange={(e) => handleConfigure({ coordination: e.target.value })}
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
                >
                  <option value="swarm">SWARM</option>
                  <option value="naive">NAIVE</option>
                </select>
              </label>
              <label className="text-xs text-slate-600">
                Task Allocator
                <select
                  value={activeState?.config?.allocation ?? 'nearest'}
                  onChange={(e) => handleConfigure({ allocation: e.target.value })}
                  className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
                >
                  {allocatorOptions.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button
              type="button"
              onClick={handleStartGuidedDemo}
              className="w-full py-2 px-3 rounded-xl bg-[#4F46E5] hover:bg-indigo-700 text-white keep-white text-xs font-medium"
            >
              Launch 60-Second Guided Demo
            </button>
          </div>

          {/* Heatmap & Debugger Layers */}
          <div className="space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#4F46E5]" /> Heatmaps &amp; Debugger
            </div>
            <label className="block text-xs text-slate-600">
              Congestion Heatmap Layer
              <select
                value={heatmapMode}
                onChange={(e) => setHeatmapMode(e.target.value as any)}
                className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
              >
                <option value="none">Off</option>
                <option value="congestion">Congestion (Waits + Conflicts)</option>
                <option value="waiting">Waiting Time</option>
                <option value="conflicts">Conflicts Prevented</option>
                <option value="movement">Traffic Density</option>
                <option value="deadlock">Deadlock Hotspots</option>
                <option value="energy">Energy Consumption</option>
              </select>
            </label>
            {heatmapMode !== 'none' && (
              <div className="text-[11px] text-slate-500 flex items-center justify-between">
                <span>Legend: Low (Green) -&gt; Medium (Amber) -&gt; High (Red)</span>
                <input
                  type="range"
                  min={0.2}
                  max={0.9}
                  step={0.1}
                  value={heatmapOpacity}
                  onChange={(e) => setHeatmapOpacity(Number(e.target.value))}
                  className="w-20 accent-[#4F46E5]"
                />
              </div>
            )}
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowDebugger((v) => !v)}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border text-xs font-medium ${
                  showDebugger ? 'bg-[#EEF2FF] border-indigo-300 text-[#4F46E5]' : 'border-slate-200 text-slate-700'
                }`}
              >
                <Bug className="w-3.5 h-3.5" />
                <span>Debugger Overlay</span>
              </button>
              <button
                type="button"
                onClick={() => setShowTrail((v) => !v)}
                className={`flex-1 py-2 px-3 rounded-xl border text-xs font-medium ${
                  showTrail ? 'bg-[#EEF2FF] border-indigo-300 text-[#4F46E5]' : 'border-slate-200 text-slate-700'
                }`}
              >
                Travel Trails
              </button>
            </div>
            {(activeState?.bottleneck_insights?.length ?? 0) > 0 && (
              <div className="text-[11px] text-slate-500">
                Top Bottlenecks:{' '}
                {activeState?.bottleneck_insights
                  ?.slice(0, 5)
                  .map((b) => `(${b.row},${b.col}):${b.total_congestion ?? b.wait_ticks}`)
                  .join(', ')}
              </div>
            )}
          </div>

          {/* Battery & Bulk Queue */}
          <div className="space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Box className="w-3.5 h-3.5 text-[#4F46E5]" /> Bulk Order Queue &amp; Battery
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={50}
                value={bulkCount}
                onChange={(e) => setBulkCount(Number(e.target.value))}
                className="w-16 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-mono"
              />
              <select
                value={bulkMode}
                onChange={(e) => setBulkMode(e.target.value as any)}
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
              >
                <option value="when_each_free">Start as each robot frees</option>
                <option value="when_all_free">Wait until all robots free</option>
                <option value="queue">Hold in queue</option>
              </select>
              <button
                type="button"
                onClick={async () => {
                  await api.createBulkOrders(bulkCount, undefined, bulkMode);
                  await refresh();
                  showToast(`Queued ${bulkCount} bulk orders`);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#059669] text-white keep-white text-xs font-medium"
              >
                Queue
              </button>
            </div>
            <label className="flex items-center justify-between text-xs text-slate-700 pt-1">
              <span className="inline-flex items-center gap-1.5">
                <BatteryCharging className="w-3.5 h-3.5 text-[#4F46E5]" /> Battery-Aware Routing
              </span>
              <input
                type="checkbox"
                checked={activeState?.config?.battery_enabled ?? true}
                onChange={(e) => handleConfigure({ battery_enabled: e.target.checked })}
                className="accent-[#4F46E5]"
              />
            </label>
          </div>
        </div>
      )}

      {/* Assign Task Modal */}
      {assignModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="ws-card w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Assign Delivery Task</h3>
              <button type="button" onClick={() => setAssignModalOpen(false)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={handleQuickAssignModal} className="space-y-3 text-xs">
              <label className="block text-slate-600">
                Robot
                <select
                  value={taskForm.robot_id}
                  onChange={(e) => setTaskForm({ ...taskForm, robot_id: e.target.value })}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                >
                  <option value="">Auto-Select Best Robot</option>
                  {robots.map((r) => (
                    <option key={r.id} value={r.id}>
                      R{String(r.id).padStart(3, '0')} ({r.state})
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-slate-600 font-medium">
                    Pickup Station Preset
                    <select
                      value={`${taskForm.pickup_row},${taskForm.pickup_col}`}
                      onChange={(e) => {
                        const [r, c] = e.target.value.split(',');
                        setTaskForm({ ...taskForm, pickup_row: r, pickup_col: c });
                      }}
                      className="mt-1 w-full px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white font-mono"
                    >
                      {stationOptions.pickups.map(([r, c]) => (
                        <option key={`p-${r}-${c}`} value={`${r},${c}`}>
                          Storage ({r}, {c})
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <label className="text-[11px] text-slate-500">
                      Pickup Row
                      <input
                        type="number"
                        min={0}
                        max={(activeState?.grid.height ?? 20) - 1}
                        value={taskForm.pickup_row}
                        onChange={(e) => setTaskForm({ ...taskForm, pickup_row: e.target.value })}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono text-xs"
                      />
                    </label>
                    <label className="text-[11px] text-slate-500">
                      Pickup Col
                      <input
                        type="number"
                        min={0}
                        max={(activeState?.grid.width ?? 30) - 1}
                        value={taskForm.pickup_col}
                        onChange={(e) => setTaskForm({ ...taskForm, pickup_col: e.target.value })}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono text-xs"
                      />
                    </label>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-slate-600 font-medium">
                    Destination Preset
                    <select
                      value={`${taskForm.dest_row},${taskForm.dest_col}`}
                      onChange={(e) => {
                        const [r, c] = e.target.value.split(',');
                        setTaskForm({ ...taskForm, dest_row: r, dest_col: c });
                      }}
                      className="mt-1 w-full px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white font-mono"
                    >
                      {stationOptions.dropoffs.map(([r, c]) => (
                        <option key={`d-${r}-${c}`} value={`${r},${c}`}>
                          Dropoff ({r}, {c})
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <label className="text-[11px] text-slate-500">
                      Dest Row
                      <input
                        type="number"
                        min={0}
                        max={(activeState?.grid.height ?? 20) - 1}
                        value={taskForm.dest_row}
                        onChange={(e) => setTaskForm({ ...taskForm, dest_row: e.target.value })}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono text-xs"
                      />
                    </label>
                    <label className="text-[11px] text-slate-500">
                      Dest Col
                      <input
                        type="number"
                        min={0}
                        max={(activeState?.grid.width ?? 30) - 1}
                        value={taskForm.dest_col}
                        onChange={(e) => setTaskForm({ ...taskForm, dest_col: e.target.value })}
                        className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono text-xs"
                      />
                    </label>
                  </div>
                </div>
              </div>
              <label className="block text-slate-600">
                Priority
                <select
                  value={taskForm.priority}
                  onChange={(e) => setTaskForm({ ...taskForm, priority: Number(e.target.value) })}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                >
                  <option value={1}>Low</option>
                  <option value={2}>Medium</option>
                  <option value={3}>High</option>
                  <option value={4}>Critical</option>
                </select>
              </label>
              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setAssignModalOpen(false);
                    setClickMode('assign_robot');
                    setManualDraft({ pickup: null, dest: null, step: 'pickup' });
                    showToast('Click pickup cell then destination cell on grid');
                  }}
                  className="text-[#4F46E5] font-medium hover:underline"
                >
                  Pick on Grid Instead
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setAssignModalOpen(false)}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-600"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-[#4F46E5] text-white keep-white font-semibold"
                  >
                    Assign
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
