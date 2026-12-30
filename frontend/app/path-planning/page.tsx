'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Play,
  Eye,
  GitCompare,
  Eraser,
  GitBranch,
  Activity,
} from 'lucide-react';
import { useSimContext } from '../../lib/SimContext';
import { api } from '../../lib/api';
import WarehouseCanvas from '../../components/WarehouseCanvas';
import type { SinglePlanResult } from '../../lib/types';

const ALGO_DOCS: Record<string, { title: string; summary: string }> = {
  astar: {
    title: 'A* Path Planning',
    summary:
      'Computes shortest routes using f(n) = g(n) + h(n), combining actual path cost g(n) with Manhattan-distance heuristic h(n) on the warehouse grid.',
  },
  dijkstra: {
    title: 'Dijkstra Shortest Path',
    summary:
      'Computes guaranteed optimal shortest paths via uniform accumulated path cost g(n) and priority-queue node expansion (h(n) = 0).',
  },
  space_time_astar: {
    title: 'Space-Time A* Planning',
    summary:
      'Searches 3D state space (row, col, t) while avoiding vertex and edge swaps reserved by higher-priority robots.',
  },
  cbs: {
    title: 'Conflict-Based Search (CBS)',
    summary:
      'Solves multi-agent conflicts via a two-level constraint tree with Space-Time A* low-level path search.',
  },
  bfs: {
    title: 'Breadth-First Search (BFS)',
    summary:
      'Explores vertices layer-by-layer using FIFO queueing for optimal hop counts on uniform grids.',
  },
  weighted_astar: {
    title: 'Weighted A* Search',
    summary:
      'Applies f(n) = g(n) + w·h(n) to trade bounded optimality for substantially fewer expanded search nodes.',
  },
  dstar_lite: {
    title: 'D* Lite Dynamic Planning',
    summary:
      'Reuses search distances incrementally when dynamic obstacles appear mid-route.',
  },
};

