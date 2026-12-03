/**
 * Fork (agent knowledge, owner 2026-12-03): facts and advice saved for one agent, which reach every run of that agent
 * in its run brief ("Bizim verdiğimiz öğütler ve bilgilerin … onun bilgi memorisine eklenmesi gerekiyor"). See
 * doc/agent-knowledge.md and `packages/db/src/schema/agent_knowledge.ts`.
 */
import { z } from "zod";

/** One entry holds at most 1000 characters (the brief shows whole entries only). */
export const AGENT_KNOWLEDGE_BODY_MAX = 1000;
/** What an entry may be about: one Finance ad campaign (`business_campaigns.id`). */
export const AGENT_KNOWLEDGE_SUBJECT_KINDS = ["business_campaign"] as const;
export type AgentKnowledgeSubjectKind = (typeof AGENT_KNOWLEDGE_SUBJECT_KINDS)[number];
/** `board`: a person saved it; `agent`: the agent saved it. */
export const AGENT_KNOWLEDGE_SOURCES = ["board", "agent"] as const;
export type AgentKnowledgeSource = (typeof AGENT_KNOWLEDGE_SOURCES)[number];
/** The run brief's share: whole entries only, pinned first, then the newest, within these caps. */
export const AGENT_KNOWLEDGE_BRIEF_LIMITS = { maxEntries: 30, maxChars: 4000 } as const;
/** Active entries one agent may hold; a new one past it answers 422 `agent_knowledge_full`. */
export const AGENT_KNOWLEDGE_ACTIVE_MAX = 200;

export interface AgentKnowledgeEntry {
  id: string;
  companyId: string;
  agentId: string;
  body: string;
  subjectKind: AgentKnowledgeSubjectKind | null;
  subjectId: string | null;
  subjectLabel: string | null;
  source: AgentKnowledgeSource;
  pinned: boolean;
  sourceIssueId: string | null;
  sourceCommentId: string | null;
  createdByUserId: string | null;
  /** The person's name for a board entry, when known. */
  createdByUserName: string | null;
  createdByAgentId: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

/** `GET /api/agents/:agentId/knowledge`. */
export interface AgentKnowledgeListResponse {
  entries: AgentKnowledgeEntry[];
  /** Whether the caller may add, change or archive this agent's entries (board routes). */
  canWrite: boolean;
  /** How many active entries the agent holds, and how many of them its next run gets in full. */
  activeCount: number;
  inBriefCount: number;
}

const bodySchema = z.string().trim().min(1).max(AGENT_KNOWLEDGE_BODY_MAX);
const subjectFields = {
  subjectKind: z.enum(AGENT_KNOWLEDGE_SUBJECT_KINDS).optional(),
  subjectId: z.string().uuid().optional(),
};
function subjectPaired(value: { subjectKind?: string; subjectId?: string }): boolean {
  return (value.subjectKind === undefined) === (value.subjectId === undefined);
}

/** `POST /api/agents/:agentId/knowledge` (a person) and `POST /api/agents/me/knowledge` (the agent). */
export const agentKnowledgeCreateSchema = z
  .object({
    body: bodySchema,
    ...subjectFields,
    /** The chat (task) and the message the entry comes from; the message must belong to that task. */
    sourceIssueId: z.string().uuid().optional(),
    sourceCommentId: z.string().uuid().optional(),
    pinned: z.boolean().optional(),
  })
  .strict()
  .refine(subjectPaired, { message: "Send subjectKind and subjectId together" })
  .refine((value) => value.sourceCommentId === undefined || value.sourceIssueId !== undefined, {
    message: "A source message needs its sourceIssueId",
  });
export type AgentKnowledgeCreate = z.infer<typeof agentKnowledgeCreateSchema>;

/** `PATCH /api/agent-knowledge/:id` (a person). */
export const agentKnowledgeUpdateSchema = z
  .object({ body: bodySchema.optional(), pinned: z.boolean().optional(), archived: z.boolean().optional() })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: "Send at least one field" });
export type AgentKnowledgeUpdate = z.infer<typeof agentKnowledgeUpdateSchema>;

/** `PATCH /api/agents/me/knowledge/:id` (the agent): it may only archive an entry it saved itself. */
export const agentKnowledgeSelfUpdateSchema = z.object({ archived: z.literal(true) }).strict();

/** `?subjectKind=&subjectId=&includeArchived=true` of the list routes. */
export const agentKnowledgeListQuerySchema = z
  .object({ ...subjectFields, includeArchived: z.enum(["true", "false"]).optional() })
  .strict()
  .refine(subjectPaired, { message: "Send subjectKind and subjectId together" });
export type AgentKnowledgeListQuery = z.infer<typeof agentKnowledgeListQuerySchema>;
