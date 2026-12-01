/**
 * Fork (finance): what a finance card's ending does (doc/business-finance.md §10.2–§10.6).
 *
 * `settleDecisionLink` applies the mappings of §10.2–§10.5 to one `business_decision_links` row in one transaction:
 * the link's state, the budget rows (requests and overruns), the source row (an approved connection request), the
 * host task (`done` after an answer, `cancelled` after a card that ended without one) and one finance activity row.
 * Every update is guarded (the link must still be `open`, a requested budget still `requested`), so a second call for
 * the same card changes nothing and returns null.
 *
 * Two callers:
 *   - the answer hook `onBusinessFinanceDecisionRecorded`, called from `recordDecisionOutcomeOnAnswer`
 *     (`../departments/decision-outcome.ts`) right after the design-approval step with the answering person as the
 *     actor. It never throws: a failure is logged, and the next finance read settles the card instead;
 *   - settle-on-read (`settleBusinessDecisionLinks` in `decision-cards.ts`) with the system actor
 *     `business-finance-decisions`, for cards that ended without an answer route (expired, superseded, withdrawn, a
 *     closed task) or whose hook failed.
 *
 * Settle-on-read also calls `settleStaleBudgetRequests` (decision A of the phase-1b review, 2026-11-29): a budget still
 * `requested` with no open link at all (its card's task was deleted outside the guarded issue routes) goes back to a
 * draft, so a budget row is never stuck in `requested`.
 *
 * Lock order (the card-opening path and the budget writers take the same): the subject's advisory lock first
 * (`lockBusinessBudgetSubject` for an area and month), then the area row (`loadBusinessArea` FOR UPDATE: decision 2 of
 * the phase-1b integration, 2026-11-29), then the link row `FOR UPDATE`, then the budget rows. An approval never writes
 * a budget for an archived area: the answer is kept on the link and `applied` is false. A Paperclip campaign's own
 * budget (phase-2 integration) takes `lockBusinessCampaignBudget` instead and reads whether the campaign is still live
 * (an archived campaign takes no budget either). Activity details carry ids, the outcome and booleans only: no
 * amounts, names or notes (H11). Nothing here pauses or stops anything (H4).
 */
import { and, asc, desc, eq, isNotNull, isNull, ne, notExists, or, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  businessAreas,
  businessBudgets,
  businessDataSources,
  businessDecisionLinks,
  issueThreadInteractions,
  issues,
  roadmapItems,
} from "@paperclipai/db";
import {
  businessSourceNeedsOwnerInput,
  isBusinessMonth,
  normalizeCents,
  type BusinessDecisionLinkState,
  type BusinessOverrunLinkDetails,
  type BusinessSourceService,
  type DecisionRouteOutcome,
} from "@paperclipai/shared";
import { HttpError } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import type { DecisionOutcomeActor } from "../departments/decision-outcome.js";
import { executeIssuePostCommitActions, issueService, type IssuePostCommitAction } from "../issues.js";
import { loadBusinessArea } from "./areas.js";
import { createBusinessSource, type FinanceDbExecutor, type FinanceTx } from "./sources.js";
import { stopCardSettledDetails } from "./stop-decisions.js";

export type BusinessDecisionLinkRow = typeof businessDecisionLinks.$inferSelect;
type BudgetRow = typeof businessBudgets.$inferSelect;

/** The actor of settle-on-read (§10.6). */
export const BUSINESS_DECISIONS_SYSTEM_ACTOR_ID = "business-finance-decisions";

/** Who settles a link: the answering person (hook) or the system (settle-on-read). */
export interface BusinessDecisionSettleActor {
  actorType: "user" | "agent" | "system";
  actorId: string;
  agentId?: string | null;
  runId?: string | null;
}

export const BUSINESS_DECISIONS_SYSTEM_ACTOR: BusinessDecisionSettleActor = {
  actorType: "system",
  actorId: BUSINESS_DECISIONS_SYSTEM_ACTOR_ID,
};

/** The issue origin kind of a card's host task (`ISSUE_ORIGIN_KINDS`; the origin id is the link id). */
export const BUSINESS_FINANCE_CARD_ORIGIN_KIND = "business_finance_card";

/** The reason text an overrun approval stores on its new budget (§10.3). */
export const BUSINESS_OVERRUN_BUDGET_REASON = "Aşım kartı";

/** A "change it" note stored on a budget is cut to this length (the budget's `reason` limit). */
const DECISION_NOTE_MAX = 1000;
const CLOSED_TASK_STATUSES: ReadonlySet<string> = new Set(["done", "cancelled"]);

