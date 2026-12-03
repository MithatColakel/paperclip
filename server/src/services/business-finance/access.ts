/**
 * Fork (finance): who may see and change the Finans module (doc/business-finance.md §5).
 *
 * Every finance route runs the same order (§5.3), so an agent or a non-owner gets its 403 before anything
 * about the body is read:
 *   1. path ids: a malformed uuid answers 404 `not_found` before any database read (`financeCompanyIdParam`,
 *      `financeIdParam`);
 *   2. `resolveFinanceViewer` (company access, then the role) and the route's `require*` helper;
 *   3. `requireEnabledFor` for non-owners;
 *   4. the strict body schema, parsed inside the handler (400 Validation error);
 *   5. row lookups, each filtered by `company_id` (404 `not_found` for a missing or another company's row);
 *   6. state conflicts (409) and semantic problems (422), each with a `BUSINESS_FINANCE_ERROR_CODES` code.
 *
 * Roles (§5.1), resolved in this order:
 *   - owner: the implicit local board, or an active membership with role `owner` or `admin` (owner 2026-12-03:
 *     "Ayarlara adminler erişemiyor … Bu doğru değil": a company admin manages Finance as an owner does, as it
 *     manages secrets, costs and integrations; an instance admin who is no admin member of the company is not one);
 *   - marketing decider: a board user among the deciders of the room that decides `marketing`
 *     (`resolveRoutingTarget`, which leaves out viewers and former members and falls back to the owners);
 *   - authorized agent: an agent listed in `agent_reader_ids` or the campaign agent in effect (`campaign-agent.ts`,
 *     2026-12-03), unless its key is scoped to one task or test, or the
 *     request is outside upstream's company-wide read boundary (`company_scope:read`: a low-trust run or agent; review
 *     1b #9, the rule `assertWideTaskReader` applies to the fork's company-wide lists);
 *   - everyone else: `none`.
 * The device key and the setup agent never go through `req.actor`; their routes check them on their own.
 */
import type { Request } from "express";
import { eq } from "drizzle-orm";
import type { z } from "zod";
import type { Db } from "@paperclipai/db";
import { businessFinanceSettings, companies } from "@paperclipai/db";
import {
  BUSINESS_FINANCE_ERROR_CODES,
  BUSINESS_FINANCE_FEATURES,
  BUSINESS_FINANCE_TABS,
  type BusinessFinanceAccess,
  type BusinessFinanceErrorCode,
  type BusinessFinanceTab,
} from "@paperclipai/shared";
import { HttpError } from "../../errors.js";
import { assertCompanyAccess } from "../../routes/authz.js";
import { hasScopedAgentKey } from "../../routes/departments-read-boundary.js";
import { authorizationService } from "../authorization.js";
import { departmentService } from "../departments/departments.js";
import { isBusinessCampaignAgent } from "./campaign-agent.js";

/** A `business_finance_settings` row; a company without one reads as the defaults (`enabledAt: null`). */
export type BusinessFinanceSettingsRow = typeof businessFinanceSettings.$inferSelect;

/**
 * The caller's finance role (§5.1). `none` keeps the actor type, so the helpers can tell an agent (403
 * `business_finance_agent_forbidden`) from a person (403 `business_finance_owner_required`). `outsideReadBoundary`
 * marks an agent that upstream's company-wide read decision refused (a low-trust run or agent, review 1b #9), so a
 * route that serves agents of role `none` (a source's bound device agent asking for a connection) refuses it too
 * (`requireWithinReadBoundary`).
 */
export type FinanceViewer =
  | { role: "owner"; userId: string } // "local-board" for the implicit local board
  | { role: "marketing_decider"; userId: string }
  | { role: "agent_reader"; agentId: string; runId: string | null }
  | { role: "none"; actorType: "board" | "agent"; outsideReadBoundary?: true };

/**
 * The company membership roles that read as the Finance owner (§5.1): `owner` and `admin`. Owner 2026-12-03: admins
 * must reach Finans › Ayarlar, as they reach the company's secrets, costs and integrations.
 */
export const FINANCE_OWNER_MEMBERSHIP_ROLES = ["owner", "admin"] as const;

export function isFinanceOwnerMembershipRole(role: string | null | undefined): boolean {
  return (FINANCE_OWNER_MEMBERSHIP_ROLES as readonly string[]).includes(String(role ?? ""));
}

