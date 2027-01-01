'use client';

import React, { useMemo } from 'react';
import type { AlgoCatalogEntry, AlgoTrace } from '../lib/types';

export const INSPECTOR_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'astar', label: 'A* Search' },
  { id: 'dijkstra', label: 'Dijkstra Search' },
  { id: 'wait_for_graph', label: 'Wait-for Graph' },
  { id: 'cycle_detection', label: 'Cycle Detection' },
  { id: 'passing_bay', label: 'Passing Bay Search' },
  { id: 'reservation_table', label: 'Reservation Table' },
  { id: 'task_allocation', label: 'Task Allocation' },
  { id: 'dynamic_replan', label: 'Dynamic Re-planning' },
  { id: 'ml_conflict', label: 'ML Conflict Prediction' },
];

interface Props {
  catalog: Record<string, AlgoCatalogEntry>;
  selectedKey: string;
  onSelectKey: (key: string) => void;
  latestTrace: AlgoTrace | null | undefined;
  tracesByKey: Record<string, AlgoTrace> | undefined;
  tick: number;
}

function formatVarValue(val: unknown): string {
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

export default function AlgorithmInspector({
  catalog,
  selectedKey,
  onSelectKey,
  latestTrace,
  tracesByKey,
  tick,
}: Props) {
  const activeTrace: AlgoTrace | null = useMemo(() => {
    if (selectedKey === 'auto') {
      return latestTrace ?? tracesByKey?.['astar'] ?? null;
    }
    return tracesByKey?.[selectedKey] ?? (latestTrace?.algorithm_key === selectedKey ? latestTrace : null);
  }, [selectedKey, latestTrace, tracesByKey]);

  const effectiveAlgoKey = useMemo(() => {
    if (selectedKey !== 'auto') return selectedKey;
    return activeTrace?.algorithm_key || 'astar';
  }, [selectedKey, activeTrace]);

  const spec: AlgoCatalogEntry | null = catalog[effectiveAlgoKey] || catalog['astar'] || null;

  const hlRange = activeTrace?.algorithm_key === effectiveAlgoKey
    ? activeTrace.highlight_lines
    : null;

  const varEntries = useMemo(() => {
    if (!activeTrace || activeTrace.algorithm_key !== effectiveAlgoKey) {
      return [['current_tick', tick]] as Array<[string, unknown]>;
    }
    return Object.entries(activeTrace.variables || {});
  }, [activeTrace, effectiveAlgoKey, tick]);

  return (
    <div className="bg-white dark:bg-[#11141C] border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 shrink-0">
            Algorithm
          </span>
          <span className="text-[11px] font-mono text-slate-400 truncate">
            {spec?.source_file || 'app/planning/astar.py'}
          </span>
        </div>

        <select
          value={selectedKey}
          onChange={(e) => onSelectKey(e.target.value)}
          aria-label="Algorithm Inspector Selector"
          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-mono text-slate-700 dark:text-slate-200 max-w-[180px]"
        >
          {INSPECTOR_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.id === 'auto' && spec ? `Auto · ${spec.function}` : opt.label}
            </option>
          ))}
        </select>
      </div>

      {/* Monospace code excerpt with line numbers & highlighted decision branch */}
      <div className="bg-slate-50/70 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 px-2 py-2 font-mono text-[11px] leading-[1.45] overflow-x-auto max-h-[210px] overflow-y-auto">
        {!spec ? (
          <div className="px-2 py-3 text-slate-400">Loading reviewed algorithm catalog...</div>
        ) : (
          spec.code.map((line, idx) => {
            const relLine = idx + 1;
            const absLine = spec.start_line + idx;
            const isHighlighted =
              hlRange !== null && relLine >= hlRange[0] && relLine <= hlRange[1];
            return (
              <div
                key={absLine}
                className={`flex items-start px-1.5 rounded-sm ${
                  isHighlighted
                    ? 'bg-amber-100/90 dark:bg-amber-500/20 text-slate-900 dark:text-amber-100 font-semibold border-l-2 border-amber-500'
                    : 'text-slate-700 dark:text-slate-300'
                }`}
              >
                <span className="w-8 shrink-0 text-right pr-2.5 select-none text-slate-400 text-[10px]">
                  {absLine}
                </span>
                <pre className="whitespace-pre font-mono m-0">{line || ' '}</pre>
              </div>
            );
          })
        )}
      </div>

      {/* Live backend variables */}
      <div className="px-3 py-2 bg-white dark:bg-[#11141C] font-mono text-[11px] text-slate-700 dark:text-slate-300 space-y-1">
        {activeTrace?.summary && activeTrace.algorithm_key === effectiveAlgoKey && (
          <div className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 truncate">
            {activeTrace.summary}
          </div>
        )}
        <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[10.5px] text-slate-600 dark:text-slate-400">
          {varEntries.map(([k, v]) => (
            <span key={k}>
              <span className="text-slate-400">{k}=</span>
              <span className="text-slate-900 dark:text-slate-100 font-medium">
                {formatVarValue(v)}
              </span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
