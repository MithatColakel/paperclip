import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  jsonb,
  index,
  uniqueIndex,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { companies } from "./companies.js";
import { agents } from "./agents.js";
import { projects } from "./projects.js";
import { authUsers } from "./auth.js";

/**
 * Fork: departments ("rooms") of a company. A department groups agents and
 * projects, names the people who decide its questions, and owns the decision
 * types routed to it. Company-scoped; see doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md.
 */
export const departments = pgTable(
  "departments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    color: text("color"),
    leadAgentId: uuid("lead_agent_id").references(() => agents.id, { onDelete: "set null" }),
    sortOrder: integer("sort_order").notNull().default(0),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyKeyUniqueIdx: uniqueIndex("departments_company_key_unique_idx").on(table.companyId, table.key),
    companySortIdx: index("departments_company_sort_idx").on(table.companyId, table.sortOrder),
  }),
);

/** People of a department: `decider` answers its decisions, `member` works in it. */
export const departmentMembers = pgTable(
  "department_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    departmentId: uuid("department_id").notNull().references(() => departments.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    departmentUserUniqueIdx: uniqueIndex("department_members_department_user_unique_idx").on(
      table.departmentId,
      table.userId,
    ),
    companyUserIdx: index("department_members_company_user_idx").on(table.companyId, table.userId),
  }),
);

/** An agent belongs to at most one department. */
export const departmentAgents = pgTable(
  "department_agents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    departmentId: uuid("department_id").notNull().references(() => departments.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    agentUniqueIdx: uniqueIndex("department_agents_agent_unique_idx").on(table.agentId),
    departmentIdx: index("department_agents_department_idx").on(table.departmentId),
  }),
);

/** A project belongs to at most one department. */
export const departmentProjects = pgTable(
  "department_projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    departmentId: uuid("department_id").notNull().references(() => departments.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    projectUniqueIdx: uniqueIndex("department_projects_project_unique_idx").on(table.projectId),
    departmentIdx: index("department_projects_department_idx").on(table.departmentId),
  }),
);

/** Which department decides each decision category; one department per category. */
export const departmentDecisionCategories = pgTable(
  "department_decision_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    departmentId: uuid("department_id").notNull().references(() => departments.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyCategoryUniqueIdx: uniqueIndex("department_decision_categories_company_category_unique_idx").on(
      table.companyId,
      table.category,
    ),
  }),
);

/** Standing authority: work the department does without asking anyone. */
export const departmentStandingRules = pgTable(
  "department_standing_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    departmentId: uuid("department_id").notNull().references(() => departments.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    createdByUserId: text("created_by_user_id"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    departmentIdx: index("department_standing_rules_department_idx").on(table.departmentId, table.createdAt),
  }),
);

/**
 * Who decides a board question (an issue-thread interaction or an approval),
 * and its short decision card. The decider list is a snapshot taken when the
 * question was asked; escalation adds the company owners.
 */
export const decisionRoutes = pgTable(
  "decision_routes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    subjectKind: text("subject_kind").notNull(),
    subjectId: uuid("subject_id").notNull(),
    issueId: uuid("issue_id"),
    departmentId: uuid("department_id").references(() => departments.id, { onDelete: "set null" }),
    category: text("category"),
    card: jsonb("card").$type<Record<string, unknown> | null>(),
    urgency: text("urgency").notNull().default("normal"),
    deadlineAt: timestamp("deadline_at", { withTimezone: true }),
    deciderUserIds: jsonb("decider_user_ids").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    escalationLevel: integer("escalation_level").notNull().default(0),
    escalatedAt: timestamp("escalated_at", { withTimezone: true }),
    /**
     * How the question ended (DECISION_ROUTE_OUTCOMES): approved, rejected (a
     * plain no), changes_requested (no, change it and ask again), answered,
     * expired or cancelled. Null while it is open. Who answered, when and the
     * note stay on the interaction or approval row.
     */
    outcome: text("outcome"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    subjectUniqueIdx: uniqueIndex("decision_routes_subject_unique_idx").on(table.subjectKind, table.subjectId),
    companyDeadlineIdx: index("decision_routes_company_deadline_idx").on(table.companyId, table.deadlineAt),
    companyDepartmentIdx: index("decision_routes_company_department_idx").on(table.companyId, table.departmentId),
    outcomeCheck: check(
      "decision_routes_outcome_check",
      sql`${table.outcome} is null or ${table.outcome} in ('approved','rejected','changes_requested','answered','expired','cancelled')`,
    ),
  }),
);
