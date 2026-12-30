'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Plus,
  BatteryCharging,
  MapPin,
  RefreshCw,
  Clock,
  Eye,
  Edit3,
  Trash2,
  X,
  Info,
} from 'lucide-react';
import { useSimContext } from '../../lib/SimContext';
import { api } from '../../lib/api';
import type { RobotData } from '../../lib/types';

function formatAlgoName(p?: string) {
  const m: Record<string, string> = {
    astar: 'A*',
    dijkstra: 'Dijkstra',
    space_time_astar: 'Space-Time A*',
    cbs: 'CBS',
    bfs: 'BFS',
    weighted_astar: 'Weighted A*',
    dstar_lite: 'D* Lite',
  };
  return m[p || 'astar'] || (p || 'A*');
}

function getStatusPill(state: string, failed?: boolean) {
  if (failed) return 'bg-rose-50 text-rose-700';
  switch (state) {
    case 'assigned':
      return 'bg-[#EEF2FF] text-[#4F46E5]';
    case 'moving_to_pickup':
    case 'carrying':
    case 'moving_to_dropoff':
      return 'bg-emerald-50 text-emerald-700';
    case 'waiting':
    case 'replanning':
      return 'bg-amber-50 text-amber-700';
    case 'charging':
      return 'bg-sky-50 text-sky-700';
    case 'blocked':
      return 'bg-rose-50 text-rose-700';
    default:
      return 'bg-slate-100 text-slate-600';
  }
}

