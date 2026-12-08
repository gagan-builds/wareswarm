'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Pause, Play } from 'lucide-react';
import { buildDemoGrid } from '../lib/offlineDemo';
import { getActiveCellTheme, getContrastLabelColor } from '../lib/theme';

interface DemoRobot {
  id: number;
  color: string;
  waypoints: [number, number][];
  stepIdx: number;
  x: number;
  y: number;
  carrying: boolean;
  waiting: boolean;
  colliding: boolean;
}

const ROUTES: [number, number][][] = [
  [[1, 2], [2, 2], [3, 2], [3, 3], [3, 4], [3, 3], [3, 2], [4, 2], [5, 2], [6, 2], [6, 3], [6, 4], [6, 5], [6, 6], [6, 7], [6, 8], [7, 8], [8, 8], [9, 8], [10, 8], [11, 8], [12, 8], [12, 7], [12, 6], [12, 5], [12, 4], [12, 3], [11, 3], [10, 3], [9, 3], [8, 3], [7, 3], [6, 3], [5, 3], [4, 3], [3, 3], [2, 3], [2, 2]],
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7], [6, 7], [6, 8], [6, 9], [5, 9], [6, 9], [6, 8], [6, 7], [7, 7], [8, 7], [9, 7], [10, 7], [11, 7], [12, 7], [12, 8], [11, 8], [10, 8], [9, 8], [8, 8], [7, 8], [6, 8], [5, 8], [4, 8], [3, 8], [2, 8], [2, 7]],
  [[1, 12], [2, 12], [3, 12], [4, 12], [5, 12], [6, 12], [6, 11], [6, 10], [6, 9], [6, 8], [6, 7], [6, 8], [6, 9], [6, 10], [6, 11], [6, 12], [7, 12], [8, 12], [9, 12], [10, 12], [11, 12], [12, 12], [12, 13], [11, 13], [10, 13], [9, 13], [8, 13], [7, 13], [6, 13], [5, 13], [4, 13], [3, 13], [2, 13], [2, 12]],
  [[1, 17], [2, 17], [3, 17], [4, 17], [5, 17], [6, 17], [6, 16], [6, 15], [5, 15], [6, 15], [6, 16], [6, 17], [7, 17], [8, 17], [9, 17], [10, 17], [11, 17], [12, 17], [12, 18], [11, 18], [10, 18], [9, 18], [8, 18], [7, 18], [6, 18], [5, 18], [4, 18], [3, 18], [2, 18], [2, 17]],
  [[1, 22], [2, 22], [3, 22], [4, 22], [5, 22], [6, 22], [6, 21], [6, 20], [5, 20], [6, 20], [6, 21], [7, 21], [8, 21], [9, 21], [10, 21], [11, 21], [12, 21], [11, 22], [10, 22], [9, 22], [8, 22], [7, 22], [6, 22], [5, 22], [4, 22], [3, 22], [2, 22]],
];

const ROBOT_COLORS = ['#3b82f6', '#f59e0b', '#14b8a6', '#ec4899', '#8b5cf6'];

/**
 * Interactive warehouse floor simulation preview rendered inside the homepage hero.
 */
