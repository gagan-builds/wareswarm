'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Database,
  Download,
  RefreshCw,
  Save,
  Search,
  Trash2,
} from 'lucide-react';
import { useSimContext } from '../../lib/SimContext';
import { api } from '../../lib/api';
import type { SavedRun } from '../../lib/types';

type TableKey =
  | 'ROBOTS'
  | 'TASKS'
  | 'PATHS'
  | 'SIMULATION_LOGS'
  | 'PERFORMANCE'
  | 'ALGORITHM_RESULTS'
  | 'DATASET_RECORDS'
  | 'ML_RESULTS';

const TABLES: TableKey[] = [
  'ROBOTS',
  'TASKS',
  'PATHS',
  'SIMULATION_LOGS',
  'PERFORMANCE',
  'ALGORITHM_RESULTS',
  'DATASET_RECORDS',
  'ML_RESULTS',
];

function downloadBlob(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const lines = [
    headers.join(','),
    ...rows.map((r) =>
      headers
        .map((h) => `"${String(r[h] ?? '').replace(/"/g, '""')}"`)
        .join(',')
    ),
  ];
  return lines.join('\n');
}

export default function DatabaseRecordsPage() {
  const { state, refresh } = useSimContext();
  const [activeTab, setActiveTab] = useState<'live' | 'saved' | 'history'>('live');
  const [selectedTable, setSelectedTable] = useState<TableKey>('ROBOTS');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [savedRuns, setSavedRuns] = useState<SavedRun[]>([]);
  const [saving, setSaving] = useState(false);

  const loadRuns = async () => {
    try {
      const res = (await api.getRuns()) as SavedRun[];
      setSavedRuns(Array.isArray(res) ? res : []);
    } catch {
      setSavedRuns([]);
    }
  };

  useEffect(() => {
    loadRuns();
  }, []);

  const tableRows = useMemo((): Record<string, unknown>[] => {
    switch (selectedTable) {
      case 'ROBOTS':
        return (state?.robots || []).map((r) => ({
          robot_id: `R${String(r.id).padStart(3, '0')}`,
          state: r.state,
          position: `(${r.row},${r.col})`,
          goal: r.goal ? `(${r.goal[0]},${r.goal[1]})` : '—',
          task_id: r.task_id ?? '—',
          battery_pct: `${Math.round(r.battery_pct ?? 100)}%`,
          distance: Math.round(r.metrics?.total_distance ?? 0),
          waits: r.metrics?.total_wait ?? 0,
        }));
      case 'TASKS':
        return (state?.tasks || []).map((t) => ({
          task_id: `T${String(t.task_id).padStart(3, '0')}`,
          robot_id: t.assigned_robot_id ?? '—',
          pickup: `(${t.pickup[0]},${t.pickup[1]})`,
          dropoff: `(${t.dropoff[0]},${t.dropoff[1]})`,
          priority: t.priority_level ?? 'normal',
          status: t.status,
          created_tick: t.created_tick,
          completion_time: t.completion_time ?? '—',
        }));
      case 'PATHS':
        return (state?.robots || []).map((r) => ({
          robot_id: `R${String(r.id).padStart(3, '0')}`,
          algorithm: state?.config?.planner ?? 'astar',
          remaining_steps: r.path?.length ?? 0,
          replan_count: r.replan_count ?? 0,
          next_cell: r.path?.[0] ? `(${r.path[0][0]},${r.path[0][1]})` : '—',
        }));
      case 'SIMULATION_LOGS':
        return (state?.events || []).map((ev, i) => ({
          seq: i + 1,
          tick: ev.tick,
          type: ev.type,
          robot_id: ev.robot_id ?? '—',
          details: ev.details ?? ev.collision ?? '—',
        }));
      case 'PERFORMANCE':
        return state?.metrics
          ? [
              {
                tick: state.tick,
                tasks_completed: state.metrics.tasks_completed,
                throughput: state.metrics.throughput,
                collisions: state.metrics.collision_count,
                collisions_prevented: state.metrics.collisions_prevented,
                deadlocks: state.metrics.deadlocks_detected,
                replans: state.metrics.replan_count,
                total_distance: state.metrics.total_distance,
              },
            ]
          : [];
      case 'ALGORITHM_RESULTS':
        return savedRuns.map((run) => ({
          run_id: run.id,
          planner: run.planner,
          coordination: run.coordination,
          map: run.map_preset,
          robots: run.num_robots,
          ticks: run.total_ticks,
          completed: run.metrics?.tasks_completed ?? '—',
          collisions: run.metrics?.collision_count ?? '—',
        }));
      case 'DATASET_RECORDS':
        return (state?.robots || []).map((r) => ({
          tick: state?.tick ?? 0,
          robot_id: r.id,
          row: r.row,
          col: r.col,
          waiting_ticks: r.waiting_ticks,
          battery_pct: r.battery_pct ?? 100,
          planner: state?.config?.planner ?? 'astar',
        }));
      case 'ML_RESULTS':
        return [];
    }
  }, [selectedTable, state, savedRuns]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tableRows;
    return tableRows.filter((row) =>
      Object.values(row).some((v) => String(v).toLowerCase().includes(q))
    );
  }, [tableRows, search]);

  const pageSize = 10;
  const paged = filtered.slice(page * pageSize, (page + 1) * pageSize);
  const columns = paged[0] ? Object.keys(paged[0]) : tableRows[0] ? Object.keys(tableRows[0]) : [];

  const handleSaveSnapshot = async () => {
    setSaving(true);
    try {
      await api.saveRun(`Snapshot @ tick ${state?.tick ?? 0}`);
      await loadRuns();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Actions & Tabs matching Screenshots 10 & 11 */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 bg-white border border-slate-200 p-1 rounded-xl">
          {[
            { id: 'live', label: 'Live Tables' },
            { id: 'saved', label: 'Saved Records' },
            { id: 'history', label: 'Simulation History' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                activeTab === tab.id
                  ? 'bg-[#4F46E5] text-white keep-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSaveSnapshot}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#4F46E5] hover:bg-indigo-700 text-white keep-white text-xs font-semibold"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save Snapshot'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              refresh();
              loadRuns();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => downloadBlob(`${selectedTable.toLowerCase()}.csv`, toCsv(filtered), 'text/csv')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV Export</span>
          </button>
          <button
            type="button"
            onClick={() =>
              downloadBlob(
                `${selectedTable.toLowerCase()}.json`,
                JSON.stringify(filtered, null, 2),
                'application/json'
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>JSON Export</span>
          </button>
        </div>
      </div>

      {activeTab === 'live' ? (
        <div className="space-y-4">
          {/* Table Selector Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {TABLES.map((tbl) => {
              const active = selectedTable === tbl;
              return (
                <button
                  key={tbl}
                  type="button"
                  onClick={() => {
                    setSelectedTable(tbl);
                    setPage(0);
                  }}
                  className={`ws-card p-3.5 text-left flex items-center justify-between transition-colors ${
                    active ? 'border-[#4F46E5] bg-[#EEF2FF]/60' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Database className={`w-4 h-4 shrink-0 ${active ? 'text-[#4F46E5]' : 'text-slate-400'}`} />
                    <span className="text-xs font-semibold truncate">{tbl}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Table Search & Contents */}
          <div className="ws-card overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-[#4F46E5]" />
                <span className="text-sm font-semibold text-slate-900">{selectedTable}</span>
                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[11px] font-mono text-slate-600">
                  {filtered.length} rows
                </span>
              </div>
              <div className="relative w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Filter rows..."
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                />
              </div>
            </div>

            {selectedTable === 'ML_RESULTS' ? (
              <div className="p-10 text-center text-xs text-slate-500">
                ML_RESULTS table: Not configured (offline ML model evaluation has not been executed).
              </div>
            ) : paged.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-400">
                No records in {selectedTable}.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      {columns.map((c) => (
                        <th key={c} className="py-3 px-4">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {paged.map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/70">
                        {columns.map((c) => (
                          <td key={c} className="py-3 px-4 font-mono text-slate-700">
                            {String(row[c] ?? '—')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {filtered.length > pageSize && (
              <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>
                  Page {page + 1} of {Math.ceil(filtered.length / pageSize)}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={page === 0}
                    onClick={() => setPage((p) => p - 1)}
                    className="px-3 py-1 rounded-lg border border-slate-200 disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={(page + 1) * pageSize >= filtered.length}
                    onClick={() => setPage((p) => p + 1)}
                    className="px-3 py-1 rounded-lg border border-slate-200 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="ws-card overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              {activeTab === 'saved' ? 'Saved Database Snapshots' : 'Simulation Run History'}
            </h3>
            <span className="text-xs text-slate-400 font-mono">{savedRuns.length} records</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">ID</th>
                  <th className="py-3 px-4">Map Preset</th>
                  <th className="py-3 px-4">Planner</th>
                  <th className="py-3 px-4">Mode</th>
                  <th className="py-3 px-4">Robots</th>
                  <th className="py-3 px-4">Ticks</th>
                  <th className="py-3 px-4">Notes</th>
                  <th className="py-3 px-4">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {savedRuns.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-400">
                      No saved snapshots yet. Click &quot;Save Snapshot&quot; above.
                    </td>
                  </tr>
                ) : (
                  savedRuns.map((run) => (
                    <tr key={run.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono font-semibold">#{run.id}</td>
                      <td className="py-3 px-4">{run.map_preset}</td>
                      <td className="py-3 px-4 font-mono">{run.planner}</td>
                      <td className="py-3 px-4 uppercase">{run.coordination}</td>
                      <td className="py-3 px-4 font-mono">{run.num_robots}</td>
                      <td className="py-3 px-4 font-mono">{run.total_ticks}</td>
                      <td className="py-3 px-4 text-slate-500">{run.notes || '—'}</td>
                      <td className="py-3 px-4 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await api.configure({
                              map_preset: run.map_preset,
                              planner: run.planner,
                              coordination: run.coordination,
                              num_robots: run.num_robots,
                              seed: run.seed,
                            });
                            await refresh();
                          }}
                          className="text-[#4F46E5] font-medium hover:underline"
                        >
                          Load
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.deleteRun(run.id);
                            await loadRuns();
                          }}
                          className="text-rose-600 hover:text-rose-700"
                          title="Delete snapshot"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
