import "server-only";

import { getReadyRedisClient } from "@/lib/redis";
import type { AgentEvent } from "./types";

export type AgentRunPhase = "waiting" | "processing" | "typing";

const key = (runId: string) => `agent-run-phase:${runId}`;

export function observeAgentRun(runId: string, emit: (event: AgentEvent) => void) {
  let phase: AgentRunPhase | undefined;
  let pending = Promise.resolve();

  return (event: AgentEvent) => {
    const next = event.type === "status" ? "waiting" : event.type === "tool" ? "processing" : event.type === "delta" ? "typing" : null;
    if (next && phase !== next) {
      phase = next;
      // Preserve the order of phase changes. Livestream delivery does not wait for Redis.
      pending = pending.then(async () => {
        const redis = await getReadyRedisClient();
        await redis?.set(key(runId), next, "EX", 600);
      }).catch(() => undefined);
    }
    emit(event);
  };
}

export async function getAgentRunPhases(runIds: string[]): Promise<Array<AgentRunPhase | null>> {
  if (!runIds.length) return [];
  try {
    const redis = await getReadyRedisClient();
    const phases = await redis?.mget(...runIds.map(key));
    return phases?.map((phase) => phase === "waiting" || phase === "processing" || phase === "typing" ? phase : null) ?? [];
  } catch {
    return [];
  }
}