export default function RobotsPage() {
  const router = useRouter();
  const { state, refresh, setSelectedRobotId } = useSimContext();
  const robots = state?.robots ?? [];
  const tasks = state?.tasks ?? [];
  const planner = state?.config?.planner ?? 'astar';

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [detailRobot, setDetailRobot] = useState<RobotData | null>(null);
  const [editingRobot, setEditingRobot] = useState<RobotData | null>(null);
  const [editForm, setEditForm] = useState({ name: '', priority: 2, battery_pct: 100 });

  const handleAddRobot = async () => {
    setBusy(true);
    try {
      await api.addRobot();
      await refresh();
      setNotice('New robot spawned onto warehouse floor.');
    } catch (e: any) {
      setNotice(e?.message || 'Unable to place new robot.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenEdit = (r: RobotData) => {
    setEditingRobot(r);
    setEditForm({
      name: r.name || `R${String(r.id).padStart(3, '0')}`,
      priority: r.priority ?? 2,
      battery_pct: Math.round(r.battery_pct ?? 100),
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRobot) return;
    try {
      await api.editRobot(editingRobot.id, editForm);
      setEditingRobot(null);
      await refresh();
      setNotice(`Updated R${String(editingRobot.id).padStart(3, '0')}.`);
    } catch (err: any) {
      setNotice(err?.message || 'Update failed.');
    }
  };

  const handleRemove = async (robotId: number) => {
    try {
      await api.removeRobot(robotId);
      await refresh();
      setNotice(`Removed R${String(robotId).padStart(3, '0')} from active fleet.`);
    } catch (err: any) {
      setNotice(err?.message || 'Failed to remove robot.');
    }
  };

  const prioLabel = (p?: number) =>
    p === 4 ? 'Critical' : p === 3 ? 'High' : p === 1 ? 'Low' : 'Medium';

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-[20px] font-semibold text-slate-900">Robot Fleet</h2>
          <p className="text-[13px] text-slate-500">
            Each robot has a unique auto-generated ID (R00x). Click a robot to inspect it on the map.
          </p>
        </div>
        <button
          type="button"
          onClick={handleAddRobot}
          disabled={busy}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white keep-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-60"
        >
          <Plus className="w-4 h-4" />
          <span>{busy ? 'Adding...' : 'Add Robot'}</span>
        </button>
      </div>

      {notice && (
        <div className="px-4 py-2.5 rounded-xl bg-[#EEF2FF] border border-indigo-200 text-xs font-medium text-[#4F46E5] flex items-center justify-between">
          <span className="inline-flex items-center gap-2">
            <Info className="w-4 h-4" /> {notice}
          </span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Three-column Card Grid matching Screenshot 4 */}
      {robots.length === 0 ? (
        <div className="ws-card p-10 text-center text-sm text-slate-400">
          No robots currently active. Click &quot;Add Robot&quot; or start a scenario in Warehouse Simulation.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {robots.map((r) => {
            const code = `R${String(r.id).padStart(3, '0')}`;
            const numBadge = String(r.id).padStart(3, '0');
            const taskObj = r.task_id ? tasks.find((t) => t.task_id === r.task_id) : undefined;
            const prioText = taskObj?.priority_level
              ? taskObj.priority_level.charAt(0).toUpperCase() + taskObj.priority_level.slice(1)
              : prioLabel(r.priority);

            return (
              <div key={r.id} className="ws-card p-5 flex flex-col justify-between gap-4">
                <div>
                  {/* Card Top */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div
                        className="w-11 h-11 rounded-xl flex items-center justify-center text-sm font-bold text-white keep-white shadow-sm shrink-0"
                        style={{ backgroundColor: r.failed ? '#64748B' : '#4F46E5' }}
                      >
                        {numBadge}
                      </div>
                      <div>
                        <div className="text-[15px] font-bold text-slate-900">{code}</div>
                        <div className="text-xs text-slate-400">
                          {r.name && r.name !== code ? r.name : code} · {formatAlgoName(planner)}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold capitalize ${getStatusPill(
                        r.state,
                        r.failed
                      )}`}
                    >
                      {r.failed ? 'Disabled' : r.state.replace(/_/g, ' ')}
                    </span>
                  </div>

                  {/* Card Details */}
                  <div className="mt-4 space-y-2 text-[12.5px]">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Position</span>
                      <span className="font-mono font-semibold text-slate-800">
                        ({r.row}, {r.col})
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Start</span>
                      <span className="font-mono font-semibold text-slate-800">
                        {r.start_pos ? `(${r.start_pos[0]}, ${r.start_pos[1]})` : `(${r.row}, ${r.col})`}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Destination</span>
                      <span className="font-mono font-semibold text-slate-800">
                        {r.goal ? `(${r.goal[0]}, ${r.goal[1]})` : '—'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Task</span>
                      <span className="font-semibold text-slate-800">
                        {r.task_id ? `T${String(r.task_id).padStart(3, '0')}` : 'Unassigned'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Priority</span>
                      <span className="font-semibold text-slate-800">{prioText}</span>
                    </div>
                  </div>

                  {/* Compact Telemetry Footer */}
                  <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-[11.5px] text-slate-500">
                    <span className="inline-flex items-center gap-1 font-mono">
                      <BatteryCharging className="w-3.5 h-3.5 text-slate-400" />
                      {Math.round(r.battery_pct ?? 100)}%
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" />
                      {Math.round(r.metrics?.total_distance ?? 0)} cells
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono">
                      <RefreshCw className="w-3.5 h-3.5 text-slate-400" />
                      {r.replan_count ?? 0}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {r.metrics?.total_wait ?? 0}
                    </span>
                  </div>
                </div>

                {/* Action Strip */}
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRobotId(r.id);
                      router.push('/simulator');
                    }}
                    className="w-full py-2 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition-colors"
                  >
                    {r.task_id ? 'View on Map / Assign New Task' : 'Assign New Task'}
                  </button>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setDetailRobot(r)}
                      className="inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg border border-slate-200 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                    >
                      <Eye className="w-3 h-3" /> Details
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenEdit(r)}
                      className="inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg border border-slate-200 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                    >
                      <Edit3 className="w-3 h-3" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemove(r.id)}
                      className="inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg border border-rose-200 text-[11px] font-medium text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="w-3 h-3" /> Remove
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Details Modal */}
      {detailRobot && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="ws-card w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                R{String(detailRobot.id).padStart(3, '0')} Telemetry
              </h3>
              <button type="button" onClick={() => setDetailRobot(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500">Operational State</span>
                <span className="font-semibold capitalize">{detailRobot.state.replace(/_/g, ' ')}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500">Battery / Energy Used</span>
                <span className="font-mono">
                  {(detailRobot.battery_pct ?? 100).toFixed(1)}% · {(detailRobot.energy_consumed_wh ?? 0).toFixed(2)} Wh
                </span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500">Tasks Completed</span>
                <span className="font-mono">{detailRobot.metrics?.tasks_done ?? 0}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-500">Active Decision</span>
                <span className="text-right max-w-[220px]">
                  {detailRobot.decision?.summary || 'Nominal operation'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {editingRobot && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="ws-card w-full max-w-sm p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Edit R{String(editingRobot.id).padStart(3, '0')}
              </h3>
              <button type="button" onClick={() => setEditingRobot(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-3 text-xs">
              <label className="block text-slate-600">
                Robot Name
                <input
                  type="text"
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </label>
              <label className="block text-slate-600">
                Priority Level
                <select
                  value={editForm.priority}
                  onChange={(e) => setEditForm({ ...editForm, priority: Number(e.target.value) })}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                >
                  <option value={1}>1 - Low</option>
                  <option value={2}>2 - Medium</option>
                  <option value={3}>3 - High</option>
                  <option value={4}>4 - Critical</option>
                </select>
              </label>
              <label className="block text-slate-600">
                Battery (%)
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={editForm.battery_pct}
                  onChange={(e) => setEditForm({ ...editForm, battery_pct: Number(e.target.value) })}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 font-mono"
                />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingRobot(null)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4F46E5] text-white keep-white font-semibold"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
