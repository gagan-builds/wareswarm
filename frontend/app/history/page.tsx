/**
 * Purpose: Searchable and sortable simulation run archive browser and inspector.
 */
'use client';

import { useEffect, useState, useMemo } from 'react';
import { ArrowUpDown, Download, Save, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import type { SavedRun } from '../../lib/types';

type SortKey = 'id' | 'created_at' | 'num_robots' | 'total_ticks' | 'tasks' | 'collisions';

function downloadJSON(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadCSV(runs: SavedRun[]) {
  const cols = [
    'id', 'created_at', 'map_preset', 'coordination', 'planner', 'num_robots',
    'seed', 'total_ticks', 'tasks_completed', 'collision_count', 'deadlocks_detected', 'throughput',
  ];
  const rows = runs.map((r) =>
    cols
      .map((c) => {
        if (c.startsWith('tasks') || c.startsWith('collision') || c.startsWith('deadlock') || c === 'throughput') {
          return (r.metrics as unknown as Record<string, unknown>)?.[c] ?? '';
        }
        return (r as unknown as Record<string, unknown>)[c] ?? '';
      })
      .join(',')
  );
  const csv = [cols.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'wareswarm_runs.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export default function HistoryPage() {
  const [runs, setRuns] = useState<SavedRun[]>([]);
  const [selected, setSelected] = useState<SavedRun | null>(null);
  const [filter, setFilter] = useState('');
  const [saving, setSaving] = useState(false);
  const [notes, setNotes] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('id');
  const [sortAsc, setSortAsc] = useState(false);

  const load = async () => {
    try {
      setRuns((await api.getRuns()) as SavedRun[]);
    } catch {
      /* ignore */
    }
  };
  useEffect(() => {
    load();
  }, []);

  const saveRun = async () => {
    setSaving(true);
    try {
      await api.saveRun(notes);
      await load();
      setNotes('');
    } finally {
      setSaving(false);
    }
  };

  const deleteRun = async (id: number) => {
    await api.deleteRun(id);
    await load();
    if (selected?.id === id) setSelected(null);
  };

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) setSortAsc((a) => !a);
    else {
      setSortBy(key);
      setSortAsc(false);
    }
  };

  const filtered = useMemo(() => {
    const q = filter.toLowerCase();
    const list = runs.filter((r) =>
      [r.map_preset, r.coordination, r.planner, String(r.seed ?? ''), r.notes ?? ''].some((v) =>
        v?.toLowerCase().includes(q)
      )
    );
    list.sort((a, b) => {
      let va = 0;
      let vb = 0;
      if (sortBy === 'id') { va = a.id; vb = b.id; }
      else if (sortBy === 'created_at') { va = new Date(a.created_at).getTime(); vb = new Date(b.created_at).getTime(); }
      else if (sortBy === 'num_robots') { va = a.num_robots; vb = b.num_robots; }
      else if (sortBy === 'total_ticks') { va = a.total_ticks; vb = b.total_ticks; }
      else if (sortBy === 'tasks') { va = a.metrics?.tasks_completed ?? 0; vb = b.metrics?.tasks_completed ?? 0; }
      else if (sortBy === 'collisions') { va = a.metrics?.collision_count ?? 0; vb = b.metrics?.collision_count ?? 0; }
      return sortAsc ? va - vb : vb - va;
    });
    return list;
  }, [runs, filter, sortBy, sortAsc]);

  const thBtn = 'inline-flex items-center gap-1 hover:text-ink transition-colors duration-150';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-ink tracking-tight">Run history</h1>
        <p className="text-sm text-muted mt-1">
          Search, sort, inspect, and export recorded simulation runs and reproducible seed snapshots.
        </p>
      </div>

      {/* Action Bar */}
      <div className="bg-surface border border-subtle rounded p-3.5 flex flex-wrap gap-2.5 items-end">
        <div className="flex-1 min-w-[220px]">
          <label className="text-xs text-muted block mb-1">Run notes (optional)</label>
          <input
            className="w-full bg-surface-2 text-ink text-xs rounded px-3 py-1.5 border border-subtle focus:outline-none focus:border-accent"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Swarm congested seed=42"
          />
        </div>
        <button
          onClick={saveRun}
          disabled={saving}
          className="px-3.5 py-1.5 bg-accent hover:opacity-90 text-white text-xs font-medium rounded disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{saving ? 'Saving...' : 'Save current run'}</span>
        </button>
        <button
          onClick={() => downloadCSV(runs)}
          className="px-3 py-1.5 bg-surface-2 hover:bg-gray-700 border border-subtle text-ink text-xs font-medium rounded inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          <span>CSV</span>
        </button>
        <button
          onClick={() => downloadJSON(runs, 'wareswarm_runs.json')}
          className="px-3 py-1.5 bg-surface-2 hover:bg-gray-700 border border-subtle text-ink text-xs font-medium rounded inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          <span>JSON</span>
        </button>
      </div>

      <div className="flex flex-col lg:flex-row gap-4">
        <div className="flex-1 bg-surface border border-subtle rounded overflow-x-auto">
          <div className="p-2.5 border-b border-subtle flex items-center justify-between gap-2 bg-surface-2">
            <input
              className="bg-surface text-ink text-xs rounded px-2.5 py-1 border border-subtle w-64 focus:outline-none focus:border-accent"
              placeholder="Filter preset, coordination, planner, notes..."
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <span className="text-xs font-mono text-muted">{filtered.length} runs</span>
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-surface-2/50 text-muted text-left border-b border-subtle">
                <th className="px-3 py-2 font-medium">
                  <button type="button" onClick={() => toggleSort('id')} className={thBtn}>
                    ID <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="px-3 py-2 font-medium">
                  <button type="button" onClick={() => toggleSort('created_at')} className={thBtn}>
                    Timestamp <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="px-3 py-2 font-medium">Preset</th>
                <th className="px-3 py-2 font-medium">Mode</th>
                <th className="px-3 py-2 font-medium">Planner</th>
                <th className="px-3 py-2 font-medium">
                  <button type="button" onClick={() => toggleSort('num_robots')} className={thBtn}>
                    Robots <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="px-3 py-2 font-medium">Seed</th>
                <th className="px-3 py-2 font-medium">
                  <button type="button" onClick={() => toggleSort('total_ticks')} className={thBtn}>
                    Ticks <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="px-3 py-2 font-medium">
                  <button type="button" onClick={() => toggleSort('tasks')} className={thBtn}>
                    Tasks <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="px-3 py-2 font-medium">
                  <button type="button" onClick={() => toggleSort('collisions')} className={thBtn}>
                    Collisions <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="px-3 py-2 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-subtle font-mono">
              {filtered.map((r) => (
                <tr
                  key={r.id}
                  className={`cursor-pointer hover:bg-surface-2/60 transition-colors duration-150 ${selected?.id === r.id ? 'bg-surface-2' : ''}`}
                  onClick={() => setSelected(r)}
                >
                  <td className="px-3 py-2 text-ink">#{r.id}</td>
                  <td className="px-3 py-2 text-muted font-sans">{new Date(r.created_at).toLocaleString()}</td>
                  <td className="px-3 py-2 text-ink">{r.map_preset}</td>
                  <td className={`px-3 py-2 ${r.coordination === 'swarm' ? 'text-accent' : 'text-danger'}`}>{r.coordination}</td>
                  <td className="px-3 py-2 text-muted">{r.planner}</td>
                  <td className="px-3 py-2 text-ink">{r.num_robots}</td>
                  <td className="px-3 py-2 text-muted">{r.seed ?? '—'}</td>
                  <td className="px-3 py-2 text-ink">{r.total_ticks}</td>
                  <td className="px-3 py-2 text-ink">{r.metrics?.tasks_completed ?? '—'}</td>
                  <td className={`px-3 py-2 ${r.metrics?.collision_count ? 'text-danger' : 'text-success'}`}>
                    {r.metrics?.collision_count ?? '—'}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteRun(r.id);
                      }}
                      aria-label={`Delete run ${r.id}`}
                      className="text-muted hover:text-danger transition-colors duration-150"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={11} className="text-center py-8 text-muted font-sans text-xs">
                    No matching simulation runs found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {selected && (
          <div className="w-full lg:w-72 shrink-0 bg-surface border border-subtle rounded p-4 text-xs space-y-3">
            <div className="flex items-center justify-between border-b border-subtle pb-2">
              <h3 className="text-ink font-medium font-mono">Run #{selected.id}</h3>
              <button onClick={() => setSelected(null)} className="text-muted hover:text-ink">
                Close
              </button>
            </div>
            {selected.notes && <p className="text-accent text-xs">{selected.notes}</p>}
            <div className="space-y-1.5 text-ink font-mono">
              <div className="flex justify-between"><span className="text-muted font-sans">Map</span><span>{selected.map_preset}</span></div>
              <div className="flex justify-between"><span className="text-muted font-sans">Mode</span><span>{selected.coordination}</span></div>
              <div className="flex justify-between"><span className="text-muted font-sans">Planner</span><span>{selected.planner}</span></div>
              <div className="flex justify-between"><span className="text-muted font-sans">Robots</span><span>{selected.num_robots}</span></div>
              <div className="flex justify-between"><span className="text-muted font-sans">Seed</span><span>{selected.seed ?? 'random'}</span></div>
              <div className="flex justify-between"><span className="text-muted font-sans">Ticks</span><span>{selected.total_ticks}</span></div>
            </div>
            {selected.metrics && (
              <div className="border-t border-subtle pt-3 space-y-1">
                <div className="text-muted font-medium mb-1.5">Metrics snapshot</div>
                {Object.entries(selected.metrics as unknown as Record<string, unknown>).map(([k, v]) => (
                  <div key={k} className="flex justify-between text-ink gap-2">
                    <span className="text-muted capitalize text-[11px]">{k.replace(/_/g, ' ')}</span>
                    <span className="font-mono text-[11px]">{String(v)}</span>
                  </div>
                ))}
              </div>
            )}
            <button
              onClick={() => downloadJSON(selected, `run_${selected.id}.json`)}
              className="w-full py-1.5 bg-surface-2 hover:bg-gray-700 border border-subtle text-ink rounded text-xs font-medium inline-flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export JSON</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
