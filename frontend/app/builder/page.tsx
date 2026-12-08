/**
 * Purpose: Visual interactive warehouse designer and layout validator.
 * Features: Brush & rectangle drawing, Undo/Redo, adjustable dimensions & physical scale,
 * BFS reachability validation, JSON import/export, map duplication, and 1-click simulation launch.
 */

'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '../../lib/api';
import { THEME_CHANGE_EVENT, getActiveCellTheme } from '../../lib/theme';
import clsx from 'clsx';

const CELL_FREE = 0;
const CELL_OBSTACLE = 1;
const CELL_STORAGE = 2; // Pickup (P)
const CELL_DROPOFF = 3; // Destination (D)
const CELL_CHARGING = 4; // Robot Start / Charging (C)

type Tool = 'obstacle' | 'robot' | 'pickup' | 'dropoff' | 'erase';
type DrawMode = 'brush' | 'rect';

interface SavedMapMeta {
  id: number;
  name: string;
  created_at: string;
  width: number;
  height: number;
  robot_count: number;
  description?: string;
}

interface ValidationResult {
  valid: boolean;
  errors: string[];
  unreachable: Set<string>; // "r,c" keys
}

function validateWarehouseGrid(grid: number[][]): ValidationResult {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const starts: [number, number][] = [];
  const pickups: [number, number][] = [];
  const dropoffs: [number, number][] = [];

  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const ct = grid[r]?.[c] ?? 0;
      if (ct === CELL_CHARGING) starts.push([r, c]);
      else if (ct === CELL_STORAGE) pickups.push([r, c]);
      else if (ct === CELL_DROPOFF) dropoffs.push([r, c]);
    }
  }

  const errors: string[] = [];
  if (starts.length === 0) errors.push('Add at least 1 Robot Start / Charging bay (C).');
  if (pickups.length === 0) errors.push('Add at least 1 Pickup station (P).');
  if (dropoffs.length === 0) errors.push('Add at least 1 Dropoff station (D).');

  const unreachable = new Set<string>();
  if (starts.length > 0) {
    const visited = Array.from({ length: height }, () => Array(width).fill(false));
    const queue: [number, number][] = [];
    for (const [sr, sc] of starts) {
      visited[sr][sc] = true;
      queue.push([sr, sc]);
    }
    let head = 0;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    while (head < queue.length) {
      const [r, c] = queue[head++];
      for (const [dr, dc] of dirs) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < height && nc >= 0 && nc < width && !visited[nr][nc]) {
          if ((grid[nr]?.[nc] ?? 0) !== CELL_OBSTACLE) {
            visited[nr][nc] = true;
            queue.push([nr, nc]);
          }
        }
      }
    }

    let badP = 0;
    let badD = 0;
    for (const [r, c] of pickups) {
      if (!visited[r][c]) {
        unreachable.add(`${r},${c}`);
        badP++;
      }
    }
    for (const [r, c] of dropoffs) {
      if (!visited[r][c]) {
        unreachable.add(`${r},${c}`);
        badD++;
      }
    }
    if (badP > 0) errors.push(`${badP} Pickup station(s) unreachable from robot bays.`);
    if (badD > 0) errors.push(`${badD} Dropoff station(s) unreachable from robot bays.`);
  }

  return {
    valid: errors.length === 0,
    errors,
    unreachable,
  };
}

function cloneGrid(g: number[][]): number[][] {
  return g.map((row) => [...row]);
}

