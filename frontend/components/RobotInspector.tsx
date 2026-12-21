'use client';

import React from 'react';
import type { RobotData, TaskData } from '../lib/types';

interface Props {
  robots: RobotData[];
  selectedRobotId: number | null;
  onSelectRobot: (id: number) => void;
  plannerName?: string;
  onDisableRobot?: (robotId: number, disabled: boolean) => void | Promise<void>;
  tasks?: TaskData[];
}

const STATE_BADGE: Record<string, string> = {
  idle: 'bg-gray-800 text-gray-300 border-gray-700',
  assigned: 'bg-sky-950 text-sky-300 border-sky-700',
  moving_to_pickup: 'bg-blue-950 text-blue-300 border-blue-700',
  carrying: 'bg-emerald-950 text-emerald-300 border-emerald-600',
  moving_to_dropoff: 'bg-emerald-950 text-emerald-300 border-emerald-600',
  waiting: 'bg-amber-950 text-amber-300 border-amber-600',
  replanning: 'bg-purple-950 text-purple-300 border-purple-600',
  blocked: 'bg-rose-950 text-rose-300 border-rose-600',
  charging: 'bg-indigo-950 text-indigo-300 border-indigo-500',
  done: 'bg-teal-950 text-teal-300 border-teal-700',
};

const PLANNER_LABEL: Record<string, string> = {
  astar: 'A* Heuristic',
  dijkstra: 'Dijkstra',
  space_time_astar: 'Space-Time A*',
  spacetime_astar: 'Space-Time A*',
};

/**
 * Individual Robot Telemetry Inspector Panel.
 * Displays real-time position, destination, battery %, energy consumed,
 * utilization %, assigned order, ETA, waiting ticks, and replanning count.
 */
