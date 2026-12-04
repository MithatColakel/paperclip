import { sql } from "drizzle-orm";
import { check, date, foreignKey, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents.js";
import { companies } from "./companies.js";
import { issues } from "./issues.js";
import { projects } from "./projects.js";

/**
 * Fork (Talepler, 2026-12-04): a company's request board. People enter requests
 * on a Trello-like board; the intake agent ("Talep asistanı") asks the person
 * what it needs and hands the clear request to the planner (the project
 * manager), who opens the real tasks under it. One row per company; without a
 * row the board is not set up and no request can be entered.
 * Plan: doc/plans/2026-12-04-talepler.md.
 */
export const requestBoards = pgTable(
  "request_boards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    /** The agent that receives every new request and asks the person (Talep asistanı). */
    intakeAgentId: uuid("intake_agent_id").references(() => agents.id, { onDelete: "set null" }),
    /** The agent that opens the request's tasks (the project manager). */
    plannerAgentId: uuid("planner_agent_id").references(() => agents.id, { onDelete: "set null" }),
    /** Days a finished request waits for the person's "Tamam" before it closes by itself. */
    autoCloseDays: integer("auto_close_days").notNull().default(3),
    createdByUserId: text("created_by_user_id"),
    updatedByUserId: text("updated_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyUniqueIdx: uniqueIndex("request_boards_company_unique_idx").on(table.companyId),
    autoCloseCheck: check("request_boards_auto_close_days_check", sql`${table.autoCloseDays} between 1 and 30`),
  }),
);

/**
 * Fork (Talepler): what a request adds to its task. The request itself is an
 * `issues` row with `origin_kind = 'human_request'`; its tasks are that row's
 * children. The board column is derived from the task, its children and its
 * open questions on every read; this row keeps only what the task has no field
 * for. One row per request.
 */
export const requestCards = pgTable(
  "request_cards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id").notNull(),
    /** The person who entered the request; its own questions go to this person. */
    requesterUserId: text("requester_user_id").notNull(),
    /** board | trello_import */
    source: text("source").notNull().default("board"),
    /** The outside id of an imported card (a Trello card id); null for board requests. */
    sourceRef: text("source_ref"),
    /**
     * The product the request is about. Kept here, not on the request task, so
     * the intake agent's turns on the request never prepare that product's
     * workspace; the planner puts it on the tasks it opens.
     */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** The day the person wants it by (optional). */
    dueOn: date("due_on"),
    /** When the request first stood finished and waiting for "Tamam" (the auto-close clock). */
    reviewStartedAt: timestamp("review_started_at", { withTimezone: true }),
    /** When the stall check first found it stuck; cleared when it moves again. */
    stalledAt: timestamp("stalled_at", { withTimezone: true }),
    /** When the person last sent it back ("Eksik var"); tasks finished before it no longer put it in Kontrol. */
    reopenedAt: timestamp("reopened_at", { withTimezone: true }),
    /** When the stall check last woke the request's holder for being stuck. */
    nudgedAt: timestamp("nudged_at", { withTimezone: true }),
    /** accepted | auto_closed | cancelled; null while open. */
    closedReason: text("closed_reason"),
    closedByUserId: text("closed_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    // The task must belong to the row's company; deleting the task deletes its card.
    issueFk: foreignKey({
      name: "request_cards_issue_company_fk",
      columns: [table.companyId, table.issueId],
      foreignColumns: [issues.companyId, issues.id],
    }).onDelete("cascade"),
    issueUniqueIdx: uniqueIndex("request_cards_issue_unique_idx").on(table.issueId),
    companyIdx: index("request_cards_company_idx").on(table.companyId, table.createdAt),
    requesterIdx: index("request_cards_requester_idx").on(table.companyId, table.requesterUserId),
    sourceRefUniqueIdx: uniqueIndex("request_cards_source_ref_unique_idx")
      .on(table.companyId, table.source, table.sourceRef)
      .where(sql`${table.sourceRef} is not null`),
    sourceCheck: check("request_cards_source_check", sql`${table.source} in ('board','trello_import')`),
    closedReasonCheck: check(
      "request_cards_closed_reason_check",
      sql`${table.closedReason} is null or ${table.closedReason} in ('accepted','auto_closed','cancelled')`,
    ),
  }),
);