/**
 * Numbers frozen when an overrun card opened (`business_decision_links.details`, §10.3): the four of
 * `BusinessOverrunLinkDetails` plus what the money block and the answer hook read. `planBudgetId` and `planMonth` name
 * the approved budget the card was computed from (an earlier month's when the plan was carried over).
 */
export interface BusinessOverrunCardDetails extends BusinessOverrunLinkDetails {
  planBudgetId: string;
  planMonth: string;
  carriedOverFrom: string | null;
  spentCents: string;
  spentPercent: string | null;
  fillDay: string | null;
  filled: boolean;
  paceCentsPerDay: string;
  dataThroughDay: string;
  missingDays: number;
  asOfDay: string;
}

/** The overrun details of a link, or null when the row does not hold them (never trusted blindly: H2). */
export function readOverrunCardDetails(details: unknown): BusinessOverrunCardDetails | null {
  if (!details || typeof details !== "object" || Array.isArray(details)) return null;
  const value = details as Record<string, unknown>;
  const text = (key: string) => (typeof value[key] === "string" ? (value[key] as string) : null);
  const planBudgetId = text("planBudgetId");
  const planMonth = text("planMonth");
  const planCents = text("planCents");
  const newAmountCents = text("newAmountCents");
  if (!planBudgetId || !planMonth || !isBusinessMonth(planMonth) || !planCents || !newAmountCents) return null;
  try {
    return {
      planBudgetId,
      planMonth,
      carriedOverFrom: text("carriedOverFrom"),
      planCents: normalizeCents(planCents),
      spentCents: normalizeCents(text("spentCents") ?? "0"),
      spentPercent: text("spentPercent"),
      forecastCents: normalizeCents(text("forecastCents") ?? "0"),
      overByCents: normalizeCents(text("overByCents") ?? "0"),
      newAmountCents: normalizeCents(newAmountCents),
      fillDay: text("fillDay"),
      filled: value.filled === true,
      paceCentsPerDay: normalizeCents(text("paceCentsPerDay") ?? "0"),
      dataThroughDay: text("dataThroughDay") ?? "",
      missingDays: typeof value.missingDays === "number" ? value.missingDays : 0,
      asOfDay: text("asOfDay") ?? "",
    };
  } catch {
    return null;
  }
}

/** The advisory lock key of every write that changes one area's budgets for one month. */
export function businessBudgetSubjectLockKey(areaId: string, month: string): string {
  return `paperclip:business-finance:budget:${areaId}:${month}`;
}

/**
 * Takes the area-and-month lock (the repository's advisory-lock idiom). A card answer, settle-on-read and opening a
 * budget request take it first; a direct budget change of the same area and month should take it too, so two
 * approvals never race for the partial unique index of approved budgets.
 */
export async function lockBusinessBudgetSubject(tx: FinanceTx, areaId: string, month: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${businessBudgetSubjectLockKey(areaId, month)}, 0))`);
}

/**
 * Fork (finance, phase-2 integration): the lock of one Paperclip campaign's own budget rows (no month). Every writer of
 * them takes it first: drafts (one per campaign, no partial unique index guards them), the target of the money settings,
 * the owner's direct approval, a campaign budget request, its answer, settle-on-read and the stale-request reset.
 */
export function businessCampaignBudgetLockKey(roadmapItemId: string): string {
  return `paperclip:business-finance:budget:campaign:${roadmapItemId}`;
}

export async function lockBusinessCampaignBudget(tx: FinanceTx, roadmapItemId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${businessCampaignBudgetLockKey(roadmapItemId)}, 0))`);
}

/**
 * True while the campaign may still take a budget: a roadmap item of the company, of kind `campaign`, not archived. A
 * request whose campaign was archived (or deleted) meanwhile is not applied by its approval, as for an archived area.
 */
export async function businessCampaignBudgetOpen(executor: FinanceDbExecutor, companyId: string, roadmapItemId: string): Promise<boolean> {
  const [item] = await executor
    .select({ kind: roadmapItems.kind, archivedAt: roadmapItems.archivedAt })
    .from(roadmapItems)
    .where(and(eq(roadmapItems.companyId, companyId), eq(roadmapItems.id, roadmapItemId)));
  return Boolean(item && item.kind === "campaign" && !item.archivedAt);
}

/** The link state an ending gives (an `answered` ending never closes a confirmation card; it counts as cancelled). */
export function decisionLinkStateFor(outcome: DecisionRouteOutcome): Exclude<BusinessDecisionLinkState, "open"> {
  switch (outcome) {
    case "approved":
    case "rejected":
    case "changes_requested":
    case "expired":
    case "cancelled":
      return outcome;
    default:
      return "cancelled";
  }
}

