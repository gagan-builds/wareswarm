/**
 * Purpose: High-performance 2D HTML5 Canvas renderer for warehouse visualization and fleet animation.
 * Role in the project: Visual presentation layer that transforms discrete backend grid coordinates into a smooth 60 FPS animation.
 * Key contents: WarehouseCanvas component, coordinate transformation math, sub-tick continuous LERP position interpolation, layered canvas drawing pipeline, interactive click hit-testing.
 * Talks to: frontend/lib/types.ts (SimState), parent page frontend/app/simulator/page.tsx.
 *
 * Canvas Coordinate Conversion & Layer Architecture:
 * 1. Grid-to-Pixel Coordinate Conversion:
 *    - CELL = Math.floor(Math.min(canvas.width / grid.width, canvas.height / grid.height)) computes the square cell pixel size.
 *    - offsetX = (canvas.width - CELL * grid.width) / 2 and offsetY = (canvas.height - CELL * grid.height) / 2 center the grid.
 *    - A grid cell at (row, col) maps to top-left pixel (offsetX + col * CELL, offsetY + row * CELL) and center (offsetX + col * CELL + CELL / 2, offsetY + row * CELL + CELL / 2).
 *    - Mouse clicks at (clientX, clientY) convert back to grid coordinates via col = Math.floor((px - offsetX) / CELL) and row = Math.floor((py - offsetY) / CELL).
 *
 * 2. Drawing Order of Layers (Back to Front):
 *    - Layer 1: Floor canvas clear (#0a0e1a dark background).
 *    - Layer 2: Warehouse grid floor cells and borders (Free, Obstacle shelves, Storage pickup, Dropoff workstations, Charging pads).
 *    - Layer 3: Cell zone typography labels ('P', 'D', 'C').
 *    - Layer 4: Robot trajectory paths (translucent dashed route lines) and goal target diamonds.
 *    - Layer 5: Ambient ground drop-shadows beneath each robot.
 *    - Layer 6: Status halos (emerald glow when carrying cargo, amber dashed ring when waiting, purple ring when replanning, red ring when blocked).
 *    - Layer 7: Robot AGV circular chassis with directional heading indicators.
 *    - Layer 8: Cargo container boxes mounted on top of carrying robots.
 *    - Layer 9: Upright robot numerical ID badges.
 */
'use client';

import { useRef, useEffect, useCallback } from 'react';
import type { ManualPickDraft, SimState } from '../lib/types';
import type { ReplayVisualState } from './AlgorithmInspector';
import { getActiveCellTheme, getContrastLabelColor } from '../lib/theme';

interface RobotRenderState {
  x: number; // floating point col
  y: number; // floating point row
  angle: number; // heading radians
}

interface Props {
  state: SimState | null;
  onCellClick: (row: number, col: number) => void;
  clickMode: string;
  selectedRobotId?: number | null;
  onSelectRobot?: (id: number | null) => void;
  manualDraft?: ManualPickDraft;
  zoom?: number;
  pan?: { x: number; y: number };
  onZoomChange?: (z: number) => void;
  onPanChange?: (p: { x: number; y: number }) => void;
  panMode?: boolean;
  heatmapMode?: 'none' | 'movement' | 'waiting' | 'deadlock' | 'energy' | 'charging' | 'congestion' | 'conflicts';
  heatmapOpacity?: number;
  showDebugger?: boolean;
  showTrail?: boolean;
  showPaths?: boolean;
  showSearch?: boolean;
  replayVisual?: ReplayVisualState | null;
  onHoverCell?: (info: { row: number; col: number; heatValue: number; waitTicks: number; conflictCount: number } | null) => void;
}

/**
 * Interactive warehouse floor canvas component.
 * Executes a continuous requestAnimationFrame loop at 60 FPS with exponential position interpolation (LERP)
 * so robots glide fluidly between grid cells rather than jumping discretely.
 */
