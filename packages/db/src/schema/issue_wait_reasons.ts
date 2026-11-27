import { sql } from "drizzle-orm";
import { check, foreignKey, index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { agents } from "./agents.js";
import { companies } from "./companies.js";
import { issues } from "./issues.js";

/**
 * Fork: what a blocked task waits for. A task may be `blocked` only for a real
 * wait (another task, a person, a device or a date) and must say what it waits
 * for; waiting for its own release is never a wait (it is `done`).
 * Waits on another task keep using upstream's `issue_relations` "blocks" edges;
 * this row adds the kind, a plain sentence and, for dates, when the wait ends.
 * One row per task, replaced when the wait changes; history is in the
 * activity log. Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md §7.10.
 */
export const issueWaitReasons = pgTable(
  "issue_wait_reasons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id").notNull(),
    /** task | person | device | date | other */
    kind: text("kind").notNull(),
    /** What the task waits for, in one plain sentence; never blank. */
    note: text("note").notNull(),
    /** When the wait ends; required for `date` waits. */
    untilAt: timestamp("until_at", { withTimezone: true }),
    /** `person` waits: the board user the task waits for, when the person is one (else the note names them). */
    waitingOnUserId: text("waiting_on_user_id"),
    createdByUserId: text("created_by_user_id"),
    createdByAgentId: uuid("created_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    updatedByUserId: text("updated_by_user_id"),
    updatedByAgentId: uuid("updated_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    // The task must belong to the row's company; deleting the task deletes its wait reason.
    issueFk: foreignKey({
      name: "issue_wait_reasons_issue_company_fk",
      columns: [table.companyId, table.issueId],
      foreignColumns: [issues.companyId, issues.id],
    }).onDelete("cascade"),
    issueUniqueIdx: uniqueIndex("issue_wait_reasons_issue_unique_idx").on(table.issueId),
    companyIdx: index("issue_wait_reasons_company_idx").on(table.companyId),
    kindCheck: check(
      "issue_wait_reasons_kind_check",
      sql`${table.kind} in ('task','person','device','date','other')`,
    ),
    // A date wait says when it ends.
    untilCheck: check("issue_wait_reasons_until_check", sql`${table.kind} <> 'date' or ${table.untilAt} is not null`),
    // The task says what it waits for: the note has at least one non-space character.
    noteCheck: check("issue_wait_reasons_note_check", sql`${table.note} ~ '[^[:space:]]'`),
  }),
);