/** The finance activity action of a settled link (§12.1). */
export function decisionSettleAction(kind: string, state: Exclude<BusinessDecisionLinkState, "open">): string {
  switch (kind) {
    case "budget_request":
      if (state === "approved") return "business_finance.budget_approved";
      if (state === "rejected") return "business_finance.budget_rejected";
      if (state === "changes_requested") return "business_finance.budget_changes_requested";
      return "business_finance.budget_request_closed";
    case "budget_overrun":
      return state === "approved" ? "business_finance.overrun_approved" : "business_finance.overrun_declined";
    case "campaign_stop":
      return "business_finance.stop_decided";
    default:
      return state === "approved" ? "business_finance.connection_request_approved" : "business_finance.connection_request_declined";
  }
}

/** The note of a "change it" answer: the reject reason the interaction stored, trimmed and capped; null without one. */
export function decisionNoteOf(result: unknown): string | null {
  if (!result || typeof result !== "object" || Array.isArray(result)) return null;
  const reason = (result as Record<string, unknown>).reason;
  if (typeof reason !== "string") return null;
  const trimmed = reason.trim();
  return trimmed.length === 0 ? null : trimmed.slice(0, DECISION_NOTE_MAX);
}

export interface BusinessDecisionSettleOptions {
  now: Date;
  /** The person who answered (the hook's actor, or the interaction's resolver on read); null when nobody did. */
  deciderUserId: string | null;
  /** The note of a "change it" answer (the reject reason), stored on the budget as `decision_note`. */
  note: string | null;
  /**
   * Settle-on-read only (review #14 of phase 1b, 2026-11-29): reads the card's ending again once the link row is locked,
   * so an ending recorded after the read (a "change it" whose route outcome arrived meanwhile) is the one applied; null
   * leaves the link open for the answer hook.
   */
  refreshOutcome?: (tx: FinanceTx) => Promise<DecisionRouteOutcome | null>;
}

export interface BusinessDecisionSettleResult {
  linkId: string;
  state: Exclude<BusinessDecisionLinkState, "open">;
  /**
   * Requests and overruns: whether the answer was applied to the budgets. False when the budget no longer waited for
   * the card (a request not `requested` any more), when the area was archived (an approved request goes back to a
   * draft, decision 2), or, for an overrun, when the month's approved budget changed after the card opened (the answer
   * is kept, the budget is left as it is). Null for other kinds.
   */
  applied: boolean | null;
  sourceId: string | null;
}

/** Moves another approved budget of the same subject (and month) to `superseded`; returns its id. */
async function supersedeApproved(tx: FinanceTx, budget: Pick<BudgetRow, "id" | "companyId" | "areaId" | "roadmapItemId" | "month">, now: Date): Promise<string | null> {
  const subject = budget.areaId
    ? and(eq(businessBudgets.areaId, budget.areaId), budget.month ? eq(businessBudgets.month, budget.month) : isNull(businessBudgets.month))
    : budget.roadmapItemId
      ? eq(businessBudgets.roadmapItemId, budget.roadmapItemId)
      : null;
  if (!subject) return null;
  const rows = await tx
    .update(businessBudgets)
    .set({ status: "superseded", updatedAt: now })
    .where(and(eq(businessBudgets.companyId, budget.companyId), subject, eq(businessBudgets.status, "approved"), ne(businessBudgets.id, budget.id)))
    .returning({ id: businessBudgets.id });
  return rows[0]?.id ?? null;
}

/**
 * Frees the area's draft slot for a request that goes back to a draft: another draft of the same area and month (one
 * written while the card waited) moves to `superseded`, because the partial unique index allows one draft per area and
 * month and the returning request, which carries the decider's note, becomes the area's draft (decided in the build,
 * 2026-11-29). Fork (finance, phase-2 integration): a campaign's own budget keeps one draft too (under the campaign
 * budget lock, which every caller holds), so a returning campaign request supersedes the campaign's other drafts.
 */
async function supersedeOtherDrafts(
  tx: FinanceTx,
  budget: Pick<BudgetRow, "id" | "companyId" | "areaId" | "roadmapItemId" | "month">,
  now: Date,
): Promise<string[]> {
  const subject = budget.areaId && budget.month
    ? and(eq(businessBudgets.areaId, budget.areaId), eq(businessBudgets.month, budget.month))
    : budget.roadmapItemId
      ? eq(businessBudgets.roadmapItemId, budget.roadmapItemId)
      : null;
  if (!subject) return [];
  const rows = await tx
    .update(businessBudgets)
    .set({ status: "superseded", updatedAt: now })
    .where(
      and(
        eq(businessBudgets.companyId, budget.companyId),
        subject,
        eq(businessBudgets.status, "draft"),
        ne(businessBudgets.id, budget.id),
      ),
    )
    .returning({ id: businessBudgets.id });
  return rows.map((row) => row.id);
}