export default function PathPlanningPage() {
  const {
    state,
    refresh,
    selectedRobotId,
    setSelectedRobotId,
    plannerOptions,
  } = useSimContext();

  const robots = state?.robots ?? [];
  const activeAlgo = state?.config?.planner ?? 'astar';
  const [inspectResult, setInspectResult] = useState<SinglePlanResult | null>(null);
  const [calculating, setCalculating] = useState(false);

  const selectedRobot = robots.find((r) => r.id === selectedRobotId) || robots[0] || null;
  const doc = ALGO_DOCS[activeAlgo] || ALGO_DOCS.astar;

  const handleSelectAlgorithm = async (algoId: string) => {
    await api.configure({ planner: algoId });
    await refresh();
    setInspectResult(null);
  };

  const handleCalculatePath = async () => {
    if (!selectedRobot || !state?.grid) return;
    setCalculating(true);
    try {
      const goal = selectedRobot.goal || [state.grid.height - 2, state.grid.width - 2];
      const res = await api.calculatePath({
        start_row: selectedRobot.row,
        start_col: selectedRobot.col,
        goal_row: goal[0],
        goal_col: goal[1],
        planner: activeAlgo,
        heuristic: state.config?.heuristic ?? 'manhattan',
        connectivity: state.config?.connectivity ?? 4,
        map_preset: 'current_simulator',
      });
      setInspectResult(res);
    } finally {
      setCalculating(false);
    }
  };

  const pathHistoryEvents = useMemo(
    () => (state?.events || []).filter((e) => e.type === 'replan' || e.type === 'task_assigned').slice(-8).reverse(),
    [state?.events]
  );

  // Merge inspected path/visited visualization overlay onto a cloned snapshot for center canvas
  const displayState = useMemo(() => {
    if (!state || !inspectResult || !selectedRobot) return state;
    return {
      ...state,
      robots: state.robots.map((r) =>
        r.id === selectedRobot.id ? { ...r, path: inspectResult.path } : r
      ),
    };
  }, [state, inspectResult, selectedRobot]);

  return (
    <div className="space-y-5">
      {/* Header + Algorithm Selector Bar */}
      <div className="ws-card p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="text-[20px] font-semibold text-slate-900">{doc.title}</h2>
            <p className="text-[13px] text-slate-500 mt-1">{doc.summary}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={activeAlgo}
              onChange={(e) => handleSelectAlgorithm(e.target.value)}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800"
            >
              {plannerOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  Planner: {opt.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleCalculatePath}
              disabled={calculating || !selectedRobot}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#4F46E5] hover:bg-indigo-700 text-white keep-white text-xs font-semibold disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{calculating ? 'Computing...' : 'Calculate Path'}</span>
            </button>

            <Link
              href="/compare"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              <GitCompare className="w-3.5 h-3.5 text-[#4F46E5]" />
              <span>Compare Algorithms</span>
            </Link>

            {inspectResult && (
              <button
                type="button"
                onClick={() => setInspectResult(null)}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Three-panel layout matching Screenshot 6 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT PANEL: Robot Selector */}
        <div className="lg:col-span-3 ws-card p-4 space-y-2">
          <div className="text-xs font-semibold text-slate-700 px-1 pb-2 border-b border-slate-100">
            Select Robot
          </div>
          <div className="space-y-1 max-h-[420px] overflow-y-auto">
            {robots.map((r) => {
              const isSelected = selectedRobot?.id === r.id;
              const pathLen = r.path?.length ?? 0;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setSelectedRobotId(r.id);
                    setInspectResult(null);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs transition-colors ${
                    isSelected
                      ? 'bg-[#EEF2FF] text-[#4F46E5] font-semibold'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span>R{String(r.id).padStart(3, '0')}</span>
                  <span className={pathLen > 0 ? 'font-mono text-[#4F46E5]' : 'text-slate-400'}>
                    {pathLen > 0 ? `${pathLen} steps` : 'no path'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* CENTER PANEL: Warehouse Grid */}
        <div className="lg:col-span-6 ws-card p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 border-b border-slate-100 pb-2.5">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#F1F5F9] border border-slate-300" /> Empty
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#1E293B]" /> Wall
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#CBD5E1]" /> Storage
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#34D399]" /> Pickup
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#38BDF8]" /> Delivery
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#A5B4FC]" /> Path
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#8B5CF6]" /> Robot
            </span>
          </div>

          <div className="relative h-[420px] rounded-xl overflow-hidden bg-slate-50">
            <WarehouseCanvas
              state={displayState}
              onCellClick={() => {}}
              clickMode="none"
              selectedRobotId={selectedRobot?.id ?? null}
              onSelectRobot={(id) => setSelectedRobotId(id)}
              showTrail
            />
          </div>

          {inspectResult && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200">
              <span>
                <Eye className="w-3.5 h-3.5 inline mr-1 text-[#4F46E5]" />
                Search inspected {inspectResult.explored_cells?.length ?? inspectResult.expanded_nodes} visited cells in{' '}
                <strong className="font-mono">{inspectResult.runtime_ms} ms</strong>
              </span>
              <span className="font-mono text-[#4F46E5] font-semibold">
                {inspectResult.start[0]},{inspectResult.start[1]} -&gt; {inspectResult.goal[0]},{inspectResult.goal[1]}
              </span>
            </div>
          )}
        </div>

        {/* RIGHT PANEL: Computed Metrics */}
        <div className="lg:col-span-3 ws-card p-5 space-y-3">
          {!selectedRobot ? (
            <div className="text-xs text-slate-400 py-8 text-center">
              Select a robot to view its computed path.
            </div>
          ) : (
            <>
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Computed Route Telemetry
              </div>
              <div className="space-y-2.5 text-xs pt-1">
                <div className="flex justify-between">
                  <span className="text-slate-500">Algorithm</span>
                  <span className="font-semibold text-[#4F46E5]">
                    {doc.title.split(' ')[0]}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Path Length</span>
                  <span className="font-mono font-semibold">
                    {inspectResult?.path_length ?? selectedRobot.path?.length ?? 0} steps
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Path Cost</span>
                  <span className="font-mono font-semibold">
                    {inspectResult ? inspectResult.cost : selectedRobot.path?.length ?? 0}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Nodes Expanded</span>
                  <span className="font-mono font-semibold">
                    {inspectResult?.expanded_nodes ?? state?.debug_overlay?.expanded_nodes ?? 0}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Execution Time</span>
                  <span className="font-mono font-semibold">
                    {inspectResult?.runtime_ms ?? state?.metrics?.avg_planning_time_ms?.toFixed(2) ?? '0.00'} ms
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Re-planning Count</span>
                  <span className="font-mono font-semibold">{selectedRobot.replan_count ?? 0}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Path Status</span>
                  <span className="font-semibold capitalize text-slate-800">
                    {selectedRobot.flagged_blocked
                      ? 'Blocked'
                      : (inspectResult?.path_length ?? selectedRobot.path?.length ?? 0) > 0
                      ? 'Valid'
                      : 'Idle'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Remaining Distance</span>
                  <span className="font-mono font-semibold">
                    {selectedRobot.path?.length ?? 0} cells
                  </span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Bottom Cards matching Screenshot 6 */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="ws-card p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
            <GitBranch className="w-4 h-4 text-[#4F46E5]" />
            <span>Current Paths</span>
          </div>
          {robots.filter((r) => (r.path?.length ?? 0) > 0).length === 0 ? (
            <p className="text-xs text-slate-400">
              No active paths. Start simulation or click Calculate Path to inspect routes.
            </p>
          ) : (
            <div className="space-y-2 text-xs">
              {robots
                .filter((r) => (r.path?.length ?? 0) > 0)
                .map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50"
                  >
                    <span className="font-semibold">R{String(r.id).padStart(3, '0')}</span>
                    <span className="font-mono text-slate-500">
                      ({r.row},{r.col}) -&gt; {r.goal ? `(${r.goal[0]},${r.goal[1]})` : '—'}
                    </span>
                    <span className="font-mono text-[#4F46E5] font-medium">
                      {r.path.length} cells
                    </span>
                  </div>
                ))}
            </div>
          )}
        </div>

        <div className="ws-card p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
            <Activity className="w-4 h-4 text-[#F59E0B]" />
            <span>Path History &amp; Re-planning Events</span>
          </div>
          {pathHistoryEvents.length === 0 ? (
            <p className="text-xs text-slate-400">No paths computed yet.</p>
          ) : (
            <div className="space-y-2 text-xs">
              {pathHistoryEvents.map((ev, i) => (
                <div
                  key={`${ev.tick}-${i}`}
                  className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50"
                >
                  <span className="font-medium text-slate-700 capitalize">
                    {ev.type.replace(/_/g, ' ')}
                  </span>
                  <span className="font-mono text-slate-500">
                    {ev.robot_id ? `R${String(ev.robot_id).padStart(3, '0')} · ` : ''}T+{ev.tick}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
