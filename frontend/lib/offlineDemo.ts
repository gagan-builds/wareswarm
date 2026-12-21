/**
 * Purpose: Lightweight client-side warehouse demo generator for homepage visualization
 * and graceful offline demonstration fallback when the backend server is unavailable.
 */

import type { SimState, RobotData } from './types';

const DEMO_W = 24;
const DEMO_H = 14;

/** Build a clean 24x14 warehouse aisle grid with C (4), P (2), D (3), and Shelves (1). */
export function buildDemoGrid(): number[][] {
  const cells: number[][] = Array.from({ length: DEMO_H }, () => Array(DEMO_W).fill(0));

  // Shelf blocks with P (pickup) bays
  const shelfCols = [4, 5, 9, 10, 14, 15, 19, 20];
  for (const c of shelfCols) {
    for (let r = 3; r <= 10; r++) {
      if (r === 6 || r === 7) continue; // Cross-aisle highway
      cells[r][c] = r % 2 === 1 ? 2 : 1; // Alternating Pickup 'P' and Shelf '1'
    }
  }

  // Charging / start bays (top row)
  for (const c of [2, 7, 12, 17, 22]) {
    cells[1][c] = 4;
  }

  // Dropoff docks (bottom row)
  for (const c of [3, 8, 13, 18, 21]) {
    cells[DEMO_H - 2][c] = 3;
  }

  return cells;
}

/** Create a static/pre-recorded initial SimState snapshot for offline demo fallback. */
export function createOfflineDemoState(tick = 0): SimState {
  const cells = buildDemoGrid();
  const colors = ['#38bdf8', '#f59e0b', '#10b981', '#a78bfa', '#f472b6'];
  const robots: RobotData[] = [
    {
      id: 1,
      x: 2,
      y: 2,
      row: 2,
      col: 2,
      state: 'moving_to_pickup',
      path: [[3, 2], [3, 3], [3, 4]],
      goal: [3, 4],
      carrying: false,
      task_id: 101,
      color: colors[0],
      priority: 3,
      start_pos: [1, 2],
      waiting_ticks: 0,
      replan_count: 0,
      metrics: { total_distance: 18, total_wait: 1, total_moving: 18, tasks_done: 2 },
    },
    {
      id: 2,
      x: 7,
      y: 5,
      row: 5,
      col: 7,
      state: 'carrying',
      path: [[6, 7], [7, 7], [8, 7], [9, 7], [10, 7], [11, 7], [12, 8]],
      goal: [12, 8],
      carrying: true,
      task_id: 102,
      color: colors[1],
      priority: 2,
      start_pos: [1, 7],
      waiting_ticks: 0,
      replan_count: 1,
      metrics: { total_distance: 26, total_wait: 2, total_moving: 24, tasks_done: 3 },
    },
    {
      id: 3,
      x: 12,
      y: 6,
      row: 6,
      col: 12,
      state: 'moving_to_dropoff',
      path: [[7, 12], [8, 12], [9, 12], [10, 12], [11, 12], [12, 13]],
      goal: [12, 13],
      carrying: true,
      task_id: 103,
      color: colors[2],
      priority: 4,
      start_pos: [1, 12],
      waiting_ticks: 0,
      replan_count: 0,
      metrics: { total_distance: 31, total_wait: 0, total_moving: 31, tasks_done: 4 },
    },
    {
      id: 4,
      x: 17,
      y: 4,
      row: 4,
      col: 17,
      state: 'waiting',
      path: [[5, 17], [6, 17], [7, 17], [7, 18], [7, 19]],
      goal: [7, 19],
      carrying: false,
      task_id: 104,
      color: colors[3],
      priority: 1,
      start_pos: [1, 17],
      waiting_ticks: 2,
      replan_count: 1,
      metrics: { total_distance: 14, total_wait: 4, total_moving: 14, tasks_done: 1 },
    },
    {
      id: 5,
      x: 21,
      y: 9,
      row: 9,
      col: 21,
      state: 'carrying',
      path: [[10, 21], [11, 21], [12, 21]],
      goal: [12, 21],
      carrying: true,
      task_id: 105,
      color: colors[4],
      priority: 2,
      start_pos: [1, 22],
      waiting_ticks: 0,
      replan_count: 0,
      metrics: { total_distance: 29, total_wait: 1, total_moving: 29, tasks_done: 3 },
    },
  ];

  return {
    tick,
    running: false,
    paused: false,
    coordination: 'swarm',
    config: {
      num_robots: 5,
      planner: 'space_time_astar',
      heuristic: 'manhattan',
      connectivity: 4,
      coordination: 'swarm',
      allocation: 'cost_optimized',
      task_rate: 0.3,
      auto_assign_tasks: true,
      seed: 42,
      speed: 1.0,
      map_preset: 'offline_demo',
      grid_width: DEMO_W,
      grid_height: DEMO_H,
    },
    robots,
    tasks: [],
    obstacles: [],
    events: [
      { type: 'task_assigned', tick: Math.max(0, tick - 3), robot_id: 1, task_id: 101 },
      { type: 'pickup', tick: Math.max(0, tick - 2), robot_id: 2, task_id: 102 },
      { type: 'conflict_resolved', tick: Math.max(0, tick - 1), robot_id: 4 },
      { type: 'task_completed', tick, robot_id: 3, task_id: 103, completion_time: 18 },
    ],
    metrics: {
      tick,
      tasks_completed: 13,
      tasks_pending: 2,
      tasks_in_flight: 5,
      throughput: 8.6,
      avg_completion_time: 19.4,
      collision_count: 0,
      collisions_prevented: 7,
      deadlocks_detected: 1,
      deadlocks_resolved: 1,
      replan_count: 2,
      avg_nodes_expanded: 28,
      avg_planning_time_ms: 0.42,
      utilisation_moving: 80,
      utilisation_waiting: 20,
      utilisation_idle: 0,
      total_distance: 118,
      total_wait_ticks: 8,
      total_move_ticks: 116,
    },
    grid: {
      width: DEMO_W,
      height: DEMO_H,
      cells,
    },
  };
}
