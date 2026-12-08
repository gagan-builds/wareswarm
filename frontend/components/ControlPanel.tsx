/**

 * Purpose: Comprehensive simulation control sidebar and configuration console.

 * Role in the project: Collects user inputs (playback actions, fleet parameters, planners, seeds) and synchronizes them with backend state.

 * Key contents: ControlPanel component, playback triggers (Start, Pause, Resume, Step, Reset), click mode tools, accordion sections for compact 1366x768 screens, seed randomizer.

 * Talks to: frontend/lib/api.ts, frontend/lib/types.ts, frontend/app/simulator/page.tsx.

 */

'use client';



import { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Battery,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Pause,
  Play,
  RotateCcw,
  Shuffle,
  StepForward,
  User,
  Wrench,
} from 'lucide-react';
import { api } from '../lib/api';

import type { ManualPickDraft, SimState } from '../lib/types';

import clsx from 'clsx';



interface Props {
  running: boolean;
  paused: boolean;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStep: () => void;
  onReset: (newConfig?: Record<string, unknown>) => void;
  clickMode: string;
  setClickMode: (m: string) => void;
  state?: SimState | null;
  selectedRobotId?: number | null;
  setSelectedRobotId?: (id: number | null) => void;
  onManualAssign?: (params: { robot_id: number; start_row?: number; start_col?: number; pickup_row?: number; pickup_col?: number; dest_row?: number; dest_col?: number; priority?: number }) => Promise<void>;
  onSetPriority?: (robot_id: number, priority: number) => Promise<void>;
  manualDraft?: ManualPickDraft;
  setManualDraft?: (d: ManualPickDraft) => void;
}



/**

 * Interactive simulation control panel component.

 * Synchronizes local configuration form state with backend SimConfigData as the single source of truth.

 * Renders collapsible accordion sections for small screens and binds playback controls.

 * @param {Props} props Control callbacks, playback status flags, click tool modes, and simulation state.

 */

