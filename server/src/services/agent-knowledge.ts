/**
 * Fork (agent knowledge, owner 2026-12-03): facts and advice saved for one agent (`agent_knowledge_entries`), which
 * reach every run of the agent through the run brief (`agent-knowledge-brief.ts`). The routes
 * (`routes/agent-knowledge.ts`) check who may write; this service checks the rows: the agent, the campaign an entry is
 * about and the chat message it comes from all belong to the entry's company. See doc/agent-knowledge.md.
 */
import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agentKnowledgeEntries,
  agents,
  authUsers,
  businessCampaigns,
  departmentAgents,
  departments,
  issueComments,
  issues,
} from "@paperclipai/db";
import {
  AGENT_KNOWLEDGE_ACTIVE_MAX,
  type AgentKnowledgeCreate,
  type AgentKnowledgeEntry,
  type AgentKnowledgeSource,
  type AgentKnowledgeSubjectKind,
  type AgentKnowledgeUpdate,
} from "@paperclipai/shared";
import { conflict, notFound, unprocessable } from "../errors.js";
import { composeAgentKnowledgeBrief, loadAgentKnowledgeBriefEntries } from "./agent-knowledge-brief.js";

export type AgentKnowledgeRow = typeof agentKnowledgeEntries.$inferSelect;

/** Who writes: a person (board) or the agent itself in one of its runs. */
export type AgentKnowledgeWriter =
  | { kind: "board"; userId: string }
  | { kind: "agent"; agentId: string; runId: string };

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function toView(row: AgentKnowledgeRow, userNames: ReadonlyMap<string, string>): AgentKnowledgeEntry {
  return {
    id: row.id,
    companyId: row.companyId,
    agentId: row.agentId,
    body: row.body,
    subjectKind: (row.subjectKind as AgentKnowledgeSubjectKind | null) ?? null,
    subjectId: row.subjectId,
    subjectLabel: row.subjectLabel,
    source: row.source as AgentKnowledgeSource,
    pinned: row.pinned,
    sourceIssueId: row.sourceIssueId,
    sourceCommentId: row.sourceCommentId,
    createdByUserId: row.createdByUserId,
    createdByUserName: row.createdByUserId ? (userNames.get(row.createdByUserId) ?? null) : null,
    createdByAgentId: row.createdByAgentId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    archivedAt: iso(row.archivedAt),
  };
}