export default function WarehouseCanvas({
  state,
  onCellClick,
  clickMode,
  selectedRobotId,
  onSelectRobot,
  manualDraft,
  zoom = 1,
  pan = { x: 0, y: 0 },
  onZoomChange,
  onPanChange,
  panMode = false,
  heatmapMode = 'none',
  heatmapOpacity = 0.6,
  showDebugger = false,
  showTrail = true,
  showPaths = true,
  showSearch = false,
  replayVisual = null,
  onHoverCell,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number | null>(null);
  const renderPosRef = useRef<Map<number, RobotRenderState>>(new Map());
  const stateRef = useRef<SimState | null>(state);
  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  const selectedRobotIdRef = useRef(selectedRobotId);
  const clickModeRef = useRef(clickMode);
  const manualDraftRef = useRef<ManualPickDraft | undefined>(manualDraft);
  const hoverCellRef = useRef<[number, number] | null>(null);
  const heatmapModeRef = useRef(heatmapMode);
  const heatmapOpacityRef = useRef(heatmapOpacity);
  const showDebuggerRef = useRef(showDebugger);
  const showTrailRef = useRef(showTrail);
  const showPathsRef = useRef(showPaths);
  const showSearchRef = useRef(showSearch);
  const replayVisualRef = useRef<ReplayVisualState | null>(replayVisual);
  const draggingPanRef = useRef<{ startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);

  // Keep refs fresh for the continuous animation loop
  stateRef.current = state;
  zoomRef.current = zoom;
  panRef.current = pan;
  selectedRobotIdRef.current = selectedRobotId;
  clickModeRef.current = clickMode;
  manualDraftRef.current = manualDraft;
  heatmapModeRef.current = heatmapMode;
  heatmapOpacityRef.current = heatmapOpacity;
  showDebuggerRef.current = showDebugger;
  showTrailRef.current = showTrail;
  showPathsRef.current = showPaths;
  showSearchRef.current = showSearch;
  replayVisualRef.current = replayVisual;

  const getTransform = (canvas: HTMLCanvasElement, grid: SimState['grid']) => {
    const axisPad = 20;
    const availW = Math.max(40, canvas.width - axisPad);
    const availH = Math.max(40, canvas.height - axisPad);
    const baseCell = Math.min(availW / grid.width, availH / grid.height);
    const CELL = Math.max(2, Math.floor(baseCell * zoomRef.current));
    const offsetX = Math.floor(axisPad + (availW - CELL * grid.width) / 2 + panRef.current.x);
    const offsetY = Math.floor(axisPad + (availH - CELL * grid.height) / 2 + panRef.current.y);
    return { CELL, offsetX, offsetY };
  };

  const renderFrame = useCallback(() => {
    const canvas = canvasRef.current;
    const currentState = stateRef.current;
    if (!canvas || !currentState) {
      rafRef.current = requestAnimationFrame(renderFrame);
      return;
    }

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      rafRef.current = requestAnimationFrame(renderFrame);
      return;
    }

    const grid = currentState.grid;
    const { CELL, offsetX, offsetY } = getTransform(canvas, grid);

    if (CELL < 1) {
      rafRef.current = requestAnimationFrame(renderFrame);
      return;
    }

    const t = getActiveCellTheme();
    const isLight = t.floor.toUpperCase() === '#F1F5F9';
    const layoutMeta = currentState.layout_meta;
    const isFestival = Boolean(layoutMeta);
    const dynamicObsSet = new Set(
      (currentState.dynamic_obstacles || currentState.obstacles || []).map(([orow, ocol]) => `${orow},${ocol}`)
    );
    const festivalDynSet = new Set(
      (currentState.dynamic_obstacles || []).map(([orow, ocol]) => `${orow},${ocol}`)
    );
    const passingBaySet = new Set(
      (layoutMeta?.passing_bays || []).map(([r, c]) => `${r},${c}`)
    );
    const parkingSet = new Set(
      (layoutMeta?.parking || []).map(([r, c]) => `${r},${c}`)
    );
    const wallSet = new Set(
      (layoutMeta?.walls || []).map(([r, c]) => `${r},${c}`)
    );
    const deliveryMap = new Map(
      (layoutMeta?.deliveries || []).map((d) => [`${d.row},${d.col}`, d.id])
    );
    const rackOrangeSet = new Set<string>();
    const rackBodySet = new Set<string>();
    if (layoutMeta?.racks) {
      for (const rk of layoutMeta.racks) {
        for (let rr = rk.row_start; rr <= rk.row_end; rr++) {
          for (let cc = rk.col_start; cc <= rk.col_end; cc++) {
            if (cc === rk.col_start) rackOrangeSet.add(`${rr},${cc}`);
            else rackBodySet.add(`${rr},${cc}`);
          }
        }
      }
    }

    const cellFill: Record<number, string> = {
      0: isFestival ? '#FFFFFF' : t.floor,
      1: t.shelf,
      2: isFestival ? '#059669' : t.pickup,
      3: isFestival ? '#0284C7' : t.dropoff,
      4: isFestival ? '#475569' : t.charging,
    };
    const cellEdge: Record<number, string> = {
      0: isFestival ? '#E2E8F0' : t.gridLine,
      1: t.shelfBorder,
      2: isFestival ? '#047857' : t.pickupBorder,
      3: isFestival ? '#0369A1' : t.dropoffBorder,
      4: isFestival ? '#334155' : t.chargingBorder,
    };

    // 1. Clear background
    ctx.fillStyle = isLight ? '#FFFFFF' : t.floor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // 1.5 Axis row & column coordinate numbers around the grid
    if (CELL >= 10) {
      ctx.fillStyle = isLight ? '#64748B' : '#94A3B8';
      ctx.font = `${Math.max(8, Math.min(10, Math.floor(CELL * 0.36)))}px monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let c = 0; c < grid.width; c++) {
        ctx.fillText(String(c), offsetX + c * CELL + CELL / 2, Math.max(8, offsetY - 9));
      }
      ctx.textAlign = 'right';
      for (let r = 0; r < grid.height; r++) {
        ctx.fillText(String(r), Math.max(14, offsetX - 5), offsetY + r * CELL + CELL / 2);
      }
    }

    // 2. Draw warehouse grid cells
    for (let r = 0; r < grid.height; r++) {
      for (let c = 0; c < grid.width; c++) {
        const ct = grid.cells[r][c];
        const x = offsetX + c * CELL;
        const y = offsetY + r * CELL;
        const key = `${r},${c}`;

        const isPerimeter =
          r === 0 || r === grid.height - 1 || c === 0 || c === grid.width - 1;
        const isDynObs = isFestival ? festivalDynSet.has(key) : dynamicObsSet.has(key);

        let fill = cellFill[ct] ?? t.floor;
        let stroke = cellEdge[ct] ?? t.gridLine;

        if (isFestival) {
          if (ct === 1 && isDynObs) {
            fill = '#DC2626';
            stroke = '#991B1B';
          } else if (rackOrangeSet.has(key)) {
            fill = '#F59E0B';
            stroke = '#D97706';
          } else if (rackBodySet.has(key)) {
            fill = '#CBD5E1';
            stroke = '#CBD5E1';
          } else if (wallSet.has(key)) {
            fill = '#334155';
            stroke = '#1E293B';
          } else if (passingBaySet.has(key)) {
            fill = '#0D9488';
            stroke = '#0F766E';
          } else if (parkingSet.has(key) && ct === 0) {
            fill = '#E2E8F0';
            stroke = '#CBD5E1';
          }
        } else {
          if (ct === 1 && dynamicObsSet.has(key) && showSearchRef.current) {
            fill = '#DC2626';
            stroke = '#991B1B';
          } else if (ct === 1 && isDynObs) {
            fill = '#F59E0B';
            stroke = '#D97706';
          } else if (ct === 1 && isPerimeter && isLight) {
            fill = '#1E293B';
            stroke = '#0F172A';
          }
        }

        ctx.fillStyle = fill;
        ctx.fillRect(x, y, CELL, CELL);

        ctx.strokeStyle = stroke;
        ctx.lineWidth = ct === 0 ? 0.6 : 0.9;
        ctx.strokeRect(x + 0.5, y + 0.5, CELL - 1, CELL - 1);

        // Cell labels
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (ct === 1 && isDynObs && (isFestival || showSearchRef.current) && CELL >= 10) {
          ctx.fillStyle = '#FFFFFF';
          ctx.font = `bold ${Math.max(8, Math.floor(CELL * 0.48))}px Inter, sans-serif`;
          ctx.fillText('✕', x + CELL / 2, y + CELL / 2);
        } else if (isFestival && passingBaySet.has(key) && CELL >= 10) {
          ctx.fillStyle = '#FFFFFF';
          ctx.font = `bold ${Math.max(7, Math.floor(CELL * 0.42))}px Inter, sans-serif`;
          ctx.fillText('B', x + CELL / 2, y + CELL / 2);
        } else if (isFestival && parkingSet.has(key) && ct === 0 && CELL >= 10) {
          ctx.fillStyle = '#64748B';
          ctx.font = `bold ${Math.max(7, Math.floor(CELL * 0.38))}px Inter, sans-serif`;
          ctx.fillText('H', x + CELL / 2, y + CELL / 2);
        } else if (ct > 1 && CELL >= 10) {
          ctx.fillStyle = '#FFFFFF';
          ctx.font = `bold ${Math.max(7, Math.floor(CELL * 0.40))}px Inter, sans-serif`;
          if (ct === 2) {
            ctx.fillText('P', x + CELL / 2, y + CELL / 2);
          } else if (ct === 3) {
            const dLabel = deliveryMap.get(key) || 'D';
            ctx.fillText(dLabel, x + CELL / 2, y + CELL / 2);
          } else if (ct === 4) {
            ctx.fillText('C', x + CELL / 2, y + CELL / 2);
          }
        }
      }
    }

    // 2.2 Rack labels (A..L) centered on each storage rack
    if (isFestival && layoutMeta?.racks && CELL >= 10) {
      ctx.fillStyle = '#1E293B';
      ctx.font = `bold ${Math.max(9, Math.floor(CELL * 0.5))}px Inter, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const rk of layoutMeta.racks) {
        const cx = offsetX + ((rk.col_start + rk.col_end + 1) / 2) * CELL + CELL * 0.18;
        const cy = offsetY + ((rk.row_start + rk.row_end + 1) / 2) * CELL;
        ctx.fillText(rk.id, cx, cy);
      }
    }

    // 2.5 Optional Congestion Heatmap Overlay (Green -> Yellow -> Orange -> Red)
    const hMode = heatmapModeRef.current;
    const heatMatrix = hMode !== 'none' ? currentState.heatmaps?.[hMode] : undefined;
    if (heatMatrix) {
      const mat = heatMatrix;
      let maxVal = 0;
      for (let r = 0; r < grid.height; r++) {
        for (let c = 0; c < grid.width; c++) {
          const v = mat[r]?.[c] ?? 0;
          if (v > maxVal) maxVal = v;
        }
      }
      if (maxVal > 0) {
        const alpha = Math.min(0.9, Math.max(0.1, heatmapOpacityRef.current));
        for (let r = 0; r < grid.height; r++) {
          for (let c = 0; c < grid.width; c++) {
            const v = mat[r]?.[c] ?? 0;
            if (v <= 0) continue;
            const norm = v / maxVal;
            const rgb =
              norm < 0.25 ? '34, 197, 94' :
              norm < 0.5 ? '234, 179, 8' :
              norm < 0.75 ? '249, 115, 22' : '239, 68, 68';
            ctx.fillStyle = `rgba(${rgb}, ${(alpha * (0.35 + 0.65 * norm)).toFixed(2)})`;
            ctx.fillRect(offsetX + c * CELL + 1, offsetY + r * CELL + 1, CELL - 2, CELL - 2);
          }
        }
      }
    }

    // 2.7 Visual Algorithm Search Overlay (Live Search or Search Replay)
    const activeReplay = replayVisualRef.current;
    if (showSearchRef.current || activeReplay) {
      let exploredCells: [number, number][] = [];
      let frontierCells: [number, number][] = [];
      let currentCell: [number, number] | null = null;
      let currentG: number | null = null;
      let searchPath: [number, number][] = [];

      if (activeReplay) {
        exploredCells = activeReplay.explored || [];
        frontierCells = activeReplay.frontier || [];
        currentCell = activeReplay.step?.node || null;
        currentG = activeReplay.step?.g ?? null;
        searchPath = activeReplay.path || [];
      } else {
        const chosenRobot =
          (selectedRobotIdRef.current != null
            ? currentState.robots.find((r) => r.id === selectedRobotIdRef.current && r.search_visual)
            : null) ||
          currentState.robots
            .filter((r) => r.search_visual && (r.search_visual.explored?.length || 0) > 0)
            .sort((a, b) => (b.search_visual?.tick ?? -1) - (a.search_visual?.tick ?? -1))[0];
        if (chosenRobot?.search_visual) {
          exploredCells = chosenRobot.search_visual.explored || [];
          frontierCells = chosenRobot.search_visual.frontier || [];
          const tr = chosenRobot.search_visual.trace || [];
          if (tr.length > 0) {
            const lastStep = tr[tr.length - 1];
            currentCell = lastStep.node;
            currentG = lastStep.g;
          } else if (chosenRobot.goal) {
            currentCell = chosenRobot.goal;
          }
          searchPath = chosenRobot.search_visual.path || chosenRobot.path || [];
        }
      }

      // Light blue: Explored nodes
      for (const [er, ec] of exploredCells) {
        if (grid.cells[er]?.[ec] === 1) continue;
        const ex = offsetX + ec * CELL;
        const ey = offsetY + er * CELL;
        ctx.fillStyle = 'rgba(147, 197, 253, 0.50)';
        ctx.fillRect(ex + 1, ey + 1, Math.max(1, CELL - 2), Math.max(1, CELL - 2));
        ctx.strokeStyle = 'rgba(59, 130, 246, 0.35)';
        ctx.lineWidth = 0.7;
        ctx.strokeRect(ex + 1, ey + 1, Math.max(1, CELL - 2), Math.max(1, CELL - 2));
      }

      // Light purple + dot: Frontier nodes
      for (const [fr, fc] of frontierCells) {
        if (grid.cells[fr]?.[fc] === 1) continue;
        const fx = offsetX + fc * CELL;
        const fy = offsetY + fr * CELL;
        ctx.fillStyle = 'rgba(196, 181, 253, 0.60)';
        ctx.fillRect(fx + 1, fy + 1, Math.max(1, CELL - 2), Math.max(1, CELL - 2));
        ctx.strokeStyle = 'rgba(124, 58, 237, 0.50)';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(fx + 1, fy + 1, Math.max(1, CELL - 2), Math.max(1, CELL - 2));
        if (CELL >= 10) {
          ctx.beginPath();
          ctx.arc(fx + CELL / 2, fy + CELL / 2, Math.max(1.8, CELL * 0.1), 0, Math.PI * 2);
          ctx.fillStyle = '#7C3AED';
          ctx.fill();
        }
      }

      // Yellow: Current selected expansion node
      if (currentCell) {
        const [cr, cc] = currentCell;
        const cx = offsetX + cc * CELL;
        const cy = offsetY + cr * CELL;
        ctx.fillStyle = '#FDE047';
        ctx.fillRect(cx + 1, cy + 1, Math.max(1, CELL - 2), Math.max(1, CELL - 2));
        ctx.strokeStyle = '#D97706';
        ctx.lineWidth = 1.6;
        ctx.strokeRect(cx + 1, cy + 1, Math.max(1, CELL - 2), Math.max(1, CELL - 2));
        if (currentG != null && CELL >= 12) {
          ctx.fillStyle = '#78350F';
          ctx.font = `bold ${Math.max(8, Math.floor(CELL * 0.4))}px monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(Math.round(currentG * 10) / 10), cx + CELL / 2, cy + CELL / 2);
        }
      }

      // Green highlight for computed route during replay / search inspection
      if (activeReplay && searchPath.length > 1) {
        ctx.beginPath();
        ctx.strokeStyle = '#059669';
        ctx.lineWidth = Math.max(2, CELL * 0.14);
        ctx.setLineDash([4, 3]);
        ctx.moveTo(offsetX + searchPath[0][1] * CELL + CELL / 2, offsetY + searchPath[0][0] * CELL + CELL / 2);
        for (let i = 1; i < searchPath.length; i++) {
          ctx.lineTo(offsetX + searchPath[i][1] * CELL + CELL / 2, offsetY + searchPath[i][0] * CELL + CELL / 2);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // 2.8 Optional Visual Algorithm Debugger (Space-Time Reservations)
    if (showDebuggerRef.current && currentState.debug_overlay?.reservations) {
      for (const res of currentState.debug_overlay.reservations) {
        const rx = offsetX + res.col * CELL;
        const ry = offsetY + res.row * CELL;
        ctx.fillStyle = res.t_offset <= 1 ? 'rgba(6, 182, 212, 0.22)' : 'rgba(139, 92, 246, 0.14)';
        ctx.fillRect(rx + 2, ry + 2, Math.max(1, CELL - 4), Math.max(1, CELL - 4));
        ctx.strokeStyle = res.t_offset <= 1 ? 'rgba(6, 182, 212, 0.7)' : 'rgba(139, 92, 246, 0.45)';
        ctx.lineWidth = 1;
        ctx.strokeRect(rx + 2, ry + 2, Math.max(1, CELL - 4), Math.max(1, CELL - 4));
        if (CELL >= 16) {
          ctx.fillStyle = '#e2e8f0';
          ctx.font = 'bold 8px monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText(`t+${res.t_offset}`, rx + 3, ry + 3);
        }
      }
    }

    // 2.9 Optional Completed Robot Trails
    if (showTrailRef.current || showDebuggerRef.current) {
      for (const robot of currentState.robots) {
        if (!robot.trail || robot.trail.length < 2) continue;
        if (isLight) {
          // Subtle travelled cell highlights matching reference theme
          ctx.fillStyle = '#E0E7FF';
          for (const [tr, tc] of robot.trail) {
            if (grid.cells[tr]?.[tc] === 0) {
              ctx.fillRect(offsetX + tc * CELL + 2, offsetY + tr * CELL + 2, Math.max(1, CELL - 4), Math.max(1, CELL - 4));
            }
          }
        }
        ctx.beginPath();
        ctx.strokeStyle = isLight ? '#A5B4FC' : robot.color + '44';
        ctx.lineWidth = Math.max(1.5, CELL * 0.12);
        ctx.moveTo(
          offsetX + robot.trail[0][1] * CELL + CELL / 2,
          offsetY + robot.trail[0][0] * CELL + CELL / 2
        );
        for (let i = 1; i < robot.trail.length; i++) {
          ctx.lineTo(
            offsetX + robot.trail[i][1] * CELL + CELL / 2,
            offsetY + robot.trail[i][0] * CELL + CELL / 2
          );
        }
        ctx.stroke();
      }
    }

    // 3. Draw previous replanned paths (red dashed) and active planned paths
    if (showPathsRef.current) {
    for (const robot of currentState.robots) {
      const isSelected = selectedRobotIdRef.current === robot.id;
      const hasPrev = Boolean(robot.previous_path && robot.previous_path.length > 1);

      // Dashed previous path when dynamically replanned (red dashed per spec)
      if (hasPrev && robot.previous_path) {
        ctx.beginPath();
        ctx.strokeStyle = '#DC2626';
        ctx.lineWidth = Math.max(1.8, CELL * 0.12);
        ctx.setLineDash([4, 4]);
        ctx.moveTo(
          offsetX + robot.previous_path[0][1] * CELL + CELL / 2,
          offsetY + robot.previous_path[0][0] * CELL + CELL / 2
        );
        for (let i = 1; i < robot.previous_path.length; i++) {
          ctx.lineTo(
            offsetX + robot.previous_path[i][1] * CELL + CELL / 2,
            offsetY + robot.previous_path[i][0] * CELL + CELL / 2
          );
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (!robot.path || robot.path.length < 1) continue;

      if (isLight && isSelected) {
        ctx.fillStyle = 'rgba(165, 180, 252, 0.55)';
        for (const [pr, pc] of robot.path) {
          if (grid.cells[pr]?.[pc] === 0) {
            ctx.fillRect(offsetX + pc * CELL + 2, offsetY + pr * CELL + 2, Math.max(1, CELL - 4), Math.max(1, CELL - 4));
          }
        }
      }

      const pos = renderPosRef.current.get(robot.id) || { x: robot.col, y: robot.row, angle: 0 };

      ctx.beginPath();
      if (hasPrev) {
        // Re-planned active route: orange when Show Search / detouring, emerald otherwise
        ctx.strokeStyle = showSearchRef.current ? '#EA580C' : '#059669';
        ctx.lineWidth = Math.max(2.0, CELL * 0.14);
        ctx.setLineDash([]);
      } else if (showSearchRef.current && isSelected) {
        // Selected robot's planned path in green when visual search is active
        ctx.strokeStyle = '#059669';
        ctx.lineWidth = Math.max(2.2, CELL * 0.15);
        ctx.setLineDash([]);
      } else {
        ctx.strokeStyle = isLight
          ? isSelected
            ? '#4F46E5'
            : '#818CF8'
          : robot.color + (isSelected ? 'CC' : '55');
        ctx.lineWidth = Math.max(isSelected ? 2.4 : 1.3, CELL * (isSelected ? 0.16 : 0.10));
        ctx.setLineDash(isSelected ? [] : [CELL * 0.22, CELL * 0.18]);
      }

      ctx.moveTo(
        offsetX + pos.x * CELL + CELL / 2,
        offsetY + pos.y * CELL + CELL / 2,
      );

      for (const [pr, pc] of robot.path) {
        ctx.lineTo(offsetX + pc * CELL + CELL / 2, offsetY + pr * CELL + CELL / 2);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      // Goal target diamond
      if (robot.goal && CELL >= 10 && !isFestival) {
        const [gr, gc] = robot.goal;
        const gx = offsetX + gc * CELL + CELL / 2;
        const gy = offsetY + gr * CELL + CELL / 2;
        const d = Math.max(3.5, CELL * 0.16);

        ctx.beginPath();
        ctx.moveTo(gx, gy - d);
        ctx.lineTo(gx + d, gy);
        ctx.lineTo(gx, gy + d);
        ctx.lineTo(gx - d, gy);
        ctx.closePath();
        ctx.fillStyle = isLight ? '#4F46E5' : robot.color + 'bb';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    }

    // 3.5 Predicted ML Conflict Risk Cells
    if (currentState.ml_conflict_cells && currentState.ml_conflict_cells.length > 0) {
      for (const [cr, cc] of currentState.ml_conflict_cells) {
        if (cr < 0 || cr >= grid.height || cc < 0 || cc >= grid.width) continue;
        const cx = offsetX + cc * CELL;
        const cy = offsetY + cr * CELL;
        ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
        ctx.fillRect(cx + 2, cy + 2, Math.max(2, CELL - 4), Math.max(2, CELL - 4));
        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 1.6;
        ctx.strokeRect(cx + 2, cy + 2, Math.max(2, CELL - 4), Math.max(2, CELL - 4));
        if (CELL >= 14) {
          ctx.fillStyle = '#DC2626';
          ctx.font = `bold ${Math.max(8, Math.floor(CELL * 0.42))}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('!', cx + CELL / 2, cy + CELL / 2);
        }
      }
    }

    // 4. Interpolate and draw robots
    const r_radius = Math.max(4, CELL * 0.38);
    const LERP_FACTOR = 0.26; // High responsiveness with smooth continuous gliding

    for (const robot of currentState.robots) {
      let rState = renderPosRef.current.get(robot.id);

      if (!rState) {
        rState = { x: robot.col, y: robot.row, angle: 0 };
        renderPosRef.current.set(robot.id, rState);
      }

      const targetX = robot.col;
      const targetY = robot.row;
      const dx = targetX - rState.x;
      const dy = targetY - rState.y;
      const dist = Math.hypot(dx, dy);

      if (dist > 3) {
        // Teleport or initial spawn
        rState.x = targetX;
        rState.y = targetY;
      } else {
        // Smooth exponential interpolation
        rState.x += dx * LERP_FACTOR;
        rState.y += dy * LERP_FACTOR;

        if (dist > 0.02) {
          // Update heading angle towards target
          const targetAngle = Math.atan2(dy, dx);
          // Angle smoothing
          const angleDiff = Math.atan2(Math.sin(targetAngle - rState.angle), Math.cos(targetAngle - rState.angle));
          rState.angle += angleDiff * 0.35;
        }
      }

      const cx = offsetX + rState.x * CELL + CELL / 2;
      const cy = offsetY + rState.y * CELL + CELL / 2;

      // Soft ground ambient shadow
      ctx.beginPath();
      ctx.arc(cx, cy + 1.5, r_radius + 1, 0, Math.PI * 2);
      ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(0, 0, 0, 0.45)';
      ctx.fill();

      // State rings (carrying / waiting / blocked / replanning)
      if (robot.carrying) {
        // Glowing halo for payload AGV
        ctx.beginPath();
        ctx.arc(cx, cy, r_radius + 3.5, 0, Math.PI * 2);
        ctx.strokeStyle = '#10b981';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      if (robot.state === 'waiting') {
        ctx.setLineDash([3, 2.5]);
        ctx.beginPath();
        ctx.arc(cx, cy, r_radius + 3, 0, Math.PI * 2);
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (robot.state === 'replanning') {
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.arc(cx, cy, r_radius + 3, 0, Math.PI * 2);
        ctx.strokeStyle = '#8b5cf6';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (robot.state === 'blocked' || robot.flagged_blocked || robot.failed) {
        ctx.beginPath();
        ctx.arc(cx, cy, r_radius + 4, 0, Math.PI * 2);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }

      // Main robot body (AGV chassis)
      const bodyFill = isFestival
        ? robot.in_deadlock
          ? '#DC2626'
          : robot.in_bay || robot.state === 'charging'
          ? '#059669'
          : '#4F46E5'
        : robot.color;

      if (isFestival && robot.in_deadlock) {
        ctx.strokeStyle = '#DC2626';
        ctx.lineWidth = 2;
        ctx.strokeRect(offsetX + rState.x * CELL + 0.5, offsetY + rState.y * CELL + 0.5, CELL - 1, CELL - 1);
      }

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rState.angle);

      // Chassis circle
      ctx.beginPath();
      ctx.arc(0, 0, r_radius, 0, Math.PI * 2);
      ctx.fillStyle = bodyFill;
      ctx.fill();
      ctx.strokeStyle = '#ffffff88';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Forward direction nose indicator (subtle triangular pointer)
      if (!isFestival) {
        ctx.beginPath();
        ctx.moveTo(r_radius - 1, 0);
        ctx.lineTo(r_radius * 0.4, -r_radius * 0.45);
        ctx.lineTo(r_radius * 0.4, r_radius * 0.45);
        ctx.closePath();
        ctx.fillStyle = '#ffffffbb';
        ctx.fill();
      }

      // Cargo pallet box on top when carrying (non-festival mode)
      if (robot.carrying && !isFestival) {
        const boxSize = r_radius * 0.75;
        ctx.fillStyle = '#065f46';
        ctx.fillRect(-boxSize / 2, -boxSize / 2, boxSize, boxSize);
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 1;
        ctx.strokeRect(-boxSize / 2, -boxSize / 2, boxSize, boxSize);
      }

      ctx.restore();

      // Selected Highlight ring
      if (selectedRobotIdRef.current === robot.id) {
        ctx.beginPath();
        ctx.arc(cx, cy, r_radius + 5.5, 0, Math.PI * 2);
        ctx.strokeStyle = '#4F46E5';
        ctx.lineWidth = 2.2;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // ID label (01..10 in Festival Sale, or 001 / R1)
      if (CELL >= 13) {
        ctx.fillStyle = isFestival ? '#FFFFFF' : getContrastLabelColor(bodyFill);
        ctx.font = `bold ${Math.max(7, CELL * (isFestival ? 0.34 : 0.27))}px Inter, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const codeLabel = robot.failed
          ? 'OFF'
          : isFestival
          ? String(robot.id).padStart(2, '0')
          : isLight
          ? String(robot.id).padStart(3, '0')
          : `R${robot.id}`;
        ctx.fillText(codeLabel, cx, cy);
      }
      if ((robot.flagged_blocked || robot.state === 'blocked') && !robot.failed && CELL >= 14) {
        ctx.fillStyle = '#ef4444';
        ctx.font = 'bold 8px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('BLOCKED', cx, cy + r_radius + 8);
      }

      // Priority Badge on top-right of robot
      const prio = robot.priority ?? 2;
      if (prio !== 2 && CELL >= 13) {
        const badgeX = cx + r_radius * 0.7;
        const badgeY = cy - r_radius * 0.7;
        ctx.beginPath();
        ctx.arc(badgeX, badgeY, Math.max(3.5, CELL * 0.16), 0, Math.PI * 2);
        ctx.fillStyle = prio === 4 ? '#ef4444' : prio === 3 ? '#f59e0b' : '#6b7280';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }

      // Battery Indicator Bar directly above each robot
      const batPct = robot.battery_pct ?? 100;
      if (CELL >= 10) {
        const barW = Math.max(10, CELL * 0.72);
        const barH = Math.max(2.5, CELL * 0.11);
        const bx = cx - barW / 2;
        const by = cy - r_radius - barH - 3;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
        ctx.fillRect(bx - 0.5, by - 0.5, barW + 1, barH + 1);
        ctx.fillStyle =
          robot.state === 'charging' ? '#38bdf8' :
          batPct > 50 ? '#10b981' :
          batPct > 20 ? '#f59e0b' : '#ef4444';
        ctx.fillRect(bx, by, barW * (Math.min(100, Math.max(0, batPct)) / 100), barH);
      }
    }

    // 4.5 Visual Algorithm Debugger: Wait-for Dependency Arrows
    if (showDebuggerRef.current && currentState.debug_overlay?.wait_edges?.length) {
      const robotMap = new Map(currentState.robots.map((r) => [r.id, r]));
      for (const edge of currentState.debug_overlay.wait_edges) {
        const w = robotMap.get(edge.waiter);
        const b = robotMap.get(edge.blocker);
        if (!w || !b) continue;
        const wx = offsetX + w.col * CELL + CELL / 2;
        const wy = offsetY + w.row * CELL + CELL / 2;
        const bx = offsetX + b.col * CELL + CELL / 2;
        const by = offsetY + b.row * CELL + CELL / 2;
        ctx.beginPath();
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2;
        ctx.moveTo(wx, wy);
        ctx.lineTo(bx, by);
        ctx.stroke();
        const ang = Math.atan2(by - wy, bx - wx);
        const head = Math.max(5, CELL * 0.25);
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx - head * Math.cos(ang - Math.PI / 6), by - head * Math.sin(ang - Math.PI / 6));
        ctx.lineTo(bx - head * Math.cos(ang + Math.PI / 6), by - head * Math.sin(ang + Math.PI / 6));
        ctx.closePath();
        ctx.fillStyle = '#ef4444';
        ctx.fill();
      }
    }

    // 4.6 Deadlock Visualization Overlay (Red boxes, opposing arrows, compact label)
    const deadlockedRobots = currentState.robots.filter((r) => r.in_deadlock);
    if (deadlockedRobots.length >= 2) {
      let sumX = 0;
      let minY = Infinity;
      for (const dr of deadlockedRobots) {
        const cellX = offsetX + dr.col * CELL;
        const cellY = offsetY + dr.row * CELL;
        sumX += cellX + CELL / 2;
        if (cellY < minY) minY = cellY;

        // Contested cell highlight
        ctx.strokeStyle = '#DC2626';
        ctx.lineWidth = 2.4;
        ctx.strokeRect(cellX + 1, cellY + 1, Math.max(2, CELL - 2), Math.max(2, CELL - 2));

        // Opposing request arrow from current cell toward requested_next
        if (dr.requested_next && CELL >= 12) {
          const [tr, tc] = dr.requested_next;
          const sx = cellX + CELL / 2;
          const sy = cellY + CELL / 2;
          const tx = offsetX + tc * CELL + CELL / 2;
          const ty = offsetY + tr * CELL + CELL / 2;
          const ang = Math.atan2(ty - sy, tx - sx);
          const ax = sx + Math.cos(ang) * (CELL * 0.36);
          const ay = sy + Math.sin(ang) * (CELL * 0.36);
          const head = Math.max(4, CELL * 0.22);
          ctx.beginPath();
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = 2.2;
          ctx.moveTo(sx, sy);
          ctx.lineTo(ax, ay);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(ax - head * Math.cos(ang - Math.PI / 5), ay - head * Math.sin(ang - Math.PI / 5));
          ctx.lineTo(ax - head * Math.cos(ang + Math.PI / 5), ay - head * Math.sin(ang + Math.PI / 5));
          ctx.closePath();
          ctx.fillStyle = '#EF4444';
          ctx.fill();
        }
      }

      // Compact "Deadlock detected" badge above contested robots
      if (CELL >= 12) {
        const badgeText = 'Deadlock detected';
        ctx.font = 'bold 10px Inter, sans-serif';
        const tw = ctx.measureText(badgeText).width + 14;
        const bx = Math.max(4, Math.min(canvas.width - tw - 4, sumX / deadlockedRobots.length - tw / 2));
        const by = Math.max(4, minY - 24);
        ctx.fillStyle = '#DC2626';
        ctx.beginPath();
        ctx.roundRect?.(bx, by, tw, 18, 4);
        if (!ctx.roundRect) ctx.rect(bx, by, tw, 18);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, bx + tw / 2, by + 9);
      }
    }

    // 5. Render interactive 2-click Pickup -> Destination draft overlays
    const draft = manualDraftRef.current;
    const hover = hoverCellRef.current;
    const isAssignMode = clickModeRef.current === 'assign_robot';

    if (draft?.pickup) {
      const [pr, pc] = draft.pickup;
      const px = offsetX + pc * CELL + CELL / 2;
      const py = offsetY + pr * CELL + CELL / 2;

      // Dashed preview line from locked Pickup station to hovered destination
      if (isAssignMode && draft.step === 'dest' && hover) {
        const [hr, hc] = hover;
        const hCell = grid.cells[hr]?.[hc] ?? 0;
        if (hCell !== 1) {
          const hx = offsetX + hc * CELL + CELL / 2;
          const hy = offsetY + hr * CELL + CELL / 2;
          ctx.beginPath();
          ctx.setLineDash([5, 4]);
          ctx.strokeStyle = '#10b981';
          ctx.lineWidth = Math.max(2, CELL * 0.14);
          ctx.moveTo(px, py);
          ctx.lineTo(hx, hy);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // Highlighted Pickup cell pin
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2.5;
      ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
      ctx.fillRect(offsetX + pc * CELL + 1.5, offsetY + pr * CELL + 1.5, CELL - 3, CELL - 3);
      ctx.strokeRect(offsetX + pc * CELL + 1.5, offsetY + pr * CELL + 1.5, CELL - 3, CELL - 3);

      if (CELL >= 12) {
        const tagW = Math.max(36, CELL * 1.35);
        const tagH = 14;
        const tx = px - tagW / 2;
        const ty = Math.max(2, offsetY + pr * CELL - tagH - 3);
        ctx.fillStyle = '#d97706';
        ctx.fillRect(tx, ty, tagW, tagH);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 9px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('1·PICKUP', px, ty + tagH / 2);
      }
    }

    if (isAssignMode && hover) {
      const [hr, hc] = hover;
      const hCell = grid.cells[hr]?.[hc] ?? 0;
      const isObstacle = hCell === 1;
      const waitingForDest = draft?.step === 'dest' && Boolean(draft?.pickup);
      const colHex = isObstacle ? '#ef4444' : waitingForDest ? '#10b981' : '#f59e0b';
      const fillRgba = isObstacle
        ? 'rgba(239, 68, 68, 0.18)'
        : waitingForDest
          ? 'rgba(16, 185, 129, 0.22)'
          : 'rgba(245, 158, 11, 0.2)';

      ctx.fillStyle = fillRgba;
      ctx.fillRect(offsetX + hc * CELL + 1.5, offsetY + hr * CELL + 1.5, CELL - 3, CELL - 3);
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = colHex;
      ctx.lineWidth = 2;
      ctx.strokeRect(offsetX + hc * CELL + 1.5, offsetY + hr * CELL + 1.5, CELL - 3, CELL - 3);
      ctx.setLineDash([]);

      if (CELL >= 12 && !isObstacle) {
        const hx = offsetX + hc * CELL + CELL / 2;
        const tagW = Math.max(38, CELL * 1.35);
        const tagH = 14;
        const tx = hx - tagW / 2;
        const ty = Math.max(2, offsetY + hr * CELL - tagH - 3);
        ctx.fillStyle = waitingForDest ? '#059669' : '#d97706';
        ctx.fillRect(tx, ty, tagW, tagH);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 9px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(waitingForDest ? '2·DEST' : '1·PICKUP', hx, ty + tagH / 2);
      }
    }

    // Keep loop active
    rafRef.current = requestAnimationFrame(renderFrame);
  }, []);

  // Start continuous 60fps animation loop
  useEffect(() => {
    rafRef.current = requestAnimationFrame(renderFrame);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [renderFrame]);

  // Handle canvas resize
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const obs = new ResizeObserver(() => {
      canvas.width = canvas.offsetWidth;
      canvas.height = canvas.offsetHeight;
    });
    obs.observe(canvas);
    canvas.width = canvas.offsetWidth;
    canvas.height = canvas.offsetHeight;
    return () => obs.disconnect();
  }, []);

  const handleWheel = useCallback((e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!onZoomChange) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.15 : -0.15;
    const next = Math.min(3, Math.max(0.5, Number((zoomRef.current + delta).toFixed(2))));
    onZoomChange(next);
  }, [onZoomChange]);

  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    if ((panMode || e.button === 1 || e.shiftKey) && onPanChange) {
      e.preventDefault();
      draggingPanRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        origX: panRef.current.x,
        origY: panRef.current.y,
        moved: false,
      };
    }
  }, [panMode, onPanChange]);

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const currentState = stateRef.current;
    if (canvas && currentState) {
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const { CELL, offsetX, offsetY } = getTransform(canvas, currentState.grid);
      const col = Math.floor((px - offsetX) / CELL);
      const row = Math.floor((py - offsetY) / CELL);
      if (row >= 0 && row < currentState.grid.height && col >= 0 && col < currentState.grid.width) {
        hoverCellRef.current = [row, col];
        if (onHoverCell) {
          const hm = heatmapModeRef.current;
          const activeMat = hm !== 'none' ? currentState.heatmaps?.[hm] : undefined;
          const heatValue = activeMat?.[row]?.[col] ?? 0;
          const waitTicks = currentState.heatmaps?.waiting?.[row]?.[col] ?? 0;
          const conflictCount = currentState.heatmaps?.conflicts?.[row]?.[col] ?? 0;
          onHoverCell({ row, col, heatValue, waitTicks, conflictCount });
        }
      } else {
        hoverCellRef.current = null;
        onHoverCell?.(null);
      }
    }

    if (!draggingPanRef.current || !onPanChange) return;
    const dx = e.clientX - draggingPanRef.current.startX;
    const dy = e.clientY - draggingPanRef.current.startY;
    if (Math.hypot(dx, dy) > 3) draggingPanRef.current.moved = true;
    onPanChange({
      x: draggingPanRef.current.origX + dx,
      y: draggingPanRef.current.origY + dy,
    });
  }, [onPanChange, onHoverCell]);

  const handleMouseLeave = useCallback(() => {
    hoverCellRef.current = null;
    onHoverCell?.(null);
    setTimeout(() => {
      draggingPanRef.current = null;
    }, 0);
  }, [onHoverCell]);

  const handleMouseUp = useCallback(() => {
    setTimeout(() => {
      draggingPanRef.current = null;
    }, 0);
  }, []);

  const handleClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    if (draggingPanRef.current?.moved || panMode) return;
    const canvas = canvasRef.current;
    const currentState = stateRef.current;
    if (!canvas || !currentState) return;
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    const grid = currentState.grid;
    const { CELL, offsetX, offsetY } = getTransform(canvas, grid);

    const col = Math.floor((px - offsetX) / CELL);
    const row = Math.floor((py - offsetY) / CELL);

    if (row >= 0 && row < grid.height && col >= 0 && col < grid.width) {
      const clickedRobot = currentState.robots.find(r => r.row === row && r.col === col);
      if (clickedRobot && onSelectRobot && clickMode === 'none') {
        onSelectRobot(clickedRobot.id);
        return;
      }
      if (
        clickMode === 'assign_robot' &&
        clickedRobot &&
        onSelectRobot &&
        clickedRobot.id !== selectedRobotIdRef.current &&
        (grid.cells[row]?.[col] ?? 0) !== 2 &&
        (grid.cells[row]?.[col] ?? 0) !== 3
      ) {
        onSelectRobot(clickedRobot.id);
        return;
      }
      if (clickMode !== 'none') {
        onCellClick(row, col);
      }
    }
  }, [clickMode, onCellClick, onSelectRobot, panMode]);

  const cursorStyle =
    panMode ? 'grab' :
    clickMode === 'none' ? 'pointer' :
    clickMode === 'obstacle' || clickMode === 'assign_robot' ? 'crosshair' : 'pointer';

  return (
    <canvas
      ref={canvasRef}
      className="block w-full h-full rounded-lg"
      style={{ cursor: cursorStyle, background: 'var(--background)' }}
      onWheel={handleWheel}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseLeave}
      onClick={handleClick}
    />
  );
}
