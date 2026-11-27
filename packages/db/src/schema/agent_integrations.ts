import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { agents } from "./agents.js";
import { companies } from "./companies.js";

/**
 * Fork: an agent's permission for one outside system ("ajan izni"). Key values
 * live in company secrets (`secret_ids`) bound to that agent's environment; this
 * row never holds a value. A revoked row stays for history. At most one active
 * grant per agent and system.
 */
export const agentIntegrationGrants = pgTable(
  "agent_integration_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    agentId: uuid("agent_id").notNull(),
    integrationKey: text("integration_key").notNull(),
    /** partial | connected | error | revoked */
    status: text("status").notNull().default("partial"),
    limits: jsonb("limits")
      .$type<{ allowed: string[]; needsDecision: string[]; note?: string }>()
      .notNull()
      .default({ allowed: [], needsDecision: [] }),
    secretIds: jsonb("secret_ids").$type<string[]>().notNull().default([]),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastCheckOk: boolean("last_check_ok"),
    lastCheckMessage: text("last_check_message"),
    grantedByUserId: text("granted_by_user_id"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedByUserId: text("revoked_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    // The agent must belong to the grant's company; deleting the agent deletes its grants.
    agentFk: foreignKey({
      name: "agent_integration_grants_agent_fk",
      columns: [table.companyId, table.agentId],
      foreignColumns: [agents.companyId, agents.id],
    }).onDelete("cascade"),
    activeAgentKeyUq: uniqueIndex("agent_integration_grants_active_agent_key_uq")
      .on(table.agentId, table.integrationKey)
      .where(sql`${table.revokedAt} is null`),
    companyIdx: index("agent_integration_grants_company_idx").on(table.companyId),
    agentIdx: index("agent_integration_grants_agent_idx").on(table.agentId),
  }),
);

/**
 * Fork: an outside system a company defines itself ("Başka bir sistem tanımla")
 * next to the built-in catalog. Grants of it use `key` as their
 * `integration_key`. It holds only the description: variable names, how to get
 * a key and suggested limits; never a key value. Archived rows stay for the
 * grants that used them; a key is unique among a company's active systems.
 */
export const companyIntegrationDefinitions = pgTable(
  "company_integration_definitions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    /**
     * `custom-<slug>` (CUSTOM_AGENT_INTEGRATION_KEY_PATTERN), so it never
     * equals a built-in catalog key and is safe in a URL path.
     */
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    envVars: jsonb("env_vars")
      .$type<
        Array<{
          name: string;
          label: { tr: string; en: string };
          secret: boolean;
          required: boolean;
          help?: { tr: string; en: string };
        }>
      >()
      .notNull()
      .default([]),
    instructions: jsonb("instructions").$type<{ tr: string[]; en: string[] }>().notNull().default({ tr: [], en: [] }),
    recommendedLimits: jsonb("recommended_limits")
      .$type<{ allowed: Array<{ tr: string; en: string }>; needsDecision: Array<{ tr: string; en: string }> }>()
      .notNull()
      .default({ allowed: [], needsDecision: [] }),
    renewDays: integer("renew_days"),
    createdByUserId: text("created_by_user_id"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    activeCompanyKeyUq: uniqueIndex("company_integration_definitions_active_company_key_uq")
      .on(table.companyId, table.key)
      .where(sql`${table.archivedAt} is null`),
    companyIdx: index("company_integration_definitions_company_idx").on(table.companyId),
    keyCheck: check(
      "company_integration_definitions_key_check",
      sql`${table.key} ~ '^custom-[a-z0-9]+([_-][a-z0-9]+)*$'`,
    ),
  }),
);
