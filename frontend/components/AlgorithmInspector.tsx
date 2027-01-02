'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Code2,
  Maximize2,
  Minimize2,
  ChevronDown,
  ChevronUp,
  Play,
  Pause,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Lock,
} from 'lucide-react';
import type {
  AlgoCatalogEntry,
  AlgoTrace,
  RobotData,
  SearchTraceStep,
  SimState,
} from '../lib/types';

export const INSPECTOR_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'astar', label: 'A* Search · astar()' },
  { id: 'dijkstra', label: 'Dijkstra Search · dijkstra()' },
  { id: 'ai_astar', label: 'AI-Assisted A* · ai_astar()' },
  { id: 'ai_dijkstra', label: 'AI-Assisted Dijkstra · ai_dijkstra()' },
  { id: 'task_allocation', label: 'Task Allocation · allocate_tasks()' },
  { id: 'reserve_path', label: 'Path Reservation · reserve_path()' },
  { id: 'reservation_table', label: 'Reservation Table · check()' },
  { id: 'collision_avoidance', label: 'Collision Avoidance · _execute_moves()' },
  { id: 'wait_for_graph', label: 'Wait-for Graph · build_wait_for_graph()' },
  { id: 'cycle_detection', label: 'Cycle Detection · find_cycles()' },
  { id: 'passing_bay', label: 'Passing Bay · find_accessible_passing_bay()' },
  { id: 'deadlock_resolution', label: 'Deadlock Resolution · detect_and_resolve_deadlocks()' },
  { id: 'dynamic_replan', label: 'Dynamic Re-planning · replan()' },
  { id: 'ml_conflict', label: 'ML Conflict · predict_fleet_conflicts()' },
  { id: 'robot_movement', label: 'Robot Movement · _execute_moves()' },
  { id: 'task_completion', label: 'Task Completion · _handle_arrival()' },
];

export type InspectorTab = 'code' | 'variables' | 'explanation' | 'complexity';

const TONE_STYLES: Record<
  string,
  { lineBg: string; lineBorder: string; lineText: string; bannerBg: string; bannerText: string; badge: string }
> = {
  yellow: {
    lineBg: 'bg-amber-100/90 dark:bg-amber-500/20',
    lineBorder: 'border-l-[3px] border-amber-500',
    lineText: 'text-slate-900 dark:text-amber-100 font-semibold',
    bannerBg: 'bg-amber-50 border-amber-200',
    bannerText: 'text-amber-900',
    badge: 'bg-amber-100 text-amber-800',
  },
  blue: {
    lineBg: 'bg-blue-100/90 dark:bg-blue-500/20',
    lineBorder: 'border-l-[3px] border-blue-600',
    lineText: 'text-slate-900 dark:text-blue-100 font-semibold',
    bannerBg: 'bg-blue-50 border-blue-200',
    bannerText: 'text-blue-900',
    badge: 'bg-blue-100 text-blue-800',
  },
  green: {
    lineBg: 'bg-emerald-100/90 dark:bg-emerald-500/20',
    lineBorder: 'border-l-[3px] border-emerald-600',
    lineText: 'text-slate-900 dark:text-emerald-100 font-semibold',
    bannerBg: 'bg-emerald-50 border-emerald-200',
    bannerText: 'text-emerald-900',
    badge: 'bg-emerald-100 text-emerald-800',
  },
  red: {
    lineBg: 'bg-rose-100/95 dark:bg-rose-500/25',
    lineBorder: 'border-l-[3px] border-rose-600',
    lineText: 'text-slate-900 dark:text-rose-100 font-semibold',
    bannerBg: 'bg-rose-50 border-rose-200',
    bannerText: 'text-rose-900',
    badge: 'bg-rose-100 text-rose-800',
  },
  orange: {
    lineBg: 'bg-orange-100/95 dark:bg-orange-500/25',
    lineBorder: 'border-l-[3px] border-orange-500',
    lineText: 'text-slate-900 dark:text-orange-100 font-semibold',
    bannerBg: 'bg-orange-50 border-orange-200',
    bannerText: 'text-orange-900',
    badge: 'bg-orange-100 text-orange-800',
  },
  purple: {
    lineBg: 'bg-purple-100/95 dark:bg-purple-500/25',
    lineBorder: 'border-l-[3px] border-purple-600',
    lineText: 'text-slate-900 dark:text-purple-100 font-semibold',
    bannerBg: 'bg-purple-50 border-purple-200',
    bannerText: 'text-purple-900',
    badge: 'bg-purple-100 text-purple-800',
  },
  teal: {
    lineBg: 'bg-teal-100/95 dark:bg-teal-500/25',
    lineBorder: 'border-l-[3px] border-teal-600',
    lineText: 'text-slate-900 dark:text-teal-100 font-semibold',
    bannerBg: 'bg-teal-50 border-teal-200',
    bannerText: 'text-teal-900',
    badge: 'bg-teal-100 text-teal-800',
  },
};