export default function ControlPanel({
  running,
  paused,
  onStart,
  onPause,
  onResume,
  onStep,
  onReset,
  clickMode,
  setClickMode,
  state,
  selectedRobotId,
  setSelectedRobotId,
  onManualAssign,
  onSetPriority,
  manualDraft,
  setManualDraft,
}: Props) {

  const [pickupRowInput, setPickupRowInput] = useState<string>('');
  const [pickupColInput, setPickupColInput] = useState<string>('');
  const [destRowInput, setDestRowInput] = useState<string>('');
  const [destColInput, setDestColInput] = useState<string>('');

  // Local form state

  const [cfg, setCfg] = useState({

    num_robots: 5,

    planner: 'astar',

    heuristic: 'manhattan',

    connectivity: 4,

    coordination: 'swarm',

    allocation: 'nearest',

    task_rate: 0.0,

    auto_assign_tasks: false,

    seed: '42',

    speed: 1.0,

    map_preset: 'warehouse',

    grid_width: 30,

    grid_height: 20,

    battery_enabled: true,

    battery_capacity_wh: 100,

    low_battery_threshold: 20,

    charging_speed_pct: 8,

  });



  // Accordion section collapse state: Basic Settings open, Advanced collapsed by default
  const [openSections, setOpenSections] = useState({
    clickMode: true,
    manualAssign: false,
    fleet: true,
    advanced: false,
    sim: true,
  });

  const isRunningActive = running && !paused;



  // Available custom map templates from database

  const [customTemplates, setCustomTemplates] = useState<

    Array<{ id: number; name: string; robot_count: number; width: number; height: number }>

  >([]);

  const [switchingPreset, setSwitchingPreset] = useState(false);
  const [maxRobots, setMaxRobots] = useState(30);
  const [effectivePlan, setEffectivePlan] = useState('enterprise');
  const [appliedNotice, setAppliedNotice] = useState<string | null>(null);



  useEffect(() => {

    api.getCustomMaps()

      .then((maps) => {

        if (Array.isArray(maps)) {

          setCustomTemplates(maps as any[]);

        }

      })

      .catch(() => {});

    api.getSubscription()
      .then((data) => {
        setMaxRobots(30);
        setEffectivePlan('enterprise');
      })
      .catch(() => {});
  }, []);



  const toggleSection = (sec: 'clickMode' | 'manualAssign' | 'fleet' | 'advanced' | 'sim') => {
    setOpenSections(p => ({ ...p, [sec]: !p[sec] }));
  };



  // Sync form inputs with backend state as single source of truth

  useEffect(() => {

    if (state?.config) {

      setCfg(prev => ({

        ...prev,

        num_robots: state.config?.num_robots ?? prev.num_robots,

        planner: state.config?.planner ?? prev.planner,

        heuristic: state.config?.heuristic ?? prev.heuristic,

        connectivity: state.config?.connectivity ?? prev.connectivity,

        coordination: state.config?.coordination ?? prev.coordination,

        allocation: state.config?.allocation ?? prev.allocation,

        task_rate: state.config?.task_rate ?? prev.task_rate,

        auto_assign_tasks: state.config?.auto_assign_tasks ?? prev.auto_assign_tasks,

        seed: state.config?.seed !== null && state.config?.seed !== undefined ? String(state.config.seed) : prev.seed,

        speed: state.config?.speed ?? prev.speed,

        map_preset: state.config?.map_preset ?? prev.map_preset,

        grid_width: state.config?.grid_width ?? prev.grid_width,

        grid_height: state.config?.grid_height ?? prev.grid_height,

        battery_enabled: state.config?.battery_enabled ?? prev.battery_enabled,

        battery_capacity_wh: state.config?.battery_capacity_wh ?? prev.battery_capacity_wh,

        low_battery_threshold: state.config?.low_battery_threshold ?? prev.low_battery_threshold,

        charging_speed_pct: state.config?.charging_speed_pct ?? prev.charging_speed_pct,

      }));

    }

  }, [state?.config]);



  const handleToggleAutoAssign = async (enabled: boolean) => {
    try {
      await api.setAutoAssign(enabled);
      setCfg((prev: any) => ({
        ...prev,
        auto_assign_tasks: enabled,
        task_rate: enabled ? (Number(prev.task_rate) > 0 ? prev.task_rate : 0.3) : 0.0,
      }));
      if (!enabled) {
        // Automatically enter 2-click grid selection mode (1. Pickup -> 2. Destination)
        setManualDraft?.({ pickup: null, dest: null, step: 'pickup' });
        setClickMode('assign_robot');
        setAppliedNotice('User Only: Click Pickup (P) then Destination (D) on grid');
      } else {
        setManualDraft?.({ pickup: null, dest: null, step: 'pickup' });
        if (clickMode === 'assign_robot') setClickMode('none');
        setAppliedNotice('Auto-assignment enabled');
      }
      setTimeout(() => setAppliedNotice(null), 4000);
    } catch (e) {
      console.error('Failed to toggle auto-assign:', e);
    }
  };

  // Keep coordinate input boxes synchronized with active mouse picks on the warehouse grid
  useEffect(() => {
    if (manualDraft?.pickup) {
      setPickupRowInput(String(manualDraft.pickup[0]));
      setPickupColInput(String(manualDraft.pickup[1]));
    }
    if (manualDraft?.dest) {
      setDestRowInput(String(manualDraft.dest[0]));
      setDestColInput(String(manualDraft.dest[1]));
    }
  }, [manualDraft]);

  const handleApplyOnly = async () => {
    const payload = {
      ...cfg,
      num_robots: Number(cfg.num_robots),
      seed: String(cfg.seed).trim() === '' ? null : Number(cfg.seed),
      connectivity: Number(cfg.connectivity),
      task_rate: Boolean(cfg.auto_assign_tasks) ? Number(cfg.task_rate) : 0.0,
      auto_assign_tasks: Boolean(cfg.auto_assign_tasks),
      speed: Number(cfg.speed),
      grid_width: Number(cfg.grid_width),
      grid_height: Number(cfg.grid_height),
      battery_enabled: Boolean(cfg.battery_enabled),
      battery_capacity_wh: Number(cfg.battery_capacity_wh),
      low_battery_threshold: Number(cfg.low_battery_threshold),
      charging_speed_pct: Number(cfg.charging_speed_pct),
      preserve_grid: true,
      cells: state?.grid?.cells,
    };
    await onReset(payload);
    setAppliedNotice('Map & Pickups applied to fleet!');
    setTimeout(() => setAppliedNotice(null), 3000);
  };

  const handleResetOnly = async () => {
    await onReset();
    setAppliedNotice('Simulation reset to default map.');
    setTimeout(() => setAppliedNotice(null), 3000);
  };

  const handleApplyAndReset = async (overrideCfg?: any) => {
    const base = (overrideCfg && typeof overrideCfg === 'object' && 'num_robots' in overrideCfg) ? overrideCfg : cfg;
    setCfg(base);
    const payload = {
      ...base,
      num_robots: Number(base.num_robots),
      seed: String(base.seed).trim() === '' ? null : Number(base.seed),
      connectivity: Number(base.connectivity),
      task_rate: Boolean(base.auto_assign_tasks) ? Number(base.task_rate) : 0.0,
      auto_assign_tasks: Boolean(base.auto_assign_tasks),
      speed: Number(base.speed),
      grid_width: Number(base.grid_width),
      grid_height: Number(base.grid_height),
      battery_enabled: Boolean(base.battery_enabled),
      battery_capacity_wh: Number(base.battery_capacity_wh),
      low_battery_threshold: Number(base.low_battery_threshold),
      charging_speed_pct: Number(base.charging_speed_pct),
    };
    onReset(payload);
  };



  const handlePresetChange = async (val: string) => {

    setSwitchingPreset(true);

    try {

      if (val.startsWith('custom_')) {

        const id = Number(val.replace('custom_', ''));

        const fullMap = await api.getCustomMap(id);

        if (fullMap && fullMap.cells) {

          await api.applyCustomMap({

            cells: fullMap.cells,

            width: fullMap.width,

            height: fullMap.height,

            name: fullMap.name,

            robot_count: fullMap.robot_count,

          });

          setCfg(prev => ({

            ...prev,

            map_preset: val,

            grid_width: fullMap.width,

            grid_height: fullMap.height,

            num_robots: fullMap.robot_count || prev.num_robots,

          }));

          onReset();

        }

      } else {

        await api.applyPreset(val);

        setCfg(prev => ({ ...prev, map_preset: val }));

        onReset();

      }

    } catch (err) {

      console.error('Failed to apply preset/template:', err);

      handleApplyAndReset({ ...cfg, map_preset: val });

    } finally {

      setSwitchingPreset(false);

    }

  };



  const randomizeSeed = () => {

    const rand = Math.floor(Math.random() * 900000) + 100000;

    setCfg(p => ({ ...p, seed: String(rand) }));

  };



  const field = (label: string, children: React.ReactNode) => (

    <div className="mb-2.5">

      <label className="block text-[11px] font-medium text-gray-400 mb-1">{label}</label>

      {children}

    </div>

  );



  const select = (

    key: keyof typeof cfg,

    opts: { label: string; value: string | number }[],

    onExtraChange?: (val: string) => void,

    customValue?: string

  ) => (

    <select

      className="w-full bg-surface-2 text-white text-xs rounded px-2 py-1.5 border border-gray-700 focus:outline-none focus:border-accent"

      value={customValue !== undefined ? customValue : String(cfg[key])}

      onChange={e => {

        const val = e.target.value;

        setCfg(p => ({ ...p, [key]: val }));

        if (onExtraChange) onExtraChange(val);

      }}

    >

      {opts.map(o => (

        <option key={o.value} value={o.value}>

          {o.label}

        </option>

      ))}

    </select>

  );



  const numInput = (key: keyof typeof cfg, min: number, max: number, step = 1) => (

    <input

      type="number"

      min={min}

      max={max}

      step={step}

      className="w-full bg-surface-2 text-white text-xs rounded px-2 py-1.5 border border-gray-700 focus:outline-none focus:border-accent font-mono"

      value={String(cfg[key])}

      onChange={e => setCfg(p => ({ ...p, [key]: e.target.value }))}

    />

  );



  return (
    <div className="flex flex-col h-full bg-surface border border-subtle rounded text-sm overflow-hidden select-none">
      {/* Header with Playback Controls */}
      <div className="p-3 border-b border-subtle bg-surface z-10">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-ink font-medium text-xs">Simulation controls</h2>
          <span
            className={clsx(
              'text-[11px] font-mono px-1.5 py-0.5 rounded-sm border',
              running
                ? paused
                  ? 'bg-warning/10 text-warning border-warning/30'
                  : 'bg-success/10 text-success border-success/30'
                : 'bg-surface-2 text-muted border-subtle'
            )}
          >
            {running ? (paused ? 'Paused' : 'Running') : 'Stopped'}
          </span>
        </div>

        {/* Playback Buttons */}
        <div className="flex items-center gap-1.5">
          {!running ? (
            <button
              onClick={onStart}
              title="Start simulation (Space)"
              className="flex-1 px-2.5 py-1.5 rounded text-xs font-medium bg-accent hover:opacity-90 text-white transition-opacity duration-150 flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Start</span>
            </button>
          ) : paused ? (
            <button
              onClick={onResume}
              title="Resume simulation (Space)"
              className="flex-1 px-2.5 py-1.5 rounded text-xs font-medium bg-accent hover:opacity-90 text-white transition-opacity duration-150 flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Resume</span>
            </button>
          ) : (
            <button
              onClick={onPause}
              title="Pause simulation (Space)"
              className="flex-1 px-2.5 py-1.5 rounded text-xs font-medium bg-warning hover:opacity-90 text-white transition-opacity duration-150 flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>Pause</span>
            </button>
          )}

          <button
            onClick={onStep}
            disabled={isRunningActive}
            title={isRunningActive ? 'Pause first to step single ticks' : 'Step 1 tick (N)'}
            className={clsx(
              'px-2 py-1.5 rounded text-xs font-medium border transition-colors duration-150 flex items-center gap-1 whitespace-nowrap',
              isRunningActive
                ? 'bg-surface-2/60 text-muted border-subtle cursor-not-allowed opacity-60'
                : 'bg-surface-2 hover:bg-gray-700 text-ink border-subtle'
            )}
          >
            <StepForward className="w-3.5 h-3.5" />
            <span>Step</span>
          </button>

          <button
            onClick={() => handleApplyAndReset()}
            title="Stop & Reset to Tick 0 (R)"
            className="px-2 py-1.5 rounded text-xs font-medium bg-surface-2 hover:bg-danger/15 border border-subtle hover:border-danger/40 text-danger transition-colors duration-150 flex items-center gap-1 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto divide-y divide-subtle">
        {/* Section 1: Canvas Click Mode */}
        <div>
          <button
            type="button"
            onClick={() => toggleSection('clickMode')}
            className="w-full px-3 py-2 text-left flex justify-between items-center text-xs font-medium text-ink hover:bg-surface-2/50 transition-colors duration-150"
          >
            <span>Grid interaction tools</span>
            {openSections.clickMode ? <ChevronUp className="w-3.5 h-3.5 text-muted" /> : <ChevronDown className="w-3.5 h-3.5 text-muted" />}
          </button>

          {openSections.clickMode && (
            <div className="px-3 pb-3 pt-1">
              {isRunningActive && (
                <div className="mb-2 px-2 py-1.5 rounded bg-warning/10 border border-warning/30 text-warning text-[11px]">
                  Grid edits disabled while running. Pause to edit cells.
                </div>
              )}

              <div className="grid grid-cols-2 gap-1">
                {[
                  { mode: 'none', label: 'Inspect unit', edit: false },
                  { mode: 'assign_robot', label: 'Assign route', edit: false },
                  { mode: 'obstacle', label: 'Wall / shelf', edit: true },
                  { mode: 'robot', label: 'Charger (C)', edit: true },
                  { mode: 'task_pickup', label: 'Pickup (P)', edit: true },
                  { mode: 'dropoff', label: 'Dropoff (D)', edit: true },
                  { mode: 'free', label: 'Erase cell', edit: true },
                ].map(({ mode, label, edit }) => {
                  const disabled = edit && isRunningActive;
                  return (
                    <button
                      key={mode}
                      type="button"
                      disabled={disabled}
                      onClick={() => setClickMode(mode)}
                      title={disabled ? 'Pause simulation to edit grid cells' : label}
                      className={clsx(
                        'px-2 py-1 rounded text-xs font-medium text-left transition-colors duration-150 border whitespace-nowrap',
                        disabled
                          ? 'bg-surface-2/40 border-subtle text-muted cursor-not-allowed opacity-60'
                          : clickMode === mode
                            ? 'bg-accent border-accent text-white'
                            : 'bg-surface-2 border-subtle text-muted hover:text-ink'
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <div className="mt-2 p-2 rounded bg-surface-2/60 border border-subtle text-[11px] text-muted">
                {clickMode === 'task_pickup' && 'Click grid cells to place Pickup (P) stations.'}
                {clickMode === 'dropoff' && 'Click grid cells to place Dropoff (D) stations.'}
                {clickMode === 'obstacle' && 'Click cells to add or remove shelf walls.'}
                {clickMode === 'robot' && 'Click cells to add charging / spawn bays (C).'}
                {clickMode === 'free' && 'Click cells to clear back to open aisle.'}
                {clickMode === 'assign_robot' && 'Click 1. Pickup (P), then 2. Destination (D) on the grid.'}
                {clickMode === 'none' && 'Click any robot on the floor to inspect live telemetry.'}
              </div>
            </div>
          )}
        </div>



        {/* Section 2: Robot Routing & Priority */}
        <div>
          <button
            type="button"
            onClick={() => toggleSection('manualAssign')}
            className="w-full px-3 py-2 text-left flex justify-between items-center text-xs font-medium text-ink hover:bg-surface-2/50 transition-colors duration-150"
          >
            <span className="flex items-center gap-1.5">
              <Crosshair className="w-3.5 h-3.5 text-accent" />
              <span>Task mode &amp; routing</span>
            </span>
            {openSections.manualAssign ? <ChevronUp className="w-3.5 h-3.5 text-muted" /> : <ChevronDown className="w-3.5 h-3.5 text-muted" />}
          </button>

          {(openSections.manualAssign ?? true) && (
            <div className="px-3 pb-3 pt-1 space-y-3">
              {/* Task Mode Toggle */}
              <div className="bg-surface-2/50 border border-subtle rounded p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-ink">Dispatch mode</span>
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded-sm border whitespace-nowrap ${
                      state?.config?.auto_assign_tasks
                        ? 'bg-success/10 text-success border-success/30'
                        : 'bg-accent/10 text-accent border-accent/30'
                    }`}
                  >
                    {state?.config?.auto_assign_tasks ? 'Auto' : 'User only'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleToggleAutoAssign(false)}
                    className={`py-1.5 px-2 rounded text-[11px] font-medium transition-colors duration-150 border flex items-center justify-center gap-1.5 ${
                      !state?.config?.auto_assign_tasks
                        ? 'bg-accent text-white border-accent'
                        : 'bg-surface border-subtle text-muted hover:text-ink'
                    }`}
                  >
                    <User className="w-3.5 h-3.5" />
                    <span>User Only</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleAutoAssign(true)}
                    className={`py-1.5 px-2 rounded text-[11px] font-medium transition-colors duration-150 border flex items-center justify-center gap-1.5 ${
                      state?.config?.auto_assign_tasks
                        ? 'bg-success text-white border-success'
                        : 'bg-surface border-subtle text-muted hover:text-ink'
                    }`}
                  >
                    <Bot className="w-3.5 h-3.5" />
                    <span>Auto-Assign</span>
                  </button>
                </div>

                <p className="text-[11px] text-muted leading-snug">
                  {!state?.config?.auto_assign_tasks
                    ? 'Click 1 on grid: Pickup station (P) · Click 2: Destination (D).'
                    : 'System generates orders automatically and dispatches idle robots.'}
                </p>

                {appliedNotice && (
                  <div className="py-1 px-2 rounded bg-success/10 border border-success/30 text-success text-[11px] font-medium text-center flex items-center justify-center gap-1">
                    <Check className="w-3 h-3 shrink-0" />
                    <span>{appliedNotice}</span>
                  </div>
                )}
              </div>

              {/* Robot Selector */}
              <div>
                <label className="block text-[11px] font-medium text-muted mb-1">
                  Target robot
                </label>
                <div className="grid grid-cols-5 gap-1 max-h-24 overflow-y-auto p-1 bg-surface-2 rounded border border-subtle">
                  {(state?.robots || []).map((r) => {
                    const isSel = selectedRobotId === r.id;
                    const p = r.priority ?? 2;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setSelectedRobotId && setSelectedRobotId(r.id)}
                        className={`py-1 px-1 rounded-sm flex flex-col items-center justify-center text-[11px] font-mono font-medium transition-colors duration-150 border ${
                          isSel
                            ? 'bg-accent text-white border-accent'
                            : 'bg-surface border-subtle text-ink hover:bg-surface-2'
                        }`}
                        style={{ borderLeftColor: r.color, borderLeftWidth: '3px' }}
                      >
                        <span>R{r.id}</span>
                        <span
                          className={`text-[9px] ${
                            isSel ? 'text-white/80' : p === 4 ? 'text-danger' : p === 3 ? 'text-warning' : 'text-muted'
                          }`}
                        >
                          P{p}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Selected Robot Controls */}
              {(() => {
                const activeR = (state?.robots || []).find((r) => r.id === selectedRobotId) || state?.robots?.[0];
                if (!activeR) {
                  return (
                    <div className="text-center text-xs text-muted py-2">
                      Spawn robots to configure priority and routing.
                    </div>
                  );
                }

                return (
                  <div className="bg-surface-2/40 rounded p-2.5 border border-subtle space-y-2.5 text-xs">
                    <div className="flex items-center justify-between pb-1.5 border-b border-subtle">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: activeR.color }} />
                        <span className="font-medium text-ink">R{activeR.id}</span>
                        <span className="text-[10px] text-muted font-mono px-1.5 py-0.5 rounded-sm bg-surface">
                          {activeR.state}
                        </span>
                      </div>
                      <span className="text-muted font-mono text-[11px]">
                        ({activeR.row}, {activeR.col})
                      </span>
                    </div>

                    {/* Priority Selector */}
                    <div>
                      <div className="flex justify-between items-center mb-1 text-[11px]">
                        <span className="text-muted">Right-of-way priority</span>
                        <span
                          className={`font-mono font-medium ${
                            (activeR.priority ?? 2) === 4
                              ? 'text-danger'
                              : (activeR.priority ?? 2) === 3
                                ? 'text-warning'
                                : (activeR.priority ?? 2) === 1
                                  ? 'text-muted'
                                  : 'text-accent'
                          }`}
                        >
                          {(activeR.priority ?? 2) === 4
                            ? 'Critical'
                            : (activeR.priority ?? 2) === 3
                              ? 'High'
                              : (activeR.priority ?? 2) === 1
                                ? 'Low'
                                : 'Normal'}
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        {[
                          { level: 1, label: 'Low' },
                          { level: 2, label: 'Med' },
                          { level: 3, label: 'High' },
                          { level: 4, label: 'Top' },
                        ].map(({ level, label }) => {
                          const isCur = (activeR.priority ?? 2) === level;
                          return (
                            <button
                              key={level}
                              type="button"
                              onClick={() => onSetPriority && onSetPriority(activeR.id, level)}
                              className={`py-1 text-[11px] font-medium rounded-sm border transition-colors duration-150 ${
                                isCur
                                  ? level === 4
                                    ? 'bg-danger text-white border-danger'
                                    : level === 3
                                      ? 'bg-warning text-white border-warning'
                                      : level === 1
                                        ? 'bg-muted text-white border-muted'
                                        : 'bg-accent text-white border-accent'
                                  : 'bg-surface border-subtle text-muted hover:text-ink'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 2-Click Pickup -> Destination Controls */}
                    <div className="pt-2 border-t border-subtle space-y-2">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-medium text-ink text-[11px]">Manual route (2-click)</span>
                        <button
                          type="button"
                          onClick={() => {
                            if (clickMode === 'assign_robot') {
                              setManualDraft?.({ pickup: null, dest: null, step: 'pickup' });
                              setClickMode('none');
                            } else {
                              setManualDraft?.({ pickup: null, dest: null, step: 'pickup' });
                              setClickMode('assign_robot');
                            }
                          }}
                          className={`px-2 py-0.5 rounded-sm text-[11px] font-medium border transition-colors duration-150 whitespace-nowrap ${
                            clickMode === 'assign_robot'
                              ? manualDraft?.step === 'dest'
                                ? 'bg-success text-white border-success'
                                : 'bg-warning text-white border-warning'
                              : 'bg-surface text-accent border-subtle hover:bg-surface-2'
                          }`}
                        >
                          {clickMode === 'assign_robot'
                            ? manualDraft?.step === 'dest'
                              ? '2. Click dest'
                              : '1. Click pickup'
                            : 'Pick on grid'}
                        </button>
                      </div>

                      {clickMode === 'assign_robot' && (
                        <div className="grid grid-cols-2 gap-1 text-[10px] font-mono">
                          <button
                            type="button"
                            onClick={() => setManualDraft?.({ pickup: null, dest: null, step: 'pickup' })}
                            className={`px-1.5 py-1 rounded-sm border text-left transition-colors duration-150 ${
                              manualDraft?.step !== 'dest'
                                ? 'bg-warning/15 border-warning text-warning'
                                : 'bg-surface border-subtle text-ink'
                            }`}
                          >
                            1. P: {manualDraft?.pickup ? `(${manualDraft.pickup[0]},${manualDraft.pickup[1]})` : 'waiting'}
                          </button>
                          <div
                            className={`px-1.5 py-1 rounded-sm border text-left ${
                              manualDraft?.step === 'dest'
                                ? 'bg-success/15 border-success text-success'
                                : 'bg-surface border-subtle text-muted'
                            }`}
                          >
                            2. D: {manualDraft?.dest ? `(${manualDraft.dest[0]},${manualDraft.dest[1]})` : 'next'}
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <span className="text-[10px] text-muted block mb-0.5">Pickup (r, c)</span>
                          <div className="flex gap-1">
                            <input
                              type="number"
                              placeholder="Row"
                              value={pickupRowInput}
                              onChange={(e) => setPickupRowInput(e.target.value)}
                              className="w-full bg-surface text-ink text-xs rounded-sm px-1.5 py-1 border border-subtle font-mono"
                            />
                            <input
                              type="number"
                              placeholder="Col"
                              value={pickupColInput}
                              onChange={(e) => setPickupColInput(e.target.value)}
                              className="w-full bg-surface text-ink text-xs rounded-sm px-1.5 py-1 border border-subtle font-mono"
                            />
                          </div>
                        </div>

                        <div>
                          <span className="text-[10px] text-muted block mb-0.5">Destination (r, c)</span>
                          <div className="flex gap-1">
                            <input
                              type="number"
                              placeholder="Row"
                              value={destRowInput}
                              onChange={(e) => setDestRowInput(e.target.value)}
                              className="w-full bg-surface text-ink text-xs rounded-sm px-1.5 py-1 border border-subtle font-mono"
                            />
                            <input
                              type="number"
                              placeholder="Col"
                              value={destColInput}
                              onChange={(e) => setDestColInput(e.target.value)}
                              className="w-full bg-surface text-ink text-xs rounded-sm px-1.5 py-1 border border-subtle font-mono"
                            />
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          if (onManualAssign) {
                            onManualAssign({
                              robot_id: activeR.id,
                              pickup_row: pickupRowInput !== '' ? Number(pickupRowInput) : undefined,
                              pickup_col: pickupColInput !== '' ? Number(pickupColInput) : undefined,
                              dest_row: destRowInput !== '' ? Number(destRowInput) : undefined,
                              dest_col: destColInput !== '' ? Number(destColInput) : undefined,
                              priority: activeR.priority ?? 2,
                            });
                          }
                        }}
                        className="w-full py-1.5 px-3 rounded bg-accent hover:opacity-90 text-white font-medium text-xs transition-opacity duration-150"
                      >
                        Dispatch R{activeR.id} route
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </div>

        {/* Section 3: Fleet & Map Config */}
        <div>
          <button
            type="button"
            onClick={() => toggleSection('fleet')}
            className="w-full px-3 py-2 text-left flex justify-between items-center text-xs font-medium text-ink hover:bg-surface-2/50 transition-colors duration-150"
          >
            <span>Fleet &amp; layout configuration</span>
            {openSections.fleet ? <ChevronUp className="w-3.5 h-3.5 text-muted" /> : <ChevronDown className="w-3.5 h-3.5 text-muted" />}
          </button>

          {openSections.fleet && (
            <div className="px-3 pb-3 pt-1">
              {field(
                'Map preset',
                <div className="relative">
                  {select(
                    'map_preset',
                    [
                      { label: 'Warehouse (Parallel Aisles)', value: 'warehouse' },
                      { label: 'Congested (Narrow Chokepoints)', value: 'congested' },
                      { label: 'Open Floor (Sparse Obstacles)', value: 'open_floor' },
                      { label: 'Random Obstacles', value: 'random' },
                      ...customTemplates.map((t) => ({
                        label: `Template: ${t.name} (${t.robot_count || 5} AGVs)`,
                        value: `custom_${t.id}`,
                      })),
                      ...(cfg.map_preset === 'custom' && !customTemplates.some((t) => `custom_${t.id}` === cfg.map_preset)
                        ? [{ label: `Custom: ${(state?.config as any)?.custom_map_name || 'Active Map'}`, value: 'custom' }]
                        : []),
                    ],
                    (val) => handlePresetChange(val),
                    (() => {
                      if (cfg.map_preset === 'custom' || cfg.map_preset.startsWith('custom_')) {
                        const activeName = (state?.config as any)?.custom_map_name;
                        if (activeName) {
                          const matched = customTemplates.find((t) => t.name === activeName);
                          if (matched) return `custom_${matched.id}`;
                        }
                        return cfg.map_preset;
                      }
                      return cfg.map_preset;
                    })()
                  )}
                  {switchingPreset && (
                    <span className="absolute right-7 top-2 text-[10px] text-accent font-medium pointer-events-none">
                      Applying...
                    </span>
                  )}
                </div>
              )}

              <div className="mt-1 mb-3">
                <Link
                  href="/builder"
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 bg-surface-2 hover:bg-gray-700 border border-subtle rounded text-xs font-medium text-ink transition-colors duration-150"
                >
                  <Wrench className="w-3.5 h-3.5 text-muted" />
                  <span>Open Map Designer</span>
                </Link>
              </div>

              {field(
                'Coordination mode',
                select('coordination', [
                  { label: 'Swarm (Decentralized + Priority)', value: 'swarm' },
                  { label: 'Naive (Uncoordinated Baseline)', value: 'naive' },
                ])
              )}

              {field(
                `Robots count (1-${maxRobots})`,
                <div>{numInput('num_robots', 1, maxRobots)}</div>
              )}

              <div className="mb-1">
                <div className="flex justify-between text-[11px] font-medium text-muted mb-1">
                  <span>Simulation speed</span>
                  <span className="text-accent font-mono">{cfg.speed}x</span>
                </div>
                <input
                  type="range"
                  min="0.25"
                  max="10"
                  step="0.25"
                  value={cfg.speed}
                  onChange={(e) => setCfg((p) => ({ ...p, speed: Number(e.target.value) }))}
                  className="w-full accent-accent cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-muted font-mono">
                  <span>0.25x</span>
                  <span>1x</span>
                  <span>5x</span>
                  <span>10x</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Section 4: Planner & Dynamics */}
        <div>
          <button
            type="button"
            onClick={() => toggleSection('advanced')}
            className="w-full px-3 py-2 text-left flex justify-between items-center text-xs font-medium text-ink hover:bg-surface-2/50 transition-colors duration-150"
          >
            <span>Planner &amp; dynamics</span>
            {openSections.advanced ? <ChevronUp className="w-3.5 h-3.5 text-muted" /> : <ChevronDown className="w-3.5 h-3.5 text-muted" />}
          </button>

          {openSections.advanced && (
            <div className="px-3 pb-3 pt-1">
              {field(
                'Path planner',
                select('planner', [
                  { label: 'A* (Informed Heuristic)', value: 'astar' },
                  { label: 'Dijkstra (Uniform Cost)', value: 'dijkstra' },
                  { label: 'Space-Time A* (3D MAPF)', value: 'space_time_astar' },
                ])
              )}

              {field(
                'Heuristic',
                select('heuristic', [
                  { label: 'Manhattan (4-Connected)', value: 'manhattan' },
                  { label: 'Euclidean', value: 'euclidean' },
                  { label: 'Octile (8-Connected)', value: 'octile' },
                ])
              )}

              {field(
                'Grid connectivity',
                select('connectivity', [
                  { label: '4-Connected (N, S, E, W)', value: 4 },
                  { label: '8-Connected (+ Diagonals)', value: 8 },
                ])
              )}

              {field(
                'Task allocation strategy',
                select('allocation', [
                  { label: 'Greedy Nearest Robot', value: 'nearest' },
                  { label: 'First Come First Served (FCFS)', value: 'fcfs' },
                  { label: 'Round Robin (Balanced)', value: 'round_robin' },
                  { label: 'Hungarian Optimal', value: 'hungarian' },
                  { label: 'Priority-Based', value: 'priority' },
                  { label: 'Battery-Aware', value: 'battery_aware' },
                  { label: 'Congestion-Aware', value: 'congestion_aware' },
                  { label: 'Cost-Optimized Multi-Objective', value: 'cost_optimized' },
                ])
              )}

              <div className="mt-2 pt-2 border-t border-subtle space-y-2">
                <div className="flex items-center justify-between text-[11px] text-ink font-medium">
                  <span className="flex items-center gap-1.5">
                    <Battery className="w-3.5 h-3.5 text-muted" />
                    <span>Battery model</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={Boolean(cfg.battery_enabled)}
                    onChange={(e) => setCfg((p) => ({ ...p, battery_enabled: e.target.checked }))}
                    className="accent-accent"
                  />
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {field('Cap (Wh)', numInput('battery_capacity_wh', 20, 500, 10))}
                  {field('Low (%)', numInput('low_battery_threshold', 5, 50, 5))}
                  {field('Chg (%/t)', numInput('charging_speed_pct', 1, 50, 1))}
                </div>
              </div>

              {field(
                'Deterministic seed',
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    placeholder="Auto"
                    className="flex-1 bg-surface-2 text-ink text-xs rounded-sm px-2 py-1.5 border border-subtle focus:outline-none focus:border-accent font-mono"
                    value={cfg.seed}
                    onChange={(e) => setCfg((p) => ({ ...p, seed: e.target.value }))}
                  />
                  <button
                    type="button"
                    onClick={randomizeSeed}
                    title="Generate random seed"
                    className="px-2 py-1.5 bg-surface-2 hover:bg-gray-700 rounded-sm border border-subtle text-muted hover:text-ink transition-colors duration-150"
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {field('Order arrival rate (prob/tick)', numInput('task_rate', 0, 1, 0.05))}

              <div className="grid grid-cols-2 gap-2">
                {field('Width', numInput('grid_width', 5, 60))}
                {field('Height', numInput('grid_height', 5, 40))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Footer Apply & Reset Bar */}
      <div className="p-3 border-t border-subtle bg-surface grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={handleApplyOnly}
          className="py-1.5 px-3 rounded bg-accent hover:opacity-90 text-white text-xs font-medium transition-opacity duration-150 flex items-center justify-center gap-1 whitespace-nowrap"
          title="Apply parameters to active simulation"
        >
          <Check className="w-3.5 h-3.5" />
          <span>Apply</span>
        </button>
        <button
          type="button"
          onClick={handleResetOnly}
          className="py-1.5 px-3 rounded bg-surface-2 hover:bg-danger/15 border border-subtle hover:border-danger/40 text-danger text-xs font-medium transition-colors duration-150 flex items-center justify-center gap-1 whitespace-nowrap"
          title="Reset simulation to Tick 0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset fleet</span>
        </button>
      </div>
    </div>
  );
}

