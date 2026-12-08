/**
 * Purpose: Real-time simulation event feed log with severity filters and timestamps.
 */
'use client';

import { useState, useMemo } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Lock,
  Package,
  RefreshCw,
  ShieldAlert,
  Unlock,
  Ban,
} from 'lucide-react';
import type { SimEvent } from '../lib/types';

interface Props {
  events: SimEvent[];
}

type SeverityFilter = 'all' | 'alerts' | 'tasks' | 'replan';

const EVENT_STYLES: Record<string, string> = {
  collision: 'text-danger',
  deadlock_resolved: 'text-warning',
  deadlock_detected: 'text-warning',
  task_completed: 'text-success',
  replan: 'text-accent',
  conflict_resolved: 'text-accent',
  task_assigned: 'text-ink',
  pickup: 'text-success',
  robot_blocked: 'text-danger',
};

const ALERT_TYPES = new Set(['collision', 'deadlock_detected', 'deadlock_resolved', 'robot_blocked', 'conflict_resolved']);
const TASK_TYPES = new Set(['task_completed', 'task_assigned', 'pickup']);

function EventIcon({ type }: { type: string }) {
  const cls = 'w-3 h-3 shrink-0';
  switch (type) {
    case 'collision':
      return <ShieldAlert className={cls} />;
    case 'deadlock_resolved':
      return <Unlock className={cls} />;
    case 'deadlock_detected':
      return <Lock className={cls} />;
    case 'task_completed':
      return <CheckCircle2 className={cls} />;
    case 'replan':
      return <RefreshCw className={cls} />;
    case 'conflict_resolved':
      return <AlertTriangle className={cls} />;
    case 'task_assigned':
      return <ClipboardList className={cls} />;
    case 'pickup':
      return <Package className={cls} />;
    case 'robot_blocked':
      return <Ban className={cls} />;
    default:
      return <span className="w-1.5 h-1.5 rounded-full bg-current shrink-0" />;
  }
}

export default function EventFeed({ events }: Props) {
  const [filter, setFilter] = useState<SeverityFilter>('all');

  const filtered = useMemo(() => {
    const rev = [...events].reverse();
    if (filter === 'all') return rev;
    if (filter === 'alerts') return rev.filter((e) => ALERT_TYPES.has(e.type));
    if (filter === 'tasks') return rev.filter((e) => TASK_TYPES.has(e.type));
    return rev.filter((e) => e.type === 'replan');
  }, [events, filter]);

  return (
    <div className="bg-surface border border-subtle rounded h-full overflow-hidden flex flex-col">
      <div className="px-3 py-2 border-b border-subtle flex items-center justify-between gap-2">
        <h2 className="text-ink font-medium text-xs">
          Event feed <span className="text-muted font-mono">({filtered.length})</span>
        </h2>
        <div className="flex items-center gap-0.5 bg-surface-2 p-0.5 rounded border border-subtle">
          {([
            { id: 'all', label: 'All' },
            { id: 'alerts', label: 'Alerts' },
            { id: 'tasks', label: 'Tasks' },
            { id: 'replan', label: 'Replan' },
          ] as Array<{ id: SeverityFilter; label: string }>).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`px-1.5 py-0.5 rounded-sm text-[11px] font-medium transition-colors duration-150 ${
                filter === f.id ? 'bg-accent text-white' : 'text-muted hover:text-ink'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-y-auto flex-1 p-2.5 space-y-1.5 text-xs font-mono">
        {filtered.length === 0 && (
          <p className="text-muted text-[11px] py-2 text-center">
            {events.length === 0 ? 'Waiting for simulation events...' : 'No events match filter.'}
          </p>
        )}
        {filtered.map((ev, i) => {
          const ts = typeof ev.timestamp === 'string' ? ev.timestamp : null;
          return (
            <div key={i} className={`${EVENT_STYLES[ev.type] ?? 'text-muted'} flex items-center gap-1.5 leading-tight`}>
              <span className="shrink-0 text-[10px] text-muted w-9">t={ev.tick}</span>
              <EventIcon type={ev.type} />
              <span className="truncate flex-1" title={ev.collision ? String(ev.collision) : ev.type}>
                {ev.type.replace(/_/g, ' ')}
                {ev.robot_id !== undefined ? ` R${ev.robot_id}` : ''}
                {ev.task_id !== undefined ? ` #${ev.task_id}` : ''}
                {ev.completion_time !== undefined ? ` (${ev.completion_time}t)` : ''}
              </span>
              {ts && <span className="shrink-0 text-[10px] text-muted">{ts}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
