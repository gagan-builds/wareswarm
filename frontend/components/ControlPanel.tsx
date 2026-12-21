/**

 * Purpose: Comprehensive simulation control sidebar and configuration console.

 * Role in the project: Collects user inputs (playback actions, fleet parameters, planners, seeds) and synchronizes them with backend state.

 * Key contents: ControlPanel component, playback triggers (Start, Pause, Resume, Step, Reset), click mode tools, accordion sections for compact 1366x768 screens, seed randomizer.

 * Talks to: frontend/lib/api.ts, frontend/lib/types.ts, frontend/app/simulator/page.tsx.

 */

'use client';



import { useState, useEffect } from 'react';

import Link from 'next/link';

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

    energy_drain_move_wh: 0.45,

    energy_drain_wait_wh: 0.05,

    battery_safety_margin_pct: 12,

  });



  // Accordion section collapse state: Basic Settings open, Advanced collapsed by default
  const [openSections, setOpenSections] = useState({
    clickMode: true,
    manualAssign: false,
    orderQueue: true,
    fleet: true,
    advanced: false,
    sim: true,
  });

  const [bulkQueueCount, setBulkQueueCount] = useState(5);
  const [bulkQueuePriority, setBulkQueuePriority] = useState<string>('');
  const [bulkStartMode, setBulkStartMode] = useState<'queue' | 'when_each_free' | 'when_all_free'>('when_each_free');
  const [queueBusy, setQueueBusy] = useState(false);
  const [queueMsg, setQueueMsg] = useState<string | null>(null);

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



  const toggleSection = (sec: 'clickMode' | 'manualAssign' | 'orderQueue' | 'fleet' | 'advanced' | 'sim') => {
    setOpenSections(p => ({ ...p, [sec]: !p[sec] }));
  };

  const handleQueueBulkOrders = async () => {
    try {
      setQueueBusy(true);
      const count = Math.max(1, Math.min(50, Number(bulkQueueCount) || 5));
      const res = await api.createBulkOrders(
        count,
        bulkQueuePriority || undefined,
        bulkStartMode
      );
      if (res.start_mode === 'when_all_free' && res.queue_status?.wait_for_robots_free) {
        setQueueMsg(`Queued ${res.count} orders — starting automatically once all busy robots finish.`);
      } else if (res.start_mode === 'when_each_free') {
        setQueueMsg(`Queued ${res.count} orders — free robots starting & picking up as available.`);
      } else {
        setQueueMsg(`Staged ${res.count} orders in queue. Click Start when ready.`);
      }
      setTimeout(() => setQueueMsg(null), 4000);
    } catch (e: any) {
      setQueueMsg(e?.message || 'Failed to add bulk orders');
    } finally {
      setQueueBusy(false);
    }
  };

  const handleStartQueue = async (mode: 'when_each_free' | 'when_all_free') => {
    try {
      setQueueBusy(true);
      const res = await api.startOrderQueue(mode);
      if (res.wait_for_robots_free) {
        setQueueMsg(`Armed: waiting for ${res.busy_robots} busy robot(s) to finish before starting ${res.queued_count} queued orders.`);
      } else {
        setQueueMsg(`Started queue — free robots are dispatching ${res.pending_count} order(s).`);
      }
      setTimeout(() => setQueueMsg(null), 4000);
    } catch (e: any) {
      setQueueMsg(e?.message || 'Failed to start queue');
    } finally {
      setQueueBusy(false);
    }
  };

  const handleClearQueue = async () => {
    try {
      setQueueBusy(true);
      const res = await api.clearOrderQueue();
      setQueueMsg(`Cleared ${res.cleared_count} held order(s) from queue.`);
      setTimeout(() => setQueueMsg(null), 3000);
    } catch (e: any) {
      setQueueMsg(e?.message || 'Failed to clear queue');
    } finally {
      setQueueBusy(false);
    }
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

        energy_drain_move_wh: state.config?.energy_drain_move_wh ?? prev.energy_drain_move_wh,

        energy_drain_wait_wh: state.config?.energy_drain_wait_wh ?? prev.energy_drain_wait_wh,

        battery_safety_margin_pct: state.config?.battery_safety_margin_pct ?? prev.battery_safety_margin_pct,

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
        setAppliedNotice('👤 User Only: Click Pickup (P) then Destination (D) on the warehouse grid');
      } else {
        setManualDraft?.({ pickup: null, dest: null, step: 'pickup' });
        if (clickMode === 'assign_robot') setClickMode('none');
        setAppliedNotice('⚡ Auto-Task Assignment Enabled');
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
      energy_drain_move_wh: Number(cfg.energy_drain_move_wh),
      energy_drain_wait_wh: Number(cfg.energy_drain_wait_wh),
      battery_safety_margin_pct: Number(cfg.battery_safety_margin_pct),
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
      energy_drain_move_wh: Number(base.energy_drain_move_wh),
      energy_drain_wait_wh: Number(base.energy_drain_wait_wh),
      battery_safety_margin_pct: Number(base.battery_safety_margin_pct),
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

    <div className="flex flex-col h-full bg-surface border border-surface-2 rounded-xl text-sm overflow-hidden select-none">

      {/* Sticky Header with Playback Controls */}

      <div className="p-3.5 border-b border-surface-2 bg-surface z-10">

        <div className="flex items-center justify-between mb-2.5">

          <h2 className="text-white font-bold text-sm tracking-wide">Fleet Controls</h2>

          <span

            className={clsx(

              'text-[10px] uppercase font-bold px-2 py-0.5 rounded border',

              running

                ? paused

                  ? 'bg-amber-950/60 text-amber-400 border-amber-800'

                  : 'bg-emerald-950/60 text-emerald-400 border-emerald-800 animate-pulse'

                : 'bg-slate-800 text-slate-400 border-slate-700'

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
              title="Start Simulation [Space]"
              className="flex-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow transition-colors flex items-center justify-center gap-1 whitespace-nowrap"
            >
              ▶ Start <span className="text-[10px] opacity-80">[Space]</span>
            </button>
          ) : paused ? (
            <button
              onClick={onResume}
              title="Resume Simulation [Space]"
              className="flex-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow transition-colors flex items-center justify-center gap-1 whitespace-nowrap"
            >
              ▶ Resume <span className="text-[10px] opacity-80">[Space]</span>
            </button>
          ) : (
            <button
              onClick={onPause}
              title="Pause Simulation [Space]"
              className="flex-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white shadow transition-colors flex items-center justify-center gap-1 whitespace-nowrap"
            >
              ⏸ Pause <span className="text-[10px] opacity-80">[Space]</span>
            </button>
          )}

          {/* Step Button: Enabled only when stopped or paused */}
          <button
            onClick={onStep}
            disabled={isRunningActive}
            title={isRunningActive ? 'Pause first to step single ticks' : 'Step 1 Tick [N]'}
            className={clsx(
              'px-2 py-1.5 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1 whitespace-nowrap',
              isRunningActive
                ? 'bg-surface-2/60 text-gray-400 border-gray-700 cursor-not-allowed opacity-60'
                : 'bg-surface-2 hover:bg-gray-700 text-gray-200 border-gray-700'
            )}
          >
            ⏭ Step <span className="text-[10px] opacity-75">[N]</span>
          </button>

          {/* Stop / Reset Button */}
          <button
            onClick={() => handleApplyAndReset()}
            title="Stop & Reset to Tick 0 [R]"
            className="px-2 py-1.5 rounded-lg text-xs font-semibold bg-rose-950/70 hover:bg-rose-900 border border-rose-800 text-rose-200 transition-colors flex items-center gap-1 whitespace-nowrap"
          >
            ⏹ Reset <span className="text-[10px] opacity-75">[R]</span>
          </button>
        </div>

      </div>



      {/* Independently Scrollable Body for 1366x768 screens */}

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">

        {/* Accordion 1: Canvas Click Mode */}

        <div className="bg-surface-2/40 border border-gray-700/50 rounded-xl overflow-hidden">

          <button

            type="button"

            onClick={() => toggleSection('clickMode')}

            className="w-full px-3 py-2 text-left flex justify-between items-center text-xs font-semibold text-gray-300 hover:text-white bg-surface-2/60"

          >

            <span>INTERACTIVE CLICK MODE</span>

            <span className="text-gray-500">{openSections.clickMode ? '▴' : '▾'}</span>

          </button>

          {openSections.clickMode && (

            <div className="p-2.5">

              {isRunningActive && (
                <div className="mb-2 px-2 py-1.5 rounded bg-amber-950/50 border border-amber-700/60 text-amber-300 text-[10px] font-medium">
                  ⏸ Grid editing is locked while running. Pause simulation to modify layout cells.
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5">
                {[
                  { mode: 'none', label: '🔍 Inspect', edit: false },
                  { mode: 'assign_robot', label: '🎯 Assign Route', edit: false },
                  { mode: 'obstacle', label: '🧱 Obstacle', edit: true },
                  { mode: 'robot', label: '🤖 Robot (C)', edit: true },
                  { mode: 'task_pickup', label: '📦 Pickup (P)', edit: true },
                  { mode: 'dropoff', label: '🏁 Dropoff (D)', edit: true },
                  { mode: 'free', label: '🧹 Free / Erase', edit: true },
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
                        'px-2 py-1.5 rounded text-xs font-medium text-left transition-colors border whitespace-nowrap',
                        disabled
                          ? 'bg-surface-2/40 border-gray-800 text-gray-500 cursor-not-allowed'
                          : clickMode === mode
                            ? 'bg-accent border-blue-400 text-white font-bold shadow'
                            : 'bg-surface-2 border-gray-700/70 text-gray-300 hover:bg-gray-700'
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {/* Guidance for active mode */}
              <div className="mt-2 p-1.5 rounded bg-surface border border-gray-700/60 text-[11px] text-gray-300">
                {clickMode === 'task_pickup' && (
                  <span className="text-amber-400 font-medium">
                    📦 <strong>Pickup Mode</strong>: Click grid cells to place Pickup (P) points.
                  </span>
                )}
                {clickMode === 'dropoff' && (
                  <span className="text-emerald-400 font-medium">
                    🏁 <strong>Dropoff Mode</strong>: Click grid cells to place Dropoff (D) points.
                  </span>
                )}
                {clickMode === 'obstacle' && (
                  <span className="text-gray-300 font-medium">
                    🧱 <strong>Obstacle Mode</strong>: Click cells to place/remove shelf walls.
                  </span>
                )}
                {clickMode === 'robot' && (
                  <span className="text-blue-400 font-medium">
                    🤖 <strong>Robot Mode</strong>: Click cells to place a charging/spawn pad (C).
                  </span>
                )}
                {clickMode === 'free' && (
                  <span className="text-gray-300 font-medium">
                    🧹 <strong>Free / Erase Mode</strong>: Click any cell to clear it to open floor.
                  </span>
                )}
                {clickMode === 'assign_robot' && (
                  <span className="text-sky-400 font-medium">
                    🎯 <strong>Assign Route Mode</strong>: Click <strong>1. Pickup (P)</strong> then <strong>2. Destination (D)</strong> directly on the grid.
                  </span>
                )}
                {clickMode === 'none' && (
                  <span className="text-gray-400">
                    Click any robot on the floor to inspect its live telemetry.
                  </span>
                )}
              </div>

              {appliedNotice && (
                <div className="mt-2 py-1 px-2 rounded bg-emerald-950/80 border border-emerald-600/70 text-emerald-300 text-[11px] font-semibold text-center flex items-center justify-center gap-1 shadow">
                  <span>✓</span> {appliedNotice}
                </div>
              )}

            </div>

          )}

        </div>



        {/* Accordion: User Robot Priority & Destination Assignment */}
        <div className="bg-surface-2/40 border border-sky-500/40 rounded-xl overflow-hidden shadow-lg shadow-sky-950/20">
          <button
            type="button"
            onClick={() => toggleSection('manualAssign')}
            className="w-full px-3 py-2 text-left flex justify-between items-center text-xs font-semibold text-sky-300 hover:text-white bg-sky-950/40 border-b border-sky-500/20"
          >
            <span className="flex items-center gap-1.5">
              <span>🎯</span>
              <span>ROBOT ROUTE & PRIORITY</span>
            </span>
            <span className="text-sky-400">{openSections.manualAssign ? '▴' : '▾'}</span>
          </button>

          {(openSections.manualAssign ?? true) && (
            <div className="p-3 space-y-3">
              {/* Feature Toggle: User Manual Tasking vs Auto-Assign */}
              <div className="bg-surface/90 border border-sky-500/30 rounded-lg p-2.5 space-y-2 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-white flex items-center gap-1">
                    <span>⚡</span> Task Mode:
                  </span>
                  <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full font-bold whitespace-nowrap ${
                    state?.config?.auto_assign_tasks
                      ? 'bg-emerald-950 text-emerald-300 border border-emerald-600/50'
                      : 'bg-indigo-950 text-indigo-300 border border-indigo-600/50'
                  }`}>
                    {state?.config?.auto_assign_tasks ? 'AUTO-ASSIGN' : 'USER-ASSIGNED'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleToggleAutoAssign(false)}
                    className={`py-1.5 px-2 rounded text-[11px] font-bold transition-all border flex items-center justify-center gap-1 ${
                      !state?.config?.auto_assign_tasks
                        ? 'bg-indigo-600 text-white border-indigo-300 shadow-md ring-1 ring-indigo-400'
                        : 'bg-surface-2 border-gray-700 text-gray-400 hover:text-white'
                    }`}
                  >
                    <span>👤 User Only</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleAutoAssign(true)}
                    className={`py-1.5 px-2 rounded text-[11px] font-bold transition-all border flex items-center justify-center gap-1 ${
                      state?.config?.auto_assign_tasks
                        ? 'bg-emerald-600 text-white border-emerald-300 shadow-md ring-1 ring-emerald-400'
                        : 'bg-surface-2 border-gray-700 text-gray-400 hover:text-white'
                    }`}
                  >
                    <span>🤖 Auto-Assign</span>
                  </button>
                </div>

                <p className="text-[10px] text-gray-400 leading-tight">
                  {!state?.config?.auto_assign_tasks
                    ? '🎯 Click 1 on grid: Pickup station (P) · Click 2 on grid: Destination (D).'
                    : '⚡ Active: System autonomously generates random warehouse orders and assigns them to idle robots.'}
                </p>

                {appliedNotice && (
                  <div className="py-1 px-2 rounded bg-emerald-950/80 border border-emerald-600/70 text-emerald-300 text-[10px] font-semibold text-center">
                    ✓ {appliedNotice}
                  </div>
                )}
              </div>

              {/* Robot Selector */}
              <div>
                <label className="block text-[11px] font-semibold text-gray-300 mb-1">
                  Select Robot to Assign:
                </label>
                <div className="grid grid-cols-5 gap-1.5 max-h-28 overflow-y-auto p-1 bg-surface-2 rounded-lg border border-gray-700">
                  {(state?.robots || []).map(r => {
                    const isSel = selectedRobotId === r.id;
                    const p = r.priority ?? 2;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setSelectedRobotId && setSelectedRobotId(r.id)}
                        className={`py-1.5 px-1 rounded flex flex-col items-center justify-center text-xs font-bold transition-all border ${
                          isSel
                            ? 'bg-sky-600 text-white border-sky-300 shadow-md scale-105'
                            : 'bg-surface border-gray-700 text-gray-300 hover:bg-gray-700'
                        }`}
                        style={{ borderLeftColor: r.color, borderLeftWidth: '3px' }}
                      >
                        <span>R{r.id}</span>
                        <span className={`text-[9px] font-mono px-1 rounded ${
                          p === 4 ? 'bg-rose-950 text-rose-300' : p === 3 ? 'bg-amber-950 text-amber-300' : 'text-gray-400'
                        }`}>
                          P{p}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Selected Robot Controls */}
              {(() => {
                const activeR = (state?.robots || []).find(r => r.id === selectedRobotId) || state?.robots?.[0];
                if (!activeR) {
                  return (
                    <div className="text-center text-xs text-gray-500 py-2">
                      Spawn robots first to customize priority and routing.
                    </div>
                  );
                }

                return (
                  <div className="bg-surface/80 rounded-lg p-2.5 border border-gray-700/80 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between pb-1.5 border-b border-gray-700/60">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-3 h-3 rounded-full border border-white/60"
                          style={{ backgroundColor: activeR.color }}
                        />
                        <span className="font-bold text-white">Robot #{activeR.id}</span>
                        <span className="text-[10px] text-gray-400 uppercase font-mono px-1.5 py-0.5 rounded bg-surface-2">
                          {activeR.state}
                        </span>
                      </div>
                      <span className="text-gray-400 font-mono text-[11px]">
                        Pos: ({activeR.row}, {activeR.col})
                      </span>
                    </div>

                    {/* Robot Priority Selector */}
                    <div>
                      <div className="flex justify-between items-center mb-1 text-[11px] font-medium text-gray-300">
                        <span>Swarm Right-of-Way Priority:</span>
                        <span className={`font-bold ${
                          (activeR.priority ?? 2) === 4 ? 'text-rose-400' :
                          (activeR.priority ?? 2) === 3 ? 'text-amber-400' :
                          (activeR.priority ?? 2) === 1 ? 'text-gray-400' : 'text-sky-400'
                        }`}>
                          { (activeR.priority ?? 2) === 4 ? 'Critical (Highest)' :
                            (activeR.priority ?? 2) === 3 ? 'High Priority' :
                            (activeR.priority ?? 2) === 1 ? 'Low Priority' : 'Normal (Med)' }
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        {[
                          { level: 1, label: 'Low', col: 'hover:border-gray-500' },
                          { level: 2, label: 'Med', col: 'hover:border-sky-500' },
                          { level: 3, label: 'High', col: 'hover:border-amber-500' },
                          { level: 4, label: 'Top', col: 'hover:border-rose-500' },
                        ].map(({ level, label }) => {
                          const isCur = (activeR.priority ?? 2) === level;
                          return (
                            <button
                              key={level}
                              type="button"
                              onClick={() => onSetPriority && onSetPriority(activeR.id, level)}
                              className={`py-1 text-[11px] font-bold rounded border transition-all ${
                                isCur
                                  ? level === 4 ? 'bg-rose-600 text-white border-rose-400 shadow' :
                                    level === 3 ? 'bg-amber-600 text-white border-amber-400 shadow' :
                                    level === 1 ? 'bg-gray-600 text-white border-gray-400 shadow' :
                                    'bg-sky-600 text-white border-sky-400 shadow'
                                  : 'bg-surface-2 border-gray-700 text-gray-400 hover:text-white'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                      <div className="text-[10px] text-gray-400 mt-1 italic">
                        Higher priority robots never yield in narrow aisles and reserve paths first.
                      </div>
                    </div>

                    {/* Manual Pickup -> Destination Controls */}
                    <div className="pt-1.5 border-t border-gray-700/60 space-y-2">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-medium text-gray-300 text-[11px]">Route on Grid (2-Click):</span>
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
                          className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors whitespace-nowrap ${
                            clickMode === 'assign_robot'
                              ? manualDraft?.step === 'dest'
                                ? 'bg-emerald-600 text-white border-emerald-400 animate-pulse'
                                : 'bg-amber-500 text-black border-amber-300 animate-pulse'
                              : 'bg-surface-2 text-sky-300 border-sky-500/50 hover:bg-sky-950'
                          }`}
                        >
                          {clickMode === 'assign_robot'
                            ? manualDraft?.step === 'dest'
                              ? '2. Click Dest (D)'
                              : '1. Click Pickup (P)'
                            : '🖱️ Pick on Grid'}
                        </button>
                      </div>

                      {/* Step status indicator */}
                      {clickMode === 'assign_robot' && (
                        <div className="grid grid-cols-2 gap-1 text-[10px]">
                          <button
                            type="button"
                            onClick={() => setManualDraft?.({ pickup: null, dest: null, step: 'pickup' })}
                            className={`px-1.5 py-1 rounded border text-left font-semibold transition-colors ${
                              manualDraft?.step !== 'dest'
                                ? 'bg-amber-950/60 border-amber-500 text-amber-300'
                                : 'bg-surface-2 border-gray-700 text-gray-300'
                            }`}
                          >
                            1. Pickup: {manualDraft?.pickup ? `(${manualDraft.pickup[0]}, ${manualDraft.pickup[1]})` : 'Click grid...'}
                          </button>
                          <div
                            className={`px-1.5 py-1 rounded border text-left font-semibold ${
                              manualDraft?.step === 'dest'
                                ? 'bg-emerald-950/60 border-emerald-500 text-emerald-300'
                                : 'bg-surface-2 border-gray-700 text-gray-400'
                            }`}
                          >
                            2. Dest: {manualDraft?.dest ? `(${manualDraft.dest[0]}, ${manualDraft.dest[1]})` : 'Next click...'}
                          </div>
                        </div>
                      )}

                      {/* Manual Coordinates Inputs */}
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <span className="text-[10px] text-amber-400 block mb-0.5 font-medium">1. Pickup (R, C):</span>
                          <div className="flex gap-1">
                            <input
                              type="number"
                              placeholder="Row"
                              value={pickupRowInput}
                              onChange={(e) => setPickupRowInput(e.target.value)}
                              className="w-full bg-surface-2 text-white text-xs rounded px-1.5 py-1 border border-gray-700 font-mono"
                            />
                            <input
                              type="number"
                              placeholder="Col"
                              value={pickupColInput}
                              onChange={(e) => setPickupColInput(e.target.value)}
                              className="w-full bg-surface-2 text-white text-xs rounded px-1.5 py-1 border border-gray-700 font-mono"
                            />
                          </div>
                        </div>

                        <div>
                          <span className="text-[10px] text-emerald-400 block mb-0.5 font-medium">2. Dest (R, C):</span>
                          <div className="flex gap-1">
                            <input
                              type="number"
                              placeholder="Row"
                              value={destRowInput}
                              onChange={(e) => setDestRowInput(e.target.value)}
                              className="w-full bg-surface-2 text-white text-xs rounded px-1.5 py-1 border border-gray-700 font-mono"
                            />
                            <input
                              type="number"
                              placeholder="Col"
                              value={destColInput}
                              onChange={(e) => setDestColInput(e.target.value)}
                              className="w-full bg-surface-2 text-white text-xs rounded px-1.5 py-1 border border-gray-700 font-mono"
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
                        className="w-full py-1.5 px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs shadow transition-colors flex items-center justify-center gap-1.5"
                      >
                        <span>🚀</span> Dispatch R{activeR.id}: Pickup → Dest
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </div>

        {/* Accordion 1.8: Bulk Order Queue & Free-Robot Dispatch */}
        <div className="bg-emerald-950/15 border border-emerald-500/30 rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => toggleSection('orderQueue')}
            className="w-full px-3 py-2 text-left flex justify-between items-center text-xs font-bold text-emerald-300 hover:text-white bg-emerald-950/40"
          >
            <span className="flex items-center gap-1.5">
              <span>📦</span>
              <span>BULK ORDER QUEUE</span>
            </span>
            <div className="flex items-center gap-2">
              {((state?.order_queue?.queued_count ?? 0) > 0 || (state?.order_queue?.pending_count ?? 0) > 0) && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-900/80 text-emerald-200 font-mono text-[10px]">
                  {(state?.order_queue?.queued_count ?? 0) + (state?.order_queue?.pending_count ?? 0)}
                </span>
              )}
              <span className="text-emerald-400">{openSections.orderQueue ? '▴' : '▾'}</span>
            </div>
          </button>

          {openSections.orderQueue && (
            <div className="p-3 space-y-2.5 text-xs">
              <div className="grid grid-cols-4 gap-1 text-center font-mono text-[10px] bg-surface-2/80 border border-gray-700/70 rounded-lg p-1.5">
                <div>
                  <span className="text-gray-400 block">Queued</span>
                  <span className="text-amber-300 font-bold">{state?.order_queue?.queued_count ?? 0}</span>
                </div>
                <div>
                  <span className="text-gray-400 block">Active Q</span>
                  <span className="text-sky-300 font-bold">{state?.order_queue?.pending_count ?? 0}</span>
                </div>
                <div>
                  <span className="text-gray-400 block">Free</span>
                  <span className="text-emerald-400 font-bold">{state?.order_queue?.free_robots ?? 0}</span>
                </div>
                <div>
                  <span className="text-gray-400 block">Busy</span>
                  <span className="text-indigo-300 font-bold">{state?.order_queue?.busy_robots ?? 0}</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="block text-[10px] text-gray-400 mb-0.5">Order Count</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={bulkQueueCount}
                    onChange={(e) => setBulkQueueCount(Number(e.target.value))}
                    className="w-full bg-surface-2 text-white text-xs rounded px-2 py-1 border border-gray-700 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-gray-400 mb-0.5">Priority</label>
                  <select
                    value={bulkQueuePriority}
                    onChange={(e) => setBulkQueuePriority(e.target.value)}
                    className="w-full bg-surface-2 text-white text-xs rounded px-2 py-1 border border-gray-700"
                  >
                    <option value="">Mixed</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                    <option value="low">Low</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[10px] text-gray-400 mb-0.5">Execution Timing</label>
                <select
                  value={bulkStartMode}
                  onChange={(e) => setBulkStartMode(e.target.value as any)}
                  className="w-full bg-surface-2 text-white text-xs rounded px-2 py-1 border border-gray-700"
                >
                  <option value="when_each_free">Start as robots become free</option>
                  <option value="when_all_free">Wait until all busy robots finish, then start</option>
                  <option value="queue">Stage in queue (wait for manual Start)</option>
                </select>
              </div>

              <button
                type="button"
                onClick={handleQueueBulkOrders}
                disabled={queueBusy}
                className="w-full py-1.5 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs shadow transition-colors"
              >
                {queueBusy ? 'Updating Queue...' : `+ Add ${bulkQueueCount} Bulk Orders to Queue`}
              </button>

              {state?.order_queue?.wait_for_robots_free && (
                <div className="px-2.5 py-1.5 rounded bg-amber-950/60 border border-amber-600/50 text-amber-200 text-[10px] font-semibold">
                  Waiting for {state.order_queue.busy_robots} busy robot(s) to finish before releasing {state.order_queue.queued_count} queued order(s).
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => handleStartQueue('when_each_free')}
                  disabled={queueBusy || ((state?.order_queue?.queued_count ?? 0) === 0 && (state?.order_queue?.pending_count ?? 0) === 0)}
                  className="py-1.5 px-2 rounded bg-sky-700 hover:bg-sky-600 disabled:opacity-40 text-white font-semibold text-[11px]"
                  title="Assign queued orders to free robots now and continue feeding as busy robots free up"
                >
                  ▶ Start as Free
                </button>
                <button
                  type="button"
                  onClick={() => handleStartQueue('when_all_free')}
                  disabled={queueBusy || (state?.order_queue?.queued_count ?? 0) === 0}
                  className="py-1.5 px-2 rounded bg-indigo-700 hover:bg-indigo-600 disabled:opacity-40 text-white font-semibold text-[11px]"
                  title="Hold queued orders until every busy robot finishes its active task, then launch batch"
                >
                  ⏳ After All Free
                </button>
              </div>

              {((state?.order_queue?.queued_count ?? 0) > 0 || state?.order_queue?.wait_for_robots_free) && (
                <button
                  type="button"
                  onClick={handleClearQueue}
                  disabled={queueBusy}
                  className="w-full py-1 px-2 rounded bg-rose-950/60 hover:bg-rose-900 border border-rose-800 text-rose-300 text-[11px] font-semibold"
                >
                  Clear Held Queue ({state?.order_queue?.queued_count ?? 0})
                </button>
              )}

              {queueMsg && (
                <div className="p-2 rounded bg-emerald-950/70 border border-emerald-700 text-emerald-200 text-[10px] leading-snug">
                  {queueMsg}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Accordion 2: Fleet & Map Configuration */}

        <div className="bg-surface-2/40 border border-gray-700/50 rounded-xl overflow-hidden">

          <button

            type="button"

            onClick={() => toggleSection('fleet')}

            className="w-full px-3 py-2 text-left flex justify-between items-center text-xs font-semibold text-gray-300 hover:text-white bg-surface-2/60"

          >

            <span>FLEET & MAP CONFIG</span>

            <span className="text-gray-500">{openSections.fleet ? '▴' : '▾'}</span>

          </button>

          {openSections.fleet && (

            <div className="p-3">

              {field(

                'Map Preset',

                <div className="relative">

                  {select(

                    'map_preset',

                    [

                      { label: '🏢 Warehouse (Parallel Aisles)', value: 'warehouse' },

                      { label: '⚠️ Congested (Narrow Chokepoints)', value: 'congested' },

                      { label: '⬜ Open Floor (Free Routing)', value: 'open_floor' },

                      { label: '🎲 Random Obstacles', value: 'random' },

                      ...customTemplates.map(t => ({

                        label: `🎨 Template: ${t.name} (${t.robot_count || 5} AGVs)`,

                        value: `custom_${t.id}`,

                      })),

                      ...(cfg.map_preset === 'custom' && !customTemplates.some(t => `custom_${t.id}` === cfg.map_preset)

                        ? [{ label: `🎨 Custom: ${(state?.config as any)?.custom_map_name || 'Active Map'}`, value: 'custom' }]

                        : []),

                    ],

                    (val) => handlePresetChange(val),

                    (() => {

                      if (cfg.map_preset === 'custom' || cfg.map_preset.startsWith('custom_')) {

                        const activeName = (state?.config as any)?.custom_map_name;

                        if (activeName) {

                          const matched = customTemplates.find(t => t.name === activeName);

                          if (matched) return `custom_${matched.id}`;

                        }

                        return cfg.map_preset;

                      }

                      return cfg.map_preset;

                    })()

                  )}

                  {switchingPreset && (

                    <span className="absolute right-7 top-2 text-[10px] text-accent animate-pulse font-semibold pointer-events-none">

                      Applying...

                    </span>

                  )}

                </div>

              )}



              <div className="mt-1.5 mb-3">

                <Link

                  href="/builder"

                  className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 bg-blue-950/60 hover:bg-blue-900 border border-blue-700/80 rounded-lg text-xs font-semibold text-blue-300 transition-colors shadow-sm"

                >

                  🛠️ Map Builder (Custom Map)

                </Link>

              </div>



              {field(

                'Coordination Mode',

                select('coordination', [

                  { label: 'SWARM (Decentralized + Priority)', value: 'swarm' },

                  { label: 'NAIVE (Uncoordinated Baseline)', value: 'naive' },

                ])

              )}



              {field(
                `Robots Count (1-${maxRobots})`,
                <div>
                  {numInput('num_robots', 1, maxRobots)}
                </div>
              )}

              {/* Speed Slider in Basic Settings */}
              <div className="mb-1">
                <div className="flex justify-between text-[11px] font-medium text-gray-400 mb-1">
                  <span>Simulation Speed</span>
                  <span className="text-accent font-mono font-bold">{cfg.speed}x</span>
                </div>
                <input
                  type="range"
                  min="0.25"
                  max="10"
                  step="0.25"
                  value={cfg.speed}
                  onChange={e => setCfg(p => ({ ...p, speed: Number(e.target.value) }))}
                  className="w-full accent-accent cursor-pointer"
                />
                <div className="flex justify-between text-[9px] text-gray-500 font-mono">
                  <span>0.25x</span>
                  <span>1x</span>
                  <span>5x</span>
                  <span>10x</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Accordion 3: Advanced Planner & Dynamics Settings */}
        <div className="bg-surface-2/40 border border-gray-700/50 rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => toggleSection('advanced')}
            className="w-full px-3 py-2 text-left flex justify-between items-center text-xs font-semibold text-gray-300 hover:text-white bg-surface-2/60"
          >
            <span>ADVANCED PLANNER & DYNAMICS</span>
            <span className="text-gray-500">{openSections.advanced ? '▴' : '▾'}</span>
          </button>

          {openSections.advanced && (
            <div className="p-3">
              {field(
                'Path Planning Algorithm',
                select('planner', [
                  { label: 'A* (Informed Heuristic)', value: 'astar' },
                  { label: 'Dijkstra (Uniform Cost Search)', value: 'dijkstra' },
                  { label: 'Space-Time A* (3D MAPF)', value: 'space_time_astar' },
                ])
              )}

              {field(
                'A* Heuristic Metric',
                select('heuristic', [
                  { label: 'Manhattan (4-Connected)', value: 'manhattan' },
                  { label: 'Euclidean', value: 'euclidean' },
                  { label: 'Octile (8-Connected)', value: 'octile' },
                ])
              )}

              {field(
                'Grid Connectivity',
                select('connectivity', [
                  { label: '4-Connected (N, S, E, W)', value: 4 },
                  { label: '8-Connected (+ Diagonals)', value: 8 },
                ])
              )}

              {field(
                'Task Allocation Strategy',
                select('allocation', [
                  { label: 'Greedy Nearest Robot', value: 'nearest' },
                  { label: 'First Come First Served (FCFS)', value: 'fcfs' },
                  { label: 'Round Robin (Balanced)', value: 'round_robin' },
                  { label: 'Hungarian Global Optimal', value: 'hungarian' },
                  { label: 'Order Priority-Based', value: 'priority' },
                  { label: 'Battery-Aware Allocation', value: 'battery_aware' },
                  { label: 'Congestion-Aware Allocation', value: 'congestion_aware' },
                  { label: 'Cost-Optimized Multi-Objective', value: 'cost_optimized' },
                ])
              )}

              {/* Battery & Charging Settings */}
              <div className="mt-2 pt-2 border-t border-gray-700/60 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-gray-300 font-semibold">
                  <span>🔋 Battery Simulation</span>
                  <input
                    type="checkbox"
                    checked={Boolean(cfg.battery_enabled)}
                    onChange={e => setCfg(p => ({ ...p, battery_enabled: e.target.checked }))}
                    className="accent-accent"
                  />
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {field('Cap (Wh)', numInput('battery_capacity_wh', 20, 500, 10))}
                  {field('Low (%)', numInput('low_battery_threshold', 5, 50, 5))}
                  {field('Chg (%/t)', numInput('charging_speed_pct', 1, 50, 1))}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {field('Move (Wh)', numInput('energy_drain_move_wh', 0.05, 5, 0.05))}
                  {field('Wait (Wh)', numInput('energy_drain_wait_wh', 0.01, 2, 0.01))}
                  {field('Margin (%)', numInput('battery_safety_margin_pct', 0, 40, 2))}
                </div>
              </div>

              {/* Seed with Randomize Button */}
              {field(
                'Seed (Blank = Auto-generate)',
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    placeholder="e.g. 42"
                    className="flex-1 bg-surface-2 text-white text-xs rounded px-2.5 py-1.5 border border-gray-700 focus:outline-none focus:border-accent font-mono"
                    value={cfg.seed}
                    onChange={e => setCfg(p => ({ ...p, seed: e.target.value }))}
                  />
                  <button
                    type="button"
                    onClick={randomizeSeed}
                    title="Generate new random seed"
                    className="px-2.5 py-1.5 bg-surface-2 hover:bg-gray-700 text-xs rounded border border-gray-700 text-gray-300 font-bold"
                  >
                    🎲
                  </button>
                </div>
              )}

              {field(
                'Task Generation Rate (prob/tick)',
                numInput('task_rate', 0, 1, 0.05)
              )}

              <div className="grid grid-cols-2 gap-2">
                {field('Grid Width', numInput('grid_width', 5, 60))}
                {field('Grid Height', numInput('grid_height', 5, 40))}
              </div>
            </div>
          )}
        </div>

        {/* Single Unified Apply & Reset Bar */}
        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={handleApplyOnly}
            className="py-2 px-3 rounded-lg bg-accent hover:bg-blue-500 text-white text-xs font-bold shadow transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
            title="Apply parameter and grid changes to simulation"
          >
            <span>✓</span> Apply Config
          </button>
          <button
            type="button"
            onClick={handleResetOnly}
            className="py-2 px-3 rounded-lg bg-rose-950/80 hover:bg-rose-900 border border-rose-800 text-rose-200 text-xs font-bold shadow transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
            title="Reset simulation to Tick 0 and respawn fleet"
          >
            <span>↺</span> Reset
          </button>
        </div>
      </div>
    </div>
  );
}

