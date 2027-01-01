/**
 * Purpose: Algorithm Research Lab for single-agent planners, MAPF solvers, and multi-seed swarm benchmarks.
 * Supports: A*, Dijkstra, Conflict-Based Search (CBS), Prioritized STA*,
 * single-seed & multi-seed NAIVE vs SWARM comparisons, and checkbox-based saved run comparisons.
 */

'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { api } from '../../lib/api';
import { useSimContext } from '../../lib/SimContext';
import { getActiveCellTheme, useThemeMode } from '../../lib/theme';
import type {
  PlannerCompareResult,
  PlannerResult,
  CompareModesResult,
  BatchCompareResult,
  MAPFCompareResult,
  ScalingBenchmarkResult,
  GridData,
} from '../../lib/types';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import clsx from 'clsx';

type PlannerKey = 'astar' | 'dijkstra' | 'space_time_astar' | 'bfs' | 'weighted_astar' | 'dstar_lite';

const PLANNER_META: Record<PlannerKey, { label: string; pathColor: string; exploredColor: string; extended?: boolean }> = {
  astar: { label: 'A* (Optimal Heuristic)', pathColor: '#4F46E5', exploredColor: 'rgba(79, 70, 229, 0.20)' },
  dijkstra: { label: 'Dijkstra (Uniform Baseline)', pathColor: '#0EA5E9', exploredColor: 'rgba(14, 165, 233, 0.20)' },
  space_time_astar: { label: 'Space-Time A*', pathColor: '#8B5CF6', exploredColor: 'rgba(139, 92, 246, 0.20)' },
  bfs: { label: 'BFS (Unweighted Layer Search)', pathColor: '#10B981', exploredColor: 'rgba(16, 185, 129, 0.20)', extended: true },
  weighted_astar: { label: 'Weighted A* (w=1.8)', pathColor: '#F59E0B', exploredColor: 'rgba(245, 158, 11, 0.20)', extended: true },
  dstar_lite: { label: 'D* Lite (Dynamic Replanner)', pathColor: '#EC4899', exploredColor: 'rgba(236, 72, 153, 0.20)', extended: true },
};

function SinglePlannerCanvas({
  title,
  gridData,
  path,
  explored,
  start,
  goal,
  pathColor,
  exploredColor,
  onClickCell,
}: {
  title: string;
  gridData: GridData | null;
  path: [number, number][];
  explored: [number, number][];
  start: [number, number];
  goal: [number, number];
  pathColor: string;
  exploredColor: string;
  onClickCell?: (r: number, c: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const themeMode = useThemeMode();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !gridData) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = gridData.width;
    const height = gridData.height;
    const CELL = Math.floor(Math.min(canvas.width / width, canvas.height / height));
    if (CELL < 1) return;

    const offsetX = Math.floor((canvas.width - CELL * width) / 2);
    const offsetY = Math.floor((canvas.height - CELL * height) / 2);

    const t = getActiveCellTheme();
    ctx.fillStyle = t.floor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const CELL_COLORS = [t.floor, t.shelf, t.pickup, t.dropoff, t.charging];
    for (let r = 0; r < height; r++) {
      for (let c = 0; c < width; c++) {
        const ct = gridData.cells[r]?.[c] ?? 0;
        ctx.fillStyle = CELL_COLORS[ct] ?? CELL_COLORS[0];
        ctx.fillRect(offsetX + c * CELL, offsetY + r * CELL, CELL, CELL);
        ctx.strokeStyle = t.gridLine;
        ctx.lineWidth = 0.5;
        ctx.strokeRect(offsetX + c * CELL + 0.5, offsetY + r * CELL + 0.5, CELL - 1, CELL - 1);
      }
    }

    ctx.fillStyle = exploredColor;
    for (const [er, ec] of explored) {
      if ((er === start[0] && ec === start[1]) || (er === goal[0] && ec === goal[1])) continue;
      ctx.fillRect(offsetX + ec * CELL + 1, offsetY + er * CELL + 1, CELL - 2, CELL - 2);
    }

    if (path && path.length > 0) {
      ctx.beginPath();
      ctx.strokeStyle = pathColor;
      ctx.lineWidth = Math.max(2, CELL * 0.28);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.moveTo(offsetX + start[1] * CELL + CELL / 2, offsetY + start[0] * CELL + CELL / 2);
      for (const [pr, pc] of path) {
        ctx.lineTo(offsetX + pc * CELL + CELL / 2, offsetY + pr * CELL + CELL / 2);
      }
      ctx.stroke();
    }

    const drawMarker = (r: number, c: number, color: string, label: string) => {
      const cx = offsetX + c * CELL + CELL / 2;
      const cy = offsetY + r * CELL + CELL / 2;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(3.5, CELL * 0.38), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.stroke();
      if (CELL >= 14) {
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold ${Math.max(8, CELL * 0.35)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, cx, cy);
      }
    };

    drawMarker(start[0], start[1], '#10b981', 'S');
    drawMarker(goal[0], goal[1], '#ef4444', 'G');
  }, [gridData, path, explored, start, goal, pathColor, exploredColor, themeMode]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onClickCell || !gridData) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const CELL = Math.floor(Math.min(canvas.width / gridData.width, canvas.height / gridData.height));
    if (CELL < 1) return;
    const offsetX = Math.floor((canvas.width - CELL * gridData.width) / 2);
    const offsetY = Math.floor((canvas.height - CELL * gridData.height) / 2);

    const c = Math.floor((x - offsetX) / CELL);
    const r = Math.floor((y - offsetY) / CELL);
    if (r >= 0 && r < gridData.height && c >= 0 && c < gridData.width) {
      onClickCell(r, c);
    }
  };

  return (
    <div className="flex flex-col bg-surface border border-surface-2 rounded-xl p-3">
      <div className="flex justify-between items-center mb-2 px-1 gap-2">
        <span className="text-white font-bold text-sm truncate">{title}</span>
        <div className="flex items-center gap-3 text-[11px] text-gray-400 shrink-0">
          <span className="flex items-center gap-1">
            <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: exploredColor }} />
            Explored ({explored.length})
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block w-3 h-1 rounded" style={{ backgroundColor: pathColor }} />
            Path ({path.length})
          </span>
        </div>
      </div>
      <div className="relative w-full aspect-[3/2] min-h-[220px]">
        <canvas
          ref={canvasRef}
          width={600}
          height={400}
          onClick={handleCanvasClick}
          className="w-full h-full rounded-lg bg-surface-2 cursor-crosshair"
        />
      </div>
    </div>
  );
}

