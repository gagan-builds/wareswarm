'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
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

const ROBOT_COLORS = ['#06b6d4', '#f59e0b', '#a855f7', '#ec4899', '#38bdf8'];

/**
 * Interactive animated warehouse demonstration for the homepage.
 * Allows visitors to toggle between SWARM (coordinated) and NAIVE (uncoordinated)
 * modes right on the landing page to observe congestion and collision prevention.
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
    let isVisible = true;

    // Cache static warehouse grid on an offscreen canvas so scroll & 60fps robot frames stay lightweight
    const bgCanvas = document.createElement('canvas');
    let bgCacheKey = '';

    // Advance discrete ticks every 420ms (only when visible and tab active)
    const tickTimer = setInterval(() => {
      if (pausedRef.current || !isVisible || document.hidden) return;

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

    // Smooth 60fps canvas animation loop (automatically yields when scrolled offscreen)
    let rafId = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      if (canvas && isVisible) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const cw = canvas.width;
          const ch = canvas.height;
          const CELL = Math.floor(Math.min(cw / cols, ch / rows));
          const ox = Math.floor((cw - CELL * cols) / 2);
          const oy = Math.floor((ch - CELL * rows) / 2);

          const t = getActiveCellTheme();
          const nextKey = `${cw}x${ch}:${t.floor}`;
          if (bgCacheKey !== nextKey) {
            bgCanvas.width = cw;
            bgCanvas.height = ch;
            const bgCtx = bgCanvas.getContext('2d');
            if (bgCtx) {
              bgCtx.fillStyle = t.floor;
              bgCtx.fillRect(0, 0, cw, ch);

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
                  bgCtx.fillStyle = colors[ct] ?? t.floor;
                  bgCtx.fillRect(x, y, CELL, CELL);
                  bgCtx.strokeStyle = edges[ct] ?? t.gridLine;
                  bgCtx.lineWidth = ct === 0 ? 0.5 : 1.0;
                  bgCtx.strokeRect(x + 0.5, y + 0.5, CELL - 1, CELL - 1);

                  if (ct > 1 && CELL >= 10) {
                    bgCtx.fillStyle = '#ffffff';
                    bgCtx.font = `bold ${Math.max(8, Math.floor(CELL * 0.45))}px sans-serif`;
                    bgCtx.textAlign = 'center';
                    bgCtx.textBaseline = 'middle';
                    const lbl = ct === 2 ? 'P' : ct === 3 ? 'D' : 'C';
                    bgCtx.fillText(lbl, x + CELL / 2, y + CELL / 2);
                  }
                }
              }
              bgCacheKey = nextKey;
            }
          }

          ctx.drawImage(bgCanvas, 0, 0);

          // Planned preview traces
          for (const r of robots) {
            ctx.beginPath();
            ctx.strokeStyle = `${r.color}33`;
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

          // Smooth LERP robots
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
              ctx.strokeStyle = '#10b981';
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
              ctx.font = `bold ${Math.max(8, Math.floor(CELL * 0.3))}px sans-serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(`R${r.id}`, cx, cy);
            }
          }
        }
      }
      if (isVisible) {
        rafId = requestAnimationFrame(draw);
      } else {
        rafId = 0;
      }
    };

    const observer = typeof IntersectionObserver !== 'undefined' && canvasRef.current
      ? new IntersectionObserver((entries) => {
          isVisible = Boolean(entries[0]?.isIntersecting);
          if (isVisible && rafId === 0) {
            rafId = requestAnimationFrame(draw);
          }
        }, { threshold: 0.05 })
      : null;

    if (observer && canvasRef.current) {
      observer.observe(canvasRef.current);
    }

    rafId = requestAnimationFrame(draw);

    return () => {
      clearInterval(tickTimer);
      if (rafId) cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, []);

  return (
    <div className="w-full bg-surface border border-surface-2 rounded-2xl p-4 sm:p-5 shadow-2xl">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 animate-pulse" />
          <span className="text-xs font-bold text-white uppercase tracking-wider">
            Interactive Live Preview — Swarm vs Naive Coordination
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-surface-2 p-0.5 border border-gray-700 text-xs">
            <button
              type="button"
              onClick={() => {
                setMode('swarm');
                setStats({ deliveries: 0, collisions: 0, prevented: 0 });
              }}
              className={`px-3 py-1 rounded-md font-bold transition-colors ${
                mode === 'swarm' ? 'bg-emerald-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              SWARM (Coordinated)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('naive');
                setStats({ deliveries: 0, collisions: 0, prevented: 0 });
              }}
              className={`px-3 py-1 rounded-md font-bold transition-colors ${
                mode === 'naive' ? 'bg-rose-600 text-white' : 'text-gray-400 hover:text-white'
              }`}
            >
              NAIVE (Uncoordinated)
            </button>
          </div>

          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className="px-2.5 py-1 rounded-lg bg-surface-2 hover:bg-gray-700 border border-gray-700 text-xs text-gray-200 font-semibold"
          >
            {paused ? '▶ Play' : '⏸ Pause'}
          </button>
        </div>
      </div>

      <div className="relative w-full aspect-[24/14] max-h-[380px] rounded-xl overflow-hidden border border-gray-800 bg-[#0a0e1a]">
        <canvas ref={canvasRef} width={720} height={420} className="w-full h-full" />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-4 font-mono">
          <span className="text-gray-400">
            Deliveries: <b className="text-emerald-400">{stats.deliveries}</b>
          </span>
          <span className="text-gray-400">
            Collisions:{' '}
            <b className={stats.collisions > 0 ? 'text-rose-400' : 'text-emerald-400'}>
              {stats.collisions}
            </b>
          </span>
          <span className="text-gray-400">
            Conflicts Prevented: <b className="text-sky-400">{stats.prevented}</b>
          </span>
        </div>

        <Link
          href="/simulator"
          className="text-xs font-bold text-accent hover:underline flex items-center gap-1"
        >
          <span>Open Full 30-Robot Simulator</span>
          <span>→</span>
        </Link>
      </div>
    </div>
  );
}
