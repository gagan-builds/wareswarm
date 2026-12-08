'use client';

import React from 'react';
import { BatteryCharging } from 'lucide-react';
import type { RobotData } from '../lib/types';

interface Props {
  robots: RobotData[];
  selectedRobotId: number | null;
  onSelectRobot: (id: number) => void;
  plannerName?: string;
}

const STATE_BADGE: Record<string, string> = {
  idle: 'bg-surface-2 text-muted border-subtle',
  assigned: 'bg-accent/15 text-accent border-accent/30',
  moving_to_pickup: 'bg-accent/15 text-accent border-accent/30',
  carrying: 'bg-success/15 text-success border-success/30',
  moving_to_dropoff: 'bg-success/15 text-success border-success/30',
  waiting: 'bg-warning/15 text-warning border-warning/30',
  replanning: 'bg-accent/15 text-accent border-accent/30',
  blocked: 'bg-danger/15 text-danger border-danger/30',
  charging: 'bg-accent/15 text-accent border-accent/30',
  done: 'bg-success/15 text-success border-success/30',
};

const PLANNER_LABEL: Record<string, string> = {
  astar: 'A* Heuristic',
  dijkstra: 'Dijkstra',
  space_time_astar: 'Space-Time A*',
  spacetime_astar: 'Space-Time A*',
};