export function agentKnowledgeService(db: Db) {
  async function userNames(rows: readonly AgentKnowledgeRow[]): Promise<Map<string, string>> {
    const ids = [...new Set(rows.map((row) => row.createdByUserId).filter((id): id is string => Boolean(id)))];
    if (ids.length === 0) return new Map();
    const found = await db.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, ids));
    return new Map(found.filter((row) => row.name).map((row) => [row.id, row.name as string]));
  }

  /** The agent of `companyId` (terminated agents included: their entries stay readable); 404 for another company's. */
  async function agentOf(companyId: string | null, agentId: string) {
    const [agent] = await db
      .select({ id: agents.id, companyId: agents.companyId, name: agents.name, status: agents.status })
      .from(agents)
      .where(eq(agents.id, agentId));
    if (!agent || (companyId !== null && agent.companyId !== companyId)) throw notFound("Agent not found");
    return agent;
  }

  /** The campaign an entry is about: an ad campaign of the company; its name becomes the entry's label. */
  async function subjectLabel(companyId: string, subjectKind: AgentKnowledgeSubjectKind, subjectId: string): Promise<string> {
    if (subjectKind !== "business_campaign") throw unprocessable("Unknown subject kind");
    const [campaign] = await db
      .select({ name: businessCampaigns.name })
      .from(businessCampaigns)
      .where(and(eq(businessCampaigns.companyId, companyId), eq(businessCampaigns.id, subjectId)));
    if (!campaign) throw unprocessable("The campaign is not a campaign of this company");
    const label = campaign.name.replace(/\s+/g, " ").trim();
    return label.length > 200 ? `${label.slice(0, 199)}…` : label || "Kampanya";
  }

  /** The chat (task) and message an entry comes from: both of the company, the message on that task. */
  async function assertSource(companyId: string, issueId: string | undefined, commentId: string | undefined) {
    if (!issueId) return;
    const [issue] = await db
      .select({ id: issues.id })
      .from(issues)
      .where(and(eq(issues.companyId, companyId), eq(issues.id, issueId)));
    if (!issue) throw unprocessable("The source task is not a task of this company");
    if (!commentId) return;
    const [comment] = await db
      .select({ id: issueComments.id })
      .from(issueComments)
      .where(and(eq(issueComments.issueId, issueId), eq(issueComments.id, commentId)));
    if (!comment) throw unprocessable("The source message is not a message of that task");
  }

  return {
    agentOf,

    async getById(id: string): Promise<AgentKnowledgeRow | null> {
      const [row] = await db.select().from(agentKnowledgeEntries).where(eq(agentKnowledgeEntries.id, id));
      return row ?? null;
    },

    async view(row: AgentKnowledgeRow): Promise<AgentKnowledgeEntry> {
      return toView(row, await userNames([row]));
    },

    /** The agent's entries, newest first (pinned first among the active ones); archived ones only on request. */
    async list(
      companyId: string,
      agentId: string,
      options: { subjectKind?: AgentKnowledgeSubjectKind; subjectId?: string; includeArchived?: boolean } = {},
    ): Promise<{ entries: AgentKnowledgeEntry[]; activeCount: number; inBriefCount: number }> {
      const conditions = [eq(agentKnowledgeEntries.companyId, companyId), eq(agentKnowledgeEntries.agentId, agentId)];
      if (!options.includeArchived) conditions.push(isNull(agentKnowledgeEntries.archivedAt));
      if (options.subjectKind && options.subjectId) {
        conditions.push(eq(agentKnowledgeEntries.subjectKind, options.subjectKind), eq(agentKnowledgeEntries.subjectId, options.subjectId));
      }
      const rows = await db
        .select()
        .from(agentKnowledgeEntries)
        .where(and(...conditions))
        .orderBy(desc(agentKnowledgeEntries.pinned), desc(agentKnowledgeEntries.createdAt), desc(agentKnowledgeEntries.id))
        .limit(500);
      // Archived entries after the active ones.
      rows.sort((a, b) => Number(a.archivedAt !== null) - Number(b.archivedAt !== null));
      const briefEntries = await loadAgentKnowledgeBriefEntries(db, companyId, agentId);
      const brief = composeAgentKnowledgeBrief(briefEntries);
      const names = await userNames(rows);
      return { entries: rows.map((row) => toView(row, names)), activeCount: briefEntries.length, inBriefCount: brief.shown };
    },

    async create(companyId: string, agentId: string, body: AgentKnowledgeCreate, writer: AgentKnowledgeWriter, now = new Date()) {
      const agent = await agentOf(companyId, agentId);
      if (agent.status === "terminated") throw conflict("A terminated agent takes no new knowledge");
      const label = body.subjectKind && body.subjectId ? await subjectLabel(companyId, body.subjectKind, body.subjectId) : null;
      await assertSource(companyId, body.sourceIssueId, body.sourceCommentId);
      return db.transaction(async (tx) => {
        const [active] = await tx
          .select({ value: count() })
          .from(agentKnowledgeEntries)
          .where(and(eq(agentKnowledgeEntries.agentId, agentId), isNull(agentKnowledgeEntries.archivedAt)));
        if ((active?.value ?? 0) >= AGENT_KNOWLEDGE_ACTIVE_MAX) {
          throw unprocessable(`This agent already holds ${AGENT_KNOWLEDGE_ACTIVE_MAX} active entries; archive old ones first`, {
            code: "agent_knowledge_full",
          });
        }
        const [row] = await tx
          .insert(agentKnowledgeEntries)
          .values({
            companyId,
            agentId,
            body: body.body,
            subjectKind: body.subjectKind ?? null,
            subjectId: body.subjectId ?? null,
            subjectLabel: label,
            source: writer.kind,
            pinned: writer.kind === "board" ? body.pinned === true : false,
            sourceIssueId: body.sourceIssueId ?? null,
            sourceCommentId: body.sourceCommentId ?? null,
            createdByUserId: writer.kind === "board" ? writer.userId : null,
            createdByAgentId: writer.kind === "agent" ? writer.agentId : null,
            createdByRunId: writer.kind === "agent" ? writer.runId : null,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        return row!;
      });
    },

    /** A person's change: the text, the pin, or archiving (and back). */
    async update(row: AgentKnowledgeRow, patch: AgentKnowledgeUpdate, userId: string, now = new Date()) {
      const set: Partial<typeof agentKnowledgeEntries.$inferInsert> = { updatedAt: now, updatedByUserId: userId };
      if (patch.body !== undefined) set.body = patch.body;
      if (patch.pinned !== undefined) set.pinned = patch.pinned;
      if (patch.archived === true && row.archivedAt === null) {
        set.archivedAt = now;
        set.archivedByUserId = userId;
        set.archivedByAgentId = null;
      }
      if (patch.archived === false && row.archivedAt !== null) {
        const [active] = await db
          .select({ value: count() })
          .from(agentKnowledgeEntries)
          .where(and(eq(agentKnowledgeEntries.agentId, row.agentId), isNull(agentKnowledgeEntries.archivedAt)));
        if ((active?.value ?? 0) >= AGENT_KNOWLEDGE_ACTIVE_MAX) {
          throw unprocessable(`This agent already holds ${AGENT_KNOWLEDGE_ACTIVE_MAX} active entries`, { code: "agent_knowledge_full" });
        }
        set.archivedAt = null;
        set.archivedByUserId = null;
        set.archivedByAgentId = null;
      }
      const [updated] = await db
        .update(agentKnowledgeEntries)
        .set(set)
        .where(and(eq(agentKnowledgeEntries.id, row.id), eq(agentKnowledgeEntries.companyId, row.companyId)))
        .returning();
      return updated!;
    },

    /** The agent archives an entry it saved itself; a person's entry stays (409). */
    async archiveByAgent(row: AgentKnowledgeRow, agentId: string, now = new Date()) {
      if (row.agentId !== agentId) throw notFound("Knowledge entry not found");
      if (row.source !== "agent") throw conflict("Only a person can remove an entry a person saved");
      if (row.archivedAt !== null) return row;
      const [updated] = await db
        .update(agentKnowledgeEntries)
        .set({ archivedAt: now, archivedByAgentId: agentId, updatedAt: now })
        .where(eq(agentKnowledgeEntries.id, row.id))
        .returning();
      return updated!;
    },

    /** The rooms (live) that list the agent among their agents or name it as their lead. */
    async roomIdsOfAgent(companyId: string, agentId: string): Promise<string[]> {
      const member = await db
        .select({ id: departmentAgents.departmentId })
        .from(departmentAgents)
        .innerJoin(departments, eq(departments.id, departmentAgents.departmentId))
        .where(and(eq(departmentAgents.companyId, companyId), eq(departmentAgents.agentId, agentId), isNull(departments.archivedAt)));
      const lead = await db
        .select({ id: departments.id })
        .from(departments)
        .where(and(eq(departments.companyId, companyId), eq(departments.leadAgentId, agentId), isNull(departments.archivedAt)));
      return [...new Set([...member, ...lead].map((row) => row.id))];
    },
  };
}