/** The default English text of a refusal; owner-facing route errors pass their own Turkish text. */
const DEFAULT_MESSAGES: Partial<Record<BusinessFinanceErrorCode, string>> = {
  invalid_query: "Invalid query parameter",
  agent_run_required: "This finance route needs an agent run",
  business_finance_owner_required: "Only a company owner may use this finance route",
  business_finance_forbidden: "This finance route is not open to this caller",
  business_finance_agent_forbidden: "Agents cannot use this finance route",
  not_found: "Not found",
  business_finance_disabled: "The finance module is switched off for this company",
};

/**
 * An `HttpError` with the status the code uses (`BUSINESS_FINANCE_ERROR_CODES`) and `{ code }` in its
 * details, so the response is `{ error, code, details }` (the repository's error shape).
 */
export function financeError(code: BusinessFinanceErrorCode, message?: string, extra?: Record<string, unknown>): HttpError {
  return new HttpError(BUSINESS_FINANCE_ERROR_CODES[code], message ?? DEFAULT_MESSAGES[code] ?? code, { ...extra, code });
}

/**
 * Fork (finance, phase-3 integration, decision 6): a request body through its strict schema, refused with 400
 * `invalid_body` (`details.issues`: the zod issues) instead of the generic zod "Validation error", so every refusal of a
 * route that uses it carries a finance code (the month close and cash routes). A missing body reads as `{}`.
 */
export function parseFinanceBody<Schema extends z.ZodTypeAny>(schema: Schema, body: unknown): z.infer<Schema> {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw financeError("invalid_body", "Validation error", { issues: parsed.error.issues });
  return parsed.data;
}

/** Any UUID the database can read (ids here come from gen_random_uuid). */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function financeIsUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/** The path's `:companyId`; a malformed one is a company that does not exist (404 before any read). */
export function financeCompanyIdParam(req: Request): string {
  const companyId = req.params.companyId;
  if (!financeIsUuid(companyId)) throw financeError("not_found", "Company not found");
  return companyId;
}

/** Another path id (`:sourceId`, `:setupId`, …); a malformed one answers 404 before any read. */
export function financeIdParam(req: Request, name: string, notFoundMessage = "Not found"): string {
  const value = req.params[name];
  if (!financeIsUuid(value)) throw financeError("not_found", notFoundMessage);
  return value;
}

/** The company's settings row, or null while the owner never saved one. */
export async function loadFinanceSettings(db: Db, companyId: string): Promise<BusinessFinanceSettingsRow | null> {
  return db
    .select()
    .from(businessFinanceSettings)
    .where(eq(businessFinanceSettings.companyId, companyId))
    .then((rows) => rows[0] ?? null);
}

/** True when the row says the module is on. */
export function financeEnabled(settings: Pick<BusinessFinanceSettingsRow, "enabledAt"> | null | undefined): boolean {
  return Boolean(settings?.enabledAt);
}

/**
 * The caller's finance role in this company (§5.1). Throws first when the caller may not access the company
 * at all: another company's agent 403, a non-member board user 403, a viewer 403 on writes
 * (`assertCompanyAccess`). `isInstanceAdmin` alone never makes an owner.
 */
export async function resolveFinanceViewer(
  db: Db,
  req: Request,
  companyId: string,
  settings: BusinessFinanceSettingsRow | null,
): Promise<FinanceViewer> {
  assertCompanyAccess(req, companyId);
  const actor = req.actor;
  if (actor.type === "board") {
    if (actor.source === "local_implicit") return { role: "owner", userId: actor.userId ?? "local-board" };
    const userId = actor.userId ?? null;
    const ownsCompany = (actor.memberships ?? []).some(
      (membership) =>
        membership.companyId === companyId &&
        membership.status === "active" &&
        isFinanceOwnerMembershipRole(membership.membershipRole),
    );
    if (ownsCompany && userId) return { role: "owner", userId };
    if (userId) {
      const target = await departmentService(db).resolveRoutingTarget(companyId, { category: "marketing" });
      if (target.deciderUserIds.includes(userId)) return { role: "marketing_decider", userId };
    }
    return { role: "none", actorType: "board" };
  }
  if (actor.type === "agent") {
    const agentId = actor.agentId ?? null;
    if (!agentId || hasScopedAgentKey(req)) return { role: "none", actorType: "agent" };
    if (!(await agentWithinCompanyReadBoundary(db, req, companyId))) {
      return { role: "none", actorType: "agent", outsideReadBoundary: true };
    }
    // Fork (finance campaign chat, 2026-12-03): the campaign agent in effect reads Finance as an authorized agent does,
    // so it can read the numbers of the campaign people talk to it about.
    if ((settings?.agentReaderIds ?? []).includes(agentId) || (await isBusinessCampaignAgent(db, companyId, settings, agentId))) {
      return { role: "agent_reader", agentId, runId: actor.runId ?? null };
    }
    return { role: "none", actorType: "agent" };
  }
  // Unreachable: assertCompanyAccess refuses an unauthenticated caller (401).
  return { role: "none", actorType: "board" };
}

