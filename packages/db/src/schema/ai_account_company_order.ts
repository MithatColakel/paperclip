import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { aiAccounts } from "./ai_account_hosts.js";
import { companies } from "./companies.js";

/**
 * Fork: a company's automatic account order (owner decision 2026-12-02). An agent whose binding has
 * `auto_order` runs on the first account here that can serve it: eligible in the company, not paused,
 * signed out or limited, and under its usage cap. Position 0 comes first. Removing the account or the
 * company removes its rows.
 */
export const aiAccountCompanyOrder = pgTable("ai_account_company_order", {
  companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  accountId: uuid("account_id").notNull().references(() => aiAccounts.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  updatedByUserId: text("updated_by_user_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.companyId, t.accountId], name: "ai_account_company_order_pk" }),
  uniqueIndex("ai_account_company_order_position_uq").on(t.companyId, t.position),
  index("ai_account_company_order_account_idx").on(t.accountId),
  check("ai_account_company_order_position_check", sql`${t.position} between 0 and 99`),
]);
