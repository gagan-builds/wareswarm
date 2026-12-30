'use client';

import React, { useMemo } from 'react';
import { Network, ShieldCheck, RefreshCw, Lock, Layers, Clock } from 'lucide-react';
import { useSimContext } from '../../lib/SimContext';
import { api } from '../../lib/api';
import WarehouseCanvas from '../../components/WarehouseCanvas';

export default function SwarmCoordinationPage() {
  const { state, refresh, selectedRobotId, setSelectedRobotId } = useSimContext();
  const robots = state?.robots ?? [];
  const reservations = state?.debug_overlay?.reservations ?? [];
  const waitEdges = state?.debug_overlay?.wait_edges ?? [];
  const waitingRobots = robots.filter((r) => r.state === 'waiting' || r.state === 'blocked');
  const coordMode = state?.coordination ?? 'swarm';

  const resolutionEvents = useMemo(
    () =>
      (state?.events || [])
        .filter((e) =>
          ['conflict_resolved', 'deadlock_resolved', 'collision', 'replan'].includes(e.type)
        )
        .slice(-10)
        .reverse(),
    [state?.events]
  );

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-3xl">
          <h2 className="text-[20px] font-semibold text-slate-900">Swarm Coordination</h2>
          <p className="text-[13px] text-slate-500 mt-1">
            A central coordinator tracks every robot&apos;s position, next move, and reserved cells each tick. Conflicts are resolved by priority; prolonged waits trigger re-planning; circular waits trigger deadlock resolution.
          </p>
        </div>

        <div className="flex items-center gap-2 bg-white border border-slate-200 p-1 rounded-xl">
          <button
            type="button"
            onClick={async () => {
              await api.configure({ coordination: 'swarm' });
              await refresh();
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              coordMode === 'swarm' ? 'bg-[#4F46E5] text-white keep-white' : 'text-slate-600'
            }`}
          >
            SWARM (Coordinated)
          </button>
          <button
            type="button"
            onClick={async () => {
              await api.configure({ coordination: 'naive' });
              await refresh();
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              coordMode === 'naive' ? 'bg-amber-500 text-white keep-white' : 'text-slate-600'
            }`}
          >
            NAIVE (Uncoordinated)
          </button>
        </div>
      </div>

      {/* 4 Summary Cards matching Screenshot 7 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="ws-card p-5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <Network className="w-4 h-4 text-[#4F46E5]" />
            <span>Coordinated</span>
          </div>
          <div className="text-[28px] font-bold font-mono text-slate-900 mt-1.5">
            {robots.length}
          </div>
        </div>

        <div className="ws-card p-5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <ShieldCheck className="w-4 h-4 text-[#059669]" />
            <span>Prevented</span>
          </div>
          <div className="text-[28px] font-bold font-mono text-[#059669] mt-1.5">
            {state?.metrics?.collisions_prevented ?? 0}
          </div>
          <div className="text-[11px] text-slate-400">
            {state?.metrics?.collision_count ?? 0} actual collisions
          </div>
        </div>

        <div className="ws-card p-5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <RefreshCw className="w-4 h-4 text-[#F59E0B]" />
            <span>Re-plans</span>
          </div>
          <div className="text-[28px] font-bold font-mono text-[#F59E0B] mt-1.5">
            {state?.metrics?.replan_count ?? 0}
          </div>
        </div>

        <div className="ws-card p-5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <Lock className="w-4 h-4 text-[#EF4444]" />
            <span>Deadlocks</span>
          </div>
          <div className="text-[28px] font-bold font-mono text-[#EF4444] mt-1.5">
            {state?.metrics?.deadlocks_detected ?? 0}
          </div>
          <div className="text-[11px] text-slate-400">
            {state?.metrics?.deadlocks_resolved ?? 0} recovered
          </div>
        </div>
      </div>

      {/* Main Two-Column Split matching Screenshot 7 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 ws-card p-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 pb-2.5 mb-2 border-b border-slate-100">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#F1F5F9] border border-slate-300" /> Empty
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#1E293B]" /> Wall
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#CBD5E1]" /> Storage
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#34D399]" /> Pickup
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#38BDF8]" /> Delivery
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#A5B4FC]" /> Reserved / Path
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#8B5CF6]" /> Robot
            </span>
          </div>

          <div className="h-[480px] rounded-xl overflow-hidden bg-slate-50">
            <WarehouseCanvas
              state={state}
              onCellClick={() => {}}
              clickMode="none"
              selectedRobotId={selectedRobotId}
              onSelectRobot={(id) => setSelectedRobotId(id)}
              showDebugger
              showTrail
            />
          </div>
        </div>

        {/* Right Side Cards: Reservations, Waiting Robots & Events */}
        <div className="lg:col-span-4 space-y-4">
          <div className="ws-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-800 flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#4F46E5]" />
                <span>Reserved Cells (this tick)</span>
              </h3>
              <span className="font-mono text-xs text-slate-400">{reservations.length}</span>
            </div>
            {reservations.length === 0 ? (
              <p className="text-xs text-slate-400">No active reservations.</p>
            ) : (
              <div className="max-h-40 overflow-y-auto space-y-1.5 text-xs font-mono">
                {reservations.slice(0, 12).map((res, idx) => (
                  <div
                    key={`${res.row}-${res.col}-${res.t_offset}-${idx}`}
                    className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-slate-50"
                  >
                    <span>
                      ({res.row}, {res.col}) t+{res.t_offset}
                    </span>
                    <span className="text-[#4F46E5] font-semibold">
                      R{String(res.robot_id).padStart(3, '0')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="ws-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-800 flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-500" />
                <span>Waiting &amp; Conflict Edges</span>
              </h3>
              <span className="font-mono text-xs text-slate-400">
                {waitingRobots.length + waitEdges.length}
              </span>
            </div>
            {waitingRobots.length === 0 && waitEdges.length === 0 ? (
              <p className="text-xs text-slate-400">No robots currently waiting.</p>
            ) : (
              <div className="space-y-2 text-xs">
                {waitingRobots.map((r) => (
                  <div key={r.id} className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/80">
                    <div className="font-semibold text-amber-900">
                      R{String(r.id).padStart(3, '0')} waiting ({r.waiting_ticks} ticks)
                    </div>
                    <div className="text-amber-800 mt-0.5">
                      {r.decision?.summary || 'Yielding right-of-way to higher-priority path reservation'}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="ws-card p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-800">
              Conflict &amp; Deadlock Resolution Log
            </h3>
            {resolutionEvents.length === 0 ? (
              <p className="text-xs text-slate-400">Zero conflicts recorded yet.</p>
            ) : (
              <div className="max-h-44 overflow-y-auto space-y-1.5 text-xs">
                {resolutionEvents.map((ev, idx) => (
                  <div key={`${ev.tick}-${idx}`} className="px-2.5 py-1.5 rounded-lg bg-slate-50 flex justify-between">
                    <span className="capitalize text-slate-700">{ev.type.replace(/_/g, ' ')}</span>
                    <span className="font-mono text-slate-400">T+{ev.tick}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