/**
 * §10.2: the requested budget follows the answer; the update is guarded by `status = 'requested'`. `areaOpen` is false
 * when the request's area is archived (decision 2), or (phase-2 integration) a campaign request's campaign is archived
 * or gone: an approval is then not applied, and the request goes back to a draft so a budget row is never stuck in
 * `requested`. An approved campaign budget supersedes the campaign's approved one (`supersedeApproved`).
 */
async function settleBudgetRequest(
  tx: FinanceTx,
  link: BusinessDecisionLinkRow,
  state: Exclude<BusinessDecisionLinkState, "open">,
  options: BusinessDecisionSettleOptions,
  areaOpen: boolean,
): Promise<{ applied: boolean; supersededDraftIds: string[] }> {
  if (!link.budgetId) return { applied: false, supersededDraftIds: [] };
  const [budget] = await tx
    .select()
    .from(businessBudgets)
    .where(and(eq(businessBudgets.companyId, link.companyId), eq(businessBudgets.id, link.budgetId)))
    .for("update");
  if (!budget || budget.status !== "requested") return { applied: false, supersededDraftIds: [] };
  const now = options.now;
  const guard = and(eq(businessBudgets.companyId, link.companyId), eq(businessBudgets.id, budget.id), eq(businessBudgets.status, "requested"));
  if (state === "approved" && !areaOpen) {
    const supersededDraftIds = await supersedeOtherDrafts(tx, budget, now);
    await tx.update(businessBudgets).set({ status: "draft", updatedAt: now }).where(guard);
    return { applied: false, supersededDraftIds };
  }
  if (state === "approved") {
    // The partial unique index of approved budgets is checked per statement: supersede the old one first.
    const supersededId = await supersedeApproved(tx, budget, now);
    await tx
      .update(businessBudgets)
      .set({
        status: "approved",
        decidedByUserId: options.deciderUserId,
        decidedAt: now,
        previousBudgetId: supersededId ?? budget.previousBudgetId,
        updatedAt: now,
      })
      .where(guard);
    if (budget.areaId) {
      await tx
        .update(businessAreas)
        .set({ status: "active", updatedAt: now })
        .where(and(eq(businessAreas.companyId, link.companyId), eq(businessAreas.id, budget.areaId), eq(businessAreas.status, "draft")));
    }
    return { applied: true, supersededDraftIds: [] };
  }
  if (state === "rejected") {
    await tx
      .update(businessBudgets)
      .set({ status: "rejected", decidedByUserId: options.deciderUserId, decidedAt: now, updatedAt: now })
      .where(guard);
    return { applied: true, supersededDraftIds: [] };
  }
  // "Change it", an expired card and a card that ended without an answer: back to a draft the requester can change
  // and send again, so a budget row is never stuck in `requested`.
  const supersededDraftIds = await supersedeOtherDrafts(tx, budget, now);
  await tx
    .update(businessBudgets)
    .set({ status: "draft", decisionNote: state === "changes_requested" ? options.note : budget.decisionNote, updatedAt: now })
    .where(guard);
  return { applied: true, supersededDraftIds };
}

/**
 * §10.3 "{fark} $ ek ver": a new approved budget with the frozen new amount, the previous one superseded. Applied
 * only while the month's approved budget is still the one the card was computed from (none yet when the plan was
 * carried over from an earlier month) and the area is not archived (`areaOpen`, read under the area's row lock);
 * otherwise the answer is kept and nothing moves.
 */