export default function RobotInspector({
  robots,
  selectedRobotId,
  onSelectRobot,
  plannerName = 'astar',
}: Props) {
  const active = robots.find((r) => r.id === selectedRobotId) || robots[0] || null;

  if (!active) {
    return (
      <div className="text-xs text-muted text-center py-6">
        No robots active on floor.
      </div>
    );
  }

  const etaTicks = active.path?.length ?? 0;
  const bat = active.battery_pct ?? 100;
  const batColor = bat > 50 ? 'bg-success' : bat > 20 ? 'bg-warning' : 'bg-danger';
  const prio = active.priority ?? 2;
  const prioText =
    prio === 4 ? 'Critical (P4)' : prio === 3 ? 'High (P3)' : prio === 1 ? 'Low (P1)' : 'Normal (P2)';

  const rows: Array<{ label: string; value: string; accent?: string }> = [
    { label: 'Identifier', value: `R${String(active.id).padStart(2, '0')} · ${active.name || `AGV-${String(active.id).padStart(2, '0')}`}`, accent: 'text-ink font-medium' },
    { label: 'Coordinates', value: `(${active.row}, ${active.col})` },
    {
      label: 'Destination',
      value: active.goal ? `(${active.goal[0]}, ${active.goal[1]})` : active.charging_target ? `Charger (${active.charging_target[0]}, ${active.charging_target[1]})` : '—',
      accent: active.goal ? 'text-accent' : 'text-muted',
    },
    {
      label: 'Assigned order',
      value: active.task_id !== null ? `ORD-${String(active.task_id).padStart(3, '0')}` : active.goal ? 'Manual route' : 'None',
    },
    { label: 'Payload', value: active.carrying ? `${active.payload_weight_kg ?? 2} kg` : 'Empty' },
    { label: 'Distance travelled', value: `${Math.round(active.metrics?.total_distance ?? 0)} cells` },
    {
      label: 'Waiting time',
      value: `${active.metrics?.total_wait ?? 0}t (${active.waiting_ticks}t now)`,
      accent: active.waiting_ticks > 0 ? 'text-warning' : undefined,
    },
    { label: 'Energy consumed', value: `${(active.energy_consumed_wh ?? 0).toFixed(2)} Wh` },
    { label: 'Utilization', value: `${active.metrics?.utilization_pct ?? 0}%` },
    { label: 'Algorithm', value: PLANNER_LABEL[plannerName] ?? plannerName },
    {
      label: 'Estimated arrival',
      value: etaTicks > 0 ? `${etaTicks} ticks` : 'Idle',
      accent: etaTicks > 0 ? 'text-success' : 'text-muted',
    },
    { label: 'Replans', value: `${active.replan_count ?? 0}` },
    { label: 'Deliveries', value: `${active.metrics?.tasks_done ?? 0}` },
    { label: 'Priority', value: prioText },
  ];

  const dec = active.decision;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-ink">Robot telemetry</span>
        <span className="text-[11px] text-muted">Click unit to inspect</span>
      </div>

      {/* Robot Selector Bar */}
      <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto">
        {robots.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => onSelectRobot(r.id)}
            className={`px-2 py-0.5 rounded-sm text-[11px] font-mono font-medium border transition-colors duration-150 flex items-center gap-1 ${
              r.id === active.id
                ? 'bg-accent text-white border-accent'
                : 'bg-surface-2 text-muted hover:text-ink border-subtle'
            }`}
          >
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: r.color }} />
            <span>R{r.id}</span>
          </button>
        ))}
      </div>

      {/* Status & Battery */}
      <div className="p-2.5 rounded border border-subtle bg-surface-2/50 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: active.color }} />
            <span className="text-sm font-medium text-ink">
              {active.name || `AGV-${String(active.id).padStart(2, '0')}`}
            </span>
          </div>
          <span
            className={`text-[11px] font-mono px-1.5 py-0.5 rounded-sm border ${
              STATE_BADGE[active.state] ?? 'bg-surface-2 text-muted border-subtle'
            }`}
          >
            {active.state.replace(/_/g, ' ')}
          </span>
        </div>

        <div>
          <div className="flex items-center justify-between text-[11px] mb-1">
            <span className="text-muted">Battery ({active.battery_capacity_wh ?? 100} Wh)</span>
            <span className="font-mono font-medium text-ink inline-flex items-center gap-1">
              {active.state === 'charging' && <BatteryCharging className="w-3 h-3 text-accent" />}
              {bat.toFixed(1)}%
            </span>
          </div>
          <div className="w-full h-1.5 bg-surface rounded-sm overflow-hidden">
            <div className={`h-full ${batColor} transition-all duration-150`} style={{ width: `${Math.min(100, Math.max(0, bat))}%` }} />
          </div>
        </div>
      </div>

      {/* Engine Decision Reasoning */}
      {dec && (
        <div className="p-2.5 rounded border border-subtle bg-surface-2/30 space-y-1 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-muted">Decision log</span>
            <span className="text-[10px] font-mono text-accent">{dec.type.replace(/_/g, ' ')}</span>
          </div>
          <div className="text-ink font-medium leading-snug">{dec.summary}</div>
          {dec.reason && <div className="text-[11px] text-muted leading-snug">{dec.reason}</div>}
          {(dec.conflicting_robot_id !== null && dec.conflicting_robot_id !== undefined) ||
          (dec.reserved_cells && dec.reserved_cells.length > 0) ||
          (dec.expected_wait_ticks ?? 0) > 0 ? (
            <div className="pt-1.5 border-t border-subtle flex flex-wrap gap-2 text-[10px] font-mono text-muted">
              {dec.conflicting_robot_id !== null && dec.conflicting_robot_id !== undefined && (
                <span className="text-danger">Blocker: R{String(dec.conflicting_robot_id).padStart(2, '0')}</span>
              )}
              {dec.reserved_cells && dec.reserved_cells.length > 0 && (
                <span className="text-accent">
                  Cells: {dec.reserved_cells.slice(0, 2).map(([r, c]) => `(${r},${c})`).join(' ')}
                </span>
              )}
              {(dec.expected_wait_ticks ?? 0) > 0 && (
                <span className="text-warning">Wait: ~{dec.expected_wait_ticks}t</span>
              )}
            </div>
          ) : null}
        </div>
      )}

      {/* Telemetry Definition Table */}
      <div className="divide-y divide-subtle border border-subtle rounded text-xs">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between px-2.5 py-1.5 gap-2">
            <span className="text-muted text-[11px]">{row.label}</span>
            <span className={`font-mono text-[11px] text-right ${row.accent ?? 'text-ink'}`}>
              {row.value}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