export interface ReplayVisualState {
  robotId: number;
  stepIndex: number;
  step: SearchTraceStep;
  totalSteps: number;
  explored: [number, number][];
  frontier: [number, number][];
  start: [number, number] | null;
  goal: [number, number] | null;
  path: [number, number][];
  planner: string;
}

interface Props {
  catalog: Record<string, AlgoCatalogEntry>;
  state: SimState | null | undefined;
  robots: RobotData[];
  selectedRobotId: number | null;
  onSelectRobot: (id: number | null) => void;
  selectedKey: string;
  onSelectKey: (key: string) => void;
  pinnedTrace: AlgoTrace | null;
  onClearPinnedTrace: () => void;
  onReplayChange: (replay: ReplayVisualState | null) => void;
}

function fmtCoord(rc: [number, number] | null | undefined): string {
  if (!rc || rc.length < 2) return '—';
  return `(${rc[1]}, ${rc[0]})`;
}

function formatVarValue(val: unknown): string {
  if (val === null || val === undefined) return '—';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

function highlightPythonSyntax(line: string): React.ReactNode {
  // Lightweight tokenizer for clean syntax highlighting of Python excerpts (no HTML injection)
  const tokenRe =
    /(#.*$|"(?:\\.|[^"])*"|'(?:\\.|[^'])*'|\b(?:def|return|if|elif|else|for|while|in|not|and|or|is|None|True|False|continue|break|class|from|import|as)\b|\b(?:heapq|math|deque|np|dict|list|set|len|min|max|abs|round|enumerate|zip|float|int|str|bool)\b|\b\d+(?:\.\d+)?\b)/g;
  const parts: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;
  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > lastIdx) {
      parts.push(line.slice(lastIdx, match.index));
    }
    const tok = match[0];
    let cls = '';
    if (tok.startsWith('#')) {
      cls = 'text-slate-400 italic';
    } else if (tok.startsWith('"') || tok.startsWith("'")) {
      cls = 'text-emerald-700 dark:text-emerald-400';
    } else if (
      /^(def|return|if|elif|else|for|while|in|not|and|or|is|None|True|False|continue|break|class|from|import|as)$/.test(
        tok
      )
    ) {
      cls = 'text-purple-700 dark:text-purple-300 font-medium';
    } else if (/^\d/.test(tok)) {
      cls = 'text-amber-700 dark:text-amber-300';
    } else {
      cls = 'text-sky-700 dark:text-sky-300';
    }
    parts.push(
      <span key={keyIdx++} className={cls}>
        {tok}
      </span>
    );
    lastIdx = match.index + tok.length;
  }
  if (lastIdx < line.length) {
    parts.push(line.slice(lastIdx));
  }
  return parts.length > 0 ? parts : ' ';
}