/**
 * Fork (finance), review 1b #9: upstream's company-wide read decision (`company_scope:read`) for an agent, the boundary
 * the fork's room-, release- and company-wide lists keep (`assertWideTaskReader` in `departments-read-boundary.ts`).
 * It refuses a run saved under a low-trust policy (`low_trust_review`: outside content, inbound chat tasks) and an
 * agent whose own trust preset is low trust; a standard agent of the company passes (`allow_company_agent`). Finance
 * budgets are company-wide data, so a refused agent reads as role `none`, even when it is listed in `agent_reader_ids`.
 */
async function agentWithinCompanyReadBoundary(db: Db, req: Request, companyId: string): Promise<boolean> {
  const decision = await authorizationService(db).decide({
    actor: req.actor,
    action: "company_scope:read",
    resource: { type: "company", companyId },
  });
  return decision.allowed;
}

/** What every company finance route loads after its path ids are checked. */
export interface FinanceRequestContext {
  companyId: string;
  settings: BusinessFinanceSettingsRow | null;
  viewer: FinanceViewer;
}

/**
 * Steps 1–2 of §5.3 for a company route: the company id (404 when malformed or unknown), company access
 * (403), the settings row and the caller's role. Routes check their other path ids before calling it, and
 * then apply their `require*` helper.
 */
export async function loadFinanceRequestContext(db: Db, req: Request): Promise<FinanceRequestContext> {
  const companyId = financeCompanyIdParam(req);
  assertCompanyAccess(req, companyId);
  const company = await db
    .select({ id: companies.id })
    .from(companies)
    .where(eq(companies.id, companyId))
    .then((rows) => rows[0] ?? null);
  if (!company) throw financeError("not_found", "Company not found");
  const settings = await loadFinanceSettings(db, companyId);
  const viewer = await resolveFinanceViewer(db, req, companyId, settings);
  return { companyId, settings, viewer };
}

function isAgentViewer(viewer: FinanceViewer): boolean {
  return viewer.role === "agent_reader" || (viewer.role === "none" && viewer.actorType === "agent");
}

/** Owners only (settings, sources, ledger, P&L). Agents 403 `business_finance_agent_forbidden`; others 403 `business_finance_owner_required`. */
export function requireOwner(viewer: FinanceViewer): Extract<FinanceViewer, { role: "owner" }> {
  if (viewer.role === "owner") return viewer;
  if (isAgentViewer(viewer)) throw financeError("business_finance_agent_forbidden");
  throw financeError("business_finance_owner_required");
}

/** Owners, marketing deciders and authorized agents (budgets, returns). Others 403 `business_finance_forbidden`. */
export function requireBudgetReader(viewer: FinanceViewer): Exclude<FinanceViewer, { role: "none" }> {
  if (viewer.role === "none") throw financeError("business_finance_forbidden");
  return viewer;
}

/** Owners and marketing deciders (budget requests, campaign mapping). Agents 403 `business_finance_agent_forbidden`; others 403 `business_finance_forbidden`. */
export function requireBudgetWriter(viewer: FinanceViewer): Extract<FinanceViewer, { role: "owner" | "marketing_decider" }> {
  if (viewer.role === "owner" || viewer.role === "marketing_decider") return viewer;
  if (isAgentViewer(viewer)) throw financeError("business_finance_agent_forbidden");
  throw financeError("business_finance_forbidden");
}

