/**
 * Purpose: Real-time simulation metrics panel showing primary counters,
 * fleet utilization bar, and live throughput trend graph.
 */
'use client';

import type { GlobalMetrics } from '../lib/types';
import { XAxis, YAxis, Tooltip, ResponsiveContainer, LineChart, Line } from 'recharts';
import { useRef } from 'react';
import { CheckCircle2, Route, ShieldAlert, Unlock } from 'lucide-react';

interface Props {
  metrics: GlobalMetrics | null;
}

const DEFAULT_METRICS: GlobalMetrics = {
  tick: 0,
  tasks_completed: 0,
  tasks_pending: 0,
  tasks_in_flight: 0,
  throughput: 0,
  avg_completion_time: 0,
  collision_count: 0,
  collisions_prevented: 0,
  deadlocks_detected: 0,
  deadlocks_resolved: 0,
  replan_count: 0,
  avg_nodes_expanded: 0,
  avg_planning_time_ms: 0,
  utilisation_moving: 0,
  utilisation_waiting: 0,
  utilisation_idle: 100,
  total_distance: 0,
  total_wait_ticks: 0,
  total_move_ticks: 0,
};

export default function MetricsPanel({ metrics }: Props) {
  const m = metrics || DEFAULT_METRICS;
  const histRef = useRef<Array<{ tick: number; throughput: number; wait: number }>>([]);

  if (m.tick > 0) {
    const last = histRef.current[histRef.current.length - 1];
    if (!last || last.tick !== m.tick) {
      histRef.current.push({ tick: m.tick, throughput: m.throughput, wait: m.total_wait_ticks });
      if (histRef.current.length > 50) histRef.current = histRef.current.slice(-50);
    }
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h2 className="text-ink font-medium text-xs">Fleet metrics</h2>
        <span className="text-[11px] font-mono text-muted">Tick {m.tick}</span>
      </div>

      {/* Primary 2x2 Grid */}
      <div className="grid grid-cols-2 border border-subtle rounded bg-surface-2/40 divide-x divide-y divide-subtle">
        <div className="p-2.5">
          <div className="flex items-center justify-between text-[11px] text-muted">
            <span>Deliveries</span>
            <CheckCircle2 className="w-3.5 h-3.5 text-success" />
          </div>
          <div className="text-lg font-semibold font-mono text-ink mt-1">{m.tasks_completed}</div>
          <div className="text-[11px] text-muted font-mono">
            {m.tasks_pending}q / {m.tasks_in_flight} run
          </div>
        </div>

        <div className="p-2.5">
          <div className="flex items-center justify-between text-[11px] text-muted">
            <span>Collisions</span>
            <ShieldAlert className={`w-3.5 h-3.5 ${m.collision_count > 0 ? 'text-danger' : 'text-success'}`} />
          </div>
          <div className={`text-lg font-semibold font-mono mt-1 ${m.collision_count > 0 ? 'text-danger' : 'text-success'}`}>
            {m.collision_count}
          </div>
          <div className="text-[11px] text-muted font-mono">{m.collisions_prevented} prevented</div>
        </div>

        <div className="p-2.5">
          <div className="flex items-center justify-between text-[11px] text-muted">
            <span>Deadlocks</span>
            <Unlock className={`w-3.5 h-3.5 ${m.deadlocks_detected > 0 ? 'text-warning' : 'text-accent'}`} />
          </div>
          <div className="text-lg font-semibold font-mono text-ink mt-1">{m.deadlocks_detected}</div>
          <div className="text-[11px] text-muted font-mono">{m.deadlocks_resolved} resolved</div>
        </div>

        <div className="p-2.5">
          <div className="flex items-center justify-between text-[11px] text-muted">
            <span>Distance</span>
            <Route className="w-3.5 h-3.5 text-accent" />
          </div>
          <div className="text-lg font-semibold font-mono text-ink mt-1">{Math.round(m.total_distance)}</div>
          <div className="text-[11px] text-muted font-mono">cells total</div>
        </div>
      </div>

      {/* Operations Key-Value Table */}
      <div className="border border-subtle rounded divide-y divide-subtle text-xs">
        {[
          ['Throughput', `${m.throughput} / 100t`],
          ['Avg completion time', `${m.avg_completion_time.toFixed(1)} ticks`],
          ['Avg plan latency', `${m.avg_planning_time_ms.toFixed(2)} ms`],
          ['Replan count', `${m.replan_count}`],
        ].map(([label, val]) => (
          <div key={label} className="flex items-center justify-between px-2.5 py-1.5">
            <span className="text-muted text-[11px]">{label}</span>
            <span className="font-mono text-ink text-[11px]">{val}</span>
          </div>
        ))}
      </div>

      {/* Fleet Utilization */}
      <div className="border border-subtle rounded p-2.5 space-y-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-muted font-medium">Fleet utilization</span>
          <span className="font-mono text-ink">{m.utilisation_moving}% active</span>
        </div>
        <div className="flex rounded-sm overflow-hidden h-2 bg-surface-2">
          <div className="bg-success transition-all duration-150" style={{ width: `${m.utilisation_moving}%` }} title={`Moving: ${m.utilisation_moving}%`} />
          <div className="bg-warning transition-all duration-150" style={{ width: `${m.utilisation_waiting}%` }} title={`Waiting: ${m.utilisation_waiting}%`} />
          <div className="bg-muted/40 transition-all duration-150" style={{ width: `${m.utilisation_idle}%` }} title={`Idle: ${m.utilisation_idle}%`} />
        </div>
        <div className="flex justify-between text-[11px] text-muted font-mono">
          <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-success" />Move {m.utilisation_moving}%</span>
          <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-warning" />Wait {m.utilisation_waiting}%</span>
          <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-muted/60" />Idle {m.utilisation_idle}%</span>
        </div>
      </div>

      {/* Throughput Trend */}
      {histRef.current.length > 2 && (
        <div className="border border-subtle rounded p-2.5">
          <div className="text-[11px] text-muted font-medium mb-2">Throughput history (tasks / 100t)</div>
          <ResponsiveContainer width="100%" height={78}>
            <LineChart data={histRef.current}>
              <XAxis dataKey="tick" tick={false} stroke="var(--border-subtle)" />
              <YAxis tick={{ fontSize: 10, fill: 'var(--text-muted)' }} width={24} stroke="var(--border-subtle)" />
              <Tooltip
                contentStyle={{
                  background: 'var(--surface)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-main)',
                  borderRadius: '4px',
                  fontSize: 11,
                }}
              />
              <Line type="monotone" dataKey="throughput" stroke="var(--accent)" dot={false} strokeWidth={1.75} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