export default function AlgorithmInspector({
  catalog,
  state,
  robots,
  selectedRobotId,
  onSelectRobot,
  selectedKey,
  onSelectKey,
  pinnedTrace,
  onClearPinnedTrace,
  onReplayChange,
}: Props) {
  const [activeTab, setActiveTab] = useState<InspectorTab>('code');
  const [collapsed, setCollapsed] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [replayStepIdx, setReplayStepIdx] = useState<number | null>(null);
  const [replayPlaying, setReplayPlaying] = useState(false);

  const codeContainerRef = useRef<HTMLDivElement | null>(null);
  const hotLineRef = useRef<HTMLDivElement | null>(null);

  const tick = state?.tick ?? 0;
  const tracesByKey = state?.algo_inspector?.traces_by_key;
  const tracesByRobot = state?.algo_inspector?.traces_by_robot;
  const latestTrace = state?.algo_inspector?.latest_trace ?? null;

  // Choose robot being inspected (explicit selection or first robot in trace/fleet)
  const inspectedRobot: RobotData | null = useMemo(() => {
    if (selectedRobotId !== null) {
      return robots.find((r) => r.id === selectedRobotId) || null;
    }
    if (pinnedTrace?.robot_id != null) {
      return robots.find((r) => r.id === pinnedTrace.robot_id) || robots[0] || null;
    }
    if (latestTrace?.robot_id != null) {
      return robots.find((r) => r.id === latestTrace.robot_id) || robots[0] || null;
    }
    return robots[0] || null;
  }, [selectedRobotId, robots, pinnedTrace, latestTrace]);

  const searchVisual = inspectedRobot?.search_visual ?? null;
  const searchSteps = searchVisual?.trace ?? [];
  const isReplaying = replayStepIdx !== null && searchSteps.length > 0;
  const activeReplayStep: SearchTraceStep | null = useMemo(() => {
    if (replayStepIdx === null || searchSteps.length === 0) return null;
    const bounded = Math.max(0, Math.min(searchSteps.length - 1, replayStepIdx));
    return searchSteps[bounded] || null;
  }, [replayStepIdx, searchSteps]);

  // Reset search replay when live simulation resets to t=0 or robot changes
  useEffect(() => {
    setReplayStepIdx(null);
    setReplayPlaying(false);
  }, [inspectedRobot?.id, tick === 0]);

  // Emit replay frame up to WarehouseCanvas
  useEffect(() => {
    if (!isReplaying || !activeReplayStep || !inspectedRobot || !searchVisual) {
      onReplayChange(null);
      return;
    }
    const idx = Math.max(0, Math.min(searchSteps.length - 1, replayStepIdx ?? 0));
    const exploredPrefix = searchSteps.slice(0, idx + 1).map((s) => s.node);
    onReplayChange({
      robotId: inspectedRobot.id,
      stepIndex: idx,
      step: activeReplayStep,
      totalSteps: searchSteps.length,
      explored: exploredPrefix,
      frontier: activeReplayStep.frontier || [],
      start: searchVisual.start,
      goal: searchVisual.goal,
      path: searchVisual.path || [],
      planner: searchVisual.planner,
    });
  }, [
    isReplaying,
    activeReplayStep,
    inspectedRobot,
    searchVisual,
    searchSteps,
    replayStepIdx,
    onReplayChange,
  ]);

  // Search replay Play timer (purely client-side visual stepping over recorded steps)
  useEffect(() => {
    if (!replayPlaying || searchSteps.length === 0) return;
    const timer = setInterval(() => {
      setReplayStepIdx((prev) => {
        const cur = prev === null ? 0 : prev + 1;
        if (cur >= searchSteps.length - 1) {
          setReplayPlaying(false);
          return searchSteps.length - 1;
        }
        return cur;
      });
    }, 180);
    return () => clearInterval(timer);
  }, [replayPlaying, searchSteps.length]);

  // Determine the authoritative trace to display
  const activeTrace: AlgoTrace | null = useMemo(() => {
    if (pinnedTrace) return pinnedTrace;
    if (selectedKey !== 'auto') {
      return (
        tracesByKey?.[selectedKey] ??
        (latestTrace?.algorithm_key === selectedKey ? latestTrace : null)
      );
    }
    if (selectedRobotId !== null && tracesByRobot?.[String(selectedRobotId)]) {
      return tracesByRobot[String(selectedRobotId)];
    }
    return latestTrace ?? tracesByKey?.['astar'] ?? null;
  }, [pinnedTrace, selectedKey, selectedRobotId, tracesByKey, tracesByRobot, latestTrace]);

  const effectiveAlgoKey = useMemo(() => {
    if (isReplaying && searchVisual) {
      const p = searchVisual.planner;
      if (catalog[p]) return p;
    }
    if (pinnedTrace?.algorithm_key && catalog[pinnedTrace.algorithm_key]) {
      return pinnedTrace.algorithm_key;
    }
    if (selectedKey !== 'auto') return selectedKey;
    if (activeTrace?.algorithm_key && catalog[activeTrace.algorithm_key]) {
      return activeTrace.algorithm_key;
    }
    const cfgP = state?.config?.planner || 'astar';
    return catalog[cfgP] ? cfgP : 'astar';
  }, [isReplaying, searchVisual, pinnedTrace, selectedKey, activeTrace, catalog, state?.config?.planner]);

  const spec: AlgoCatalogEntry | null = catalog[effectiveAlgoKey] || catalog['astar'] || null;

  // Determine active line range & semantic highlight tone
  const { hlRange, hlTone } = useMemo(() => {
    if (isReplaying && activeReplayStep && spec) {
      const branchKey = activeReplayStep.goal_reached ? 'goal_reached' : 'pop_node';
      const range = spec.branches?.[branchKey] || spec.branches?.['goal_reached'] || [2, 6];
      return {
        hlRange: range,
        hlTone: activeReplayStep.goal_reached ? 'green' : 'blue',
      };
    }
    if (activeTrace && activeTrace.algorithm_key === effectiveAlgoKey) {
      return {
        hlRange: activeTrace.highlight_lines,
        hlTone: activeTrace.highlight_tone || 'yellow',
      };
    }
    return { hlRange: null, hlTone: 'yellow' };
  }, [isReplaying, activeReplayStep, spec, activeTrace, effectiveAlgoKey]);

  const toneStyle = TONE_STYLES[hlTone] || TONE_STYLES.yellow;
  const absActiveLine =
    spec && hlRange ? spec.start_line + hlRange[0] - 1 : spec?.start_line ?? null;

  // Smoothly scroll highlighted code line into view within the inspector code box
  useEffect(() => {
    if (activeTab === 'code' && hotLineRef.current && codeContainerRef.current) {
      const box = codeContainerRef.current;
      const row = hotLineRef.current;
      const top = row.offsetTop - box.offsetTop - box.clientHeight / 3;
      box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
  }, [absActiveLine, activeTab, effectiveAlgoKey, tick]);

  // Build compact 4-card header variables under Code tab
  const summaryCards = useMemo((): Array<[string, string]> => {
    if (isReplaying && activeReplayStep) {
      return [
        ['Current node', fmtCoord(activeReplayStep.node)],
        ['g(n) cost', String(activeReplayStep.g)],
        ['h(n) estimate', String(activeReplayStep.h)],
        ['f(n) = g + h', String(activeReplayStep.f)],
      ];
    }
    if (activeTrace && activeTrace.algorithm_key === effectiveAlgoKey) {
      const vars = activeTrace.variables || {};
      const entries = Object.entries(vars).slice(0, 4);
      if (entries.length > 0) {
        return entries.map(([k, v]) => [k.replaceAll('_', ' '), formatVarValue(v)]);
      }
    }
    if (inspectedRobot) {
      return [
        ['Robot', `R${String(inspectedRobot.id).padStart(3, '0')}`],
        ['Position', `(${inspectedRobot.col}, ${inspectedRobot.row})`],
        ['Next cell', fmtCoord(inspectedRobot.requested_next ?? inspectedRobot.path?.[0])],
        ['Path steps', String(inspectedRobot.path?.length ?? 0)],
      ];
    }
    return [['Tick', String(tick)], ['Status', 'Ready'], ['Expanded', '0'], ['Path', '0']];
  }, [isReplaying, activeReplayStep, activeTrace, effectiveAlgoKey, inspectedRobot, tick]);

  // Full structured runtime Variables tab entries (Section 4)
  const variableRows = useMemo((): Array<{ section: string; items: Array<[string, string]> }> => {
    const groups: Array<{ section: string; items: Array<[string, string]> }> = [];
    const r = inspectedRobot;
    const latestStep =
      activeReplayStep ?? (searchSteps.length > 0 ? searchSteps[searchSteps.length - 1] : null);

    // Search / Planner variables (A* / Dijkstra)
    const plannerItems: Array<[string, string]> = [
      ['Robot ID', r ? `R${String(r.id).padStart(3, '0')}` : '—'],
      ['Planner', searchVisual?.planner || state?.config?.planner || effectiveAlgoKey],
      ['Start position', fmtCoord(searchVisual?.start ?? r?.start_pos)],
      ['Goal position', fmtCoord(searchVisual?.goal ?? r?.goal)],
      ['Current node', fmtCoord(latestStep?.node ?? (r ? [r.row, r.col] : null))],
      ['Parent node', fmtCoord(latestStep?.parent)],
      ['g(n) accumulated cost', latestStep ? String(latestStep.g) : String(r?.last_plan_cost ?? 0)],
      ['h(n) heuristic value', latestStep ? String(latestStep.h) : '0'],
      [
        'f(n) = g(n) + h(n)',
        latestStep
          ? `${latestStep.g} + ${latestStep.h} = ${latestStep.f}`
          : String(r?.last_plan_cost ?? 0),
      ],
      ['Open list size', latestStep ? String(latestStep.open_size) : '0'],
      ['Closed set size', latestStep ? String(latestStep.closed_size) : String(r?.last_plan_nodes ?? 0)],
      ['Expanded nodes', String(r?.last_plan_nodes ?? searchVisual?.explored?.length ?? 0)],
      ['Current path length', String(r?.path?.length ?? searchVisual?.path?.length ?? 0)],
      ['Execution time (ms)', `${(searchVisual?.runtime_ms ?? r?.last_replan_ms ?? 0).toFixed(3)} ms`],
    ];
    groups.push({ section: 'Path Planning (A* / Dijkstra)', items: plannerItems });

    // Swarm coordination variables
    if (r) {
      groups.push({
        section: 'Swarm Coordination & Reservations',
        items: [
          ['Current robot position', `(${r.col}, ${r.row})`],
          ['Requested next cell', fmtCoord(r.requested_next ?? r.path?.[0])],
          ['Approved next cell', fmtCoord(r.approved_next)],
          [
            'Reserved cells preview',
            r.decision?.reserved_cells?.length
              ? r.decision.reserved_cells
                  .slice(0, 4)
                  .map((c) => `(${c[1]},${c[0]})`)
                  .join(', ')
              : '—',
          ],
          [
            'Blocking robot',
            r.decision?.conflicting_robot_id
              ? `R${String(r.decision.conflicting_robot_id).padStart(3, '0')}`
              : 'None',
          ],
          ['Robot priority', `P${r.priority ?? 2}`],
          ['Waiting ticks', String(r.waiting_ticks ?? 0)],
          ['Conflict / decision type', r.decision?.type || r.state],
          ['Selected action', r.action_label || r.state],
        ],
      });
    }

    // Deadlock variables if deadlock trace exists or robots in deadlock
    if (
      activeTrace &&
      ['wait_for_graph', 'cycle_detection', 'passing_bay', 'deadlock_resolution'].includes(
        activeTrace.algorithm_key
      )
    ) {
      const vars = activeTrace.variables || {};
      groups.push({
        section: 'Deadlock Detection & Recovery',
        items: Object.entries(vars).map(([k, v]) => [k.replaceAll('_', ' '), formatVarValue(v)]),
      });
    }

    // AI / ML Inference variables when enabled
    if (state?.ai_assistance?.enabled) {
      const dec = state.ai_assistance.latest_decision;
      const topPred = state.ml_predictions?.[0];
      groups.push({
        section: 'ML-Assisted Inference',
        items: [
          ['Active ML model', state.ai_assistance.loaded_model],
          ['Model ready', state.ai_assistance.model_ready ? 'Yes' : 'Unavailable'],
          [
            'Robot pair',
            dec?.robot_ids ||
              (topPred
                ? `R${String(topPred.robot_a_id).padStart(3, '0')} & R${String(topPred.robot_b_id).padStart(3, '0')}`
                : '—'),
          ],
          [
            'Predicted conflict probability',
            dec
              ? `${(dec.conflict_probability * 100).toFixed(1)}%`
              : topPred
              ? `${(topPred.conflict_probability * 100).toFixed(1)}%`
              : '—',
          ],
          ['Conflict type', dec?.conflict_type || topPred?.conflict_type || '—'],
          ['Prediction horizon', `${state.ai_assistance.horizon_ticks ?? 5} ticks`],
          [
            'Intervention threshold',
            topPred?.intervention_threshold != null ? String(topPred.intervention_threshold) : '0.50',
          ],
          ['Recommended / selected action', dec?.selected_action || 'Monitor'],
          ['Candidate costs', dec?.candidate_costs ? JSON.stringify(dec.candidate_costs) : '—'],
          ['Prediction latency', `${(state.ai_assistance.prediction_latency_ms ?? 0).toFixed(2)} ms`],
        ],
      });
    }

    return groups;
  }, [inspectedRobot, activeReplayStep, searchSteps, searchVisual, state, effectiveAlgoKey, activeTrace]);

  // Explanation tab structured text (Section 10)
  const explanationData = useMemo(() => {
    const rLabel = inspectedRobot ? `R${String(inspectedRobot.id).padStart(3, '0')}` : 'Fleet';
    if (isReplaying && activeReplayStep) {
      const isAstar = (searchVisual?.planner || '').includes('astar');
      return {
        title: `${spec?.label || 'Search'} · Expansion ${activeReplayStep.step} of ${searchSteps.length}`,
        what: `Evaluating grid cell ${fmtCoord(activeReplayStep.node)} during ${spec?.label || 'path search'} for ${rLabel}.`,
        why: isAstar
          ? `A* popped the open frontier node with lowest f(n) = g(n) + h(n) = ${activeReplayStep.g} + ${activeReplayStep.h} = ${activeReplayStep.f}.`
          : `Dijkstra popped the unexplored node with minimum accumulated traversal cost g(n) = ${activeReplayStep.g} (h = 0).`,
        algorithm: `${spec?.label || 'Planner'} (${spec?.source_file} :: ${spec?.function})`,
        decision: activeReplayStep.goal_reached
          ? `Goal ${fmtCoord(searchVisual?.goal)} reached — reconstructing optimal ${searchVisual?.path?.length ?? 0}-step route.`
          : `Relaxing traversable neighbors from parent ${fmtCoord(activeReplayStep.parent)} with ${activeReplayStep.open_size} open frontier candidates.`,
        outcome: activeReplayStep.goal_reached
          ? `Shortest path locked into ReservationTable.`
          : `Proceeding to next minimum-cost frontier node.`,
      };
    }

    const decText = activeTrace?.decision || inspectedRobot?.action_label || 'Active monitoring';
    const whyText =
      activeTrace?.explanation ||
      inspectedRobot?.decision?.reason ||
      spec?.default_explanation ||
      'Simulation coordinator evaluating live warehouse states.';

    return {
      title: activeTrace?.summary || `${spec?.label || 'Algorithm'} (${spec?.function || ''})`,
      what: activeTrace?.summary || `Executing ${spec?.function || effectiveAlgoKey} at tick ${tick}.`,
      why: whyText,
      algorithm: `${spec?.label || effectiveAlgoKey} (${spec?.source_file || 'backend'} :: ${spec?.function || ''})`,
      decision: decText,
      outcome:
        state?.ai_assistance?.enabled && activeTrace?.algorithm_key === 'ml_conflict'
          ? state.ai_assistance.latest_decision?.outcome ||
            'Deterministic reservation & collision safety remain enforced alongside ML guidance.'
          : inspectedRobot?.decision?.summary ||
            'Warehouse constraints preserved with zero vertex or swap collisions.',
    };
  }, [
    inspectedRobot,
    isReplaying,
    activeReplayStep,
    searchVisual,
    searchSteps.length,
    spec,
    activeTrace,
    effectiveAlgoKey,
    tick,
    state?.ai_assistance,
  ]);

  const complexityInfo = spec?.complexity;
  const totalSearchSteps = searchSteps.length;
  const currentStepDisplay = isReplaying ? (replayStepIdx ?? 0) + 1 : totalSearchSteps;

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-50 bg-white dark:bg-[#11141C] flex flex-col p-4 overflow-hidden'
          : 'bg-white dark:bg-[#11141C] border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden flex flex-col'
      }
    >
      {/* Top Header: Title + Robot Selector + Algorithm Selector + Expand/Fullscreen */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Code2 className="w-4 h-4 text-[#4F46E5] shrink-0" />
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 shrink-0">
            Algorithm Inspector
          </span>
          {pinnedTrace && (
            <button
              type="button"
              onClick={onClearPinnedTrace}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 text-[#4F46E5] text-[10px] font-mono hover:bg-indigo-100"
              title="Click to return to live event tracking"
            >
              <Lock className="w-2.5 h-2.5" />
              <span>t={pinnedTrace.tick}</span>
              <span>×</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {/* Individual Robot Selector */}
          <select
            value={selectedRobotId === null ? '' : String(selectedRobotId)}
            onChange={(e) => onSelectRobot(e.target.value === '' ? null : Number(e.target.value))}
            aria-label="Inspect Robot"
            className="px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-mono text-slate-700 dark:text-slate-200"
          >
            <option value="">Fleet (Auto)</option>
            {robots.map((r) => (
              <option key={r.id} value={r.id}>
                R{String(r.id).padStart(3, '0')}
              </option>
            ))}
          </select>

          {/* Algorithm Selector */}
          <select
            value={selectedKey}
            onChange={(e) => {
              onClearPinnedTrace();
              onSelectKey(e.target.value);
            }}
            aria-label="Algorithm Inspector Selector"
            className="px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-mono text-slate-700 dark:text-slate-200 max-w-[165px]"
          >
            {INSPECTOR_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.id === 'auto' && spec ? `Auto · ${spec.function}` : opt.label}
              </option>
            ))}
          </select>

          {!fullscreen && (
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-slate-50"
              title={collapsed ? 'Expand Inspector' : 'Collapse Inspector'}
            >
              {collapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => setFullscreen((f) => !f)}
            className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-slate-50"
            title={fullscreen ? 'Exit Inspector Fullscreen' : 'Fullscreen Inspector'}
          >
            {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <>
          {/* 4 Tabs: Code | Variables | Explanation | Complexity */}
          <div className="px-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-900/40">
            <div className="flex items-center gap-1">
              {(
                [
                  ['code', 'Code'],
                  ['variables', 'Variables'],
                  ['explanation', 'Explanation'],
                  ['complexity', 'Complexity'],
                ] as Array<[InspectorTab, string]>
              ).map(([tid, tlabel]) => (
                <button
                  key={tid}
                  type="button"
                  onClick={() => setActiveTab(tid)}
                  className={`px-2.5 py-2 text-xs font-medium border-b-2 transition-colors ${
                    activeTab === tid
                      ? 'border-[#4F46E5] text-[#4F46E5] font-semibold'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {tlabel}
                </button>
              ))}
            </div>
            <div className="text-[10.5px] font-mono text-slate-500 pr-1 flex items-center gap-2">
              {inspectedRobot && <span>R{String(inspectedRobot.id).padStart(3, '0')}</span>}
              <span>t={String(activeTrace?.tick ?? tick).padStart(3, '0')}</span>
              {!state?.algo_inspector?.tracing_enabled && (
                <span className="px-1 py-0.5 rounded bg-slate-200 text-slate-600 text-[9.5px]">
                  Trace OFF
                </span>
              )}
            </div>
          </div>

          {/* Active File / Function / Line strip */}
          <div className="px-3 py-1.5 border-b border-slate-100 dark:border-slate-800 bg-white dark:bg-[#11141C] flex items-center justify-between text-[11px] font-mono text-slate-500">
            <span className="truncate">
              {spec?.source_file || 'app/planning/astar.py'} ·{' '}
              <span className="text-slate-800 dark:text-slate-200 font-semibold">
                {spec?.function || 'astar()'}
              </span>
            </span>
            <span className="shrink-0 ml-2">
              {absActiveLine ? `Line ${absActiveLine}` : `Start L${spec?.start_line ?? 1}`}
            </span>
          </div>

          {/* TAB 1: CODE */}
          {activeTab === 'code' && (
            <div className={fullscreen ? 'flex-1 flex flex-col min-h-0' : ''}>
              <div
                ref={codeContainerRef}
                className={`bg-slate-50/70 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 px-2 py-2 font-mono text-[11.5px] leading-[1.5] overflow-x-auto overflow-y-auto ${
                  fullscreen ? 'flex-1 min-h-0' : 'max-h-[210px]'
                }`}
              >
                {!spec ? (
                  <div className="px-2 py-3 text-slate-400">Loading reviewed algorithm catalog...</div>
                ) : (
                  spec.code.map((line, idx) => {
                    const relLine = idx + 1;
                    const absLine = spec.start_line + idx;
                    const isHot =
                      hlRange !== null && relLine >= hlRange[0] && relLine <= hlRange[1];
                    const isFirstHot = hlRange !== null && relLine === hlRange[0];
                    return (
                      <div
                        key={absLine}
                        ref={isFirstHot ? hotLineRef : undefined}
                        className={`flex items-start px-1.5 rounded-sm ${
                          isHot
                            ? `${toneStyle.lineBg} ${toneStyle.lineBorder} ${toneStyle.lineText}`
                            : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <span className="w-8 shrink-0 text-right pr-2.5 select-none text-slate-400 text-[10px]">
                          {absLine}
                        </span>
                        <pre className="whitespace-pre font-mono m-0">{highlightPythonSyntax(line)}</pre>
                      </div>
                    );
                  })
                )}
              </div>

              {/* 4-cell key runtime variable strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-y sm:divide-y-0 divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141C]">
                {summaryCards.map(([label, val]) => (
                  <div key={label} className="px-2.5 py-2 min-w-0">
                    <div className="text-[10px] text-slate-500 truncate capitalize">{label}</div>
                    <div className="text-xs font-mono font-bold text-slate-900 dark:text-slate-100 truncate mt-0.5">
                      {val}
                    </div>
                  </div>
                ))}
              </div>

              {/* Semantic Status / Explanation Banner */}
              <div className={`px-3 py-2 border-b border-slate-200 text-[11.5px] ${toneStyle.bannerBg}`}>
                <div className={`font-semibold ${toneStyle.bannerText} flex items-center justify-between gap-2`}>
                  <span className="truncate">{explanationData.title}</span>
                  <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono uppercase shrink-0 ${toneStyle.badge}`}>
                    {hlTone}
                  </span>
                </div>
                <div className="text-slate-700 text-[11px] leading-snug mt-0.5">
                  {explanationData.why}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: VARIABLES */}
          {activeTab === 'variables' && (
            <div
              className={`overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 ${
                fullscreen ? 'flex-1 min-h-0' : 'max-h-[325px]'
              }`}
            >
              {variableRows.map((grp) => (
                <div key={grp.section} className="p-2.5">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                    {grp.section}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
                    {grp.items.map(([k, v]) => (
                      <div
                        key={k}
                        className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800/70 py-1 gap-2"
                      >
                        <span className="text-slate-500 capitalize truncate">{k}</span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 text-right truncate max-w-[170px]" title={v}>
                          {v}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* TAB 3: EXPLANATION */}
          {activeTab === 'explanation' && (
            <div
              className={`p-3 space-y-2.5 overflow-y-auto text-xs ${
                fullscreen ? 'flex-1 min-h-0' : 'max-h-[325px]'
              }`}
            >
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                {explanationData.title}
              </div>
              <div className="space-y-2 text-[11.5px] text-slate-700 dark:text-slate-300">
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">What is happening: </span>
                  {explanationData.what}
                </div>
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">Why it is happening: </span>
                  {explanationData.why}
                </div>
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">Responsible algorithm: </span>
                  <span className="font-mono">{explanationData.algorithm}</span>
                </div>
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">Decision taken: </span>
                  {explanationData.decision}
                </div>
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">Expected outcome: </span>
                  {explanationData.outcome}
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: COMPLEXITY */}
          {activeTab === 'complexity' && (
            <div
              className={`p-3 space-y-3 overflow-y-auto text-[11.5px] ${
                fullscreen ? 'flex-1 min-h-0' : 'max-h-[325px]'
              }`}
            >
              {/* Theoretical Complexity (strictly separated from runtime measurements) */}
              <div className="space-y-1.5">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                  Theoretical Complexity
                </div>
                <div className="grid grid-cols-1 gap-1 border border-slate-200 dark:border-slate-800 rounded p-2 bg-slate-50/50 dark:bg-slate-900/40">
                  <div>
                    <span className="text-slate-500">Algorithm: </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{spec?.label}</span>
                    {spec?.category ? <span className="text-slate-500"> · {spec.category}</span> : null}
                  </div>
                  <div>
                    <span className="text-slate-500">Formula: </span>
                    <span className="font-mono text-indigo-700 dark:text-indigo-300">
                      {complexityInfo?.formula || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Time Complexity: </span>
                    <span className="font-mono text-slate-800 dark:text-slate-200">
                      {complexityInfo?.time_complexity || 'O((V + E) log V)'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Space Complexity: </span>
                    <span className="font-mono text-slate-800 dark:text-slate-200">
                      {complexityInfo?.space_complexity || 'O(V)'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Data Structures: </span>
                    <span>{complexityInfo?.data_structures?.join(', ') || 'Binary Heap, Dict'}</span>
                  </div>
                  {complexityInfo?.advantages?.length ? (
                    <div>
                      <span className="text-slate-500">Advantages: </span>
                      <span>{complexityInfo.advantages.join('; ')}</span>
                    </div>
                  ) : null}
                  {complexityInfo?.limitations?.length ? (
                    <div>
                      <span className="text-slate-500">Limitations: </span>
                      <span>{complexityInfo.limitations.join('; ')}</span>
                    </div>
                  ) : null}
                </div>
              </div>

              {/* Measured Runtime Performance */}
              <div className="space-y-1.5">
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                  Measured Runtime Performance (Live)
                </div>
                <div className="grid grid-cols-2 gap-2 border border-slate-200 dark:border-slate-800 rounded p-2 bg-white dark:bg-[#11141C] font-mono">
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Nodes expanded (robot)</div>
                    <div className="font-bold text-slate-900 dark:text-slate-100">
                      {inspectedRobot?.last_plan_nodes ?? activeTrace?.expanded_nodes ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Computation time</div>
                    <div className="font-bold text-slate-900 dark:text-slate-100">
                      {(searchVisual?.runtime_ms ?? inspectedRobot?.last_replan_ms ?? activeTrace?.execution_time_ms ?? 0).toFixed(3)} ms
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Path cost</div>
                    <div className="font-bold text-slate-900 dark:text-slate-100">
                      {(inspectedRobot?.last_plan_cost ?? 0).toFixed(1)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-sans text-slate-500">Tracing overhead</div>
                    <div className="font-bold text-slate-900 dark:text-slate-100">
                      {(state?.algo_inspector?.tracing_overhead_ms ?? 0).toFixed(3)} ms
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Search Replay & Debugging Slider (Section 6) */}
          <div className="px-3 py-2 bg-white dark:bg-[#11141C] border-t border-slate-200 dark:border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-600 font-medium">Replay search</span>
              <span className="font-mono text-slate-500">
                {inspectedRobot ? `R${String(inspectedRobot.id).padStart(3, '0')}` : '—'}
                {searchVisual ? ` · t${String(searchVisual.tick).padStart(3, '0')}` : ''}
                {' · '}
                {totalSearchSteps > 0 ? `${currentStepDisplay} / ${totalSearchSteps}` : '0 / 0'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={totalSearchSteps === 0 || (isReplaying && (replayStepIdx ?? 0) <= 0)}
                onClick={() => {
                  setReplayPlaying(false);
                  const cur = replayStepIdx === null ? totalSearchSteps - 1 : replayStepIdx;
                  setReplayStepIdx(Math.max(0, cur - 1));
                }}
                className="p-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                title="Previous search iteration"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                disabled={totalSearchSteps === 0}
                onClick={() => {
                  if (!replayPlaying && (replayStepIdx === null || replayStepIdx >= totalSearchSteps - 1)) {
                    setReplayStepIdx(0);
                  }
                  setReplayPlaying((p) => !p);
                }}
                className="p-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                title={replayPlaying ? 'Pause search replay' : 'Play search replay'}
              >
                {replayPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>

              <button
                type="button"
                disabled={totalSearchSteps === 0}
                onClick={() => {
                  setReplayPlaying(false);
                  setReplayStepIdx(0);
                }}
                className="p-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                title="Replay from beginning"
              >
                <RotateCcw className="w-3 h-3" />
              </button>

              <input
                type="range"
                min={1}
                max={Math.max(1, totalSearchSteps)}
                value={Math.max(1, currentStepDisplay)}
                disabled={totalSearchSteps === 0}
                onChange={(e) => {
                  setReplayPlaying(false);
                  setReplayStepIdx(Number(e.target.value) - 1);
                }}
                aria-label="Replay search iteration"
                className="flex-1 min-w-[60px] accent-[#4F46E5] cursor-pointer disabled:opacity-40"
              />

              <button
                type="button"
                disabled={totalSearchSteps === 0 || (isReplaying && (replayStepIdx ?? 0) >= totalSearchSteps - 1)}
                onClick={() => {
                  setReplayPlaying(false);
                  const cur = replayStepIdx === null ? 0 : replayStepIdx;
                  setReplayStepIdx(Math.min(totalSearchSteps - 1, cur + 1));
                }}
                className="p-1 rounded border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                title="Next search iteration"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                disabled={!isReplaying}
                onClick={() => {
                  setReplayPlaying(false);
                  setReplayStepIdx(null);
                }}
                className="px-2 py-1 rounded border border-slate-200 text-[10.5px] font-medium text-[#4F46E5] hover:bg-indigo-50 disabled:opacity-40 shrink-0"
                title="Return to live simulation"
              >
                Live
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
