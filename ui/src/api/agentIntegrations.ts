import type {
  ActivityEvent,
  AgentIntegrationBriefResponse,
  AgentIntegrationCatalogEntry,
  AgentIntegrationKey,
  AgentIntegrationLimits,
  AgentIntegrationRevokeResponse,
  AgentIntegrationState,
  AgentIntegrationsResponse,
  CompanyAgentIntegrationsResponse,
  CompanyIntegrationDefinitionsResponse,
  CompanyIntegrationDefinitionView,
} from "@paperclipai/shared";
import { api } from "./client";

/**
 * Agent permissions ("ajan yetkileri", fork): each agent's own key for an
 * outside system. Server routes live in `server/src/routes/agent-integrations.ts`;
 * company members read, only company owners and admins (and the local board)
 * change anything.
 *
 * Key values travel only in the `credentials` object of a grant or rotate
 * request. No response carries a value, and callers must not keep the values
 * after the request (see the grant wizard).
 */

/** Request body for giving an agent a permission. Values are never returned. */
export interface GrantAgentIntegrationRequest {
  /** Variable name → value. Empty for systems without a key (Adapty, GitHub). */
  credentials: Record<string, string>;
  limits?: AgentIntegrationLimits;
  /** Omit to use the system's suggested lifetime; null for no expiry. */
  expiresAt?: string | null;
}

/** Request body for a new key; a subset of the system's variables is enough. */
export interface RotateAgentIntegrationRequest {
  credentials: Record<string, string>;
  expiresAt?: string | null;
}

/** A text in both languages; the server fills an empty one from the other. */
export interface LocalizedTextInput {
  tr: string;
  en: string;
}

/** Request body for a company-defined system ("Başka bir sistem tanımla"). Never holds a key value. */
export interface CompanyIntegrationDefinitionRequest {
  name: string;
  description: string | null;
  envVars: Array<{ name: string; label?: LocalizedTextInput; secret: boolean; required: boolean; help?: LocalizedTextInput }>;
  instructions: { tr: string[]; en: string[] };
  recommendedLimits: { allowed: LocalizedTextInput[]; needsDecision: LocalizedTextInput[] };
  renewDays: number | null;
}

/** Query keys for this area (kept here, not in `lib/queryKeys.ts`). */
export const agentIntegrationKeys = {
  all: ["agent-integrations"] as const,
  catalog: ["agent-integrations", "catalog"] as const,
  agent: (agentId: string) => ["agent-integrations", "agent", agentId] as const,
  brief: (agentId: string) => ["agent-integrations", "brief", agentId] as const,
  events: (agentId: string) => ["agent-integrations", "events", agentId] as const,
  company: (companyId: string) => ["agent-integrations", "company", companyId] as const,
  definitions: (companyId: string) => ["agent-integrations", "definitions", companyId] as const,
};

const enc = encodeURIComponent;

export const agentIntegrationsApi = {
  catalog: () => api.get<AgentIntegrationCatalogEntry[]>("/integrations/catalog"),
  catalogForCompany: (companyId: string) =>
    api.get<AgentIntegrationCatalogEntry[]>(`/companies/${enc(companyId)}/integrations/catalog`),
  listForAgent: (agentId: string) =>
    api.get<AgentIntegrationsResponse>(`/agents/${enc(agentId)}/integrations`),
  /**
   * Exactly the run brief the agent's runs get: the permission summary followed by the active standing rules
   * of the agent's rooms; `text` is null when there is neither.
   */
  brief: (agentId: string) => api.get<AgentIntegrationBriefResponse>(`/agents/${enc(agentId)}/integrations/brief`),
  /** The agent's permission changes (grant, test, rotate, revoke), newest first. */
  events: (agentId: string, limit = 20) =>
    api.get<ActivityEvent[]>(`/agents/${enc(agentId)}/integrations/events?limit=${limit}`),
  listForCompany: (companyId: string) =>
    api.get<CompanyAgentIntegrationsResponse>(`/companies/${enc(companyId)}/agent-integrations`),
  grant: (agentId: string, key: AgentIntegrationKey, body: GrantAgentIntegrationRequest) =>
    api.post<AgentIntegrationState>(`/agents/${enc(agentId)}/integrations/${enc(key)}`, body),
  test: (grantId: string) => api.post<AgentIntegrationState>(`/agent-integrations/${enc(grantId)}/test`, {}),
  rotate: (grantId: string, body: RotateAgentIntegrationRequest) =>
    api.post<AgentIntegrationState>(`/agent-integrations/${enc(grantId)}/rotate`, body),
  revoke: (grantId: string) => api.delete<AgentIntegrationRevokeResponse>(`/agent-integrations/${enc(grantId)}`),
  definitions: (companyId: string, includeArchived = false) =>
    api.get<CompanyIntegrationDefinitionsResponse>(
      `/companies/${enc(companyId)}/integration-definitions${includeArchived ? "?includeArchived=true" : ""}`,
    ),
  createDefinition: (companyId: string, body: CompanyIntegrationDefinitionRequest) =>
    api.post<CompanyIntegrationDefinitionView>(`/companies/${enc(companyId)}/integration-definitions`, body),
  updateDefinition: (definitionId: string, body: Partial<CompanyIntegrationDefinitionRequest>) =>
    api.patch<CompanyIntegrationDefinitionView>(`/integration-definitions/${enc(definitionId)}`, body),
  archiveDefinition: (definitionId: string) =>
    api.post<CompanyIntegrationDefinitionView>(`/integration-definitions/${enc(definitionId)}/archive`, {}),
};
