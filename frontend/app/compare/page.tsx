/**
 * Purpose: Algorithm Research Lab for single-agent planners, MAPF solvers, and multi-seed swarm benchmarks.
 * Supports: A*, Dijkstra, BFS, Weighted A*, Conflict-Based Search (CBS), Prioritized STA*,
 * single-seed & multi-seed NAIVE vs SWARM comparisons, and checkbox-based saved run comparisons.
 */

'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { api } from '../../lib/api';
import { getActiveCellTheme, useThemeMode } from '../../lib/theme';
import type {
  PlannerCompareResult,
  PlannerResult,
  CompareModesResult,
  BatchCompareResult,
  MAPFCompareResult,
  GridData,
} from '../../lib/types';
import { BarChart, Bar, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import {
  Play,
  GitCompare,
  Shuffle,
  CheckCircle2,
  XCircle,
  MapPin,
  Flag,
  ChevronRight,
  Award,
} from 'lucide-react';
import clsx from 'clsx';

type PlannerKey = 'astar' | 'dijkstra' | 'bfs' | 'weighted_astar' | 'dstar_lite';

const PLANNER_META: Record<PlannerKey, { label: string; pathColor: string; exploredColor: string }> = {
  astar: { label: 'A* (Optimal Heuristic)', pathColor: '#38bdf8', exploredColor: 'rgba(56, 189, 248, 0.22)' },
  dijkstra: { label: 'Dijkstra (Uniform Baseline)', pathColor: '#fbbf24', exploredColor: 'rgba(251, 191, 36, 0.22)' },
  bfs: { label: 'BFS (Unweighted Baseline)', pathColor: '#a78bfa', exploredColor: 'rgba(167, 139, 250, 0.22)' },
  weighted_astar: { label: 'Weighted A* (Bounded Suboptimal)', pathColor: '#34d399', exploredColor: 'rgba(52, 211, 153, 0.22)' },
  dstar_lite: { label: 'D* Lite (Incremental Search)', pathColor: '#f472b6', exploredColor: 'rgba(244, 114, 182, 0.22)' },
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
    weight: 1.5,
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
        weighted_astar_weight: form.weight,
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

  const getPlannerResult = (key: PlannerKey): PlannerResult | undefined => {
    if (!planResult) return undefined;
    return planResult[key];
  };

  const inputCls = 'bg-surface-2 text-ink text-xs rounded px-2.5 py-1.5 border border-subtle w-full focus:outline-none focus:border-accent';

  const plannerTableRows: Array<{ key: PlannerKey; name: string; res: PlannerResult | undefined }> = planResult
    ? [
        { key: 'astar', name: 'A* (Optimal Heuristic)', res: planResult.astar },
        { key: 'dijkstra', name: 'Dijkstra (Uniform Cost)', res: planResult.dijkstra },
        { key: 'bfs', name: 'Breadth-First Search', res: planResult.bfs },
        { key: 'weighted_astar', name: `Weighted A* (w=${form.weight})`, res: planResult.weighted_astar },
        { key: 'dstar_lite', name: 'D* Lite (Incremental)', res: planResult.dstar_lite },
      ].filter((r) => Boolean(r.res)) as Array<{ key: PlannerKey; name: string; res: PlannerResult | undefined }>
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
        <option value="current_simulator">Current active map (Simulator)</option>
      </optgroup>
      {customMaps.length > 0 && (
        <optgroup label="Custom Maps Library">
          {customMaps.map((cm) => (
            <option key={cm.id} value={`custom_${cm.id}`}>
              {cm.name} ({cm.width}×{cm.height})
            </option>
          ))}
        </optgroup>
      )}
    </>
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
      <div className="mb-6 border-b border-subtle pb-4">
        <h1 className="text-2xl font-semibold text-ink tracking-tight mb-1">Algorithm research lab</h1>
        <p className="text-muted text-xs">
          Single-agent pathfinding (A*, Dijkstra, BFS, Weighted A*, D* Lite) · Multi-agent solvers (CBS vs Prioritized STA*) · Multi-seed SWARM benchmarks
        </p>
      </div>

      {/* =================================================================== */}
      {/* SECTION 1: 4-Planner Single-Agent Benchmark                         */}
      {/* =================================================================== */}
      <div className="bg-surface border border-subtle rounded p-5 sm:p-6 mb-6">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <h2 className="text-base font-semibold text-ink">1. Single-agent pathfinding lab</h2>
            <p className="text-xs text-muted mt-0.5">
              Visualize node expansion side-by-side and compare optimality, expanded nodes, and runtime across planners.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted">Map:</span>
            <select
              value={plannerPreset}
              onChange={(e) => setPlannerPreset(e.target.value)}
              className="bg-surface-2 text-ink text-xs rounded px-2.5 py-1.5 border border-subtle"
            >
              {mapSelectOptions}
            </select>
          </div>
        </div>

        {planError && (
          <div className="bg-danger/10 border border-danger/40 text-danger text-xs rounded p-3 mb-4">
            {planError}
          </div>
        )}

        <div className="bg-surface-2/60 border border-subtle rounded p-4 mb-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 mb-3">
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
            <div>
              <label className="text-[11px] text-gray-400 block mb-1">Weighted A* w</label>
              <input
                type="number"
                step={0.25}
                min={1}
                max={5}
                className={inputCls}
                value={form.weight}
                onChange={(e) => setForm((p) => ({ ...p, weight: Number(e.target.value) }))}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">Click grid:</span>
              <button
                type="button"
                onClick={() => setClickTarget('start')}
                className={clsx('flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium border', clickTarget === 'start' ? 'bg-success/15 border-success text-success' : 'bg-surface-2 border-subtle text-muted')}
              >
                <MapPin className="w-3 h-3" />
                Start ({form.sr}, {form.sc})
              </button>
              <button
                type="button"
                onClick={() => setClickTarget('goal')}
                className={clsx('flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium border', clickTarget === 'goal' ? 'bg-danger/15 border-danger text-danger' : 'bg-surface-2 border-subtle text-muted')}
              >
                <Flag className="w-3 h-3" />
                Goal ({form.gr}, {form.gc})
              </button>
              <select
                value={leftPlanner}
                onChange={(e) => setLeftPlanner(e.target.value as PlannerKey)}
                className="bg-surface-2 text-ink text-xs rounded px-2 py-1 border border-subtle"
              >
                <option value="astar">Left: A*</option>
                <option value="weighted_astar">Left: Weighted A*</option>
                <option value="dstar_lite">Left: D* Lite</option>
                <option value="bfs">Left: BFS</option>
                <option value="dijkstra">Left: Dijkstra</option>
              </select>
              <select
                value={rightPlanner}
                onChange={(e) => setRightPlanner(e.target.value as PlannerKey)}
                className="bg-surface-2 text-ink text-xs rounded px-2 py-1 border border-subtle"
              >
                <option value="dijkstra">Right: Dijkstra</option>
                <option value="dstar_lite">Right: D* Lite</option>
                <option value="bfs">Right: BFS</option>
                <option value="weighted_astar">Right: Weighted A*</option>
                <option value="astar">Right: A*</option>
              </select>
            </div>

            <button
              onClick={handleComparePlanners}
              disabled={comparingPlan}
              className="flex items-center gap-1.5 px-4 py-2 bg-accent text-white text-xs font-medium rounded hover:bg-blue-500 disabled:opacity-50 transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              {comparingPlan ? 'Computing paths...' : 'Run planner benchmark'}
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
          <div className="overflow-x-auto rounded border border-subtle bg-surface-2/40">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-surface-2 text-muted text-left border-b border-subtle">
                  <th className="py-2.5 px-4">Algorithm</th>
                  <th className="py-2.5 px-4">Path cost</th>
                  <th className="py-2.5 px-4">Path steps</th>
                  <th className="py-2.5 px-4">Expanded nodes</th>
                  <th className="py-2.5 px-4">Memory (KB)</th>
                  <th className="py-2.5 px-4">Runtime (ms)</th>
                  <th className="py-2.5 px-4">Nodes vs Dijkstra</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle font-mono">
                {plannerTableRows.map(({ key, name, res }) => {
                  const dNodes = planResult?.dijkstra.expanded_nodes || 0;
                  const diffPct =
                    res && dNodes > 0
                      ? Math.round(((dNodes - res.expanded_nodes) / dNodes) * 100)
                      : 0;
                  return (
                    <tr key={key} className="hover:bg-surface-2/40">
                      <td className="py-2 px-4 font-sans font-medium text-ink">{name}</td>
                      <td className="py-2 px-4 text-accent">
                        {res && res.cost >= 0 ? res.cost.toFixed(2) : '—'}
                      </td>
                      <td className="py-2 px-4 text-ink">{res?.path_length ?? 0}</td>
                      <td className="py-2 px-4 text-warning font-semibold">{res?.expanded_nodes ?? 0}</td>
                      <td className="py-2 px-4 text-muted">{res?.memory_kb ?? 0} KB</td>
                      <td className="py-2 px-4 text-muted">{res?.runtime_ms.toFixed(3)} ms</td>
                      <td className="py-2 px-4">
                        {key === 'dijkstra' ? (
                          <span className="text-muted">Baseline</span>
                        ) : (
                          <span className={diffPct >= 0 ? 'text-success font-semibold' : 'text-danger'}>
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
      <div className="bg-surface border border-subtle rounded p-5 sm:p-6 mb-6">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-ink">2. Multi-agent solver lab (CBS vs Prioritized STA*)</h2>
          <p className="text-xs text-muted mt-0.5">
            Compare optimal two-level Conflict-Based Search (CBS) against fast Prioritized Space-Time A* on sampled multi-agent routes.
          </p>
        </div>

        {mapfError && (
          <div className="bg-danger/10 border border-danger/40 text-danger text-xs rounded p-3 mb-4">
            {mapfError}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-surface-2/60 border border-subtle rounded p-4 mb-5 items-end">
          <div>
            <label className="text-[11px] text-muted block mb-1">Map layout</label>
            <select value={mapfPreset} onChange={(e) => setMapfPreset(e.target.value)} className={inputCls}>
              {mapSelectOptions}
            </select>
          </div>
          <div>
            <label className="text-[11px] text-muted block mb-1">Agents (2–15)</label>
            <input type="number" min={2} max={15} value={mapfAgents} onChange={(e) => setMapfAgents(Number(e.target.value))} className={inputCls} />
          </div>
          <div>
            <label className="text-[11px] text-muted block mb-1">Connectivity</label>
            <select value={mapfConnectivity} onChange={(e) => setMapfConnectivity(Number(e.target.value))} className={inputCls}>
              <option value={4}>4-connected</option>
              <option value={8}>8-connected</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] text-muted block mb-1">Seed</label>
            <input type="number" value={mapfSeed} onChange={(e) => setMapfSeed(Number(e.target.value))} className={inputCls} />
          </div>
          <button
            type="button"
            onClick={handleRunMapfCompare}
            disabled={comparingMapf}
            className="flex items-center justify-center gap-1.5 px-4 py-2 bg-accent hover:bg-blue-500 text-white text-xs font-medium rounded disabled:opacity-50"
          >
            <GitCompare className="w-3.5 h-3.5" />
            {comparingMapf ? 'Solving MAPF...' : 'Compare CBS vs STA*'}
          </button>
        </div>

        {mapfResult && (
          <div className="overflow-x-auto rounded border border-subtle">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-surface-2 text-muted text-left border-b border-subtle">
                  <th className="py-2.5 px-4">Solver</th>
                  <th className="py-2.5 px-4">Solved</th>
                  <th className="py-2.5 px-4">Sum of costs</th>
                  <th className="py-2.5 px-4">Makespan (ticks)</th>
                  <th className="py-2.5 px-4">Conflicts resolved</th>
                  <th className="py-2.5 px-4">Low-level nodes</th>
                  <th className="py-2.5 px-4">Runtime (ms)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle font-mono">
                {[
                  { label: 'Conflict-Based Search (CBS)', m: mapfResult.cbs, color: 'text-ink' },
                  { label: 'Prioritized Space-Time A*', m: mapfResult.prioritized_sta, color: 'text-accent' },
                  ...(mapfResult.cooperative_astar ? [{ label: 'Cooperative A* (CA*)', m: mapfResult.cooperative_astar, color: 'text-success' }] : []),
                  ...(mapfResult.whca_star ? [{ label: 'Windowed Hierarchical CA* (WHCA*)', m: mapfResult.whca_star, color: 'text-warning' }] : []),
                ].map(({ label, m, color }) => (
                  <tr key={label} className="hover:bg-surface-2/40">
                    <td className={`py-2 px-4 font-sans font-medium ${color}`}>{label}</td>
                    <td className="py-2 px-4">
                      {m.success ? (
                        <span className="inline-flex items-center gap-1 text-success">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Yes
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-danger">
                          <XCircle className="w-3.5 h-3.5" />
                          Timeout
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-4 text-ink font-semibold">{m.success ? m.sum_of_costs : '—'}</td>
                    <td className="py-2 px-4 text-muted">{m.success ? m.makespan : '—'}</td>
                    <td className="py-2 px-4 text-warning">{m.conflicts_resolved}</td>
                    <td className="py-2 px-4 text-muted">{m.expanded_nodes}</td>
                    <td className="py-2 px-4 text-success">{m.runtime_ms.toFixed(2)} ms</td>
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
      <div className="bg-surface border border-subtle rounded p-5 sm:p-6 mb-6">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-ink">3. NAIVE vs SWARM coordination benchmark</h2>
          <p className="text-xs text-muted mt-0.5">
            Run single-seed comparisons (auto-saved to History) or multi-seed batch experiments across 2–10 deterministic seeds.
          </p>
        </div>

        {modeError && (
          <div className="bg-danger/10 border border-danger/40 text-danger text-xs rounded p-3 mb-4">
            {modeError}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-surface-2/60 border border-subtle rounded p-4 mb-5">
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
                className="px-2 py-1 bg-surface-2 hover:bg-surface text-xs rounded border border-subtle text-muted hover:text-ink"
                title="Randomize seed"
              >
                <Shuffle className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div>
            <label className="text-[11px] text-muted block mb-1">Max ticks</label>
            <input type="number" min={20} max={500} step={50} value={modeMaxTicks} onChange={(e) => setModeMaxTicks(Number(e.target.value))} className={inputCls} />
          </div>

          <div>
            <label className="text-[11px] text-muted block mb-1">Seeds (batch)</label>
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
              className="flex items-center gap-1.5 px-5 py-2 bg-accent hover:bg-blue-500 text-white text-xs font-medium rounded disabled:opacity-50 transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              {comparingModes
                ? 'Running headless benchmark...'
                : batchSeeds > 1
                ? `Run ${batchSeeds}-seed batch benchmark`
                : 'Run NAIVE vs SWARM'}
            </button>
          </div>
        </div>

        {/* Single-Seed Output */}
        {modesResult && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted bg-surface-2 px-3 py-2 rounded border border-subtle">
              <span><b>Seed:</b> <code className="text-warning">{modesResult.seed}</code></span>
              <span><b>Map:</b> {modesResult.map_preset} · <b>Robots:</b> {modesResult.num_robots} · <b>Ticks:</b> {modesResult.max_ticks}</span>
              <div className="flex gap-3">
                <a href="/history" className="text-accent hover:underline">Saved run #{modesResult.naive.run_id} (NAIVE)</a>
                <a href="/history" className="text-accent hover:underline">Saved run #{modesResult.swarm.run_id} (SWARM)</a>
              </div>
            </div>

            <div className="overflow-x-auto rounded border border-subtle">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-surface-2 text-muted text-left border-b border-subtle">
                    <th className="py-2.5 px-4">Performance metric</th>
                    <th className="py-2.5 px-4 text-danger font-semibold">NAIVE mode</th>
                    <th className="py-2.5 px-4 text-success font-semibold">SWARM mode</th>
                    <th className="py-2.5 px-4 text-muted">Advantage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-subtle text-ink">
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
                        <td className={clsx('py-2 px-4 font-mono font-semibold', naiveWon ? 'text-success' : 'text-ink')}>{row.naive}</td>
                        <td className={clsx('py-2 px-4 font-mono font-semibold', swarmWon ? 'text-success' : 'text-ink')}>
                          <span className="inline-flex items-center gap-1.5">
                            {row.swarm}
                            {swarmWon && <Award className="w-3.5 h-3.5 text-success" />}
                          </span>
                        </td>
                        <td className="py-2 px-4 text-xs font-medium">
                          {swarmWon ? <span className="text-success">SWARM superior</span> : naiveWon ? <span className="text-danger">NAIVE higher</span> : <span className="text-muted">Parity</span>}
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
            <div className="text-xs text-muted bg-surface-2 px-3 py-2 rounded border border-subtle flex flex-wrap justify-between gap-2">
              <span><b>Batch seeds ({batchResult.seeds.length}):</b> <code className="text-warning">{batchResult.seeds.join(', ')}</code></span>
              <span><b>Map:</b> {batchResult.map_preset} · <b>Robots:</b> {batchResult.num_robots}</span>
            </div>

            <div className="overflow-x-auto rounded border border-subtle">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-surface-2 text-muted text-left border-b border-subtle">
                    <th className="py-2.5 px-4">Averaged metric ({batchResult.seeds.length} seeds)</th>
                    <th className="py-2.5 px-4 text-danger">NAIVE (mean)</th>
                    <th className="py-2.5 px-4 text-success">SWARM (mean)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-subtle font-mono">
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
                      <td className="py-2 px-4 font-sans text-ink">{lbl}</td>
                      <td className="py-2 px-4 text-danger font-semibold">{nv}</td>
                      <td className="py-2 px-4 text-success font-semibold">{sv}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {(modesResult || batchResult) && chartData.length > 0 && (
          <div className="mt-6 bg-surface-2/40 border border-subtle rounded p-4">
            <h3 className="text-xs font-semibold text-ink mb-4">Core metrics comparison (NAIVE vs SWARM)</h3>
            <ResponsiveContainer width="100%" height={250}>
              <BarChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
                <XAxis dataKey="metric" tick={{ fill: '#9ca3af', fontSize: 11 }} />
                <YAxis tick={{ fill: '#9ca3af', fontSize: 11 }} />
                <Tooltip contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border-subtle)', color: 'var(--text-main)', borderRadius: 6, fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="NAIVE" fill="#ef4444" name="NAIVE" radius={[3, 3, 0, 0]} />
                <Bar dataKey="SWARM" fill="#22c55e" name="SWARM" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {/* Section 4: Checkbox Selection of Saved Runs (fixed chevron) */}
        <details className="mt-8 border border-subtle rounded p-4 group">
          <summary className="cursor-pointer text-muted text-xs font-medium select-none hover:text-ink flex items-center justify-between list-none">
            <span className="flex items-center gap-2">
              <ChevronRight className="w-3.5 h-3.5 transition-transform group-open:rotate-90" />
              <span>Compare saved runs ({selectedRunIds.length} selected)</span>
            </span>
            <span className="text-[11px] font-mono text-muted">{availableRuns.length} runs saved</span>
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
    </div>
  );
}
