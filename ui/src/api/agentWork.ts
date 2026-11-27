import type { AgentWorkResponse } from "@paperclipai/shared";
import { api } from "./client";

/** Query keys of the agent work page (fork); `dayKey` is the viewer's local day. */
export const agentWorkKeys = {
  all: ["agent-work"] as const,
  overview: (companyId: string, dayKey: string) => ["agent-work", companyId, dayKey] as const,
};

/**
 * "Ajanların işleri" (fork): what each agent is doing and where work waits.
 * Server route: `server/src/routes/agent-work.ts`.
 */
export const agentWorkApi = {
  overview: (companyId: string, options: { dayStart?: Date } = {}) => {
    const query = options.dayStart ? `?dayStart=${encodeURIComponent(options.dayStart.toISOString())}` : "";
    return api.get<AgentWorkResponse>(`/companies/${encodeURIComponent(companyId)}/agent-work${query}`);
  },
};
