import { pgTable, uuid, text, timestamp, boolean, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { companies } from "./companies.js";
import { agents } from "./agents.js";
import { issues } from "./issues.js";
import { issueComments } from "./issue_comments.js";

/**
 * Fork (agent knowledge, owner 2026-12-03): facts and advice saved for one agent, so it uses them in its later
 * decisions ("Bizim verdiğimiz öğütler ve bilgilerin … onun bilgi memorisine eklenmesi gerekiyor"). Only that agent
 * reads them: every run of the agent gets its active entries in the run brief (`agent-knowledge-brief.ts`), the way
 * room standing rules reach a room's agents. A person saves an entry (`source = board`, from a campaign chat message
 * or by hand); the agent saves one itself through `POST /api/agents/me/knowledge` (`source = agent`). An entry may be
 * about one Finance ad campaign (`subject_kind = business_campaign`). Archived entries stay for the audit and never
 * reach a run. Company-scoped. See doc/agent-knowledge.md.
 */
export const agentKnowledgeEntries = pgTable(
  "agent_knowledge_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    /** null = general; `business_campaign` = one Finance ad campaign (`subject_id` = `business_campaigns.id`). */
    subjectKind: text("subject_kind"),
    subjectId: uuid("subject_id"),
    /** The subject's name when the entry was saved; the brief shows it, so a later rename does not orphan the entry. */
    subjectLabel: text("subject_label"),
    /** `board`: a person saved it; `agent`: the agent saved it. */
    source: text("source").notNull(),
    /** Pinned entries come first in the brief and are the last ones a full brief leaves out. */
    pinned: boolean("pinned").notNull().default(false),
    /** The chat (task) and message the entry came from, when any. */
    sourceIssueId: uuid("source_issue_id").references(() => issues.id, { onDelete: "set null" }),
    sourceCommentId: uuid("source_comment_id").references(() => issueComments.id, { onDelete: "set null" }),
    createdByUserId: text("created_by_user_id"),
    createdByAgentId: uuid("created_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    createdByRunId: uuid("created_by_run_id"),
    updatedByUserId: text("updated_by_user_id"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archivedByUserId: text("archived_by_user_id"),
    archivedByAgentId: uuid("archived_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    agentIdx: index("agent_knowledge_entries_agent_idx").on(table.companyId, table.agentId, table.archivedAt, table.createdAt),
    subjectIdx: index("agent_knowledge_entries_subject_idx").on(table.companyId, table.subjectKind, table.subjectId),
    sourceCheck: check("agent_knowledge_entries_source_check", sql`${table.source} in ('board','agent')`),
    bodyCheck: check("agent_knowledge_entries_body_check", sql`char_length(${table.body}) between 1 and 1000`),
    subjectCheck: check(
      "agent_knowledge_entries_subject_check",
      sql`(${table.subjectKind} is null and ${table.subjectId} is null and ${table.subjectLabel} is null) or (${table.subjectKind} = 'business_campaign' and ${table.subjectId} is not null)`,
    ),
    subjectLabelCheck: check(
      "agent_knowledge_entries_subject_label_check",
      sql`${table.subjectLabel} is null or char_length(${table.subjectLabel}) between 1 and 200`,
    ),
  }),
);