export default function MapBuilderPage() {
  const router = useRouter();

  const [width, setWidth] = useState(30);
  const [height, setHeight] = useState(20);
  const [pendingWidth, setPendingWidth] = useState(30);
  const [pendingHeight, setPendingHeight] = useState(20);
  const [cellScaleM, setCellScaleM] = useState(1.0);

  const [grid, setGrid] = useState<number[][]>(() =>
    Array.from({ length: 20 }, () => Array(30).fill(CELL_FREE))
  );

  // Undo / Redo stacks
  const [undoStack, setUndoStack] = useState<number[][][]>([]);
  const [redoStack, setRedoStack] = useState<number[][][]>([]);

  const [activeTool, setActiveTool] = useState<Tool>('obstacle');
  const [drawMode, setDrawMode] = useState<DrawMode>('brush');

  const isMouseDownRef = useRef(false);
  const isRightClickRef = useRef(false);
  const rectStartRef = useRef<{ r: number; c: number } | null>(null);
  const strokeSnapshotRef = useRef<number[][] | null>(null);

  const [hovered, setHovered] = useState<{ r: number; c: number } | null>(null);
  const [rectPreview, setRectPreview] = useState<{ r1: number; c1: number; r2: number; c2: number } | null>(null);

  const [mapName, setMapName] = useState('My Custom Layout');
  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const [savedMaps, setSavedMaps] = useState<SavedMapMeta[]>([]);
  const [selectedSavedId, setSelectedSavedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const validation = useMemo(() => validateWarehouseGrid(grid), [grid]);

  const pushHistory = useCallback((snapshot: number[][]) => {
    setUndoStack((prev) => [...prev.slice(-29), cloneGrid(snapshot)]);
    setRedoStack([]);
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((r) => [...r, cloneGrid(grid)]);
      setGrid(last);
      setHeight(last.length);
      setWidth(last[0]?.length ?? 30);
      setPendingHeight(last.length);
      setPendingWidth(last[0]?.length ?? 30);
      return prev.slice(0, -1);
    });
  }, [grid]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setUndoStack((u) => [...u, cloneGrid(grid)]);
      setGrid(next);
      setHeight(next.length);
      setWidth(next[0]?.length ?? 30);
      setPendingHeight(next.length);
      setPendingWidth(next[0]?.length ?? 30);
      return prev.slice(0, -1);
    });
  }, [grid]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleUndo, handleRedo]);

  const loadSavedList = useCallback(async () => {
    try {
      const list = await api.getCustomMaps();
      setSavedMaps(list);
    } catch {
      // Ignore if offline
    }
  }, []);

  useEffect(() => {
    loadSavedList();
  }, [loadSavedList]);

  const handleResizeGrid = () => {
    const w = Math.max(10, Math.min(60, Number(pendingWidth) || 30));
    const h = Math.max(10, Math.min(40, Number(pendingHeight) || 20));
    setPendingWidth(w);
    setPendingHeight(h);
    pushHistory(grid);
    const resized = Array.from({ length: h }, (_, r) =>
      Array.from({ length: w }, (_, c) => grid[r]?.[c] ?? CELL_FREE)
    );
    setWidth(w);
    setHeight(h);
    setGrid(resized);
    setSaveStatus(`Resized grid to ${w} × ${h} (${(w * cellScaleM).toFixed(1)}m × ${(h * cellScaleM).toFixed(1)}m).`);
  };

  const loadPresetTemplate = async (name: string) => {
    setLoading(true);
    pushHistory(grid);
    try {
      if (name === 'blank') {
        setGrid(Array.from({ length: height }, () => Array(width).fill(CELL_FREE)));
      } else {
        const data = (await api.getPreset(name, width, height)) as {
          width: number;
          height: number;
          cells: number[][];
        };
        setWidth(data.width);
        setHeight(data.height);
        setPendingWidth(data.width);
        setPendingHeight(data.height);
        setGrid(data.cells);
      }
      setSaveStatus(`Loaded "${name}" template.`);
      setTimeout(() => setSaveStatus(null), 3000);
    } catch (err: unknown) {
      setSaveStatus(err instanceof Error ? err.message : 'Failed to load preset');
    } finally {
      setLoading(false);
    }
  };

  const handleLoadSavedMap = async (id: number) => {
    if (!id) return;
    setLoading(true);
    pushHistory(grid);
    try {
      const m = await api.getCustomMap(id);
      setWidth(m.width);
      setHeight(m.height);
      setPendingWidth(m.width);
      setPendingHeight(m.height);
      setGrid(m.cells);
      setMapName(m.name);
      setSelectedSavedId(id);
      setSaveStatus(`Loaded custom map "${m.name}".`);
      setTimeout(() => setSaveStatus(null), 3000);
    } catch (err: unknown) {
      setSaveStatus(err instanceof Error ? err.message : 'Failed to load map');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteSavedMap = async (id: number) => {
    if (!confirm('Are you sure you want to delete this custom map?')) return;
    try {
      await api.deleteCustomMap(id);
      if (selectedSavedId === id) setSelectedSavedId(null);
      await loadSavedList();
      setSaveStatus('Map deleted.');
      setTimeout(() => setSaveStatus(null), 3000);
    } catch (err: unknown) {
      setSaveStatus(err instanceof Error ? err.message : 'Failed to delete');
    }
  };

  const toolToCellType = (tool: Tool, erase: boolean): number => {
    if (erase) return CELL_FREE;
    switch (tool) {
      case 'obstacle': return CELL_OBSTACLE;
      case 'robot': return CELL_CHARGING;
      case 'pickup': return CELL_STORAGE;
      case 'dropoff': return CELL_DROPOFF;
      default: return CELL_FREE;
    }
  };

  const applyToolAt = useCallback(
    (r: number, c: number, tool: Tool, erase = false) => {
      if (r < 0 || r >= height || c < 0 || c >= width) return;
      const newType = toolToCellType(tool, erase);
      setGrid((prev) => {
        if (prev[r]?.[c] === newType) return prev;
        const next = prev.map((row) => [...row]);
        next[r][c] = newType;
        return next;
      });
    },
    [height, width]
  );

  const applyRectFill = useCallback(
    (r1: number, c1: number, r2: number, c2: number, tool: Tool, erase = false) => {
      const minR = Math.max(0, Math.min(r1, r2));
      const maxR = Math.min(height - 1, Math.max(r1, r2));
      const minC = Math.max(0, Math.min(c1, c2));
      const maxC = Math.min(width - 1, Math.max(c1, c2));
      const newType = toolToCellType(tool, erase);

      setGrid((prev) => {
        const next = cloneGrid(prev);
        for (let r = minR; r <= maxR; r++) {
          for (let c = minC; c <= maxC; c++) {
            next[r][c] = newType;
          }
        }
        return next;
      });
    },
    [height, width]
  );

  const stats = useMemo(() => {
    let obstacles = 0, robots = 0, pickups = 0, dropoffs = 0, free = 0;
    for (let r = 0; r < height; r++) {
      for (let c = 0; c < width; c++) {
        const v = grid[r]?.[c] ?? CELL_FREE;
        if (v === CELL_OBSTACLE) obstacles++;
        else if (v === CELL_CHARGING) robots++;
        else if (v === CELL_STORAGE) pickups++;
        else if (v === CELL_DROPOFF) dropoffs++;
        else free++;
      }
    }
    return { obstacles, robots, pickups, dropoffs, free };
  }, [grid, height, width]);

  // Canvas render loop
  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cw = canvas.width;
    const ch = canvas.height;
    ctx.clearRect(0, 0, cw, ch);

    const CELL = Math.floor(Math.min(cw / width, ch / height));
    if (CELL < 1) return;
    const offsetX = Math.floor((cw - CELL * width) / 2);
    const offsetY = Math.floor((ch - CELL * height) / 2);

    const t = getActiveCellTheme();

    ctx.fillStyle = t.floor;
    ctx.fillRect(0, 0, cw, ch);

    ctx.fillStyle = t.floor;
    ctx.fillRect(offsetX, offsetY, width * CELL, height * CELL);

    for (let r = 0; r < height; r++) {
      for (let c = 0; c < width; c++) {
        const x = offsetX + c * CELL;
        const y = offsetY + r * CELL;
        const ct = grid[r]?.[c] ?? CELL_FREE;
        const isUnreachable = validation.unreachable.has(`${r},${c}`);

        if (ct === CELL_OBSTACLE) {
          ctx.fillStyle = t.shelf;
          ctx.fillRect(x + 1, y + 1, CELL - 1, CELL - 1);
          ctx.strokeStyle = t.shelfBorder;
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 1.5, y + 1.5, CELL - 2, CELL - 2);
          ctx.strokeStyle = t.gridLine;
          ctx.beginPath();
          ctx.moveTo(x + 3, y + CELL - 3);
          ctx.lineTo(x + CELL - 3, y + 3);
          ctx.stroke();
        } else if (ct === CELL_CHARGING) {
          ctx.fillStyle = t.charging;
          ctx.fillRect(x + 1, y + 1, CELL - 1, CELL - 1);
          ctx.strokeStyle = t.chargingBorder;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x + 1.5, y + 1.5, CELL - 2, CELL - 2);
          ctx.fillStyle = '#ffffff';
          ctx.font = `bold ${Math.max(8, CELL * 0.42)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('C', x + CELL / 2, y + CELL / 2);
        } else if (ct === CELL_STORAGE) {
          ctx.fillStyle = t.pickup;
          ctx.fillRect(x + 1, y + 1, CELL - 1, CELL - 1);
          ctx.strokeStyle = isUnreachable ? '#ef4444' : t.pickupBorder;
          ctx.lineWidth = isUnreachable ? 2.5 : 1.5;
          ctx.strokeRect(x + 1.5, y + 1.5, CELL - 2, CELL - 2);
          ctx.fillStyle = isUnreachable ? '#fecaca' : '#ffffff';
          ctx.font = `bold ${Math.max(8, CELL * 0.42)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(isUnreachable ? '!' : 'P', x + CELL / 2, y + CELL / 2);
        } else if (ct === CELL_DROPOFF) {
          ctx.fillStyle = t.dropoff;
          ctx.fillRect(x + 1, y + 1, CELL - 1, CELL - 1);
          ctx.strokeStyle = isUnreachable ? '#ef4444' : t.dropoffBorder;
          ctx.lineWidth = isUnreachable ? 2.5 : 1.5;
          ctx.strokeRect(x + 1.5, y + 1.5, CELL - 2, CELL - 2);
          ctx.fillStyle = isUnreachable ? '#fecaca' : '#ffffff';
          ctx.font = `bold ${Math.max(8, CELL * 0.42)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(isUnreachable ? '!' : 'D', x + CELL / 2, y + CELL / 2);
        } else {
          ctx.fillStyle = t.floor;
          ctx.fillRect(x + 1, y + 1, CELL - 1, CELL - 1);
          ctx.strokeStyle = t.gridLine;
          ctx.lineWidth = 0.5;
          ctx.strokeRect(x + 0.5, y + 0.5, CELL, CELL);
          if (CELL >= 14) {
            ctx.fillStyle = t.shelfBorder;
            ctx.fillRect(x + CELL / 2 - 0.5, y + CELL / 2 - 0.5, 1, 1);
          }
        }
      }
    }

    // Rectangle preview overlay
    if (rectPreview) {
      const minR = Math.min(rectPreview.r1, rectPreview.r2);
      const maxR = Math.max(rectPreview.r1, rectPreview.r2);
      const minC = Math.min(rectPreview.c1, rectPreview.c2);
      const maxC = Math.max(rectPreview.c1, rectPreview.c2);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.2)';
      ctx.fillRect(
        offsetX + minC * CELL,
        offsetY + minR * CELL,
        (maxC - minC + 1) * CELL,
        (maxR - minR + 1) * CELL
      );
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(
        offsetX + minC * CELL,
        offsetY + minR * CELL,
        (maxC - minC + 1) * CELL,
        (maxR - minR + 1) * CELL
      );
      ctx.setLineDash([]);
    } else if (hovered && hovered.r >= 0 && hovered.r < height && hovered.c >= 0 && hovered.c < width) {
      const hx = offsetX + hovered.c * CELL;
      const hy = offsetY + hovered.r * CELL;
      ctx.strokeStyle = '#60a5fa';
      ctx.lineWidth = 2;
      ctx.strokeRect(hx + 0.5, hy + 0.5, CELL - 1, CELL - 1);
    }
  }, [width, height, grid, hovered, rectPreview, validation.unreachable]);

  useEffect(() => {
    renderCanvas();
  }, [renderCanvas]);

  useEffect(() => {
    const onTheme = () => renderCanvas();
    window.addEventListener(THEME_CHANGE_EVENT, onTheme);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onTheme);
  }, [renderCanvas]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const obs = new ResizeObserver(() => {
      canvas.width = canvas.offsetWidth;
      canvas.height = canvas.offsetHeight;
      renderCanvas();
    });
    obs.observe(canvas);
    canvas.width = canvas.offsetWidth;
    canvas.height = canvas.offsetHeight;
    renderCanvas();
    return () => obs.disconnect();
  }, [renderCanvas]);

  const getCellFromMouse = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    const CELL = Math.floor(Math.min(canvas.width / width, canvas.height / height));
    if (CELL < 1) return null;
    const offsetX = Math.floor((canvas.width - CELL * width) / 2);
    const offsetY = Math.floor((canvas.height - CELL * height) / 2);

    const c = Math.floor((px - offsetX) / CELL);
    const r = Math.floor((py - offsetY) / CELL);
    if (r >= 0 && r < height && c >= 0 && c < width) return { r, c };
    return null;
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    isMouseDownRef.current = true;
    isRightClickRef.current = e.button === 2;
    strokeSnapshotRef.current = cloneGrid(grid);

    const cell = getCellFromMouse(e);
    if (!cell) return;

    if (drawMode === 'rect') {
      rectStartRef.current = cell;
      setRectPreview({ r1: cell.r, c1: cell.c, r2: cell.r, c2: cell.c });
    } else {
      applyToolAt(cell.r, cell.c, activeTool, isRightClickRef.current);
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const cell = getCellFromMouse(e);
    setHovered(cell);
    if (!isMouseDownRef.current || !cell) return;

    if (drawMode === 'rect' && rectStartRef.current) {
      setRectPreview({
        r1: rectStartRef.current.r,
        c1: rectStartRef.current.c,
        r2: cell.r,
        c2: cell.c,
      });
    } else if (drawMode === 'brush') {
      applyToolAt(cell.r, cell.c, activeTool, isRightClickRef.current);
    }
  };

  const handleMouseUp = () => {
    if (isMouseDownRef.current && strokeSnapshotRef.current) {
      if (drawMode === 'rect' && rectPreview) {
        pushHistory(strokeSnapshotRef.current);
        applyRectFill(
          rectPreview.r1,
          rectPreview.c1,
          rectPreview.r2,
          rectPreview.c2,
          activeTool,
          isRightClickRef.current
        );
      } else if (drawMode === 'brush') {
        pushHistory(strokeSnapshotRef.current);
      }
    }
    isMouseDownRef.current = false;
    isRightClickRef.current = false;
    rectStartRef.current = null;
    strokeSnapshotRef.current = null;
    setRectPreview(null);
  };

  const handleSaveMap = async () => {
    if (!mapName.trim()) {
      setSaveStatus('Please enter a map name before saving.');
      return;
    }
    setLoading(true);
    try {
      await api.saveCustomMap({
        name: mapName.trim(),
        cells: grid,
        width,
        height,
        robot_count: stats.robots || 5,
        description: `Custom layout (${width}x${height}, ${cellScaleM}m/cell): ${stats.robots} bays, ${stats.pickups} pickups, ${stats.dropoffs} dropoffs`,
      });
      setSaveStatus(`Map "${mapName}" saved successfully!`);
      await loadSavedList();
      setTimeout(() => setSaveStatus(null), 3000);
    } catch (err: unknown) {
      setSaveStatus(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setLoading(false);
    }
  };

  const handleDuplicateMap = () => {
    const copyName = `${mapName.trim() || 'Custom Map'} (Copy)`;
    setMapName(copyName);
    setSelectedSavedId(null);
    setSaveStatus(`Duplicated as "${copyName}". Edit and save or simulate directly.`);
    setTimeout(() => setSaveStatus(null), 3500);
  };

  const handleExportJson = () => {
    const payload = {
      name: mapName.trim() || 'wareswarm-map',
      width,
      height,
      cell_scale_m: cellScaleM,
      cells: grid,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(mapName.trim() || 'wareswarm-map').replace(/\s+/g, '_').toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed.cells) || parsed.cells.length === 0 || !Array.isArray(parsed.cells[0])) {
        throw new Error('Invalid map JSON: missing 2D "cells" matrix.');
      }
      pushHistory(grid);
      const h = parsed.cells.length;
      const w = parsed.cells[0].length;
      setHeight(h);
      setWidth(w);
      setPendingHeight(h);
      setPendingWidth(w);
      setGrid(parsed.cells);
      if (parsed.name) setMapName(String(parsed.name));
      if (parsed.cell_scale_m) setCellScaleM(Number(parsed.cell_scale_m));
      setSaveStatus(`Imported "${parsed.name || file.name}" (${w} × ${h}).`);
    } catch (err: unknown) {
      setSaveStatus(err instanceof Error ? err.message : 'Failed to import JSON');
    } finally {
      e.target.value = '';
    }
  };

  const handleLaunchSimulator = async () => {
    if (!validation.valid) {
      setSaveStatus(`Cannot simulate yet: ${validation.errors.join(' ')}`);
      return;
    }
    setLoading(true);
    try {
      await api.applyCustomMap({
        cells: grid,
        width,
        height,
        name: mapName || 'Custom Warehouse',
        robot_count: stats.robots || 5,
      });
      router.push('/simulator');
    } catch (err: unknown) {
      setSaveStatus(err instanceof Error ? err.message : 'Launch failed');
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] p-4 md:p-5 max-w-7xl mx-auto flex flex-col gap-4">
      {/* Top Header & Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-surface border border-surface-2 rounded-2xl p-4 shadow-lg">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xl">🛠️</span>
            <h1 className="text-lg sm:text-xl font-extrabold text-white tracking-wide">
              Warehouse Map Builder
            </h1>
          </div>
          <p className="text-xs text-gray-400 mt-0.5">
            Paint shelves, robot bays (C), pickups (P), and dropoffs (D) — validated for reachability before simulation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            className="px-2.5 py-2 bg-surface-2 hover:bg-gray-700 disabled:opacity-40 text-gray-200 border border-gray-700 text-xs font-semibold rounded-xl"
            title="Undo (Ctrl+Z)"
          >
            ↶ Undo
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            className="px-2.5 py-2 bg-surface-2 hover:bg-gray-700 disabled:opacity-40 text-gray-200 border border-gray-700 text-xs font-semibold rounded-xl"
            title="Redo (Ctrl+Y)"
          >
            ↷ Redo
          </button>

          <button
            type="button"
            onClick={handleExportJson}
            className="px-3 py-2 bg-surface-2 hover:bg-gray-700 text-gray-200 border border-gray-700 text-xs font-semibold rounded-xl"
          >
            ↓ Export JSON
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-2 bg-surface-2 hover:bg-gray-700 text-gray-200 border border-gray-700 text-xs font-semibold rounded-xl"
          >
            ↑ Import JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportJson}
            className="hidden"
          />

          <button
            type="button"
            onClick={handleSaveMap}
            disabled={loading}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-surface-2 hover:bg-gray-700 text-gray-200 border border-gray-600 font-semibold text-xs rounded-xl"
          >
            <span>💾</span>
            <span>Save</span>
          </button>

          <button
            type="button"
            onClick={handleLaunchSimulator}
            disabled={loading || !validation.valid}
            title={!validation.valid ? validation.errors.join(' ') : 'Apply this map and open Simulator'}
            className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs rounded-xl shadow-md transition-all"
          >
            <span>🚀</span>
            <span>Simulate This Map</span>
          </button>
        </div>
      </div>

      {saveStatus && (
        <div className="bg-blue-950/70 border border-blue-600 text-blue-200 text-xs px-4 py-2 rounded-xl flex items-center justify-between">
          <span>{saveStatus}</span>
          <button onClick={() => setSaveStatus(null)} className="text-blue-400 hover:text-white">✕</button>
        </div>
      )}

      {/* Side-by-Side Workspace (Tools Left, Canvas Right on md+ screens) */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
        {/* Left Sidebar */}
        <div className="md:col-span-4 lg:col-span-3 space-y-3">
          {/* Painting Tools + Draw Mode */}
          <div className="bg-surface border border-surface-2 rounded-2xl p-3.5 shadow">
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-xs font-bold text-gray-300 uppercase tracking-wider">
                🎨 Painting Tools
              </h3>
              <div className="inline-flex rounded-lg bg-surface-2 p-0.5 border border-gray-700 text-[10px]">
                <button
                  type="button"
                  onClick={() => setDrawMode('brush')}
                  className={clsx(
                    'px-2 py-0.5 rounded font-bold',
                    drawMode === 'brush' ? 'bg-accent text-white' : 'text-gray-400 hover:text-white'
                  )}
                >
                  Brush
                </button>
                <button
                  type="button"
                  onClick={() => setDrawMode('rect')}
                  className={clsx(
                    'px-2 py-0.5 rounded font-bold',
                    drawMode === 'rect' ? 'bg-accent text-white' : 'text-gray-400 hover:text-white'
                  )}
                >
                  ▭ Rect
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-1.5">
              {[
                { id: 'obstacle' as Tool, label: '🧱 Obstacle / Shelf', activeBg: 'bg-slate-800/80 border-slate-400 text-slate-100' },
                { id: 'robot' as Tool, label: '🔋 Charging / Spawn (C)', activeBg: 'bg-indigo-950/60 border-indigo-500 text-indigo-200' },
                { id: 'pickup' as Tool, label: '📦 Pickup Station (P)', activeBg: 'bg-amber-950/60 border-amber-500 text-amber-200' },
                { id: 'dropoff' as Tool, label: '🏁 Dropoff Station (D)', activeBg: 'bg-emerald-950/60 border-emerald-500 text-emerald-200' },
                { id: 'erase' as Tool, label: '🧹 Free / Erase', activeBg: 'bg-gray-800 border-gray-400 text-white' },
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => setActiveTool(t.id)}
                  className={clsx(
                    'w-full text-left px-2.5 py-2 rounded-xl border transition-all text-xs font-semibold',
                    activeTool === t.id
                      ? `${t.activeBg} shadow-sm`
                      : 'bg-surface-2/60 border-gray-700/60 text-gray-300 hover:bg-surface-2'
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <p className="text-[10px] text-gray-500 mt-2">
              {drawMode === 'rect'
                ? 'Drag diagonally to fill a rectangular shelf/zone. Right-drag erases.'
                : 'Click & drag to paint. Right-click erases.'}
            </p>
          </div>

          {/* Grid Dimensions & Real-World Scale */}
          <div className="bg-surface border border-surface-2 rounded-2xl p-3.5 shadow space-y-2.5">
            <h3 className="text-xs font-bold text-gray-300 uppercase tracking-wider">
              📏 Dimensions & Scale
            </h3>
            <div className="grid grid-cols-3 gap-1.5 text-xs">
              <div>
                <label className="text-[10px] text-gray-400 block mb-0.5">Width</label>
                <input
                  type="number"
                  min={10}
                  max={60}
                  value={pendingWidth}
                  onChange={(e) => setPendingWidth(Number(e.target.value))}
                  className="w-full bg-surface-2 text-white text-xs px-2 py-1 rounded border border-gray-700 font-mono"
                />
              </div>
              <div>
                <label className="text-[10px] text-gray-400 block mb-0.5">Height</label>
                <input
                  type="number"
                  min={10}
                  max={40}
                  value={pendingHeight}
                  onChange={(e) => setPendingHeight(Number(e.target.value))}
                  className="w-full bg-surface-2 text-white text-xs px-2 py-1 rounded border border-gray-700 font-mono"
                />
              </div>
              <div>
                <label className="text-[10px] text-gray-400 block mb-0.5">Scale/Cell</label>
                <select
                  value={cellScaleM}
                  onChange={(e) => setCellScaleM(Number(e.target.value))}
                  className="w-full bg-surface-2 text-white text-xs px-1.5 py-1 rounded border border-gray-700 font-mono"
                >
                  <option value={0.5}>0.5m</option>
                  <option value={1}>1.0m</option>
                  <option value={1.5}>1.5m</option>
                  <option value={2}>2.0m</option>
                </select>
              </div>
            </div>
            <button
              type="button"
              onClick={handleResizeGrid}
              className="w-full py-1.5 bg-surface-2 hover:bg-gray-700 border border-gray-700 rounded-lg text-xs text-gray-200 font-semibold"
            >
              Apply Dimensions ({(width * cellScaleM).toFixed(0)}m × {(height * cellScaleM).toFixed(0)}m)
            </button>
          </div>

          {/* Template Starters */}
          <div className="bg-surface border border-surface-2 rounded-2xl p-3.5 shadow">
            <h3 className="text-xs font-bold text-gray-300 uppercase tracking-wider mb-2">
              📐 Templates
            </h3>
            <div className="grid grid-cols-2 gap-1.5 text-xs">
              <button onClick={() => loadPresetTemplate('warehouse')} className="px-2 py-1.5 bg-surface-2 hover:bg-gray-700 border border-gray-700 rounded-lg text-gray-300">
                Warehouse
              </button>
              <button onClick={() => loadPresetTemplate('congested')} className="px-2 py-1.5 bg-surface-2 hover:bg-gray-700 border border-gray-700 rounded-lg text-gray-300">
                Congested
              </button>
              <button onClick={() => loadPresetTemplate('open_floor')} className="px-2 py-1.5 bg-surface-2 hover:bg-gray-700 border border-gray-700 rounded-lg text-gray-300">
                Open Floor
              </button>
              <button onClick={() => loadPresetTemplate('random')} className="px-2 py-1.5 bg-surface-2 hover:bg-gray-700 border border-gray-700 rounded-lg text-gray-300">
                Random
              </button>
              <button onClick={() => loadPresetTemplate('blank')} className="col-span-2 px-2 py-1.5 bg-rose-950/40 hover:bg-rose-900/60 border border-rose-800/80 rounded-lg text-rose-300 font-semibold">
                🧹 Clear Grid
              </button>
            </div>
          </div>

          {/* Saved Maps & Duplicate */}
          <div className="bg-surface border border-surface-2 rounded-2xl p-3.5 shadow space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-gray-300 uppercase tracking-wider">
                📂 Saved Maps
              </h3>
              <button
                type="button"
                onClick={handleDuplicateMap}
                className="text-[11px] text-accent hover:underline font-semibold"
              >
                ⧉ Duplicate
              </button>
            </div>
            <input
              type="text"
              value={mapName}
              onChange={(e) => setMapName(e.target.value)}
              placeholder="Map name..."
              className="w-full bg-surface-2 text-white text-xs px-2.5 py-1.5 rounded-lg border border-gray-700 focus:outline-none focus:border-accent"
            />
            {savedMaps.length > 0 && (
              <div className="flex gap-1.5">
                <select
                  value={selectedSavedId || ''}
                  onChange={(e) => handleLoadSavedMap(Number(e.target.value))}
                  className="flex-1 bg-surface-2 text-white text-xs px-2 py-1.5 rounded-lg border border-gray-700"
                >
                  <option value="">-- Load saved map --</option>
                  {savedMaps.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.width}×{m.height})
                    </option>
                  ))}
                </select>
                {selectedSavedId && (
                  <button
                    onClick={() => handleDeleteSavedMap(selectedSavedId)}
                    className="px-2.5 py-1 bg-rose-950 hover:bg-rose-900 border border-rose-800 text-rose-300 rounded text-xs"
                    title="Delete saved map"
                  >
                    🗑️
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Canvas & Live Validation */}
        <div className="md:col-span-8 lg:col-span-9 flex flex-col gap-3">
          {/* Stats & Validation Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 bg-surface border border-surface-2 rounded-xl p-2.5 text-xs">
            <div className="bg-surface-2/60 px-2.5 py-1.5 rounded-lg border border-gray-700/60">
              <span className="text-[10px] text-gray-400 block">🤖 Bays (C)</span>
              <span className="font-mono font-bold text-emerald-400">{stats.robots}</span>
            </div>
            <div className="bg-surface-2/60 px-2.5 py-1.5 rounded-lg border border-gray-700/60">
              <span className="text-[10px] text-gray-400 block">📦 Pickups (P)</span>
              <span className="font-mono font-bold text-orange-400">{stats.pickups}</span>
            </div>
            <div className="bg-surface-2/60 px-2.5 py-1.5 rounded-lg border border-gray-700/60">
              <span className="text-[10px] text-gray-400 block">🏁 Dropoffs (D)</span>
              <span className="font-mono font-bold text-indigo-400">{stats.dropoffs}</span>
            </div>
            <div className="bg-surface-2/60 px-2.5 py-1.5 rounded-lg border border-gray-700/60">
              <span className="text-[10px] text-gray-400 block">🧱 Obstacles</span>
              <span className="font-mono font-bold text-amber-400">{stats.obstacles}</span>
            </div>
            <div className="bg-surface-2/60 px-2.5 py-1.5 rounded-lg border border-gray-700/60">
              <span className="text-[10px] text-gray-400 block">Hovered Cell</span>
              <span className="font-mono text-gray-300">
                {hovered ? `(${hovered.r}, ${hovered.c})` : '—'}
              </span>
            </div>
          </div>

          {/* BFS Reachability Validation Banner */}
          <div
            className={clsx(
              'px-3.5 py-2 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2',
              validation.valid
                ? 'bg-emerald-950/35 border-emerald-700/60 text-emerald-300'
                : 'bg-rose-950/40 border-rose-700/70 text-rose-300'
            )}
          >
            {validation.valid ? (
              <span className="font-semibold">
                ✓ Map Validated: All {stats.pickups} pickups and {stats.dropoffs} dropoffs are reachable from robot bays.
              </span>
            ) : (
              <span className="font-semibold">
                ⚠ Validation: {validation.errors.join(' · ')}
              </span>
            )}
            <span className="text-[11px] font-mono text-gray-400">
              {width} × {height} cells ({(width * cellScaleM).toFixed(0)}m × {(height * cellScaleM).toFixed(0)}m)
            </span>
          </div>

          {/* Canvas Viewport */}
          <div className="bg-surface border border-surface-2 rounded-2xl overflow-hidden p-3 flex flex-col shadow-inner">
            <div className="relative w-full h-[480px] sm:h-[520px] rounded-xl overflow-hidden border border-gray-800 bg-background">
              <canvas
                ref={canvasRef}
                className="w-full h-full cursor-crosshair"
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
                onContextMenu={(e) => e.preventDefault()}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
