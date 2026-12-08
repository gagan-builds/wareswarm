/**
 * Purpose: Real-time simulation event feed log component with severity filters and timestamps.
 */
'use client';

import { useState, useMemo } from 'react';
import type { SimEvent } from '../lib/types';

interface Props {
  events: SimEvent[];
}

type SeverityFilter = 'all' | 'alerts' | 'tasks' | 'replan';

const EVENT_STYLES: Record<string, string> = {
  collision: 'text-red-400',
  deadlock_resolved: 'text-yellow-400',
  deadlock_detected: 'text-orange-400',
  task_completed: 'text-green-400',
  replan: 'text-purple-400',
  conflict_resolved: 'text-blue-400',
  task_assigned: 'text-cyan-400',
  pickup: 'text-emerald-400',
  robot_blocked: 'text-red-300',
};

const EVENT_ICONS: Record<string, string> = {
  collision: '💥',
  deadlock_resolved: '🔓',
  deadlock_detected: '🔒',
  task_completed: '✅',
  replan: '🔄',
  conflict_resolved: '⚠️',
  task_assigned: '📋',
  pickup: '📦',
  robot_blocked: '🚫',
};

const ALERT_TYPES = new Set(['collision', 'deadlock_detected', 'deadlock_resolved', 'robot_blocked', 'conflict_resolved']);
const TASK_TYPES = new Set(['task_completed', 'task_assigned', 'pickup']);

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
    <div className="bg-surface border border-surface-2 rounded-xl p-3 h-full overflow-hidden flex flex-col">
      <div className="flex items-center justify-between gap-2 mb-2">
        <h2 className="text-white font-bold text-xs uppercase tracking-wider">
          Event Feed <span className="text-gray-500 font-mono">({filtered.length})</span>
        </h2>
        <div className="flex items-center gap-1">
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
              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                filter === f.id
                  ? 'bg-accent text-white'
                  : 'bg-surface-2 text-gray-400 hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-y-auto flex-1 space-y-1.5 text-xs font-mono pr-1">
        {filtered.length === 0 && (
          <p className="text-gray-500 text-[11px]">
            {events.length === 0 ? 'No events yet.' : 'No matching events for this filter.'}
          </p>
        )}
        {filtered.map((ev, i) => {
          const ts = typeof ev.timestamp === 'string' ? ev.timestamp : null;
          return (
            <div key={i} className={`${EVENT_STYLES[ev.type] ?? 'text-gray-400'} flex items-start gap-1.5 leading-tight`}>
              <span className="shrink-0 text-[10px] text-gray-500">t={ev.tick}</span>
              <span className="shrink-0">{EVENT_ICONS[ev.type] ?? '•'}</span>
              <span className="truncate flex-1" title={ev.collision ? String(ev.collision) : ev.type}>
                {ev.type.replace(/_/g, ' ')}
                {ev.robot_id !== undefined ? ` R${ev.robot_id}` : ''}
                {ev.task_id !== undefined ? ` T${ev.task_id}` : ''}
                {ev.completion_time !== undefined ? ` (${ev.completion_time}t)` : ''}
              </span>
              {ts && <span className="shrink-0 text-[9px] text-gray-600">{ts}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
