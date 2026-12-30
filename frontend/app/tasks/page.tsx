'use client';

import React, { useMemo, useState } from 'react';
import { Plus, Search, X, Layers, Trash2 } from 'lucide-react';
import { useSimContext } from '../../lib/SimContext';
import { api } from '../../lib/api';

function priorityBadge(level?: string) {
  switch (level) {
    case 'urgent':
    case 'high':
      return {
        label: level === 'urgent' ? 'Urgent' : 'High',
        cls: 'bg-rose-50 text-rose-700',
      };
    case 'low':
      return { label: 'Low', cls: 'bg-slate-100 text-slate-600' };
    default:
      return { label: 'Medium', cls: 'bg-amber-50 text-amber-700' };
  }
}

function statusBadge(status: string) {
  switch (status) {
    case 'done':
      return { label: 'Completed', cls: 'bg-emerald-50 text-emerald-700' };
    case 'assigned':
    case 'in_flight':
      return { label: 'In Progress', cls: 'bg-[#EEF2FF] text-[#4F46E5]' };
    case 'failed':
      return { label: 'Cancelled', cls: 'bg-rose-50 text-rose-700' };
    default:
      return { label: 'Pending', cls: 'bg-slate-100 text-slate-600' };
  }
}

export default function TasksPage() {
  const { state, refresh, allocatorOptions } = useSimContext();
  const tasks = state?.tasks ?? [];
  const robots = state?.robots ?? [];
  const activeAllocator = state?.config?.allocation ?? 'nearest';

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [assignOpen, setAssignOpen] = useState(false);
  const [form, setForm] = useState({
    robot_id: '',
    pickup: '',
    dropoff: '',
    priority: 2,
  });

  const stations = useMemo(() => {
    const pickups: [number, number][] = [];
    const dropoffs: [number, number][] = [];
    if (!state?.grid) return { pickups, dropoffs };
    for (let r = 0; r < state.grid.height; r++) {
      for (let c = 0; c < state.grid.width; c++) {
        if (state.grid.cells[r][c] === 2) pickups.push([r, c]);
        if (state.grid.cells[r][c] === 3) dropoffs.push([r, c]);
      }
    }
    return { pickups, dropoffs };
  }, [state?.grid]);

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      const tStr = `t${String(t.task_id).padStart(3, '0')}`.toLowerCase();
      const rStr = t.assigned_robot_id ? `r${String(t.assigned_robot_id).padStart(3, '0')}` : '';
      return (
        tStr.includes(q) ||
        rStr.includes(q) ||
        (t.product_name || '').toLowerCase().includes(q) ||
        `${t.pickup[0]},${t.pickup[1]}`.includes(q)
      );
    });
  }, [tasks, search, statusFilter]);

  const totalCount = tasks.length;
  const pendingCount = tasks.filter((t) => t.status === 'pending').length;
  const inProgressCount = tasks.filter((t) => t.status === 'assigned' || t.status === 'in_flight').length;
  const completedCount = tasks.filter((t) => t.status === 'done').length;

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const [pr, pc] = (form.pickup
      ? form.pickup.split(',').map(Number)
      : stations.pickups[0]) || [1, 1];
    const [dr, dc] = (form.dropoff
      ? form.dropoff.split(',').map(Number)
      : stations.dropoffs[0]) || [18, 25];

    if (form.robot_id) {
      await api.assignRobotRoute({
        robot_id: Number(form.robot_id),
        pickup_row: pr,
        pickup_col: pc,
        dest_row: dr,
        dest_col: dc,
        priority: form.priority,
      });
    } else {
      await api.addTask(pr, pc, dr, dc);
    }
    setAssignOpen(false);
    await refresh();
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-[20px] font-semibold text-slate-900">Task Management</h2>
          <p className="text-[13px] text-slate-500">
            Assign pickup to delivery tasks to idle robots using automated task allocation or manual selection.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={activeAllocator}
            onChange={async (e) => {
              await api.configure({ allocation: e.target.value });
              await refresh();
            }}
            aria-label="Allocation Strategy"
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700"
          >
            {allocatorOptions.map((a) => (
              <option key={a.id} value={a.id}>
                Allocator: {a.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={async () => {
              await api.createBulkOrders(5, undefined, 'when_each_free');
              await refresh();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <Layers className="w-3.5 h-3.5 text-[#4F46E5]" />
            <span>Auto-Generate 5</span>
          </button>

          <button
            type="button"
            onClick={() => setAssignOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white keep-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" />
            <span>Assign Task</span>
          </button>
        </div>
      </div>

      {/* 4 Summary Cards matching Screenshot 5 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="ws-card p-5">
          <div className="text-xs font-medium text-slate-500">Total Tasks</div>
          <div className="text-[28px] font-bold font-mono text-slate-900 mt-1">{totalCount}</div>
        </div>
        <div className="ws-card p-5">
          <div className="text-xs font-medium text-slate-500">Pending</div>
          <div className="text-[28px] font-bold font-mono text-[#F59E0B] mt-1">{pendingCount}</div>
        </div>
        <div className="ws-card p-5">
          <div className="text-xs font-medium text-slate-500">In Progress</div>
          <div className="text-[28px] font-bold font-mono text-[#4F46E5] mt-1">{inProgressCount}</div>
        </div>
        <div className="ws-card p-5">
          <div className="text-xs font-medium text-slate-500">Completed</div>
          <div className="text-[28px] font-bold font-mono text-[#059669] mt-1">{completedCount}</div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="ws-card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search Task ID, Robot ID, or coordinate..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/30"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'all', label: 'All' },
            { id: 'pending', label: 'Pending' },
            { id: 'in_flight', label: 'In Flight' },
            { id: 'done', label: 'Completed' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                statusFilter === f.id
                  ? 'bg-[#EEF2FF] text-[#4F46E5]'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tasks Table matching Screenshot 5 */}
      <div className="ws-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3.5 px-5">Task ID</th>
                <th className="py-3.5 px-4">Robot</th>
                <th className="py-3.5 px-4">Pickup</th>
                <th className="py-3.5 px-4">Destination</th>
                <th className="py-3.5 px-4">Priority</th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-4">Created</th>
                <th className="py-3.5 px-4">Started</th>
                <th className="py-3.5 px-4">Completed</th>
                <th className="py-3.5 px-4">Distance</th>
                <th className="py-3.5 px-4">Travel Time</th>
                <th className="py-3.5 px-4">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-[13px]">
              {filteredTasks.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-8 text-center text-slate-400">
                    No matching tasks found.
                  </td>
                </tr>
              ) : (
                filteredTasks.map((t) => {
                  const p = priorityBadge(t.priority_level);
                  const st = statusBadge(t.status);
                  const dist =
                    Math.abs(t.pickup[0] - t.dropoff[0]) + Math.abs(t.pickup[1] - t.dropoff[1]);
                  return (
                    <tr key={t.task_id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-3.5 px-5 font-semibold text-slate-900">
                        T{String(t.task_id).padStart(3, '0')}
                      </td>
                      <td className="py-3.5 px-4 font-medium text-slate-700">
                        {t.assigned_robot_id
                          ? `R${String(t.assigned_robot_id).padStart(3, '0')}`
                          : '—'}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-600">
                        {t.pickup[0]},{t.pickup[1]}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-600">
                        {t.dropoff[0]},{t.dropoff[1]}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium ${p.cls}`}>
                          {p.label}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium ${st.cls}`}>
                          {st.label}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-600">
                        T+{t.created_tick}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-500">
                        {t.assigned_tick !== null ? `T+${t.assigned_tick}` : '—'}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-500">
                        {t.completed_tick !== null ? `T+${t.completed_tick}` : '—'}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-600">{dist}</td>
                      <td className="py-3.5 px-4 font-mono text-slate-600">
                        {t.completion_time ?? 0}
                      </td>
                      <td className="py-3.5 px-4">
                        {t.status !== 'done' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await api.deleteOrder(t.task_id).catch(() => {});
                              await refresh();
                            }}
                            title="Cancel Order"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Assign Task Modal */}
      {assignOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="ws-card w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Assign Task</h3>
              <button type="button" onClick={() => setAssignOpen(false)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={handleAssignSubmit} className="space-y-3 text-xs">
              <label className="block text-slate-600">
                Assign Robot
                <select
                  value={form.robot_id}
                  onChange={(e) => setForm({ ...form, robot_id: e.target.value })}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                >
                  <option value="">Automatic Assignment</option>
                  {robots.map((r) => (
                    <option key={r.id} value={r.id}>
                      R{String(r.id).padStart(3, '0')} ({r.state})
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-slate-600">
                  Pickup Cell
                  <select
                    value={form.pickup}
                    onChange={(e) => setForm({ ...form, pickup: e.target.value })}
                    className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono"
                  >
                    {stations.pickups.map(([r, c]) => (
                      <option key={`p-${r}-${c}`} value={`${r},${c}`}>
                        ({r}, {c})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-slate-600">
                  Destination Cell
                  <select
                    value={form.dropoff}
                    onChange={(e) => setForm({ ...form, dropoff: e.target.value })}
                    className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono"
                  >
                    {stations.dropoffs.map(([r, c]) => (
                      <option key={`d-${r}-${c}`} value={`${r},${c}`}>
                        ({r}, {c})
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block text-slate-600">
                Priority
                <select
                  value={form.priority}
                  onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                >
                  <option value={1}>Low</option>
                  <option value={2}>Medium</option>
                  <option value={3}>High</option>
                  <option value={4}>Critical</option>
                </select>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAssignOpen(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4F46E5] text-white keep-white font-semibold"
                >
                  Create Task
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