export default function RobotInspector({
  robots,
  selectedRobotId,
  onSelectRobot,
  plannerName = 'astar',
  onDisableRobot,
  tasks = [],
}: Props) {
  const active = robots.find((r) => r.id === selectedRobotId) || robots[0] || null;

  if (!active) {
    return (
      <div className="text-xs text-gray-500 text-center py-6">
        No robots active on the floor.
      </div>
    );
  }

  const assignedTask = tasks.find((t) => t.task_id === active.task_id) || null;

  const etaTicks = active.path?.length ?? 0;
  const bat = active.battery_pct ?? 100;
  const batColor =
    bat > 50 ? 'bg-emerald-500' : bat > 20 ? 'bg-amber-500' : 'bg-rose-500';
  const prio = active.priority ?? 2;
  const prioText =
    prio === 4 ? 'Critical (P4)' : prio === 3 ? 'High (P3)' : prio === 1 ? 'Low (P1)' : 'Normal (P2)';

  const rows: Array<{ label: string; value: string; accent?: string }> = [
    { label: 'Robot ID / Name', value: `R${String(active.id).padStart(2, '0')} · ${active.name || `AGV-${String(active.id).padStart(2, '0')}`}`, accent: 'text-white font-bold' },
    { label: 'Current Position', value: `X: ${active.col}, Y: ${active.row}` },
    {
      label: 'Destination',
      value: active.goal ? `(${active.goal[0]}, ${active.goal[1]})` : active.charging_target ? `Charger (${active.charging_target[0]}, ${active.charging_target[1]})` : '—',
      accent: active.goal ? 'text-sky-400' : 'text-gray-500',
    },
    {
      label: 'Assigned Order',
      value: active.task_id !== null ? `ORD-${String(active.task_id).padStart(3, '0')}${assignedTask?.priority_level ? ` (${assignedTask.priority_level})` : ''}` : active.goal ? 'Manual Route' : 'None',
    },
    { label: 'Last Replan Time', value: `${(active.last_replan_ms ?? 0).toFixed(2)} ms`, accent: (active.last_replan_ms ?? 0) > 0 ? 'text-sky-300' : undefined },
    { label: 'Planned Path Hops', value: active.path?.length ? `${active.path.length} cells` : '0 cells' },
    { label: 'Payload', value: active.carrying ? `📦 ${active.payload_weight_kg ?? 2} kg` : 'Empty' },
    { label: 'Distance Travelled', value: `${Math.round(active.metrics?.total_distance ?? 0)} cells` },
    {
      label: 'Waiting Time',
      value: `${active.metrics?.total_wait ?? 0} ticks (${active.waiting_ticks}t now)`,
      accent: active.waiting_ticks > 0 ? 'text-amber-400' : undefined,
    },
    { label: 'Energy Consumed', value: `${(active.energy_consumed_wh ?? 0).toFixed(2)} Wh` },
    { label: 'Robot Utilization', value: `${active.metrics?.utilization_pct ?? 0}%` },
    { label: 'Algorithm', value: PLANNER_LABEL[plannerName] ?? plannerName },
    {
      label: 'Estimated Arrival',
      value: etaTicks > 0 ? `${etaTicks} ticks` : 'Arrived / Idle',
      accent: etaTicks > 0 ? 'text-emerald-400' : 'text-gray-500',
    },
    { label: 'Replanning Count', value: `${active.replan_count ?? 0}` },
    { label: 'Completed Tasks', value: `${active.metrics?.tasks_done ?? 0}` },
    { label: 'Priority', value: prioText },
  ];

  const dec = active.decision;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
          Robot Inspector
        </span>
        <span className="text-[10px] text-gray-500">Click robot on grid</span>
      </div>

      {/* Quick Robot Chips */}
      <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto">
        {robots.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => onSelectRobot(r.id)}
            className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold border transition-colors flex items-center gap-1 ${
              r.id === active.id
                ? 'bg-sky-600/90 text-white border-sky-400'
                : 'bg-surface-2 text-gray-300 border-gray-700 hover:border-gray-500'
            }`}
          >
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: r.color }} />
            R{r.id}
          </button>
        ))}
      </div>

      {/* Selected Header + Battery Bar */}
      <div className="p-2.5 rounded-lg bg-surface-2/80 border border-gray-700/70 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span
              className="w-3.5 h-3.5 rounded-full border border-white/60 shrink-0"
              style={{ backgroundColor: active.color }}
            />
            <span className="text-sm font-extrabold text-white">
              {active.name || `AGV-${String(active.id).padStart(2, '0')}`}
            </span>
          </div>
          <span
            className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border font-bold ${
              STATE_BADGE[active.state] ?? 'bg-gray-800 text-gray-300 border-gray-700'
            }`}
          >
            {active.state.replace(/_/g, ' ')}
          </span>
        </div>

        <div>
          <div className="flex items-center justify-between text-[10px] mb-1">
            <span className="text-gray-400">Battery ({active.battery_capacity_wh ?? 100} Wh)</span>
            <span className="font-mono font-bold text-white">
              {active.state === 'charging' ? '⚡ ' : ''}
              {bat.toFixed(1)}%
            </span>
          </div>
          <div className="w-full h-1.5 bg-gray-800 rounded-full overflow-hidden">
            <div className={`h-full ${batColor} transition-all`} style={{ width: `${Math.min(100, Math.max(0, bat))}%` }} />
          </div>
        </div>

        {onDisableRobot && (
          <div className="pt-1 flex items-center justify-between gap-2">
            {active.flagged_blocked && (
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-rose-950/70 border border-rose-500/40 text-rose-300">
                FLAGGED: BLOCKED
              </span>
            )}
            <button
              type="button"
              onClick={() => onDisableRobot(active.id, !active.failed)}
              className={`ml-auto px-2.5 py-1 rounded text-[11px] font-semibold border transition-colors ${
                active.failed
                  ? 'bg-emerald-900/50 hover:bg-emerald-800/70 text-emerald-200 border-emerald-500/40'
                  : 'bg-rose-950/70 hover:bg-rose-900/80 text-rose-200 border-rose-500/40'
              }`}
            >
              {active.failed ? 'Re-enable robot' : 'Disable robot'}
            </button>
          </div>
        )}
      </div>

      {/* Engine-Generated "Why did it wait?" & Decision Panel */}
      {(dec || active.blocked_reason) && (
        <div className="p-2.5 rounded-lg bg-surface-2/60 border border-surface-2 space-y-1.5 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-accent">
              Why did it wait? / Decision
            </span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface border border-surface-2 text-gray-300 uppercase">
              {(dec?.type || 'blocked').replace(/_/g, ' ')}
            </span>
          </div>
          <div className="font-semibold text-white leading-snug">
            {active.blocked_reason || dec?.summary}
          </div>
          {dec?.reason && <div className="text-[10px] text-gray-400 leading-snug">{dec.reason}</div>}
          {(dec?.conflicting_robot_id !== null && dec?.conflicting_robot_id !== undefined) ||
          (dec?.reserved_cells && dec.reserved_cells.length > 0) ||
          (dec?.expected_wait_ticks ?? 0) > 0 ? (
            <div className="pt-1 border-t border-surface-2 flex flex-wrap gap-1.5 text-[10px] font-mono">
              {dec?.conflicting_robot_id !== null && dec?.conflicting_robot_id !== undefined && (
                <span className="px-1.5 py-0.5 rounded bg-rose-950/60 border border-rose-500/40 text-rose-300">
                  Blocker: R{String(dec.conflicting_robot_id).padStart(2, '0')}
                </span>
              )}
              {dec?.reserved_cells && dec.reserved_cells.length > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-sky-950/60 border border-sky-500/40 text-sky-300">
                  Reserved: {dec.reserved_cells.slice(0, 2).map(([r, c]) => `(${r},${c})`).join(' ')}
                </span>
              )}
              {(dec?.expected_wait_ticks ?? 0) > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-amber-950/60 border border-amber-500/40 text-amber-300">
                  Est Wait: {dec?.expected_wait_ticks}t
                </span>
              )}
              {dec?.alt_route_available !== undefined && (
                <span className="px-1.5 py-0.5 rounded bg-surface border border-surface-2 text-gray-300">
                  Detour: {dec.alt_route_available ? 'Yes' : 'No'}
                </span>
              )}
            </div>
          ) : null}
        </div>
      )}

      {/* Telemetry Table */}
      <div className="divide-y divide-gray-800/80 border border-gray-800 rounded-lg bg-surface-2/30 text-xs">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between px-2.5 py-1.5 gap-2">
            <span className="text-gray-400 text-[11px]">{row.label}</span>
            <span className={`font-mono text-[11px] text-right ${row.accent ?? 'text-gray-200'}`}>
              {row.value}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
