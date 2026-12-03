import type {
  AgentKnowledgeCreate,
  AgentKnowledgeEntry,
  AgentKnowledgeListResponse,
  AgentKnowledgeSubjectKind,
  AgentKnowledgeUpdate,
} from "@paperclipai/shared";
import { api } from "./client";

/**
 * Fork (agent knowledge, owner 2026-12-03): facts and advice saved for one agent, which every run of that agent reads
 * in its run brief ("## Hafızan"). Server routes: `server/src/routes/agent-knowledge.ts`. Board members of the agent's
 * company read; owners, admins, the deciders of the agent's rooms and (for a campaign's entries) Finance's deciders
 * write. Never put a key or a password into an entry.
 */
export const agentKnowledgeApi = {
  list: (agentId: string, filter?: { subjectKind: AgentKnowledgeSubjectKind; subjectId: string } | null, includeArchived = false) => {
    const params = new URLSearchParams();
    if (filter) {
      params.set("subjectKind", filter.subjectKind);
      params.set("subjectId", filter.subjectId);
    }
    if (includeArchived) params.set("includeArchived", "true");
    const qs = params.toString();
    return api.get<AgentKnowledgeListResponse>(`/agents/${encodeURIComponent(agentId)}/knowledge${qs ? `?${qs}` : ""}`);
  },
  create: (agentId: string, body: AgentKnowledgeCreate) =>
    api.post<AgentKnowledgeEntry>(`/agents/${encodeURIComponent(agentId)}/knowledge`, body),
  update: (entryId: string, body: AgentKnowledgeUpdate) =>
    api.patch<AgentKnowledgeEntry>(`/agent-knowledge/${encodeURIComponent(entryId)}`, body),
};