export default function ComparePage() {
  // ---- Section 1: Single-Agent Planner Lab ----
  const [plannerPreset, setPlannerPreset] = useState('warehouse');
  const [gridData, setGridData] = useState<GridData | null>(null);
  const [planResult, setPlanResult] = useState<PlannerCompareResult | null>(null);
  const [form, setForm] = useState({
    sr: 1,
    sc: 1,
    gr: 18,
    gc: 28,
    heuristic: 'manhattan',
    connectivity: 4,
  });
  const [leftPlanner, setLeftPlanner] = useState<PlannerKey>('astar');
  const [rightPlanner, setRightPlanner] = useState<PlannerKey>('dijkstra');
  const [clickTarget, setClickTarget] = useState<'start' | 'goal'>('start');
  const [comparingPlan, setComparingPlan] = useState(false);
  const [planError, setPlanError] = useState('');

  // ---- Section 2: MAPF Solver Lab (CBS vs Prioritized STA*) ----
  const [mapfPreset, setMapfPreset] = useState('congested');
  const [mapfAgents, setMapfAgents] = useState(6);
  const [mapfSeed, setMapfSeed] = useState(42);
  const [mapfConnectivity, setMapfConnectivity] = useState(4);
  const [comparingMapf, setComparingMapf] = useState(false);
  const [mapfResult, setMapfResult] = useState<MAPFCompareResult | null>(null);
  const [mapfError, setMapfError] = useState('');

  // ---- Section 3: NAIVE vs SWARM (Single + Multi-Seed Batch) ----
  const [modePreset, setModePreset] = useState('congested');
  const [modeRobots, setModeRobots] = useState(10);
  const [modeSeed, setModeSeed] = useState('42');
  const [modeMaxTicks, setModeMaxTicks] = useState(200);
  const [batchSeeds, setBatchSeeds] = useState(1); // 1 = single saved run; 2..10 = multi-seed batch
  const [comparingModes, setComparingModes] = useState(false);
  const [modesResult, setModesResult] = useState<CompareModesResult | null>(null);
  const [batchResult, setBatchResult] = useState<BatchCompareResult | null>(null);
  const [modeError, setModeError] = useState('');

  // ---- Section 4: Saved Run Checkbox Comparison ----
  const [selectedRunIds, setSelectedRunIds] = useState<number[]>([]);
  const [runCompare, setRunCompare] = useState<any[] | null>(null);
  const [comparingRuns, setComparingRuns] = useState(false);
  const [runCompareError, setRunCompareError] = useState<string | null>(null);
  const [availableRuns, setAvailableRuns] = useState<any[]>([]);
  const [customMaps, setCustomMaps] = useState<Array<{ id: number; name: string; width: number; height: number; robot_count: number }>>([]);

  // ---- Section 5: Fleet Scaling Benchmark (1, 5, 10, 20, 30 robots) ----
  const [scalePreset, setScalePreset] = useState('warehouse');
  const [scalePlanners, setScalePlanners] = useState<string[]>(['astar', 'dijkstra', 'space_time_astar']);
  const [scaleSeeds, setScaleSeeds] = useState('42,43');
  const [scaleTimeoutMs, setScaleTimeoutMs] = useState(2500);
  const [scaleMaxTicks, setScaleMaxTicks] = useState(120);
  const [scalingRunning, setScalingRunning] = useState(false);
  const [scalingResult, setScalingResult] = useState<ScalingBenchmarkResult | null>(null);
  const [scalingError, setScalingError] = useState('');

  // ---- Section 6: Autonomous Festival Sale Benchmark ----
  const [festSeed, setFestSeed] = useState(2027);
  const [festCompareFallen, setFestCompareFallen] = useState(true);
  const [festFallenEnabled, setFestFallenEnabled] = useState(true);
  const [festRunning, setFestRunning] = useState(false);
  const [festResults, setFestResults] = useState<any[] | null>(null);
  const [festError, setFestError] = useState('');

  const handleRunFestivalCompare = async () => {
    setFestRunning(true);
    setFestError('');
    try {
      const res = await api.compareFestivalSale({
        planners: ['astar', 'dijkstra', 'ai_astar', 'ai_dijkstra'],
        seed: festSeed,
        fallen_package_enabled: festFallenEnabled,
        compare_fallen_package: festCompareFallen,
        max_ticks: 250,
      });
      setFestResults(res.results || []);
    } catch (e: any) {
      setFestError(e?.message || 'Festival Sale benchmark failed');
    } finally {
      setFestRunning(false);
    }
  };

  const handleRunScaling = async () => {
    if (scalePlanners.length === 0) {
      setScalingError('Select at least one planner.');
      return;
    }
    setScalingRunning(true);
    setScalingError('');
    try {
      const seeds = scaleSeeds
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n));
      const res = await api.runScalingBenchmark({
        map_preset: scalePreset,
        planners: scalePlanners,
        robot_counts: [1, 5, 10, 20, 30],
        seeds: seeds.length > 0 ? seeds : [42, 43],
        max_ticks: scaleMaxTicks,
        timeout_ms: scaleTimeoutMs,
      });
      setScalingResult(res as ScalingBenchmarkResult);
    } catch (e: any) {
      setScalingError(e.message || 'Scaling benchmark failed');
    } finally {
      setScalingRunning(false);
    }
  };

  const handleExportScalingCsv = () => {
    if (!scalingResult?.rows?.length) return;
    const header = 'planner,num_robots,runs,successes,timeouts,success_rate_pct,avg_throughput,avg_planning_time_ms,avg_tasks_completed';
    const lines = scalingResult.rows.map(
      (r) =>
        `${r.planner},${r.num_robots},${r.runs},${r.successes},${r.timeouts},${r.success_rate_pct},${r.avg_throughput},${r.avg_planning_time_ms},${r.avg_tasks_completed}`
    );
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wareswarm_scaling_${scalingResult.map_preset}_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const loadRunsAndMaps = useCallback(() => {
    api.getRuns()
      .then((data) => {
        if (Array.isArray(data)) setAvailableRuns(data as any[]);
      })
      .catch(() => {});

    api.getCustomMaps()
      .then((maps) => {
        if (Array.isArray(maps)) setCustomMaps(maps as any[]);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadRunsAndMaps();
  }, [loadRunsAndMaps]);

  const loadPlannerMap = useCallback(async (preset: string) => {
    try {
      if (preset === 'current_simulator') {
        const m = (await api.getMap()) as GridData;
        setGridData(m);
      } else if (preset.startsWith('custom_')) {
        const id = Number(preset.replace('custom_', ''));
        const m = await api.getCustomMap(id);
        if (m && m.cells) setGridData({ width: m.width, height: m.height, cells: m.cells });
      } else {
        const m = (await api.getPreset(preset)) as GridData;
        setGridData(m);
      }
    } catch {
      try {
        const m = (await api.getMap()) as GridData;
        setGridData(m);
      } catch {
        // ignore
      }
    }
  }, []);

  useEffect(() => {
    loadPlannerMap(plannerPreset);
  }, [plannerPreset, loadPlannerMap]);

  const handleGridCellClick = (r: number, c: number) => {
    if (!gridData) return;
    const ct = gridData.cells[r]?.[c] ?? 0;
    if (ct === 1) {
      setPlanError(`Cell (${r}, ${c}) is an obstacle. Please pick a traversable cell.`);
      return;
    }
    setPlanError('');
    if (clickTarget === 'start') {
      setForm((p) => ({ ...p, sr: r, sc: c }));
      setClickTarget('goal');
    } else {
      setForm((p) => ({ ...p, gr: r, gc: c }));
      setClickTarget('start');
    }
  };

  const handleComparePlanners = async () => {
    setComparingPlan(true);
    setPlanError('');
    try {
      const res = (await api.comparePlanners({
        start_row: form.sr,
        start_col: form.sc,
        goal_row: form.gr,
        goal_col: form.gc,
        heuristic: form.heuristic,
        connectivity: form.connectivity,
        map_preset: plannerPreset,
        cells: gridData?.cells,
      })) as PlannerCompareResult;
      setPlanResult(res);
      if (res.grid) setGridData(res.grid);
      if (!res.astar.success && !res.dijkstra.success) {
        setPlanError('No path found between the selected start and goal on this map.');
      }
    } catch (e: unknown) {
      setPlanError(e instanceof Error ? e.message : 'Planner comparison failed');
    } finally {
      setComparingPlan(false);
    }
  };

  const handleRunMapfCompare = async () => {
    setComparingMapf(true);
    setMapfError('');
    try {
      const res = (await api.compareMapf({
        map_preset: mapfPreset,
        num_agents: Number(mapfAgents),
        connectivity: Number(mapfConnectivity),
        seed: Number(mapfSeed) || 42,
      })) as MAPFCompareResult;
      setMapfResult(res);
    } catch (e: unknown) {
      setMapfError(e instanceof Error ? e.message : 'MAPF comparison failed');
    } finally {
      setComparingMapf(false);
    }
  };

  const handleRunModesCompare = async () => {
    setComparingModes(true);
    setModeError('');
    try {
      if (batchSeeds > 1) {
        const res = (await api.compareBatch({
          map_preset: modePreset,
          num_robots: Number(modeRobots),
          num_seeds: Number(batchSeeds),
          base_seed: Number(modeSeed) || 42,
          max_ticks: Number(modeMaxTicks),
        })) as BatchCompareResult;
        setBatchResult(res);
        setModesResult(null);
      } else {
        const res = (await api.compareModes({
          map_preset: modePreset,
          num_robots: Number(modeRobots),
          seed: modeSeed.trim() === '' ? null : Number(modeSeed),
          max_ticks: Number(modeMaxTicks),
        })) as CompareModesResult;
        setModesResult(res);
        setBatchResult(null);
        if (modeSeed.trim() === '' && res.seed) {
          setModeSeed(String(res.seed));
        }
        loadRunsAndMaps();
      }
    } catch (e: unknown) {
      setModeError(e instanceof Error ? e.message : 'Mode comparison failed');
    } finally {
      setComparingModes(false);
    }
  };

  const toggleRunSelection = (id: number) => {
    setSelectedRunIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleCompareSelectedRuns = async () => {
    if (selectedRunIds.length === 0) {
      setRunCompareError('Select at least 1 saved run checkbox above to compare.');
      return;
    }
    setComparingRuns(true);
    setRunCompareError(null);
    try {
      const res = (await api.compareRuns(selectedRunIds)) as any[];
      setRunCompare(res);
      if (!res || res.length === 0) {
        setRunCompareError('No matching runs found.');
      }
    } catch (e: unknown) {
      setRunCompareError(e instanceof Error ? e.message : 'Error comparing runs');
    } finally {
      setComparingRuns(false);
    }
  };

  const { extendedAlgorithms } = useSimContext();

  const getPlannerResult = (key: PlannerKey): PlannerResult | undefined => {
    if (!planResult) return undefined;
    return (planResult as any)[key] as PlannerResult | undefined;
  };

  const inputCls = 'bg-surface-2 text-slate-900 dark:text-white text-xs rounded px-2.5 py-1.5 border border-slate-300 dark:border-gray-700 w-full focus:outline-none focus:border-[#4F46E5]';

  const visiblePlannerKeys: PlannerKey[] = extendedAlgorithms
    ? ['astar', 'dijkstra', 'space_time_astar', 'bfs', 'weighted_astar', 'dstar_lite']
    : ['astar', 'dijkstra', 'space_time_astar'];

  const plannerTableRows: Array<{ key: PlannerKey; name: string; res: PlannerResult | undefined }> = planResult
    ? visiblePlannerKeys
        .map((k) => ({ key: k, name: PLANNER_META[k].label, res: getPlannerResult(k) }))
        .filter((r) => Boolean(r.res))
    : [];

  const chartData = modesResult
    ? [
        { metric: 'Collisions', NAIVE: modesResult.naive.metrics.collision_count, SWARM: modesResult.swarm.metrics.collision_count },
        { metric: 'Deadlocks', NAIVE: modesResult.naive.metrics.deadlocks_detected, SWARM: modesResult.swarm.metrics.deadlocks_detected },
        { metric: 'Tasks Done', NAIVE: modesResult.naive.metrics.tasks_completed, SWARM: modesResult.swarm.metrics.tasks_completed },
        { metric: 'Throughput', NAIVE: Number(modesResult.naive.metrics.throughput.toFixed(1)), SWARM: Number(modesResult.swarm.metrics.throughput.toFixed(1)) },
      ]
    : batchResult
    ? [
        { metric: 'Avg Collisions', NAIVE: batchResult.summary.naive.avg_collisions, SWARM: batchResult.summary.swarm.avg_collisions },
        { metric: 'Avg Deadlocks', NAIVE: batchResult.summary.naive.avg_deadlocks, SWARM: batchResult.summary.swarm.avg_deadlocks },
        { metric: 'Avg Tasks Done', NAIVE: batchResult.summary.naive.avg_tasks_completed, SWARM: batchResult.summary.swarm.avg_tasks_completed },
        { metric: 'Avg Throughput', NAIVE: batchResult.summary.naive.avg_throughput, SWARM: batchResult.summary.swarm.avg_throughput },
      ]
    : [];

  const mapSelectOptions = (
    <>
      <optgroup label="Standard Presets">
        <option value="warehouse">Warehouse (Aisles & Crossways)</option>
        <option value="congested">Congested (Narrow Corridors)</option>
        <option value="open_floor">Open Floor</option>
        <option value="random">Random Obstacles</option>
      </optgroup>
      <optgroup label="Active Simulation Map">
        <option value="current_simulator">Current Active Map (Simulator)</option>
      </optgroup>
      {customMaps.length > 0 && (
        <optgroup label="Custom Maps Library">
          {customMaps.map((cm) => (
            <option key={cm.id} value={`custom_${cm.id}`}>
              {cm.name} ({cm.width}x{cm.height})
            </option>
          ))}
        </optgroup>
      )}
    </>
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
      <div className="mb-8">
        <h1 className="text-3xl font-extrabold text-white mb-1">Algorithm Research Lab</h1>
        <p className="text-gray-400 text-sm">
          Single-agent pathfinding (A*, Dijkstra) · Multi-agent solvers (CBS vs Prioritized STA*) · Multi-seed SWARM benchmarks
        </p>
      </div>

      {/* =================================================================== */}
      {/* SECTION 1: Single-Agent Planner Benchmark                           */}
      {/* =================================================================== */}
      <div className="bg-surface border border-surface-2 rounded-xl p-5 sm:p-6 mb-8">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <h2 className="text-lg font-bold text-white">1. Single-Agent Pathfinding Lab (A* vs Dijkstra)</h2>
            <p className="text-xs text-gray-400 mt-0.5">
              Visualize node expansion side-by-side and compare optimality, expanded nodes, and runtime.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-400">Map:</span>
            <select
              value={plannerPreset}
              onChange={(e) => setPlannerPreset(e.target.value)}
              className="bg-surface-2 text-white text-xs rounded px-2.5 py-1.5 border border-gray-700"
            >
              {mapSelectOptions}
            </select>
          </div>
        </div>

        {planError && (
          <div className="bg-rose-950/40 border border-rose-500/80 text-rose-300 text-xs rounded-lg p-3 mb-4">
            {planError}
          </div>
        )}

        <div className="bg-surface-2/60 border border-gray-700/60 rounded-xl p-4 mb-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-3">
            <div>
              <label className="text-[11px] text-gray-400 block mb-1">Start Row</label>
              <input type="number" className={inputCls} value={form.sr} onChange={(e) => setForm((p) => ({ ...p, sr: Number(e.target.value) }))} />
            </div>
            <div>
              <label className="text-[11px] text-gray-400 block mb-1">Start Col</label>
              <input type="number" className={inputCls} value={form.sc} onChange={(e) => setForm((p) => ({ ...p, sc: Number(e.target.value) }))} />
            </div>
            <div>
              <label className="text-[11px] text-gray-400 block mb-1">Goal Row</label>
              <input type="number" className={inputCls} value={form.gr} onChange={(e) => setForm((p) => ({ ...p, gr: Number(e.target.value) }))} />
            </div>
            <div>
              <label className="text-[11px] text-gray-400 block mb-1">Goal Col</label>
              <input type="number" className={inputCls} value={form.gc} onChange={(e) => setForm((p) => ({ ...p, gc: Number(e.target.value) }))} />
            </div>
            <div>
              <label className="text-[11px] text-gray-400 block mb-1">Heuristic</label>
              <select className={inputCls} value={form.heuristic} onChange={(e) => setForm((p) => ({ ...p, heuristic: e.target.value }))}>
                <option value="manhattan">Manhattan</option>
                <option value="euclidean">Euclidean</option>
                <option value="octile">Octile</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] text-gray-400 block mb-1">Connectivity</label>
              <select className={inputCls} value={form.connectivity} onChange={(e) => setForm((p) => ({ ...p, connectivity: Number(e.target.value) }))}>
                <option value={4}>4-connected</option>
                <option value={8}>8-connected</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-gray-400">Click Grid:</span>
              <button
                type="button"
                onClick={() => setClickTarget('start')}
                className={clsx('px-2.5 py-1 rounded text-xs font-semibold', clickTarget === 'start' ? 'bg-emerald-600 text-white keep-white' : 'bg-surface-2 text-slate-600')}
              >
                Start ({form.sr}, {form.sc})
              </button>
              <button
                type="button"
                onClick={() => setClickTarget('goal')}
                className={clsx('px-2.5 py-1 rounded text-xs font-semibold', clickTarget === 'goal' ? 'bg-rose-600 text-white keep-white' : 'bg-surface-2 text-slate-600')}
              >
                Goal ({form.gr}, {form.gc})
              </button>
              <select
                value={leftPlanner}
                onChange={(e) => setLeftPlanner(e.target.value as PlannerKey)}
                className="bg-surface-2 text-slate-800 text-xs rounded px-2 py-1 border border-slate-300"
              >
                {visiblePlannerKeys.map((k) => (
                  <option key={k} value={k}>Left: {PLANNER_META[k].label.split(' ')[0]}</option>
                ))}
              </select>
              <select
                value={rightPlanner}
                onChange={(e) => setRightPlanner(e.target.value as PlannerKey)}
                className="bg-surface-2 text-slate-800 text-xs rounded px-2 py-1 border border-slate-300"
              >
                {visiblePlannerKeys.map((k) => (
                  <option key={k} value={k}>Right: {PLANNER_META[k].label.split(' ')[0]}</option>
                ))}
              </select>
            </div>

            <button
              onClick={handleComparePlanners}
              disabled={comparingPlan}
              className="px-5 py-2 bg-[#4F46E5] text-white keep-white text-xs font-semibold rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors"
            >
              {comparingPlan ? 'Computing Paths...' : 'Run Planner Benchmark'}
            </button>
          </div>
        </div>

        {/* Visual Side-by-Side Canvases */}
        <div className="grid md:grid-cols-2 gap-6 mb-4">
          <SinglePlannerCanvas
            title={PLANNER_META[leftPlanner].label}
            gridData={gridData}
            path={getPlannerResult(leftPlanner)?.path ?? []}
            explored={getPlannerResult(leftPlanner)?.explored_cells ?? []}
            start={[form.sr, form.sc]}
            goal={[form.gr, form.gc]}
            pathColor={PLANNER_META[leftPlanner].pathColor}
            exploredColor={PLANNER_META[leftPlanner].exploredColor}
            onClickCell={handleGridCellClick}
          />
          <SinglePlannerCanvas
            title={PLANNER_META[rightPlanner].label}
            gridData={gridData}
            path={getPlannerResult(rightPlanner)?.path ?? []}
            explored={getPlannerResult(rightPlanner)?.explored_cells ?? []}
            start={[form.sr, form.sc]}
            goal={[form.gr, form.gc]}
            pathColor={PLANNER_META[rightPlanner].pathColor}
            exploredColor={PLANNER_META[rightPlanner].exploredColor}
            onClickCell={handleGridCellClick}
          />
        </div>

        {/* 4-Planner Benchmark Comparison Table */}
        {plannerTableRows.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-gray-800 bg-surface-2/40">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-surface-2 text-gray-400 text-left border-b border-gray-800">
                  <th className="py-2.5 px-4">Algorithm</th>
                  <th className="py-2.5 px-4">Path Cost</th>
                  <th className="py-2.5 px-4">Path Steps</th>
                  <th className="py-2.5 px-4">Expanded Nodes</th>
                  <th className="py-2.5 px-4">Memory (KB)</th>
                  <th className="py-2.5 px-4">Runtime (ms)</th>
                  <th className="py-2.5 px-4">Nodes vs Dijkstra</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800 font-mono">
                {plannerTableRows.map(({ key, name, res }) => {
                  const dNodes = planResult?.dijkstra.expanded_nodes || 0;
                  const diffPct =
                    res && dNodes > 0
                      ? Math.round(((dNodes - res.expanded_nodes) / dNodes) * 100)
                      : 0;
                  return (
                    <tr key={key} className="hover:bg-surface-2/40">
                      <td className="py-2 px-4 font-sans font-semibold text-white">{name}</td>
                      <td className="py-2 px-4 text-sky-300">
                        {res && res.cost >= 0 ? res.cost.toFixed(2) : '—'}
                      </td>
                      <td className="py-2 px-4 text-gray-300">{res?.path_length ?? 0}</td>
                      <td className="py-2 px-4 text-amber-300 font-bold">{res?.expanded_nodes ?? 0}</td>
                      <td className="py-2 px-4 text-gray-300">{res?.memory_kb ?? 0} KB</td>
                      <td className="py-2 px-4 text-gray-300">{res?.runtime_ms.toFixed(3)} ms</td>
                      <td className="py-2 px-4">
                        {key === 'dijkstra' ? (
                          <span className="text-gray-500">Baseline</span>
                        ) : (
                          <span className={diffPct >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400'}>
                            {diffPct >= 0 ? `${diffPct}% fewer` : `${Math.abs(diffPct)}% more`}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* =================================================================== */}
      {/* SECTION 2: Conflict-Based Search (CBS) vs Prioritized STA*          */}
      {/* =================================================================== */}
      <div className="bg-surface border border-surface-2 rounded-xl p-5 sm:p-6 mb-8">
        <div className="mb-4">
          <h2 className="text-lg font-bold text-white">2. Multi-Agent Solver Lab (Conflict-Based Search vs Prioritized STA*)</h2>
          <p className="text-xs text-gray-400 mt-0.5">
            Compare optimal two-level Conflict-Based Search (CBS) against fast Prioritized Space-Time A* on sampled multi-agent routes.
          </p>
        </div>

        {mapfError && (
          <div className="bg-rose-950/40 border border-rose-500/80 text-rose-300 text-xs rounded-lg p-3 mb-4">
            {mapfError}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-surface-2/60 border border-gray-700/60 rounded-xl p-4 mb-5 items-end">
          <div>
            <label className="text-[11px] text-gray-400 block mb-1">Map Layout</label>
            <select value={mapfPreset} onChange={(e) => setMapfPreset(e.target.value)} className={inputCls}>
              {mapSelectOptions}
            </select>
          </div>
          <div>
            <label className="text-[11px] text-gray-400 block mb-1">Agents (2–15)</label>
            <input type="number" min={2} max={15} value={mapfAgents} onChange={(e) => setMapfAgents(Number(e.target.value))} className={inputCls} />
          </div>
          <div>
            <label className="text-[11px] text-gray-400 block mb-1">Connectivity</label>
            <select value={mapfConnectivity} onChange={(e) => setMapfConnectivity(Number(e.target.value))} className={inputCls}>
              <option value={4}>4-connected</option>
              <option value={8}>8-connected</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] text-gray-400 block mb-1">Seed</label>
            <input type="number" value={mapfSeed} onChange={(e) => setMapfSeed(Number(e.target.value))} className={inputCls} />
          </div>
          <button
            type="button"
            onClick={handleRunMapfCompare}
            disabled={comparingMapf}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-lg disabled:opacity-50"
          >
            {comparingMapf ? 'Solving MAPF...' : '🧠 Compare CBS vs STA*'}
          </button>
        </div>

        {mapfResult && (
          <div className="overflow-x-auto rounded-xl border border-gray-800">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-surface-2 text-gray-400 text-left border-b border-gray-800">
                  <th className="py-2.5 px-4">Solver</th>
                  <th className="py-2.5 px-4">Solved</th>
                  <th className="py-2.5 px-4">Sum of Costs</th>
                  <th className="py-2.5 px-4">Makespan (ticks)</th>
                  <th className="py-2.5 px-4">Conflicts Resolved</th>
                  <th className="py-2.5 px-4">Low-Level Nodes</th>
                  <th className="py-2.5 px-4">Runtime (ms)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800 font-mono">
                {[
                  { label: 'Conflict-Based Search (CBS)', m: mapfResult.cbs, color: 'text-indigo-300' },
                  { label: 'Prioritized Space-Time A*', m: mapfResult.prioritized_sta, color: 'text-sky-300' },
                  ...(mapfResult.cooperative_astar ? [{ label: 'Cooperative A* (CA*)', m: mapfResult.cooperative_astar, color: 'text-emerald-300' }] : []),
                  ...(mapfResult.whca_star ? [{ label: 'Windowed Hierarchical CA* (WHCA*)', m: mapfResult.whca_star, color: 'text-amber-300' }] : []),
                ].map(({ label, m, color }) => (
                  <tr key={label} className="hover:bg-surface-2/40">
                    <td className={`py-2 px-4 font-sans font-bold ${color}`}>{label}</td>
                    <td className="py-2 px-4">{m.success ? '✅ Yes' : '❌ Timeout/Fail'}</td>
                    <td className="py-2 px-4 text-white font-bold">{m.success ? m.sum_of_costs : '—'}</td>
                    <td className="py-2 px-4 text-gray-300">{m.success ? m.makespan : '—'}</td>
                    <td className="py-2 px-4 text-amber-300">{m.conflicts_resolved}</td>
                    <td className="py-2 px-4 text-gray-300">{m.expanded_nodes}</td>
                    <td className="py-2 px-4 text-emerald-300">{m.runtime_ms.toFixed(2)} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* =================================================================== */}
      {/* SECTION 3: Multi-Seed NAIVE vs SWARM Coordination Benchmark         */}
      {/* =================================================================== */}
      <div className="bg-surface border border-surface-2 rounded-xl p-5 sm:p-6 mb-8">
        <div className="mb-4">
          <h2 className="text-lg font-bold text-white">3. NAIVE vs SWARM Coordination Benchmark (Single or Multi-Seed)</h2>
          <p className="text-xs text-gray-400 mt-0.5">
            Run single-seed comparisons (auto-saved to History) or multi-seed batch experiments across 2–10 deterministic seeds.
          </p>
        </div>

        {modeError && (
          <div className="bg-rose-950/40 border border-rose-500/80 text-rose-300 text-xs rounded-lg p-3 mb-4">
            {modeError}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-surface-2/60 border border-gray-700/60 rounded-xl p-4 mb-5">
          <div>
            <label className="text-[11px] text-gray-400 block mb-1">Map Layout</label>
            <select
              value={modePreset}
              onChange={(e) => {
                const val = e.target.value;
                setModePreset(val);
                if (val.startsWith('custom_')) {
                  const cm = customMaps.find((m) => `custom_${m.id}` === val);
                  if (cm?.robot_count) setModeRobots(Math.min(cm.robot_count, 30));
                }
              }}
              className={inputCls}
            >
              {mapSelectOptions}
            </select>
          </div>

          <div>
            <label className="text-[11px] text-gray-400 block mb-1">Robots (1-30)</label>
            <input type="number" min={1} max={30} value={modeRobots} onChange={(e) => setModeRobots(Number(e.target.value))} className={inputCls} />
          </div>

          <div>
            <label className="text-[11px] text-gray-400 block mb-1">Base Seed</label>
            <div className="flex gap-1.5">
              <input type="text" value={modeSeed} onChange={(e) => setModeSeed(e.target.value)} className={inputCls} />
              <button
                type="button"
                onClick={() => setModeSeed(String(Math.floor(Math.random() * 900000) + 100000))}
                className="px-2 py-1 bg-surface-2 hover:bg-gray-700 text-xs rounded border border-gray-700 text-gray-300"
                title="Randomize seed"
              >
                🎲
              </button>
            </div>
          </div>

          <div>
            <label className="text-[11px] text-gray-400 block mb-1">Max Ticks</label>
            <input type="number" min={20} max={500} step={50} value={modeMaxTicks} onChange={(e) => setModeMaxTicks(Number(e.target.value))} className={inputCls} />
          </div>

          <div>
            <label className="text-[11px] text-gray-400 block mb-1">Seeds (Batch)</label>
            <select value={batchSeeds} onChange={(e) => setBatchSeeds(Number(e.target.value))} className={inputCls}>
              <option value={1}>1 Seed (Save Run)</option>
              <option value={3}>3 Seeds (Average)</option>
              <option value={5}>5 Seeds (Average)</option>
              <option value={10}>10 Seeds (Average)</option>
            </select>
          </div>

          <div className="col-span-2 sm:col-span-5 flex justify-end pt-1">
            <button
              type="button"
              onClick={handleRunModesCompare}
              disabled={comparingModes}
              className="px-6 py-2.5 bg-accent hover:bg-blue-500 text-white text-xs font-bold rounded-lg shadow disabled:opacity-50 transition-colors"
            >
              {comparingModes
                ? 'Running Headless Benchmark...'
                : batchSeeds > 1
                ? `🚀 Run ${batchSeeds}-Seed Batch Benchmark`
                : '🚀 Run NAIVE vs SWARM'}
            </button>
          </div>
        </div>

        {/* Single-Seed Output */}
        {modesResult && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-400 bg-surface-2 px-3 py-2 rounded-lg border border-gray-700/60">
              <span><b>Seed:</b> <code className="text-amber-400">{modesResult.seed}</code></span>
              <span><b>Map:</b> {modesResult.map_preset} · <b>Robots:</b> {modesResult.num_robots} · <b>Ticks:</b> {modesResult.max_ticks}</span>
              <div className="flex gap-3">
                <a href="/history" className="text-accent underline">Saved Run #{modesResult.naive.run_id} (NAIVE)</a>
                <a href="/history" className="text-accent underline">Saved Run #{modesResult.swarm.run_id} (SWARM)</a>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-surface-2">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-surface-2 text-gray-400 text-left border-b border-surface-2">
                    <th className="py-2.5 px-4">Performance Metric</th>
                    <th className="py-2.5 px-4 text-rose-400 font-bold">NAIVE Mode</th>
                    <th className="py-2.5 px-4 text-emerald-400 font-bold">SWARM Mode</th>
                    <th className="py-2.5 px-4 text-gray-400">Advantage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-2 text-gray-300">
                  {[
                    { label: 'Collisions', naive: modesResult.naive.metrics.collision_count, swarm: modesResult.swarm.metrics.collision_count, lowerBetter: true },
                    { label: 'Collisions Prevented', naive: modesResult.naive.metrics.collisions_prevented, swarm: modesResult.swarm.metrics.collisions_prevented, lowerBetter: false },
                    { label: 'Deadlocks Detected', naive: modesResult.naive.metrics.deadlocks_detected, swarm: modesResult.swarm.metrics.deadlocks_detected, lowerBetter: true },
                    { label: 'Waiting Time (ticks)', naive: modesResult.naive.metrics.total_wait_ticks, swarm: modesResult.swarm.metrics.total_wait_ticks, lowerBetter: true },
                    { label: 'Tasks Completed', naive: modesResult.naive.metrics.tasks_completed, swarm: modesResult.swarm.metrics.tasks_completed, lowerBetter: false },
                    { label: 'Throughput (/100t)', naive: modesResult.naive.metrics.throughput.toFixed(2), swarm: modesResult.swarm.metrics.throughput.toFixed(2), lowerBetter: false },
                    { label: 'Avg Planning Time (ms)', naive: modesResult.naive.metrics.avg_planning_time_ms.toFixed(2), swarm: modesResult.swarm.metrics.avg_planning_time_ms.toFixed(2), lowerBetter: true },
                  ].map((row, i) => {
                    const nVal = Number(row.naive);
                    const sVal = Number(row.swarm);
                    const swarmWon = row.lowerBetter ? sVal < nVal : sVal > nVal;
                    const naiveWon = row.lowerBetter ? nVal < sVal : nVal > sVal;
                    return (
                      <tr key={i} className="hover:bg-surface-2/40">
                        <td className="py-2 px-4 font-medium">{row.label}</td>
                        <td className={clsx('py-2 px-4 font-mono font-bold', naiveWon ? 'text-emerald-400' : 'text-gray-300')}>{row.naive}</td>
                        <td className={clsx('py-2 px-4 font-mono font-bold', swarmWon ? 'text-emerald-400' : 'text-gray-300')}>
                          {row.swarm} {swarmWon && '🏆'}
                        </td>
                        <td className="py-2 px-4 text-xs font-semibold">
                          {swarmWon ? <span className="text-emerald-400">SWARM Superior</span> : naiveWon ? <span className="text-rose-400">NAIVE Higher</span> : <span className="text-gray-500">Parity</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Multi-Seed Batch Output */}
        {batchResult && (
          <div className="space-y-5">
            <div className="text-xs text-gray-300 bg-surface-2 px-3 py-2 rounded-lg border border-gray-700/60 flex flex-wrap justify-between gap-2">
              <span><b>Batch Seeds ({batchResult.seeds.length}):</b> <code className="text-amber-400">{batchResult.seeds.join(', ')}</code></span>
              <span><b>Map:</b> {batchResult.map_preset} · <b>Robots:</b> {batchResult.num_robots}</span>
            </div>

            <div className="overflow-x-auto rounded-xl border border-surface-2">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-surface-2 text-gray-400 text-left border-b border-surface-2">
                    <th className="py-2.5 px-4">Averaged Metric ({batchResult.seeds.length} seeds)</th>
                    <th className="py-2.5 px-4 text-rose-400">NAIVE (Mean)</th>
                    <th className="py-2.5 px-4 text-emerald-400">SWARM (Mean)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-2 font-mono">
                  {[
                    ['Avg Collisions', batchResult.summary.naive.avg_collisions, batchResult.summary.swarm.avg_collisions],
                    ['Avg Collisions Prevented', batchResult.summary.naive.avg_collisions_prevented, batchResult.summary.swarm.avg_collisions_prevented],
                    ['Avg Deadlocks', batchResult.summary.naive.avg_deadlocks, batchResult.summary.swarm.avg_deadlocks],
                    ['Avg Wait Ticks', batchResult.summary.naive.avg_wait_ticks, batchResult.summary.swarm.avg_wait_ticks],
                    ['Avg Tasks Completed', batchResult.summary.naive.avg_tasks_completed, batchResult.summary.swarm.avg_tasks_completed],
                    ['Avg Throughput (/100t)', batchResult.summary.naive.avg_throughput, batchResult.summary.swarm.avg_throughput],
                    ['Avg Planning Time (ms)', batchResult.summary.naive.avg_planning_time_ms, batchResult.summary.swarm.avg_planning_time_ms],
                  ].map(([lbl, nv, sv]) => (
                    <tr key={String(lbl)}>
                      <td className="py-2 px-4 font-sans text-gray-300">{lbl}</td>
                      <td className="py-2 px-4 text-rose-300 font-bold">{nv}</td>
                      <td className="py-2 px-4 text-emerald-400 font-bold">{sv}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {(modesResult || batchResult) && chartData.length > 0 && (
          <div className="mt-6 bg-surface-2/40 border border-gray-700/60 rounded-xl p-4">
            <h3 className="text-xs font-bold text-gray-300 mb-4">Core Metrics Comparison (NAIVE vs SWARM)</h3>
            <ResponsiveContainer width="100%" height={250}>
              <BarChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
                <XAxis dataKey="metric" tick={{ fill: '#9ca3af', fontSize: 11 }} />
                <YAxis tick={{ fill: '#9ca3af', fontSize: 11 }} />
                <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border-subtle)', color: 'var(--text-main)', borderRadius: 8, fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12, color: '#d1d5db' }} />
                <Bar dataKey="NAIVE" fill="#ef4444" name="NAIVE" radius={[4, 4, 0, 0]} />
                <Bar dataKey="SWARM" fill="#10b981" name="SWARM" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {/* Section 4: Checkbox Selection of Saved Runs (fixed chevron) */}
        <details className="mt-8 border border-surface-2 rounded-lg p-4 group">
          <summary className="cursor-pointer text-gray-300 text-xs font-semibold select-none hover:text-white flex items-center justify-between list-none">
            <span className="flex items-center gap-2">
              <span className="inline-block transition-transform group-open:rotate-90">▸</span>
              <span>Compare Saved Runs ({selectedRunIds.length} selected)</span>
            </span>
            <span className="text-[11px] font-mono text-gray-400">{availableRuns.length} runs saved</span>
          </summary>
          <div className="pt-4 space-y-3">
            {availableRuns.length === 0 ? (
              <p className="text-xs text-gray-500">No saved runs in database yet.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
                {availableRuns.slice(0, 18).map((r) => {
                  const checked = selectedRunIds.includes(r.id);
                  return (
                    <label
                      key={r.id}
                      className={clsx(
                        'flex items-center gap-2 p-2 rounded-lg border text-xs cursor-pointer transition-colors',
                        checked
                          ? 'bg-accent/15 border-accent text-white'
                          : 'bg-surface-2/60 border-gray-700 text-gray-300 hover:border-gray-500'
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleRunSelection(r.id)}
                        className="accent-accent"
                      />
                      <span className="font-mono font-bold">#{r.id}</span>
                      <span className="uppercase text-[10px] px-1.5 py-0.5 rounded bg-surface border border-gray-700">
                        {r.coordination}
                      </span>
                      <span className="truncate text-[11px] text-gray-400">
                        {r.map_preset} ({r.num_robots}R)
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleCompareSelectedRuns}
                disabled={comparingRuns}
                className="px-4 py-1.5 bg-accent hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold rounded shadow"
              >
                {comparingRuns ? 'Comparing...' : `Compare Selected (${selectedRunIds.length})`}
              </button>
              {selectedRunIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedRunIds([]);
                    setRunCompare(null);
                  }}
                  className="text-xs text-gray-400 hover:text-white"
                >
                  Clear Selection
                </button>
              )}
            </div>

            {runCompareError && (
              <div className="p-3 bg-red-950/60 border border-red-800 text-red-200 text-xs rounded-lg">
                {runCompareError}
              </div>
            )}

            {runCompare && runCompare.length > 0 && (
              <div className="overflow-x-auto border border-surface-2 rounded-lg bg-surface">
                <table className="w-full text-xs text-left text-gray-300">
                  <thead className="bg-surface-2/60 text-gray-400 uppercase tracking-wider text-[10px] border-b border-surface-2">
                    <tr>
                      <th className="py-2.5 px-3">Metric</th>
                      {runCompare.map((r: any) => (
                        <th key={r.id} className="py-2.5 px-3">
                          Run #{r.id} ({r.coordination?.toUpperCase()})
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-2 font-mono">
                    {[
                      ['Fleet Size', (r: any) => `${r.num_robots} robots`],
                      ['Seed', (r: any) => r.seed ?? '—'],
                      ['Collisions', (r: any) => r.metrics?.collision_count ?? 0],
                      ['Deadlocks', (r: any) => r.metrics?.deadlocks_detected ?? 0],
                      ['Tasks Completed', (r: any) => r.metrics?.tasks_completed ?? 0],
                      ['Throughput (/100t)', (r: any) => Number(r.metrics?.throughput ?? 0).toFixed(1)],
                      ['Total Distance', (r: any) => `${Math.round(r.metrics?.total_distance ?? 0)} cells`],
                    ].map(([label, getter]) => (
                      <tr key={String(label)}>
                        <td className="py-2 px-3 text-gray-400 font-sans">{String(label)}</td>
                        {runCompare.map((r: any) => (
                          <td key={r.id} className="py-2 px-3 text-white">{(getter as (x: any) => any)(r)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </details>
      </div>

      {/* =================================================================== */}
      {/* SECTION 5: Multi-Robot Fleet Scaling Benchmark (1, 5, 10, 20, 30)   */}
      {/* =================================================================== */}
      <div className="bg-surface border border-surface-2 rounded-xl p-5 sm:p-6 mt-8">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-bold text-white">5. Fleet Scaling Benchmark (1, 5, 10, 20, 30 Robots)</h2>
            <p className="text-xs text-gray-400 mt-0.5">
              Benchmarks each planner on identical maps &amp; task sequences over multiple seeds, counting timed-out slow runs as failures.
            </p>
          </div>
          {scalingResult && (
            <button
              type="button"
              onClick={handleExportScalingCsv}
              className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-gray-700 border border-gray-700 text-xs font-semibold text-emerald-300"
            >
              ↓ Export Scaling CSV
            </button>
          )}
        </div>

        {scalingError && (
          <div className="bg-rose-950/40 border border-rose-500/80 text-rose-300 text-xs rounded-lg p-3 mb-4">
            {scalingError}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 bg-surface-2/60 border border-gray-700/60 rounded-xl p-4 mb-5 items-end">
          <div>
            <label className="text-[11px] text-gray-400 block mb-1">Map Preset</label>
            <select value={scalePreset} onChange={(e) => setScalePreset(e.target.value)} className={inputCls}>
              <option value="warehouse">Warehouse</option>
              <option value="congested">Congested</option>
              <option value="open_floor">Open Floor</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] text-gray-400 block mb-1">Seeds (comma-separated)</label>
            <input type="text" value={scaleSeeds} onChange={(e) => setScaleSeeds(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className="text-[11px] text-gray-400 block mb-1">Run Timeout (ms)</label>
            <input
              type="number"
              min={200}
              max={15000}
              step={100}
              value={scaleTimeoutMs}
              onChange={(e) => setScaleTimeoutMs(Number(e.target.value))}
              className={inputCls}
            />
          </div>
          <div>
            <label className="text-[11px] text-gray-400 block mb-1">Ticks / Run</label>
            <input
              type="number"
              min={40}
              max={300}
              step={20}
              value={scaleMaxTicks}
              onChange={(e) => setScaleMaxTicks(Number(e.target.value))}
              className={inputCls}
            />
          </div>
          <button
            type="button"
            onClick={handleRunScaling}
            disabled={scalingRunning}
            className="px-4 py-2 bg-[#4F46E5] hover:bg-indigo-700 text-white keep-white text-xs font-bold rounded-lg disabled:opacity-50"
          >
            {scalingRunning ? 'Benchmarking 1–30 Robots...' : 'Run Scaling Benchmark'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 mb-5 text-xs">
          <span className="text-slate-500 font-semibold">Planners:</span>
          {[
            ['astar', 'A*'],
            ['dijkstra', 'Dijkstra'],
            ['space_time_astar', 'Space-Time A*'],
            ...(extendedAlgorithms
              ? [
                  ['bfs', 'BFS'],
                  ['weighted_astar', 'Weighted A*'],
                  ['dstar_lite', 'D* Lite'],
                ]
              : []),
          ].map(([id, label]) => {
            const active = scalePlanners.includes(id);
            return (
              <label key={id} className="inline-flex items-center gap-1.5 cursor-pointer text-gray-200">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={() =>
                    setScalePlanners((prev) =>
                      active ? prev.filter((p) => p !== id) : [...prev, id]
                    )
                  }
                  className="accent-sky-500"
                />
                <span>{label}</span>
              </label>
            );
          })}
        </div>

        {scalingResult && (() => {
          const counts = scalingResult.robot_counts;
          const colors: Record<string, string> = {
            astar: '#38bdf8',
            dijkstra: '#fbbf24',
            space_time_astar: '#10b981',
          };
          const buildChartData = (field: 'avg_throughput' | 'avg_planning_time_ms' | 'success_rate_pct') =>
            counts.map((cnt) => {
              const pt: Record<string, number> = { num_robots: cnt };
              for (const pl of scalingResult.planners) {
                const match = scalingResult.rows.find((r) => r.num_robots === cnt && r.planner === pl);
                pt[pl] = match ? Number(match[field]) : 0;
              }
              return pt;
            });

          return (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {[
                  { title: 'Throughput (tasks / 100t)', field: 'avg_throughput' as const },
                  { title: 'Avg Planning Time (ms)', field: 'avg_planning_time_ms' as const },
                  { title: 'Success Rate (%)', field: 'success_rate_pct' as const },
                ].map((ch) => (
                  <div key={ch.field} className="bg-surface-2/60 border border-gray-800 rounded-xl p-3">
                    <div className="text-xs font-bold text-gray-200 mb-2">{ch.title}</div>
                    <ResponsiveContainer width="100%" height={200}>
                      <LineChart data={buildChartData(ch.field)}>
                        <XAxis dataKey="num_robots" tick={{ fontSize: 10, fill: '#9ca3af' }} stroke="#374151" />
                        <YAxis tick={{ fontSize: 10, fill: '#9ca3af' }} width={36} stroke="#374151" />
                        <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', fontSize: 11 }} />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        {scalingResult.planners.map((pl) => (
                          <Line
                            key={pl}
                            type="monotone"
                            dataKey={pl}
                            stroke={colors[pl] || '#a78bfa'}
                            strokeWidth={2}
                            dot={{ r: 3 }}
                          />
                        ))}
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                ))}
              </div>

              <div className="overflow-x-auto rounded-xl border border-gray-800">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-surface-2 text-gray-400 text-left border-b border-gray-800">
                      <th className="py-2 px-3">Planner</th>
                      <th className="py-2 px-3">Robots</th>
                      <th className="py-2 px-3">Runs</th>
                      <th className="py-2 px-3">Success Rate</th>
                      <th className="py-2 px-3">Timeouts</th>
                      <th className="py-2 px-3">Avg Throughput</th>
                      <th className="py-2 px-3">Avg Plan Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-800 font-mono">
                    {scalingResult.rows.map((r) => (
                      <tr key={`${r.planner}-${r.num_robots}`} className="hover:bg-surface-2/40">
                        <td className="py-2 px-3 font-sans font-bold text-white">{r.planner}</td>
                        <td className="py-2 px-3 text-sky-300">{r.num_robots}</td>
                        <td className="py-2 px-3 text-gray-300">{r.runs}</td>
                        <td className="py-2 px-3 text-emerald-300">{r.success_rate_pct}%</td>
                        <td className="py-2 px-3 text-rose-300">{r.timeouts}</td>
                        <td className="py-2 px-3 text-white font-bold">{r.avg_throughput}</td>
                        <td className="py-2 px-3 text-amber-300">{r.avg_planning_time_ms} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })()}
      </div>

      {/* =================================================================== */}
      {/* SECTION 6: Autonomous Festival Sale Warehouse Comparison            */}
      {/* =================================================================== */}
      <div className="bg-surface border border-surface-2 rounded-xl p-5 sm:p-6 mt-8">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-bold text-white">
              6. Autonomous Festival Sale Warehouse Comparison
            </h2>
            <p className="text-xs text-gray-400 mt-0.5">
              Compares A*, Dijkstra, AI-Assisted A*, and AI-Assisted Dijkstra on identical 30-order Festival Sale conditions (with/without fallen package).
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-surface-2/60 border border-gray-700/60 rounded-xl p-4 mb-5 items-end">
          <div>
            <label className="text-[11px] text-gray-400 block mb-1">Scenario Seed</label>
            <input
              type="number"
              value={festSeed}
              onChange={(e) => setFestSeed(Number(e.target.value))}
              className={inputCls}
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-gray-200 cursor-pointer pb-2">
            <input
              type="checkbox"
              checked={festCompareFallen}
              onChange={(e) => setFestCompareFallen(e.target.checked)}
              className="accent-[#4F46E5]"
            />
            <span>Compare With &amp; Without Fallen Package</span>
          </label>
          {!festCompareFallen && (
            <label className="flex items-center gap-2 text-xs text-gray-200 cursor-pointer pb-2">
              <input
                type="checkbox"
                checked={festFallenEnabled}
                onChange={(e) => setFestFallenEnabled(e.target.checked)}
                className="accent-[#4F46E5]"
              />
              <span>Include Fallen Package</span>
            </label>
          )}
          <button
            type="button"
            onClick={handleRunFestivalCompare}
            disabled={festRunning}
            className="px-4 py-2 bg-[#4F46E5] hover:bg-indigo-700 text-white keep-white text-xs font-bold rounded-lg disabled:opacity-50"
          >
            {festRunning ? 'Running 30-Order Benchmark...' : 'Run Festival Sale Comparison'}
          </button>
        </div>

        {festError && (
          <div className="bg-rose-950/40 border border-rose-500/80 text-rose-300 text-xs rounded-lg p-3 mb-4">
            {festError}
          </div>
        )}

        {festResults && festResults.length > 0 && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-surface-2/60 border border-gray-800 rounded-xl p-3">
                <div className="text-xs font-bold text-gray-200 mb-2">Total Nodes Expanded</div>
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart
                    data={festResults.map((r) => ({
                      label: `${r.planner}${r.fallen_package_enabled ? ' (Obs)' : ' (Clean)'}`,
                      nodes: r.total_nodes_expanded,
                    }))}
                  >
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#9ca3af' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#9ca3af' }} />
                    <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', fontSize: 11 }} />
                    <Bar dataKey="nodes" name="Nodes Expanded" fill="#4F46E5" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="bg-surface-2/60 border border-gray-800 rounded-xl p-3">
                <div className="text-xs font-bold text-gray-200 mb-2">Completion Ticks &amp; Replans</div>
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart
                    data={festResults.map((r) => ({
                      label: `${r.planner}${r.fallen_package_enabled ? ' (Obs)' : ' (Clean)'}`,
                      ticks: r.total_ticks,
                      replans: r.replan_count,
                    }))}
                  >
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#9ca3af' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#9ca3af' }} />
                    <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', fontSize: 11 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="ticks" name="Total Ticks" fill="#0EA5E9" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="replans" name="Replans" fill="#059669" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-gray-800">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-surface-2 text-gray-400 text-left border-b border-gray-800">
                    <th className="py-2 px-3">Algorithm</th>
                    <th className="py-2 px-3">Fallen Pkg</th>
                    <th className="py-2 px-3">Orders</th>
                    <th className="py-2 px-3">Ticks</th>
                    <th className="py-2 px-3">Distance</th>
                    <th className="py-2 px-3">Wait Ticks</th>
                    <th className="py-2 px-3">Nodes Exp.</th>
                    <th className="py-2 px-3">Replans</th>
                    <th className="py-2 px-3">Cycles</th>
                    <th className="py-2 px-3">Collisions</th>
                    <th className="py-2 px-3">Energy (Wh)</th>
                    <th className="py-2 px-3">SLA Viol.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800 font-mono">
                  {festResults.map((r, i) => (
                    <tr key={`${r.planner}-${r.fallen_package_enabled}-${i}`} className="hover:bg-surface-2/40">
                      <td className="py-2 px-3 font-sans font-bold text-white">{r.planner}</td>
                      <td className="py-2 px-3">{r.fallen_package_enabled ? 'Yes' : 'No'}</td>
                      <td className="py-2 px-3 text-emerald-300">{r.tasks_completed}/30</td>
                      <td className="py-2 px-3">{r.total_ticks}</td>
                      <td className="py-2 px-3">{Math.round(r.total_distance)}</td>
                      <td className="py-2 px-3">{r.total_wait_ticks}</td>
                      <td className="py-2 px-3 text-indigo-300">{r.total_nodes_expanded}</td>
                      <td className="py-2 px-3">{r.replan_count}</td>
                      <td className="py-2 px-3">{r.deadlocks_resolved}/{r.deadlocks_detected}</td>
                      <td className="py-2 px-3 text-emerald-300">{r.collision_count}</td>
                      <td className="py-2 px-3">{r.total_energy_wh}</td>
                      <td className="py-2 px-3 text-amber-300">{r.deadline_violations}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