/** Owners, marketing deciders and authorized agents (budget drafts). Others 403 `business_finance_forbidden`. */
export function requireDraftWriter(viewer: FinanceViewer): Exclude<FinanceViewer, { role: "none" }> {
  if (viewer.role === "none") throw financeError("business_finance_forbidden");
  return viewer;
}

/**
 * An agent actor inside a run (agents that open cards need a run, as `createRoutedDecisionCard` records it);
 * otherwise 401 `agent_run_required`. It reads `req.actor`, so it also serves agents whose role is `none`
 * (a source's bound device agent asking for a connection).
 */
export function requireAgentRun(req: Request): { agentId: string; runId: string } {
  const actor = req.actor;
  if (actor.type === "agent" && actor.agentId && actor.runId) return { agentId: actor.agentId, runId: actor.runId };
  throw financeError("agent_run_required");
}

/**
 * Review 1b #9: 403 `business_finance_forbidden` for an agent outside upstream's company-wide read boundary (a low-trust
 * run or agent). The role helpers already refuse it (it reads as `none`); a route that serves agents of role `none`
 * calls this too, so a source's bound device agent never asks for a connection from a low-trust run.
 */
export function requireWithinReadBoundary(viewer: FinanceViewer): void {
  if (viewer.role === "none" && viewer.outsideReadBoundary) {
    throw financeError("business_finance_forbidden", "This run is outside the company-wide read boundary");
  }
}

/** Owners always; everyone else only while the module is on (409 `business_finance_disabled`). */
export function requireEnabledFor(viewer: FinanceViewer, settings: Pick<BusinessFinanceSettingsRow, "enabledAt"> | null): void {
  if (viewer.role === "owner") return;
  if (!financeEnabled(settings)) throw financeError("business_finance_disabled");
}

/** `GET /access` counts (§6.2.1): null for role `none` and for agents. */
export type BusinessFinanceAccessCounts = NonNullable<BusinessFinanceAccess["counts"]>;

/** Tabs whose phase has shipped (`BUSINESS_FINANCE_FEATURES`): returns from phase 2, cash from phase 3. */
function builtTabs(): BusinessFinanceTab[] {
  return BUSINESS_FINANCE_TABS.filter((tab) => {
    if (tab === "returns") return BUSINESS_FINANCE_FEATURES.returns;
    if (tab === "cash") return BUSINESS_FINANCE_FEATURES.cash;
    return true;
  });
}

/**
 * The `GET /access` body (§6.2.1) from the role and the settings. Owners get every built tab whether the module
 * is on or off (they switch it on); marketing deciders get Bütçe (and Getiri once phase 2 ships) and authorized
 * agents their capabilities, both only while the module is on. `counts` is computed by the caller for owners and
 * marketing deciders.
 */
export function buildFinanceAccess(
  viewer: FinanceViewer,
  settings: BusinessFinanceSettingsRow | null,
  counts: BusinessFinanceAccessCounts | null,
): BusinessFinanceAccess {
  const enabled = financeEnabled(settings);
  const role = viewer.role;
  const active = role === "owner" || enabled;
  const overrunCards = settings?.overrunCardsEnabled ?? true;
  const stopCards = settings?.stopCardSuggestionsEnabled ?? true;
  const isOwner = role === "owner";
  const isDecider = role === "marketing_decider";
  const isAgent = role === "agent_reader";
  const tabs: BusinessFinanceTab[] = !active
    ? []
    : isOwner
      ? builtTabs()
      : isDecider
        ? builtTabs().filter((tab) => tab === "budget" || tab === "returns")
        : [];
  return {
    enabled,
    role,
    tabs,
    can: {
      setBudget: active && isOwner,
      requestBudget: active && (isOwner || isDecider),
      draftBudget: active && (isOwner || isDecider || isAgent),
      mapCampaigns: active && BUSINESS_FINANCE_FEATURES.returns && (isOwner || isDecider),
      openOverrunCard: active && overrunCards && (isOwner || isAgent),
      openStopCard: active && BUSINESS_FINANCE_FEATURES.returns && stopCards && (isOwner || isDecider || isAgent),
    },
    counts: active && (isOwner || isDecider) ? counts : null,
    features: { ...BUSINESS_FINANCE_FEATURES },
  };
}
