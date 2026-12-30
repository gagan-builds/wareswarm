/**
 * Purpose: Backward-compatible hook wrapping the shared application-wide SimContext.
 * Ensures navigating across Dashboard, Simulator, Path Planning, Swarm Coordination,
 * Performance, and Database NEVER creates duplicate WebSockets or resets simulation state.
 */

'use client';

import { useSimContext, type WsStatus, type HealthStatus } from './SimContext';

export type { WsStatus, HealthStatus };

export function useSimWebSocket() {
  return useSimContext();
}