async function applyOverrun(tx: FinanceTx, link: BusinessDecisionLinkRow, options: BusinessDecisionSettleOptions, areaOpen: boolean): Promise<boolean> {
  const details = readOverrunCardDetails(link.details);
  if (!details || !link.areaId || !link.month || !areaOpen) return false;
  const current = await tx
    .select({ id: businessBudgets.id })
    .from(businessBudgets)
    .where(
      and(
        eq(businessBudgets.companyId, link.companyId),
        eq(businessBudgets.areaId, link.areaId),
        eq(businessBudgets.month, link.month),
        eq(businessBudgets.status, "approved"),
      ),
    )
    .orderBy(desc(businessBudgets.decidedAt))
    .for("update");
  const sameMonthPlan = details.planMonth === link.month;
  const unchanged = sameMonthPlan ? current.length === 1 && current[0]!.id === details.planBudgetId : current.length === 0;
  if (!unchanged) return false;
  const now = options.now;
  if (sameMonthPlan) {
    await tx
      .update(businessBudgets)
      .set({ status: "superseded", updatedAt: now })
      .where(and(eq(businessBudgets.companyId, link.companyId), eq(businessBudgets.id, details.planBudgetId), eq(businessBudgets.status, "approved")));
  }
  await tx.insert(businessBudgets).values({
    companyId: link.companyId,
    areaId: link.areaId,
    month: link.month,
    amountCents: details.newAmountCents,
    status: "approved",
    reason: BUSINESS_OVERRUN_BUDGET_REASON,
    previousBudgetId: details.planBudgetId,
    requestedByUserId: link.openedByActorType === "user" ? link.openedById : null,
    requestedAt: link.createdAt,
    decidedByUserId: options.deciderUserId,
    decidedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  return true;
}

/**
 * §10.5 "Kurulumu başlat": the source for the requested service and product, created (`not_connected`) when the company
 * has none; the owner still runs the connection flow. Returns its id, or the link's own when nothing can be created.
 */
async function ensureRequestedSource(tx: FinanceTx, link: BusinessDecisionLinkRow, options: BusinessDecisionSettleOptions): Promise<string | null> {
  if (!link.requestedService || !link.requestedProjectId) return link.sourceId;
  const service = link.requestedService as BusinessSourceService;
  const findExisting = async () =>
    tx
      .select({ id: businessDataSources.id })
      .from(businessDataSources)
      .where(
        and(
          eq(businessDataSources.companyId, link.companyId),
          eq(businessDataSources.service, service),
          eq(businessDataSources.projectId, link.requestedProjectId as string),
          isNull(businessDataSources.archivedAt),
        ),
      )
      .limit(1)
      .then((rows) => rows[0]?.id ?? null);
  const existing = await findExisting();
  if (existing) return existing;
  // Fork (finance) AppsFlyer (doc §8.9): its source needs the app id only the owner types in "Kaynak ekle"; AdMob too, and
  // DigitalOcean its project names (doc §8.10, §8.11).
  if (!options.deciderUserId || businessSourceNeedsOwnerInput(service)) return link.sourceId;
  try {
    // Its own savepoint inside this transaction; it writes `business_finance.source_created` as the deciding owner.
    const row = await createBusinessSource(tx as unknown as Db, {
      companyId: link.companyId,
      userId: options.deciderUserId,
      body: { service, projectId: link.requestedProjectId },
      now: options.now,
    });
    return row.id;
  } catch (err) {
    // Another writer created it meanwhile (`source_exists`), or the product is gone: the answer still counts.
    const raced = await findExisting();
    if (!raced) logger.warn({ err, linkId: link.id, companyId: link.companyId }, "finance connection approval could not create its source");
    return raced ?? link.sourceId;
  }
}

/** Closes the host task through the issue service (one `issue.updated` row): done after an answer, cancelled otherwise. */
async function closeHostTask(
  tx: FinanceTx,
  input: {
    link: BusinessDecisionLinkRow;
    state: Exclude<BusinessDecisionLinkState, "open">;
    actor: BusinessDecisionSettleActor;
    publications: ActivityPublication[];
    postCommitActions: IssuePostCommitAction[];
  },
): Promise<void> {
  const { link, state, actor } = input;
  if (!link.issueId) return;
  const [task] = await tx
    .select({ id: issues.id, status: issues.status, identifier: issues.identifier })
    .from(issues)
    .where(and(eq(issues.companyId, link.companyId), eq(issues.id, link.issueId)));
  if (!task || CLOSED_TASK_STATUSES.has(task.status)) return;
  const status = state === "expired" || state === "cancelled" ? "cancelled" : "done";
  const updated = await issueService(tx as unknown as Db).update(
    task.id,
    { status, companyGuard: link.companyId, actorUserId: actor.actorType === "user" ? actor.actorId : null },
    tx,
    input.publications,
    input.postCommitActions,
  );
  if (!updated) return;
  await logActivity(
    tx as unknown as Db,
    {
      companyId: link.companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId ?? null,
      runId: actor.runId ?? null,
      action: "issue.updated",
      entityType: "issue",
      entityId: task.id,
      details: {
        identifier: task.identifier,
        status,
        previousStatus: task.status,
        source: BUSINESS_FINANCE_CARD_ORIGIN_KIND,
        linkId: link.id,
      },
    },
    input.publications,
  );
}

/** The area a budget card's link concerns: its own `area_id`, else (a request link) its budget's area (§2.3.11). */
async function budgetCardAreaId(tx: FinanceTx, link: BusinessDecisionLinkRow): Promise<string | null> {
  if (link.areaId) return link.areaId;
  if (!link.budgetId) return null;
  const [budget] = await tx
    .select({ areaId: businessBudgets.areaId })
    .from(businessBudgets)
    .where(and(eq(businessBudgets.companyId, link.companyId), eq(businessBudgets.id, link.budgetId)));
  return budget?.areaId ?? null;
}

/**
 * Fork (finance, phase-2 integration): the Paperclip campaign a budget request link asks a budget for: the link's own
 * `roadmap_item_id`, else its budget's. Null for an area request (and for every other kind: a stop card's link names its
 * ad campaign's Paperclip campaign, which takes no budget from it).
 */
async function budgetCardCampaignId(tx: FinanceTx, link: BusinessDecisionLinkRow): Promise<string | null> {
  if (link.kind !== "budget_request") return null;
  if (link.roadmapItemId) return link.roadmapItemId;
  if (!link.budgetId) return null;
  const [budget] = await tx
    .select({ roadmapItemId: businessBudgets.roadmapItemId })
    .from(businessBudgets)
    .where(and(eq(businessBudgets.companyId, link.companyId), eq(businessBudgets.id, link.budgetId)));
  return budget?.roadmapItemId ?? null;
}

/**
 * Locks the card's area row as every budget writer does (`loadBusinessArea` FOR UPDATE, decision 2) and tells whether
 * it may still take a budget: false for an archived area, or one that is gone. Never throws for those, because an
 * ending must always settle (a throw here would leave the link open on every later read).
 */
async function lockBudgetCardArea(tx: FinanceTx, companyId: string, areaId: string): Promise<boolean> {
  try {
    const area = await loadBusinessArea(tx, companyId, areaId, { forUpdate: true });
    return area.status !== "archived";
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return false;
    throw error;
  }
}

/**
 * Settles one open link with how its card ended (§10.6): the §10.2–§10.5 mapping, the host task and one activity
 * row, in one transaction (a savepoint when `executor` is a transaction). Returns null when the link is not open any
 * more (answered, settled or gone), so a second call for the same card changes nothing.
 */
export async function settleDecisionLink(
  executor: FinanceDbExecutor,
  link: Pick<BusinessDecisionLinkRow, "id" | "companyId">,
  outcome: DecisionRouteOutcome,
  actor: BusinessDecisionSettleActor,
  options: BusinessDecisionSettleOptions,
): Promise<BusinessDecisionSettleResult | null> {
  const publications: ActivityPublication[] = [];
  const postCommitActions: IssuePostCommitAction[] = [];
  const result = await (executor as Db).transaction(async (tx) => {
    const linkWhere = and(eq(businessDecisionLinks.companyId, link.companyId), eq(businessDecisionLinks.id, link.id));
    const [peek] = await tx.select().from(businessDecisionLinks).where(linkWhere);
    if (!peek || peek.state !== "open") return null;
    const budgetCard = peek.kind === "budget_request" || peek.kind === "budget_overrun";
    const areaId = budgetCard ? await budgetCardAreaId(tx, peek) : null;
    if (areaId && peek.month) await lockBusinessBudgetSubject(tx, areaId, peek.month);
    // Fork (finance, phase-2 integration): a campaign's own budget request takes the campaign budget lock instead.
    const campaignId = areaId ? null : await budgetCardCampaignId(tx, peek);
    if (campaignId) await lockBusinessCampaignBudget(tx, campaignId);
    // Decision 2: the area row next, as every budget writer locks it; an archived area takes no budget. A campaign
    // request applies only while its campaign is live, and a request whose subject is gone has nothing to apply to.
    let areaOpen = true;
    if (areaId) areaOpen = await lockBudgetCardArea(tx, peek.companyId, areaId);
    else if (campaignId) areaOpen = await businessCampaignBudgetOpen(tx, peek.companyId, campaignId);
    else if (peek.kind === "budget_request") areaOpen = false;
    const [locked] = await tx.select().from(businessDecisionLinks).where(linkWhere).for("update");
    if (!locked || locked.state !== "open") return null;
    const ending = options.refreshOutcome ? await options.refreshOutcome(tx) : outcome;
    if (!ending) return null;
    const state = decisionLinkStateFor(ending);
    let applied: boolean | null = null;
    let supersededDraftIds: string[] = [];
    let sourceId = locked.sourceId;
    if (locked.kind === "budget_request") {
      ({ applied, supersededDraftIds } = await settleBudgetRequest(tx, locked, state, options, areaOpen));
    } else if (locked.kind === "budget_overrun") {
      applied = state === "approved" ? await applyOverrun(tx, locked, options, areaOpen) : false;
    } else if (locked.kind === "connection_request" && state === "approved") {
      sourceId = await ensureRequestedSource(tx, locked, options);
    }
    // Fork (finance, phase 2): a stop card keeps its answer on the link (§10.4): "Durdur" marks the campaign's decision
    // stopped, "Devam et" starts the 14-day wait before a new card; an ending without an answer records neither.
    const stop = locked.kind === "campaign_stop" ? stopCardSettledDetails(locked.details, state, options.now) : null;
    await tx
      .update(businessDecisionLinks)
      .set({ state, sourceId, ...(stop ? { details: stop.details } : {}), outcomeAt: options.now, updatedAt: options.now })
      .where(and(linkWhere, eq(businessDecisionLinks.state, "open")));
    await closeHostTask(tx, { link: locked, state, actor, publications, postCommitActions });
    const details: Record<string, unknown> = { linkId: locked.id, outcome: state };
    if (locked.kind === "budget_request") Object.assign(details, { budgetId: locked.budgetId, areaId: locked.areaId, month: locked.month, applied });
    // Fork (finance, phase-2 integration): a campaign budget request names its campaign (an id only, H11).
    if (locked.kind === "budget_request" && campaignId) details.roadmapItemId = campaignId;
    if (supersededDraftIds.length > 0) details.supersededDraftIds = supersededDraftIds;
    if (locked.kind === "budget_overrun") Object.assign(details, { areaId: locked.areaId, month: locked.month, applied });
    if (locked.kind === "connection_request") Object.assign(details, { sourceId });
    if (locked.kind === "campaign_stop") Object.assign(details, { campaignId: locked.businessCampaignId, decision: stop?.answer ?? null });
    await logActivity(
      tx as unknown as Db,
      {
        companyId: locked.companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId ?? null,
        runId: actor.runId ?? null,
        action: decisionSettleAction(locked.kind, state),
        entityType: "business_decision_link",
        entityId: locked.id,
        details,
      },
      publications,
    );
    return { linkId: locked.id, state, applied, sourceId } satisfies BusinessDecisionSettleResult;
  });
  for (const publication of publications) publishActivity(publication);
  await executeIssuePostCommitActions(executor as Db, postCommitActions);
  return result;
}

/** At most this many stale requests go back to a draft per read (as for links, §10.6). */
const STALE_REQUEST_LIMIT = 50;

/** One stale request back to a draft, under the area-and-month lock and checked again there; false when it is not stale. */
async function settleStaleBudgetRequest(executor: FinanceDbExecutor, companyId: string, budgetId: string, now: Date): Promise<boolean> {
  const publications: ActivityPublication[] = [];
  const settled = await (executor as Db).transaction(async (tx) => {
    const budgetWhere = and(eq(businessBudgets.companyId, companyId), eq(businessBudgets.id, budgetId));
    const [peek] = await tx
      .select({ areaId: businessBudgets.areaId, roadmapItemId: businessBudgets.roadmapItemId, month: businessBudgets.month })
      .from(businessBudgets)
      .where(budgetWhere);
    if (peek?.areaId && peek.month) {
      // The lock order of every budget writer: the subject's lock, then the area row (its state does not matter here).
      await lockBusinessBudgetSubject(tx, peek.areaId, peek.month);
      await lockBudgetCardArea(tx, companyId, peek.areaId);
    } else if (peek?.roadmapItemId) {
      // Fork (finance, phase-2 integration): a campaign's own budget request, under the campaign budget lock.
      await lockBusinessCampaignBudget(tx, peek.roadmapItemId);
    } else {
      return false;
    }
    const [budget] = await tx.select().from(businessBudgets).where(budgetWhere).for("update");
    if (!budget || budget.status !== "requested") return false;
    const [open] = await tx
      .select({ id: businessDecisionLinks.id })
      .from(businessDecisionLinks)
      .where(and(eq(businessDecisionLinks.companyId, companyId), eq(businessDecisionLinks.budgetId, budget.id), eq(businessDecisionLinks.state, "open")))
      .limit(1);
    if (open) return false;
    const supersededDraftIds = await supersedeOtherDrafts(tx, budget, now);
    const [updated] = await tx
      .update(businessBudgets)
      .set({ status: "draft", updatedAt: now })
      .where(and(budgetWhere, eq(businessBudgets.status, "requested")))
      .returning({ id: businessBudgets.id });
    if (!updated) return false;
    const details: Record<string, unknown> = { budgetId: budget.id, areaId: budget.areaId, month: budget.month, outcome: "cancelled", stale: true };
    if (budget.roadmapItemId) details.roadmapItemId = budget.roadmapItemId;
    if (supersededDraftIds.length > 0) details.supersededDraftIds = supersededDraftIds;
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: BUSINESS_DECISIONS_SYSTEM_ACTOR.actorType,
        actorId: BUSINESS_DECISIONS_SYSTEM_ACTOR.actorId,
        agentId: null,
        runId: null,
        action: decisionSettleAction("budget_request", "cancelled"),
        entityType: "business_budget",
        entityId: budget.id,
        details,
      },
      publications,
    );
    return true;
  });
  for (const publication of publications) publishActivity(publication);
  return settled;
}