export default function HomeDemoCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [mode, setMode] = useState<'swarm' | 'naive'>('swarm');
  const [paused, setPaused] = useState(false);
  const [stats, setStats] = useState({ deliveries: 0, collisions: 0, prevented: 0 });

  const modeRef = useRef(mode);
  const pausedRef = useRef(paused);
  modeRef.current = mode;
  pausedRef.current = paused;

  useEffect(() => {
    const grid = buildDemoGrid();
    const rows = grid.length;
    const cols = grid[0].length;

    const robots: DemoRobot[] = ROUTES.map((wp, idx) => ({
      id: idx + 1,
      color: ROBOT_COLORS[idx % ROBOT_COLORS.length],
      waypoints: wp,
      stepIdx: (idx * 3) % wp.length,
      x: wp[(idx * 3) % wp.length][1],
      y: wp[(idx * 3) % wp.length][0],
      carrying: false,
      waiting: false,
      colliding: false,
    }));

    let deliveries = 0;
    let collisions = 0;
    let prevented = 0;

    const tickTimer = setInterval(() => {
      if (pausedRef.current) return;

      const occupied = new Set<string>();
      robots.forEach((r) => {
        const [cr, cc] = r.waypoints[r.stepIdx];
        occupied.add(`${cr},${cc}`);
      });

      const reservedNext = new Set<string>();

      for (const r of robots) {
        const nextIdx = (r.stepIdx + 1) % r.waypoints.length;
        const [nr, nc] = r.waypoints[nextIdx];
        const key = `${nr},${nc}`;

        r.waiting = false;
        r.colliding = false;

        if (modeRef.current === 'swarm') {
          if (reservedNext.has(key) || (occupied.has(key) && key !== `${r.waypoints[r.stepIdx][0]},${r.waypoints[r.stepIdx][1]}`)) {
            r.waiting = true;
            prevented += 1;
            const [cr, cc] = r.waypoints[r.stepIdx];
            reservedNext.add(`${cr},${cc}`);
            continue;
          }
          reservedNext.add(key);
        } else {
          if (reservedNext.has(key)) {
            r.colliding = true;
            collisions += 1;
          }
          reservedNext.add(key);
        }

        r.stepIdx = nextIdx;
        const cellType = grid[nr]?.[nc] ?? 0;
        if (cellType === 2) r.carrying = true;
        if (cellType === 3 && r.carrying) {
          r.carrying = false;
          deliveries += 1;
        }
      }

      setStats({ deliveries, collisions, prevented });
    }, 420);

    let rafId = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const cw = canvas.width;
          const ch = canvas.height;
          const CELL = Math.floor(Math.min(cw / cols, ch / rows));
          const ox = Math.floor((cw - CELL * cols) / 2);
          const oy = Math.floor((ch - CELL * rows) / 2);

          const t = getActiveCellTheme();
          ctx.fillStyle = t.floor;
          ctx.fillRect(0, 0, cw, ch);

          const colors: Record<number, string> = {
            0: t.floor,
            1: t.shelf,
            2: t.pickup,
            3: t.dropoff,
            4: t.charging,
          };
          const edges: Record<number, string> = {
            0: t.gridLine,
            1: t.shelfBorder,
            2: t.pickupBorder,
            3: t.dropoffBorder,
            4: t.chargingBorder,
          };

          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const ct = grid[r][c];
              const x = ox + c * CELL;
              const y = oy + r * CELL;
              ctx.fillStyle = colors[ct] ?? t.floor;
              ctx.fillRect(x, y, CELL, CELL);
              ctx.strokeStyle = edges[ct] ?? t.gridLine;
              ctx.lineWidth = ct === 0 ? 0.5 : 1.0;
              ctx.strokeRect(x + 0.5, y + 0.5, CELL - 1, CELL - 1);

              if (ct > 1 && CELL >= 10) {
                ctx.fillStyle = '#ffffff';
                ctx.font = `600 ${Math.max(8, Math.floor(CELL * 0.44))}px sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                const lbl = ct === 2 ? 'P' : ct === 3 ? 'D' : 'C';
                ctx.fillText(lbl, x + CELL / 2, y + CELL / 2);
              }
            }
          }

          for (const r of robots) {
            ctx.beginPath();
            ctx.strokeStyle = `${r.color}38`;
            ctx.lineWidth = 1.5;
            ctx.setLineDash([4, 4]);
            for (let k = 0; k < 6; k++) {
              const [wr, wc] = r.waypoints[(r.stepIdx + k) % r.waypoints.length];
              const px = ox + wc * CELL + CELL / 2;
              const py = oy + wr * CELL + CELL / 2;
              if (k === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.stroke();
            ctx.setLineDash([]);
          }

          for (const r of robots) {
            const [tr, tc] = r.waypoints[r.stepIdx];
            r.x += (tc - r.x) * 0.2;
            r.y += (tr - r.y) * 0.2;

            const cx = ox + r.x * CELL + CELL / 2;
            const cy = oy + r.y * CELL + CELL / 2;
            const rad = Math.max(5, CELL * 0.36);

            if (r.colliding) {
              ctx.beginPath();
              ctx.arc(cx, cy, rad + 4, 0, Math.PI * 2);
              ctx.strokeStyle = '#ef4444';
              ctx.lineWidth = 2.5;
              ctx.stroke();
            } else if (r.waiting) {
              ctx.beginPath();
              ctx.arc(cx, cy, rad + 3.5, 0, Math.PI * 2);
              ctx.strokeStyle = '#f59e0b';
              ctx.lineWidth = 2;
              ctx.stroke();
            } else if (r.carrying) {
              ctx.beginPath();
              ctx.arc(cx, cy, rad + 3, 0, Math.PI * 2);
              ctx.strokeStyle = '#22c55e';
              ctx.lineWidth = 2;
              ctx.stroke();
            }

            ctx.beginPath();
            ctx.arc(cx, cy, rad, 0, Math.PI * 2);
            ctx.fillStyle = r.color;
            ctx.fill();
            ctx.strokeStyle = '#ffffff55';
            ctx.lineWidth = 1;
            ctx.stroke();

            if (CELL >= 12) {
              ctx.fillStyle = getContrastLabelColor(r.color);
              ctx.font = `600 ${Math.max(8, Math.floor(CELL * 0.3))}px sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(`R${r.id}`, cx, cy);
            }
          }
        }
      }
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);

    return () => {
      clearInterval(tickTimer);
      cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div className="w-full bg-surface border border-subtle rounded-md overflow-hidden">
      {/* Window Header */}
      <div className="px-3.5 py-2.5 border-b border-subtle flex flex-wrap items-center justify-between gap-2 bg-surface-2">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-success" />
          <span className="text-xs font-medium text-ink">Live fleet simulation preview</span>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded border border-subtle bg-surface p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setMode('swarm');
                setStats({ deliveries: 0, collisions: 0, prevented: 0 });
              }}
              className={`px-2.5 py-1 rounded-sm font-medium transition-colors duration-150 ${
                mode === 'swarm' ? 'bg-accent text-white' : 'text-muted hover:text-ink'
              }`}
            >
              Coordinated (Swarm)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('naive');
                setStats({ deliveries: 0, collisions: 0, prevented: 0 });
              }}
              className={`px-2.5 py-1 rounded-sm font-medium transition-colors duration-150 ${
                mode === 'naive' ? 'bg-danger text-white' : 'text-muted hover:text-ink'
              }`}
            >
              Uncoordinated (Naive)
            </button>
          </div>

          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? 'Play preview' : 'Pause preview'}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-subtle bg-surface hover:bg-surface-2 text-xs text-ink font-medium transition-colors duration-150"
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            <span>{paused ? 'Play' : 'Pause'}</span>
          </button>
        </div>
      </div>

      {/* Simulation Viewport */}
      <div className="relative w-full aspect-[24/14] bg-background">
        <canvas ref={canvasRef} width={720} height={420} className="w-full h-full" />
      </div>

      {/* Compact Telemetry Strip */}
      <div className="px-3.5 py-2 border-t border-subtle flex flex-wrap items-center justify-between gap-3 text-xs bg-surface">
        <div className="flex flex-wrap items-center gap-5 font-mono">
          <span className="text-muted">
            Deliveries: <span className="text-success font-medium">{stats.deliveries}</span>
          </span>
          <span className="text-muted">
            Collisions:{' '}
            <span className={stats.collisions > 0 ? 'text-danger font-medium' : 'text-success font-medium'}>
              {stats.collisions}
            </span>
          </span>
          <span className="text-muted">
            Conflicts prevented: <span className="text-accent font-medium">{stats.prevented}</span>
          </span>
        </div>

        <Link
          href="/simulator"
          className="text-xs font-medium text-accent hover:underline inline-flex items-center gap-1"
        >
          <span>Open full workspace</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>
    </div>
  );
}
