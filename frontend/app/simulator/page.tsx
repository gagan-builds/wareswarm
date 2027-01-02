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
import RobotStateTable from '../../components/RobotStateTable';
import AlgorithmInspector, { type ReplayVisualState } from '../../components/AlgorithmInspector';
import type { AlgoCatalogEntry, AlgoTrace, ManualPickDraft, ScenarioMeta, SimEvent, SimState } from '../../lib/types';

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

function formatEventLine(ev: SimEvent): { badgeColor: string; tag: string; text: string } {
  const rCode = ev.robot_id !== undefined ? `R${String(ev.robot_id).padStart(3, '0')}` : '';
  const tCode = ev.task_id !== undefined ? `T${String(ev.task_id).padStart(3, '0')}` : '';
  const tickStr = `t=${String(ev.tick).padStart(3, '0')}`;

  switch (ev.type) {
    case 'scenario_init':
      return { badgeColor: 'text-sky-400', tag: 'INIT', text: `${tickStr}  INIT      ${ev.details || 'Scenario initialized'}` };
    case 'robot_created':
      return { badgeColor: 'text-slate-400', tag: 'INIT', text: `${tickStr}  INIT      ${ev.details || `${rCode} initialized`}` };
    case 'task_assigned':
      return { badgeColor: 'text-sky-400', tag: 'ASSIGN', text: `${tickStr}  ASSIGN    ${ev.details || `${rCode} ${tCode}`}` };
    case 'pickup':
      return { badgeColor: 'text-emerald-400', tag: 'PICKUP', text: `${tickStr}  PICKUP    ${rCode} loaded ${tCode}` };
    case 'task_completed':
      return { badgeColor: 'text-emerald-400', tag: 'DONE', text: `${tickStr}  DONE      ${rCode} delivered ${tCode}` };
    case 'collision':
      return { badgeColor: 'text-rose-400', tag: 'COLLIDE', text: `${tickStr}  COLLIDE   ${ev.collision || rCode}` };
    case 'conflict_resolved':
      return { badgeColor: 'text-amber-300', tag: 'WAIT', text: `${tickStr}  WAIT      ${rCode} conflict prevented` };
    case 'dynamic_obstacle':
      return { badgeColor: 'text-rose-400', tag: 'BLOCK', text: `${tickStr}  BLOCK     ${ev.details || 'Dynamic obstacle detected'}` };
    case 'replan':
      return { badgeColor: 'text-sky-300', tag: 'REPLAN', text: `${tickStr}  REPLAN    ${ev.details || `${rCode} alternative route`}` };
    case 'deadlock_detected':
      return { badgeColor: 'text-rose-400', tag: 'CYCLE', text: `${tickStr}  CYCLE     ${ev.details || `Deadlock ${rCode}`}` };
    case 'deadlock_yielding':
      return { badgeColor: 'text-emerald-400', tag: 'YIELD', text: `${tickStr}  YIELD     ${ev.details || `${rCode} moving to passing bay`}` };
    case 'deadlock_resolved':
      return { badgeColor: 'text-emerald-300', tag: 'CLEAR', text: `${tickStr}  CLEAR     ${ev.details || 'Circular dependency resolved'}` };
    case 'urgent_order_released':
      return { badgeColor: 'text-amber-300', tag: 'URGENT', text: `${tickStr}  URGENT    ${ev.details || `${tCode} released`}` };
    case 'battery_low_reroute':
    case 'charging_started':
    case 'charging_completed':
      return { badgeColor: 'text-emerald-300', tag: 'POWER', text: `${tickStr}  POWER     ${ev.details || `${rCode} ${ev.type.replace(/_/g, ' ')}`}` };
    case 'ml_conflict_warning':
      return { badgeColor: 'text-indigo-300', tag: 'ML-RISK', text: `${tickStr}  ML-RISK   ${ev.details || `${rCode} conflict warning`}` };
    case 'simulation_completed':
      return { badgeColor: 'text-emerald-400', tag: 'STOP', text: `${tickStr}  STOP      ${ev.details || 'All orders processed'}` };
    case 'robot_disabled':
    case 'cargo_handoff':
      return { badgeColor: 'text-rose-300', tag: 'FAULT', text: `${tickStr}  FAULT     ${ev.details || `${rCode} ${ev.type}`}` };
    default:
      return {
        badgeColor: 'text-slate-300',
        tag: ev.type.toUpperCase().slice(0, 8),
        text: `${tickStr}  ${ev.type.toUpperCase().slice(0, 8).padEnd(8)}  ${ev.details || rCode}`,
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
  const [showPaths, setShowPaths] = useState(true);
  const [showSearch, setShowSearch] = useState(false);
  const [replayVisual, setReplayVisual] = useState<ReplayVisualState | null>(null);
  const [pinnedTrace, setPinnedTrace] = useState<AlgoTrace | null>(null);
  const [pinnedEventId, setPinnedEventId] = useState<string | null>(null);
  const [showAiLog, setShowAiLog] = useState(false);
  const [showAiCard, setShowAiCard] = useState(false);
  const [algoCatalog, setAlgoCatalog] = useState<Record<string, AlgoCatalogEntry>>({});
  const [inspectorAlgoKey, setInspectorAlgoKey] = useState<string>('auto');
  const [logFilter, setLogFilter] = useState<
    | 'all'
    | 'path_planning'
    | 'task_assignment'
    | 'conflict'
    | 'deadlock'
    | 'replanning'
    | 'ml_predictions'
    | 'task_completion'
  >('all');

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

  // Load scenarios, inspector catalog & shared link parameters once
  useEffect(() => {
    api.getScenarios()
      .then((res) => setScenarios(res.scenarios || []))
      .catch(() => {});

    api.getInspectorCatalog()
      .then((res) => setAlgoCatalog(res.algorithms || {}))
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

  // Keep scenario dropdown synced with backend state
  useEffect(() => {
    if (activeState?.config?.scenario_id) {
      setSelectedScenarioId(activeState.config.scenario_id);
    }
  }, [activeState?.config?.scenario_id]);

  // Keyboard shortcuts: Space = Start/Pause/Resume, Right Arrow = Single Step
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        setReplayIndex(null);
        if (activeState?.running && !activeState?.paused) {
          api.pause().then(refresh).catch(() => {});
        } else if (activeState?.paused) {
          api.resume().then(refresh).catch(() => {});
        } else {
          api.start().then(refresh).catch(() => {});
        }
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        setReplayIndex(null);
        api.step().then(refresh).catch(() => {});
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeState?.running, activeState?.paused, refresh]);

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
    if (!document.fullscreenElement && !isFullscreen) {
      if (el.requestFullscreen) {
        el.requestFullscreen()
          .then(() => {
            setIsFullscreen(true);
            setPan({ x: 0, y: 0 });
          })
          .catch(() => {
            setIsFullscreen(true);
            setPan({ x: 0, y: 0 });
          });
      } else {
        setIsFullscreen(true);
        setPan({ x: 0, y: 0 });
      }
    } else if (document.fullscreenElement) {
      document.exitFullscreen?.()
        .then(() => {
          setIsFullscreen(false);
          setPan({ x: 0, y: 0 });
        })
        .catch(() => {
          setIsFullscreen(false);
        });
    } else {
      setIsFullscreen(false);
      setPan({ x: 0, y: 0 });
    }
  };

  useEffect(() => {
    const onFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      setPan({ x: 0, y: 0 });
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
    window.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
      window.removeEventListener('keydown', onEsc);
    };
  }, []);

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

  // Combined initial + live log lines + Section 13 category filtering
  const filteredRawEvents = useMemo(() => {
    const evs = activeState?.events ?? [];
    if (logFilter === 'all') return evs;
    return evs.filter((e) => {
      const alg = e.algorithm || '';
      switch (logFilter) {
        case 'path_planning':
          return e.type === 'path_planned' || alg === 'astar' || alg === 'dijkstra' || alg === 'ai_astar' || alg === 'ai_dijkstra';
        case 'task_assignment':
          return e.type === 'task_assigned' || e.type === 'urgent_order_released' || e.type === 'pickup' || alg === 'task_allocation';
        case 'conflict':
          return e.type === 'conflict_resolved' || e.type === 'collision' || alg === 'collision_avoidance';
        case 'deadlock':
          return e.type === 'deadlock_detected' || e.type === 'deadlock_yielding' || e.type === 'deadlock_resolved';
        case 'replanning':
          return e.type === 'replan' || e.type === 'dynamic_obstacle' || alg === 'dynamic_replan';
        case 'ml_predictions':
          return e.type === 'ml_conflict_warning' || alg === 'ml_conflict';
        case 'task_completion':
          return e.type === 'task_completed' || e.type === 'simulation_completed' || alg === 'task_completion';
        default:
          return true;
      }
    });
  }, [activeState?.events, logFilter]);

  const logEntries = useMemo(() => {
    const formatted = filteredRawEvents.slice().reverse().map((ev, i) => ({
      id: ev.trace_id || `${ev.tick}-${ev.type}-${ev.robot_id ?? 'f'}-${i}`,
      ev,
      ...formatEventLine(ev),
    }));
    if (formatted.length === 0 && activeState && logFilter === 'all') {
      return [
        {
          id: 'boot-init',
          ev: null as SimEvent | null,
          badgeColor: 'text-slate-300',
          tag: 'INIT',
          text: `t=000  INIT      Warehouse initialized · ${robots.length} robots (${activeState.grid.width}x${activeState.grid.height})`,
        },
        ...(activeState.tasks || []).slice(0, 4).map((t, idx) => ({
          id: `boot-t-${idx}`,
          ev: null as SimEvent | null,
          badgeColor: 'text-sky-400',
          tag: 'QUEUE',
          text: `t=000  QUEUE     T${String(t.task_id).padStart(3, '0')} (${t.pickup[1]},${t.pickup[0]}) -> (${t.dropoff[1]},${t.dropoff[0]})`,
        })),
      ];
    }
    return formatted;
  }, [filteredRawEvents, activeState, robots.length, logFilter]);

  const handleInspectEvent = (entryId: string, ev: SimEvent | null) => {
    if (!ev) return;
    setPinnedEventId(entryId);
    if (ev.robot_id !== undefined) {
      setSelectedRobotId(ev.robot_id);
    }
    const traces = activeState?.algo_inspector?.recent_traces ?? [];
    let matched =
      (ev.trace_id ? traces.find((t) => t.event_id === ev.trace_id) : undefined) ||
      traces.find((t) => t.tick === ev.tick && t.robot_id === ev.robot_id && (!ev.algorithm || t.algorithm === ev.algorithm)) ||
      (ev.algorithm ? traces.find((t) => t.tick === ev.tick && t.algorithm === ev.algorithm) : undefined);

    if (!matched && ev.algorithm) {
      const catEntry = algoCatalog[ev.algorithm];
      const defBranch = catEntry ? Object.keys(catEntry.branches)[0] || '' : '';
      const defRange = catEntry && defBranch ? catEntry.branches[defBranch] : ([1, 1] as [number, number]);
      const evtSummary = String(ev.details || `Executed ${ev.algorithm} at tick ${ev.tick}.`);
      matched = {
        event_id: String(ev.trace_id || entryId),
        tick: ev.tick,
        algorithm: ev.algorithm,
        algorithm_key: ev.algorithm,
        algorithm_name: catEntry?.label || ev.algorithm,
        source_file: catEntry?.source_file || 'app/swarm/coordinator.py',
        function: ev.function_name || catEntry?.function || `${ev.algorithm}()`,
        function_name: ev.function_name || catEntry?.function || `${ev.algorithm}()`,
        line_number: defRange[0],
        decision_branch: defBranch,
        highlight_lines: defRange,
        highlight_tone: ev.type.includes('deadlock') || ev.type === 'collision' ? 'red' : ev.type === 'replan' ? 'orange' : ev.type === 'ml_conflict_warning' ? 'purple' : 'blue',
        robot_id: ev.robot_id ?? null,
        task_id: ev.task_id ?? null,
        event_type: ev.type,
        decision: String(ev.selected_action || evtSummary),
        explanation: evtSummary,
        summary: evtSummary,
        variables: {
          current_tick: ev.tick,
          ...(ev.robot_id !== undefined ? { robot_id: `R${String(ev.robot_id).padStart(3, '0')}` } : {}),
          ...(ev.task_id !== undefined ? { task_id: `T${String(ev.task_id).padStart(3, '0')}` } : {}),
          ...(ev.selected_action ? { selected_action: String(ev.selected_action) } : {}),
          ...(ev.outcome ? { outcome: String(ev.outcome) } : {}),
        },
      };
    }
    if (matched) {
      setPinnedTrace(matched);
    }
  };

  const handleExportCsv = () => {
    const evs = activeState?.events ?? [];
    const header = 'tick,event_type,robot_id,task_id,algorithm,function_name,selected_action,outcome,details\n';
    const rows = evs
      .map((ev) => {
        const det = String(ev.details ?? '').replace(/"/g, '""');
        const act = String(ev.selected_action ?? '').replace(/"/g, '""');
        const out = String(ev.outcome ?? '').replace(/"/g, '""');
        return `${ev.tick},${ev.type},${ev.robot_id ?? ''},${ev.task_id ?? ''},${ev.algorithm ?? ''},${ev.function_name ?? ''},"${act}","${out}","${det}"`;
      })
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wareswarm-events-tick-${activeState?.tick ?? 0}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportTracesJson = async () => {
    try {
      let traces = activeState?.algo_inspector?.recent_traces ?? [];
      try {
        const res = await api.getTraces(250);
        if (res?.traces?.length) traces = res.traces;
      } catch {
        // Use in-memory snapshot traces if REST endpoint unreachable
      }
      const payload = {
        tick: activeState?.tick ?? 0,
        scenario_id: activeState?.config?.scenario_id ?? selectedScenarioId,
        planner: activeState?.config?.planner ?? currentPlanner,
        tracing_enabled: activeState?.algo_inspector?.tracing_enabled ?? true,
        tracing_overhead_ms: activeState?.algo_inspector?.tracing_overhead_ms ?? 0,
        count: traces.length,
        traces,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `wareswarm-traces-tick-${activeState?.tick ?? 0}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showToast('Failed to export JSON traces');
    }
  };

  const breakOnDeadlock = Boolean(activeState?.config?.break_on_deadlock);
  const activeBreakpoint = activeState?.active_breakpoint ?? null;
  const isDeadlockBreakpoint = Boolean((activeState?.festival_state?.deadlock_breakpoint_hit || activeBreakpoint?.type === 'deadlock') && activeState?.paused);
  const breakpointLabelMap: Record<string, { label: string; dot: string; text: string }> = {
    deadlock: { label: 'Deadlock breakpoint', dot: 'bg-rose-500', text: 'text-rose-600' },
    conflict: { label: 'Conflict breakpoint', dot: 'bg-amber-500', text: 'text-amber-700' },
    replan: { label: 'Re-plan breakpoint', dot: 'bg-orange-500', text: 'text-orange-700' },
    ml_intervention: { label: 'ML breakpoint', dot: 'bg-purple-500', text: 'text-purple-700' },
    task_completion: { label: 'Completion breakpoint', dot: 'bg-emerald-500', text: 'text-emerald-700' },
  };
  const totalOrdersCount = Math.max(activeState?.tasks?.length ?? 0, (activeState?.metrics?.tasks_completed ?? 0) + (activeState?.metrics?.tasks_pending ?? 0) + (activeState?.metrics?.tasks_in_flight ?? 0));
  const statusBadge =
    activeState?.paused && activeBreakpoint && breakpointLabelMap[activeBreakpoint.type]
      ? breakpointLabelMap[activeBreakpoint.type]
      : isDeadlockBreakpoint
      ? { label: 'Deadlock breakpoint', dot: 'bg-rose-500', text: 'text-rose-600' }
      : activeState?.festival_state?.completed_stopped
      ? { label: 'Completed', dot: 'bg-emerald-500', text: 'text-emerald-700' }
      : activeState?.running && !activeState?.paused
      ? { label: 'Running', dot: 'bg-emerald-500', text: 'text-emerald-700' }
      : { label: 'Paused', dot: 'bg-indigo-500', text: 'text-slate-600' };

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
            <span>
              {activeState?.paused ? 'Resume' : 'Start'}
            </span>
            </button>
          )}

          {/* Step, Next Event & Reset */}
          <button
            type="button"
            onClick={() => {
              setReplayIndex(null);
              api.step()
                .then(refresh)
                .catch((e: any) => showToast(e?.message || 'Unable to step simulation (backend unreachable)'));
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>

          {/* Divider + Speed */}
          <div className="h-5 w-px bg-slate-200 mx-0.5 hidden sm:block" />
          <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-lg">
            {[
              { label: 'Slow', val: 0.5 },
              { label: '1x', val: 1.0 },
              { label: '2x', val: 2.0 },
              { label: '4x', val: 4.0 },
            ].map((sp) => {
              const active = Math.abs(activeSpeed - sp.val) < 0.35;
              return (
                <button
                  key={sp.label}
                  type="button"
                  onClick={() => handleSpeedPreset(sp.val)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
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

          {/* Algorithm Selector */}
          <select
            value={currentPlanner}
            onChange={(e) => handleConfigure({ planner: e.target.value })}
            aria-label="Pathfinding Algorithm"
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/30"
          >
            {plannerOptions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          {/* Scenario Preset Selector */}
          <select
            value={selectedScenarioId}
            onChange={(e) => handleLoadScenario(e.target.value)}
            aria-label="Scenario Selector"
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 max-w-[210px] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/30"
          >
            {scenarios.length > 0 ? (
              scenarios.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.title}
                </option>
              ))
            ) : (
              <>
                <option value="small_warehouse_demo">1. Small Warehouse Demo</option>
                <option value="autonomous_festival_sale">16. Autonomous Festival Sale Warehouse</option>
              </>
            )}
          </select>

          {/* Auto vs Manual Task Input Toggle */}
          <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-lg">
            <span className="text-[11px] font-medium text-slate-500 px-1.5">Tasks</span>
            <button
              type="button"
              onClick={() => handleConfigure({ auto_assign_tasks: true, task_rate: selectedScenarioId === 'autonomous_festival_sale' ? 0.0 : 0.45 })}
              className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                (activeState?.config?.auto_assign_tasks ?? true)
                  ? 'bg-[#4F46E5] text-white keep-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Auto
            </button>
            <button
              type="button"
              onClick={() => handleConfigure({ auto_assign_tasks: false, task_rate: 0.0 })}
              className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                !(activeState?.config?.auto_assign_tasks ?? true)
                  ? 'bg-[#4F46E5] text-white keep-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Manual
            </button>
          </div>

          {/* Break on deadlock & Paths checkboxes */}
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer select-none px-1">
            <input
              type="checkbox"
              checked={breakOnDeadlock}
              onChange={(e) => handleConfigure({ break_on_deadlock: e.target.checked })}
              className="accent-[#4F46E5] rounded"
            />
            <span>Break on deadlock</span>
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer select-none px-1">
            <input
              type="checkbox"
              checked={showPaths}
              onChange={(e) => setShowPaths(e.target.checked)}
              className="accent-[#4F46E5] rounded"
            />
            <span>Paths</span>
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer select-none px-1">
            <input
              type="checkbox"
              checked={showSearch}
              onChange={(e) => setShowSearch(e.target.checked)}
              className="accent-[#4F46E5] rounded"
            />
            <span>Show search</span>
          </label>

          <button
            type="button"
            onClick={() => {
              setReplayIndex(null);
              api.nextEvent()
                .then(refresh)
                .catch((e: any) => showToast(e?.message || 'Unable to advance to next event'));
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <span>Next event →</span>
          </button>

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
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white keep-white text-xs font-semibold transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Assign Task</span>
          </button>

          {/* Add / Remove Obstacle */}
          <button
            type="button"
            onClick={() => setClickMode((m) => (m === 'obstacle' ? 'none' : 'obstacle'))}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
              clickMode === 'obstacle'
                ? 'bg-amber-50 border-amber-400 text-amber-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Pencil className="w-3 h-3" />
            <span>Obstacle</span>
          </button>
          <button
            type="button"
            onClick={() => setClickMode((m) => (m === 'erase_obstacle' ? 'none' : 'erase_obstacle'))}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
              clickMode === 'erase_obstacle'
                ? 'bg-rose-50 border-rose-400 text-rose-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Eraser className="w-3 h-3" />
            <span>Remove</span>
          </button>
        </div>

        {/* Right Utilities & Status / Tick Counter */}
        <div className="flex items-center gap-2 ml-auto">
          <div className="flex bg-slate-100 p-0.5 rounded-lg text-xs font-medium">
            <button
              type="button"
              onClick={() => setViewMode('2d')}
              className={`px-2 py-1 rounded-md ${
                viewMode === '2d' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
              }`}
            >
              2D
            </button>
            <button
              type="button"
              onClick={() => setViewMode('3d')}
              className={`px-2 py-1 rounded-md ${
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
            className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
          >
            <Share2 className="w-3.5 h-3.5" />
          </button>

          <div className="flex items-center gap-2.5 pl-2 border-l border-slate-200 text-xs font-medium">
            <span className={`inline-flex items-center gap-1.5 ${statusBadge.text}`}>
              <span className={`w-2 h-2 rounded-full ${statusBadge.dot}`} />
              <span>{statusBadge.label}</span>
            </span>
            <span className="font-mono font-bold text-slate-900">
              Tick {String(activeState?.tick ?? 0).padStart(3, '0')}
            </span>
          </div>
        </div>
      </div>

      {/* Active Breakpoint Banner */}
      {activeState?.paused && activeBreakpoint && (
        <div className="px-3.5 py-2 rounded-md bg-rose-50 border border-rose-200 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="font-semibold capitalize">{activeBreakpoint.type.replace('_', ' ')} breakpoint</span>
            <span className="text-rose-700 font-mono">· {activeBreakpoint.details}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => api.step().then(refresh).catch(() => {})}
              className="px-2 py-0.5 rounded border border-rose-300 bg-white hover:bg-rose-100 text-[11px] font-medium text-rose-800"
            >
              Step 1 Tick
            </button>
            <button
              type="button"
              onClick={() => api.resume().then(refresh).catch(() => {})}
              className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white keep-white text-[11px] font-medium"
            >
              Resume
            </button>
          </div>
        </div>
      )}

      {/* Main 65% / 35% Two-Column Engineering Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT COLUMN (~65%): Warehouse Grid + Legend + Live Event Log */}
        <div className="lg:col-span-8 space-y-3">
          <div
            ref={canvasBoxRef}
            className={
              isFullscreen
                ? 'fixed inset-0 z-50 bg-white dark:bg-[#11141C] w-screen h-screen box-border p-4 flex flex-col overflow-hidden'
                : 'bg-white dark:bg-[#11141C] border border-slate-200 dark:border-slate-800 rounded-md p-3 flex flex-col relative'
            }
          >
            {/* Grid Header Strip */}
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-200/80 dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Warehouse grid
                </span>
                <span className="text-[11px] font-mono text-slate-400">
                  {activeState?.grid.width ?? 30} &times; {activeState?.grid.height ?? 20}
                </span>
                {selectedRobotId !== null && (
                  <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">
                    Selected: R{String(selectedRobotId).padStart(3, '0')}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-400">
                  {selectedRobotId !== null ? `R${String(selectedRobotId).padStart(3, '0')}` : 'All robots'}
                </span>
                {selectedRobotId !== null && (
                  <button
                    type="button"
                    onClick={() => setSelectedRobotId(null)}
                    className="text-[11px] font-medium text-[#4F46E5] hover:underline"
                  >
                    Show all
                  </button>
                )}
                <div className="flex items-center gap-1 ml-1">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(2.5, z + 0.2))}
                    className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-slate-50"
                    title="Zoom In"
                  >
                    <ZoomIn className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.6, z - 0.2))}
                    className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-slate-50"
                    title="Zoom Out"
                  >
                    <ZoomOut className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPanMode((p) => !p)}
                    className={`p-1 rounded border text-xs ${
                      panMode ? 'bg-[#EEF2FF] border-indigo-300 text-[#4F46E5]' : 'border-slate-200 text-slate-500'
                    }`}
                    title="Pan Canvas"
                  >
                    <Hand className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setZoom(1);
                      setPan({ x: 0, y: 0 });
                    }}
                    className="px-1.5 py-0.5 rounded border border-slate-200 text-[10px] font-mono text-slate-600 hover:bg-slate-50"
                  >
                    1:1
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleFullscreen}
                    className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-slate-50"
                    title="Toggle Fullscreen"
                  >
                    {isFullscreen ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
                  </button>
                </div>
              </div>
            </div>

            {/* Interactive 2-Click Pick Guide */}
            {clickMode === 'assign_robot' && (
              <div className="mb-2 px-3 py-1.5 rounded bg-[#EEF2FF] border border-indigo-200 flex items-center justify-between text-xs text-[#4F46E5] font-medium">
                <span>
                  {manualDraft.step === 'pickup'
                    ? 'Step 1: Click any traversable Pickup cell on the grid.'
                    : `Step 2: Pickup set at (${manualDraft.pickup?.[1]}, ${manualDraft.pickup?.[0]}). Now click the Destination cell on the grid.`}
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
            <div
              className={
                isFullscreen
                  ? 'relative w-full flex-1 min-h-0 rounded overflow-hidden bg-white dark:bg-[#0B0E14]'
                  : 'relative w-full h-[460px] sm:h-[490px] rounded overflow-hidden bg-white dark:bg-[#0B0E14]'
              }
            >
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
                  showPaths={showPaths}
                  showSearch={showSearch}
                  replayVisual={replayVisual}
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
                <div className="pointer-events-none absolute bottom-2 left-2 px-2 py-1 rounded bg-slate-900/90 text-white keep-white text-[11px] font-mono">
                  Cell ({hoverCellInfo.col}, {hoverCellInfo.row})
                  {heatmapMode !== 'none' &&
                    ` · heat=${hoverCellInfo.heatValue.toFixed(1)} · waits=${hoverCellInfo.waitTicks}`}
                </div>
              )}
            </div>

            {/* Grid Legend */}
            <div className="shrink-0 pt-2.5 mt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#4F46E5]" /> Robot
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#F59E0B]" /> Rack
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#059669]" /> Pickup
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#0284C7]" /> Delivery
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#475569]" /> Charger
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#0D9488]" /> Passing bay
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#DC2626]" /> Blocked
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 border-t-2 border-dashed border-[#6366F1]" /> Path
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#93C5FD] border border-[#3B82F6]/50" /> Explored
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#C4B5FD] border border-[#7C3AED]/50" /> Frontier
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#FDE047] border border-[#D97706]" /> Selected node
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 border-t-2 border-[#EA580C]" /> Re-planned
              </span>
            </div>
          </div>

          {/* Live Simulation Event Log (Dark Terminal) */}
          <div className="rounded-md bg-[#0F172A] border border-slate-800 p-3 text-slate-200 dark-terminal keep-dark">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-800">
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold text-white keep-white">
                  Event log
                </span>
                <span className="text-[11px] font-mono text-slate-400">
                  {logEntries.length} records
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex flex-wrap items-center gap-1">
                  {([
                    { id: 'all', label: 'All' },
                    { id: 'path_planning', label: 'Path Planning' },
                    { id: 'task_assignment', label: 'Task Assignment' },
                    { id: 'conflict', label: 'Conflict' },
                    { id: 'deadlock', label: 'Deadlock' },
                    { id: 'replanning', label: 'Re-planning' },
                    { id: 'ml_predictions', label: 'ML Predictions' },
                    { id: 'task_completion', label: 'Task Completion' },
                  ] as const).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setLogFilter(f.id)}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono transition-colors ${
                        logFilter === f.id
                          ? 'bg-[#4F46E5] text-white keep-white'
                          : 'bg-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="text-[11px] font-mono text-slate-300 hover:text-white px-2 py-0.5 rounded border border-slate-700 hover:border-slate-500"
                >
                  Export CSV ↓
                </button>
                <button
                  type="button"
                  onClick={handleExportTracesJson}
                  className="text-[11px] font-mono text-indigo-300 hover:text-white px-2 py-0.5 rounded border border-indigo-700/80 hover:border-indigo-500"
                >
                  Export JSON ↓
                </button>
              </div>
            </div>
            <div className="h-[185px] overflow-y-auto space-y-0.5 font-mono text-[11px] leading-relaxed pr-1">
              {logEntries.length === 0 ? (
                <div className="text-slate-500">No matching events recorded.</div>
              ) : (
                logEntries.map((item) => {
                  const isPinned = pinnedEventId === item.id;
                  const ev = item.ev;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleInspectEvent(item.id, ev)}
                      className={`w-full text-left px-1.5 py-0.5 rounded transition-colors flex flex-wrap items-baseline justify-between gap-2 ${
                        isPinned
                          ? 'bg-indigo-950/90 ring-1 ring-indigo-500'
                          : ev
                          ? 'hover:bg-slate-800/80 cursor-pointer'
                          : 'cursor-default'
                      }`}
                    >
                      <span className={item.badgeColor}>{item.text}</span>
                      {ev?.algorithm && (
                        <span className="text-[10px] text-slate-400 shrink-0">
                          {ev.algorithm}
                          {ev.function_name ? `/${ev.function_name}` : ''}
                          {ev.selected_action ? ` · ${ev.selected_action}` : ''}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Keyboard shortcut hint & replay scrubber */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11px] text-slate-500">
            <span>
              Space to run or pause &middot; Right arrow to step &middot; Select a robot or fleet row to inspect its path &middot; Changing the planner resets the run.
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
                  className="w-24 accent-[#4F46E5]"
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

        {/* RIGHT COLUMN (~35%): Robot State Table + Algorithm Inspector + Compact Metrics + Collapsible AI/Robot */}
        <div className="lg:col-span-4 space-y-3">
          {/* 1. Live Robot State Table */}
          <RobotStateTable
            robots={robots}
            selectedRobotId={selectedRobotId}
            onSelectRobot={(id) => setSelectedRobotId(id)}
          />

          {/* 2. Live Algorithm Execution Inspector */}
          <AlgorithmInspector
            catalog={algoCatalog}
            state={activeState}
            robots={robots}
            selectedRobotId={selectedRobotId}
            onSelectRobot={(id) => setSelectedRobotId(id)}
            selectedKey={inspectorAlgoKey}
            onSelectKey={setInspectorAlgoKey}
            pinnedTrace={pinnedTrace}
            onClearPinnedTrace={() => {
              setPinnedTrace(null);
              setPinnedEventId(null);
            }}
            onReplayChange={setReplayVisual}
          />

          {/* 3. Compact Performance Metrics (6-cell grid) */}
          <div className="bg-white dark:bg-[#11141C] border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden grid grid-cols-3 divide-x divide-y divide-slate-200 dark:divide-slate-800">
            <div className="p-2.5">
              <div className="text-[10.5px] text-slate-500">Orders done</div>
              <div className="text-base font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                {activeState?.metrics?.tasks_completed ?? 0}
                {totalOrdersCount > 0 ? (
                  <span className="text-xs font-normal text-slate-400"> / {totalOrdersCount}</span>
                ) : null}
              </div>
            </div>
            <div className="p-2.5">
              <div className="text-[10.5px] text-slate-500">Queued</div>
              <div className="text-base font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                {activeState?.metrics?.tasks_pending ?? 0}
              </div>
            </div>
            <div className="p-2.5">
              <div className="text-[10.5px] text-slate-500">Moves</div>
              <div className="text-base font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                {activeState?.metrics?.total_move_ticks ?? 0}
              </div>
            </div>
            <div className="p-2.5">
              <div className="text-[10.5px] text-slate-500">Nodes expanded</div>
              <div className="text-base font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                {activeState?.metrics?.total_nodes_expanded ?? 0}
              </div>
            </div>
            <div className="p-2.5">
              <div className="text-[10.5px] text-slate-500">Replans</div>
              <div className="text-base font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                {activeState?.metrics?.replan_count ?? 0}
              </div>
            </div>
            <div className="p-2.5">
              <div className="text-[10.5px] text-slate-500">Cycles solved</div>
              <div className="text-base font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                {activeState?.metrics?.deadlocks_resolved ?? 0}
                <span className="text-xs font-normal text-slate-400">
                  {' '}
                  / {activeState?.metrics?.deadlocks_detected ?? 0}
                </span>
              </div>
            </div>
          </div>

          {/* 4. Collapsible AI-Assisted Adaptive Planning, Urgent Order SLA & Selected Robot */}
          <div className="bg-white dark:bg-[#11141C] border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAiCard((v) => !v)}
              className="w-full px-3 py-2 flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900"
            >
              <span className="inline-flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-[#4F46E5]" />
                <span>AI-Assisted Planning &amp; Diagnostics</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                    activeState?.ai_assistance?.enabled
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {activeState?.ai_assistance?.enabled ? 'ON' : 'OFF'}
                </span>
              </span>
              <span className="text-[11px] font-mono text-[#4F46E5]">
                {showAiCard ? 'Collapse' : 'Expand'}
              </span>
            </button>

            {showAiCard && (
              <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                {/* AI Adaptive Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap text-slate-600">
                    <span>Model:</span>
                    <select
                      value={activeState?.config?.ml_model ?? activeState?.ai_assistance?.loaded_model ?? 'random_forest'}
                      onChange={(e) => handleConfigure({ ml_model: e.target.value })}
                      aria-label="ML Model"
                      className="px-1.5 py-0.5 rounded border border-slate-200 bg-white text-[11px] font-mono text-slate-800"
                    >
                      <option value="random_forest">random_forest</option>
                      <option value="logistic_regression">logistic_regression</option>
                      <option value="knn">knn</option>
                    </select>
                    <span className="font-mono text-[11px] text-slate-500">
                      {(activeState?.ai_assistance?.prediction_latency_ms ?? 0).toFixed(2)}ms
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                        activeState?.ai_assistance?.model_ready
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      {activeState?.ai_assistance?.model_ready ? 'Ready' : 'Unavailable'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleConfigure({
                        ml_enabled: !Boolean(activeState?.ai_assistance?.enabled),
                      })
                    }
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold border ${
                      activeState?.ai_assistance?.enabled
                        ? 'bg-slate-900 border-slate-900 text-white keep-white'
                        : 'bg-[#4F46E5] border-[#4F46E5] text-white keep-white'
                    }`}
                  >
                    {activeState?.ai_assistance?.enabled ? 'Disable AI' : 'Enable AI'}
                  </button>
                </div>

                {activeState?.ai_assistance?.error && (
                  <div className="p-2 rounded bg-rose-50 border border-rose-200 text-[11px] font-mono text-rose-800">
                    ML inference unavailable: {activeState.ai_assistance.error}
                  </div>
                )}

                {/* Latest ML prediction */}
                {(() => {
                  const preds = activeState?.ml_predictions ?? [];
                  const topPred = preds[0];
                  const latestDec = activeState?.ai_assistance?.latest_decision;
                  if (!topPred && !latestDec) {
                    return (
                      <div className="text-[11px] text-slate-500">
                        {activeState?.ai_assistance?.enabled
                          ? activeState?.tick === 0
                            ? `AI active (${activeState?.ai_assistance?.active_algorithm}) — click Start or Step to score active routes.`
                            : 'Monitoring trajectories (5-tick horizon) — no pairs within 10 cells.'
                          : 'Switch algorithm to AI-Assisted A*/Dijkstra or enable AI.'}
                      </div>
                    );
                  }
                  return (
                    <div className="space-y-1.5">
                      {latestDec && (
                        <div className="p-2 rounded bg-slate-50 border border-slate-200 space-y-0.5 text-[11px]">
                          <div className="flex items-center justify-between font-semibold text-slate-800">
                            <span>
                              {latestDec.robot_ids} · {latestDec.selected_action}
                            </span>
                            <span className="font-mono text-rose-700">
                              {(((latestDec.conflict_probability ?? 0) as number) * 100).toFixed(0)}% risk
                            </span>
                          </div>
                          {latestDec.reason && <div className="text-slate-600">{latestDec.reason}</div>}
                        </div>
                      )}
                      {preds.length > 0 && (
                        <div className="p-2 rounded bg-slate-50 border border-slate-200 space-y-1 text-[11px] font-mono">
                          <div className="font-sans font-semibold text-slate-700">
                            Live Pair Risk Scores ({preds.length})
                          </div>
                          {preds.slice(0, 3).map((p, idx) => (
                            <div key={idx} className="flex items-center justify-between text-slate-600">
                              <span>
                                R{String(p.robot_a_id).padStart(3, '0')} &amp; R{String(p.robot_b_id).padStart(3, '0')} · {p.conflict_type}
                              </span>
                              <span className={p.conflict_probability >= 0.5 ? 'text-rose-700 font-semibold' : 'text-slate-700'}>
                                {(p.conflict_probability * 100).toFixed(0)}% (d={p.manhattan_distance})
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Urgent Order T030 + MoRoOp Delay Evaluation */}
                {activeState?.festival_state?.urgent_eval && (
                  <div className="p-2 rounded bg-amber-50/70 border border-amber-200 text-[11px] space-y-0.5 font-mono">
                    <div className="font-semibold text-amber-900">
                      Urgent {activeState.festival_state.urgent_eval.order_code} · {activeState.festival_state.urgent_eval.assigned_robot}
                    </div>
                    <div className="text-slate-700">
                      Deadline t={activeState.festival_state.urgent_eval.deadline_tick}
                      {' · '}
                      {activeState.festival_state.urgent_eval.completed_tick !== null
                        ? `Done t=${activeState.festival_state.urgent_eval.completed_tick} (delay ${activeState.festival_state.urgent_eval.delay_ticks ?? 0}t)`
                        : 'In progress'}
                    </div>
                    <div className="text-slate-600">
                      MoRoOp SLA:{' '}
                      {activeState.festival_state.urgent_eval.moroop_prediction?.available
                        ? `${activeState.festival_state.urgent_eval.moroop_prediction.model_used} · p(delay)=${((activeState.festival_state.urgent_eval.moroop_prediction.delay_probability ?? 0) * 100).toFixed(1)}%`
                        : activeState.festival_state.urgent_eval.moroop_prediction?.status || 'Unavailable'}
                    </div>
                  </div>
                )}

                {/* Packing Station Congestion Queues */}
                {activeState?.station_status && Object.keys(activeState.station_status).length > 0 && (
                  <div className="p-2 rounded bg-slate-50 border border-slate-200 text-[11px] font-mono space-y-0.5">
                    <div className="font-sans font-semibold text-slate-700">Packing Stations</div>
                    {Object.entries(activeState.station_status).map(([coord, info]) => {
                      const [r, c] = coord.split(',');
                      return (
                        <div key={coord} className="flex justify-between text-slate-600">
                          <span>({c},{r})</span>
                          <span>
                            {info.holder ? `Active: R${String(info.holder).padStart(3, '0')}` : 'Free'}
                            {info.queue.length > 0 ? ` · Q: ${info.queue.map((id) => `R${id}`).join(',')}` : ''}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Selected Robot Inspector Summary */}
                {selectedRobot && (
                  <div className="p-2 rounded bg-slate-50 border border-slate-200 space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">
                        Selected: R{String(selectedRobot.id).padStart(3, '0')} ({selectedRobot.action_label || selectedRobot.state})
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.disableRobot(selectedRobot.id, !selectedRobot.failed);
                          await refresh();
                        }}
                        className="px-2 py-0.5 rounded border border-slate-300 text-[10px] font-medium hover:bg-white"
                      >
                        {selectedRobot.failed ? 'Re-enable' : 'Disable'}
                      </button>
                    </div>
                    <div className="font-mono text-slate-600">
                      Pos ({selectedRobot.col},{selectedRobot.row}) · Goal{' '}
                      {selectedRobot.goal ? `(${selectedRobot.goal[1]},${selectedRobot.goal[0]})` : '—'}
                      {' · '}Wait {selectedRobot.metrics?.total_wait ?? 0}t · Replans {selectedRobot.replan_count ?? 0}
                    </div>
                    {selectedRobot.decision?.summary && (
                      <div className="text-slate-600">{selectedRobot.decision.summary}</div>
                    )}
                  </div>
                )}

                {/* Expandable AI Decision Log */}
                <div>
                  <button
                    type="button"
                    onClick={() => setShowAiLog((v) => !v)}
                    className="w-full flex items-center justify-between text-[11px] font-semibold text-[#4F46E5] hover:underline"
                  >
                    <span>AI Decision Log ({activeState?.ai_decision_log?.length ?? 0})</span>
                    <span>{showAiLog ? 'Hide' : 'Show'}</span>
                  </button>
                  {showAiLog && (
                    <div className="mt-1.5 max-h-[140px] overflow-y-auto space-y-1">
                      {(activeState?.ai_decision_log ?? []).length === 0 ? (
                        <div className="text-[11px] text-slate-400">No AI intervention decisions yet.</div>
                      ) : (
                        [...(activeState?.ai_decision_log ?? [])].reverse().slice(0, 10).map((d, i) => (
                          <div key={`${d.tick}-${i}`} className="p-1.5 rounded bg-slate-50 border border-slate-200 text-[10.5px]">
                            <div className="font-mono font-semibold text-slate-800">
                              t={d.tick} · {d.robot_ids} · {d.selected_action} ({(d.conflict_probability * 100).toFixed(0)}%)
                            </div>
                            <div className="text-slate-600">{d.reason}</div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Collapsible Advanced Configuration & Labs Drawer */}
      {showAdvancedDrawer && (
        <div className="ws-card p-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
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
            {selectedScenarioId === 'autonomous_festival_sale' && (
              <label className="flex items-center justify-between text-xs text-slate-700 pt-1">
                <span>Fallen Package Obstacle (Event 4)</span>
                <input
                  type="checkbox"
                  checked={activeState?.config?.fallen_package_enabled ?? true}
                  onChange={(e) => handleConfigure({ fallen_package_enabled: e.target.checked })}
                  className="accent-[#4F46E5]"
                />
              </label>
            )}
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

          {/* Debugging Breakpoints & Execution Tracing */}
          <div className="space-y-2.5">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Bug className="w-3.5 h-3.5 text-[#4F46E5]" /> Debugging &amp; Tracing
            </div>
            <div className="grid grid-cols-1 gap-1.5 text-xs text-slate-700">
              <label className="flex items-center justify-between">
                <span>Break on conflict</span>
                <input
                  type="checkbox"
                  checked={activeState?.config?.break_on_conflict ?? false}
                  onChange={(e) => handleConfigure({ break_on_conflict: e.target.checked })}
                  className="accent-[#4F46E5]"
                />
              </label>
              <label className="flex items-center justify-between">
                <span>Break on deadlock</span>
                <input
                  type="checkbox"
                  checked={breakOnDeadlock}
                  onChange={(e) => handleConfigure({ break_on_deadlock: e.target.checked })}
                  className="accent-[#4F46E5]"
                />
              </label>
              <label className="flex items-center justify-between">
                <span>Break on re-planning</span>
                <input
                  type="checkbox"
                  checked={activeState?.config?.break_on_replan ?? false}
                  onChange={(e) => handleConfigure({ break_on_replan: e.target.checked })}
                  className="accent-[#4F46E5]"
                />
              </label>
              <label className="flex items-center justify-between">
                <span>Break on ML intervention</span>
                <input
                  type="checkbox"
                  checked={activeState?.config?.break_on_ml_intervention ?? false}
                  onChange={(e) => handleConfigure({ break_on_ml_intervention: e.target.checked })}
                  className="accent-[#4F46E5]"
                />
              </label>
              <label className="flex items-center justify-between">
                <span>Break on task completion</span>
                <input
                  type="checkbox"
                  checked={activeState?.config?.break_on_task_completion ?? false}
                  onChange={(e) => handleConfigure({ break_on_task_completion: e.target.checked })}
                  className="accent-[#4F46E5]"
                />
              </label>
            </div>
            <div className="border-t border-slate-200 pt-2 space-y-1.5 text-xs text-slate-700">
              <label className="flex items-center justify-between">
                <span>Execution tracing</span>
                <input
                  type="checkbox"
                  checked={activeState?.config?.tracing_enabled ?? true}
                  onChange={(e) => handleConfigure({ tracing_enabled: e.target.checked })}
                  className="accent-[#4F46E5]"
                />
              </label>
              <label className="flex items-center justify-between">
                <span>Detailed search steps</span>
                <input
                  type="checkbox"
                  checked={activeState?.config?.detailed_tracing ?? true}
                  onChange={(e) => handleConfigure({ detailed_tracing: e.target.checked })}
                  className="accent-[#4F46E5]"
                />
              </label>
              <div className="text-[10.5px] font-mono text-slate-500">
                Tracing overhead: {(activeState?.algo_inspector?.tracing_overhead_ms ?? 0).toFixed(2)}ms/tick
              </div>
              <div className="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowSearch(true);
                    api.step().then(refresh).catch(() => {});
                  }}
                  className="flex-1 px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700"
                >
                  Step search
                </button>
                <button
                  type="button"
                  onClick={() => api.resume().then(refresh).catch(() => {})}
                  className="flex-1 px-2 py-1 rounded bg-[#4F46E5] hover:bg-indigo-700 text-white keep-white text-[11px] font-medium"
                >
                  Resume
                </button>
              </div>
            </div>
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
