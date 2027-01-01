'use client';

import React from 'react';
import type { RobotData } from '../lib/types';

interface Props {
  robots: RobotData[];
  selectedRobotId: number | null;
  onSelectRobot: (id: number) => void;
}

export default function RobotStateTable({ robots, selectedRobotId, onSelectRobot }: Props) {
  const parkedCount = robots.filter((r) => r.parked).length;

  const fmtCell = (rc: [number, number] | null | undefined) =>
    rc ? `(${rc[1]},${rc[0]})` : '—';

  const getActionText = (r: RobotData) => {
    if (r.action_label) return r.action_label;
    return r.state.replace(/_/g, ' ');
  };

  const getRowStyle = (r: RobotData) => {
    if (r.in_deadlock || r.action_label === 'Deadlock') {
      return 'bg-rose-50 text-rose-700 hover:bg-rose-100/80';
    }
    if (r.in_bay || r.action_label === 'In bay' || r.action_label === 'Yielding' || r.state === 'charging') {
      return 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100/80';
    }
    if (r.state === 'waiting' || r.action_label === 'Wait') {
      return 'bg-amber-50 text-amber-800 hover:bg-amber-100/80';
    }
    if (selectedRobotId === r.id) {
      return 'bg-indigo-50 text-indigo-800 hover:bg-indigo-100/80';
    }
    return 'hover:bg-slate-50 text-slate-700';
  };

  return (
    <div className="bg-white dark:bg-[#11141C] border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          Robot state
        </span>
        <span className="text-[11px] font-mono text-slate-500">
          {parkedCount} parked / {robots.length}
        </span>
      </div>

      <div className="overflow-x-auto max-h-[270px] overflow-y-auto">
        <table className="w-full text-[11.5px] border-collapse">
          <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-[10.5px] text-slate-500 font-medium">
            <tr>
              <th className="text-left py-1.5 px-2.5">Robot</th>
              <th className="text-left py-1.5 px-1.5">Order</th>
              <th className="text-left py-1.5 px-1.5">Cell</th>
              <th className="text-left py-1.5 px-1.5">Next</th>
              <th className="text-left py-1.5 px-1.5">Action</th>
              <th className="text-right py-1.5 px-2.5">Battery</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
            {robots.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-4 text-center text-slate-400">
                  No robots loaded
                </td>
              </tr>
            ) : (
              robots.map((r) => {
                const action = getActionText(r);
                const blocked =
                  r.in_deadlock ||
                  r.state === 'waiting' ||
                  r.state === 'blocked' ||
                  r.loading ||
                  r.unloading ||
                  r.in_bay;
                const reqCell = r.requested_next;
                const appCell = r.approved_next;
                const nextDisplay = blocked
                  ? appCell
                    ? fmtCell(appCell)
                    : '—'
                  : r.path && r.path.length > 0
                  ? fmtCell(r.path[0])
                  : '—';
                const reqHint =
                  blocked && reqCell && (!appCell || reqCell[0] !== appCell[0] || reqCell[1] !== appCell[1])
                    ? `Requested ${fmtCell(reqCell)} (held)`
                    : undefined;

                return (
                  <tr
                    key={r.id}
                    onClick={() => onSelectRobot(r.id)}
                    className={`cursor-pointer transition-colors ${getRowStyle(r)}`}
                    title={reqHint}
                  >
                    <td className="py-1.5 px-2.5 font-semibold">
                      R{String(r.id).padStart(3, '0')}
                    </td>
                    <td className="py-1.5 px-1.5">
                      {r.task_id ? `T${String(r.task_id).padStart(3, '0')}` : '—'}
                    </td>
                    <td className="py-1.5 px-1.5">({r.col},{r.row})</td>
                    <td className="py-1.5 px-1.5">
                      <span>{nextDisplay}</span>
                      {reqHint && (
                        <span className="ml-1 text-[9.5px] opacity-70" title={reqHint}>
                          [{fmtCell(reqCell)}]
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 px-1.5 font-sans font-medium">{action}</td>
                    <td className="py-1.5 px-2.5 text-right">
                      {Math.round(r.battery_pct ?? 100)}%
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