/**
 * Decision A of the phase-1b review (2026-11-29): an area budget still `requested` with no open link is stale. Its
 * card's link is gone (the host task was deleted outside the guarded issue routes, and the interaction and the link went
 * with it) or ended without the budget following. Settle-on-read sends it back to a draft, as a card that ended without
 * an answer does: another draft of its area and month is superseded and the decider's note stays. The system actor
 * `business-finance-decisions` writes one `business_finance.budget_request_closed` row on the budget
 * (`{ budgetId, areaId, month, outcome: "cancelled", stale: true, supersededDraftIds? }`). At most 50 per read, oldest
 * request first; each in its own transaction (a savepoint inside one); a failure is logged and left for the next read,
 * so the read never fails because of it. Returns how many went back to a draft. Fork (finance, phase-2 integration): a
 * campaign's own budget request is reset the same way under the campaign budget lock, and its row adds `roadmapItemId`.
 */
export async function settleStaleBudgetRequests(executor: FinanceDbExecutor, companyId: string, now: Date): Promise<number> {
  let candidates: Array<{ id: string }>;
  try {
    candidates = await executor
      .select({ id: businessBudgets.id })
      .from(businessBudgets)
      .where(
        and(
          eq(businessBudgets.companyId, companyId),
          eq(businessBudgets.status, "requested"),
          or(isNotNull(businessBudgets.areaId), isNotNull(businessBudgets.roadmapItemId)),
          notExists(
            executor
              .select({ id: businessDecisionLinks.id })
              .from(businessDecisionLinks)
              .where(
                and(
                  eq(businessDecisionLinks.companyId, companyId),
                  eq(businessDecisionLinks.budgetId, businessBudgets.id),
                  eq(businessDecisionLinks.state, "open"),
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(businessBudgets.requestedAt), asc(businessBudgets.id))
      .limit(STALE_REQUEST_LIMIT);
  } catch (err) {
    logger.warn({ err, companyId }, "failed to read stale finance budget requests");
    return 0;
  }
  let settled = 0;
  for (const candidate of candidates) {
    try {
      if (await settleStaleBudgetRequest(executor, companyId, candidate.id, now)) settled += 1;
    } catch (err) {
      logger.warn({ err, companyId, budgetId: candidate.id }, "failed to send a stale finance budget request back to a draft");
    }
  }
  return settled;
}

/**
 * The answer hook (§10.6): called by `recordDecisionOutcomeOnAnswer` once a routed card's ending is recorded, after
 * the design-approval step. A card without a finance link returns at once. Errors are caught and logged, so the answer
 * itself never fails; the next finance read settles a card whose hook failed.
 */
export async function onBusinessFinanceDecisionRecorded(
  db: Db,
  input: { interactionId: string; outcome: DecisionRouteOutcome | string; actor: DecisionOutcomeActor },
): Promise<BusinessDecisionSettleResult | null> {
  try {
    // The card's company comes from the interaction; the link is read inside that company only.
    const [interaction] = await db
      .select({
        companyId: issueThreadInteractions.companyId,
        result: issueThreadInteractions.result,
        resolvedByUserId: issueThreadInteractions.resolvedByUserId,
      })
      .from(issueThreadInteractions)
      .where(eq(issueThreadInteractions.id, input.interactionId));
    if (!interaction) return null;
    const [link] = await db
      .select()
      .from(businessDecisionLinks)
      .where(and(eq(businessDecisionLinks.companyId, interaction.companyId), eq(businessDecisionLinks.interactionId, input.interactionId)));
    if (!link || link.interactionId !== input.interactionId || link.state !== "open") return null;
    const actor: BusinessDecisionSettleActor = {
      actorType: input.actor.actorType,
      actorId: input.actor.actorId,
      agentId: input.actor.agentId ?? null,
      runId: input.actor.runId ?? null,
    };
    return await settleDecisionLink(db, link, input.outcome as DecisionRouteOutcome, actor, {
      now: new Date(),
      deciderUserId: actor.actorType === "user" ? actor.actorId : interaction.resolvedByUserId ?? null,
      note: decisionNoteOf(interaction.result),
    });
  } catch (err) {
    logger.warn({ err, interactionId: input.interactionId }, "failed to settle a finance decision card after its answer");
    return null;
  }
}
