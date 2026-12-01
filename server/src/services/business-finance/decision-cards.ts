/**
 * Fork (finance): the decision cards of phase 1b (doc/business-finance.md §10.1–§10.3, §10.5, §10.6, §6.3.5, §6.3.6,
 * §7.6).
 *
 * - `settleBusinessDecisionLinks`: settle-on-read (§10.6). Open links whose card is no longer pending (expired,
 *   superseded, withdrawn, a closed task, or answered while the answer hook failed) are settled with the outcome the
 *   departments rules read from the interaction (`interactionOutcome` refined by the route's recorded outcome), as the
 *   system actor `business-finance-decisions`, at most 50 per read. `GET /budgets`, `GET /summary`, `GET /returns`,
 *   `GET /access` (counts) and `GET /decision-links/:interactionId` call it first; it never throws. A "no" whose route
 *   outcome is not recorded yet waits two minutes for the answer hook (it may be a "change it", review #14), and a
 *   budget left `requested` with no open link goes back to a draft (decision A of the phase-1b review, 2026-11-29).
 * - `openBudgetRequestCard`, `openBudgetOverrunCard`, `openConnectionRequestCard`: the three cards of phase 1b. Each is a
 *   plain routed `request_confirmation` on its own unassigned host task (13.3 item 30), decided by the company's active
 *   owners (explicitly, never by room routing, so a marketing room never approves its own budget and the card works in a
 *   company without rooms), checked with `lintDecisionCard` (422 `decision_card_invalid`) and created with
 *   `createRoutedDecisionCard`. Every number is computed on the server from ids only (H2): an area's month comes from
 *   the Bütçe loader itself (`loadBusinessBudgetAreaMonth`, decision 4 of the phase-1b integration, 2026-11-29), and an
 *   agent's reason holds no number character (the shared `businessTextHasNumbers`, decision 3).
 *
 * One transaction per card (§10.1 sequence, verified in the build on 2026-11-29): the subject's advisory lock, the
 * area row of a budget card (`loadBusinessArea` FOR UPDATE, 409 `area_archived` once archived: decision 2), the
 * duplicate checks, the budget row (requests), the host task (on a private product private, with read grants for the
 * card's deciders and the active owners: decision B of the phase-2 review, `card-audience.ts`), the link
 * (`interaction_id` null), the card through
 * `createRoutedDecisionCard` on the same transaction handle (the interaction service runs its own transaction as a
 * savepoint there), the link's `interaction_id`, `issue.created` and the finance activity row; so a failure leaves
 * nothing behind and §10.1's compensation path is not needed. The card helper publishes its two upstream activity rows
 * when it writes them; every other row is published after the commit.
 */
import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agents,
  aiAccountHosts,
  businessBudgets,
  businessCampaigns,
  businessDataSources,
  businessDecisionLinks,
  businessLedgerEntries,
  decisionRoutes,
  issueThreadInteractions,
  projects,
} from "@paperclipai/db";
import {
  BUSINESS_FINANCE_SETTINGS_DEFAULTS,
  BUSINESS_SOURCE_SERVICES,
  DECISION_DEADLINE_HOURS,
  addCents,
  asOfDay as financeAsOfDay,
  businessTextHasNumbers,
  expectedEffect,
  isBusinessSourceServiceCreatable,
  lintDecisionCard,
  normalizeCents,
  subtractCents,
  type BusinessAreaChannel,
  type BusinessBudgetEvidence,
  type BusinessBudgetExpected,
  type BusinessBudgetOverrunBody,
  type BusinessBudgetRequestBody,
  type BusinessBudgetRequestCreated,
  type BusinessCardOpenedResult,
  type BusinessConnectionRequestBody,
  type BusinessDecisionLinkKind,
  type BusinessDecisionLinkState,
  type BusinessFinanceErrorCode,
  type BusinessSourceService,
  type DecisionCategory,
} from "@paperclipai/shared";
import { assertAgentRunWriteAllowed } from "../../agent-run-cancellation.js";
import { isUniqueViolation } from "../../db-errors.js";
import { logger } from "../../middleware/logger.js";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { createRoutedDecisionCard, type DecisionCardActor } from "../departments/decision-cards.js";
import { effectiveDecisionOutcome, interactionOutcome } from "../departments/decision-outcome.js";
import type { PreparedDecisionRoute } from "../departments/decision-routing.js";
import { departmentService } from "../departments/departments.js";
import { devicesForEnvironmentIds } from "../execution-devices.js";
import { issueService } from "../issues.js";
import { financeError, type BusinessFinanceSettingsRow } from "./access.js";
import { assertBusinessAreaOpen, loadBusinessArea } from "./areas.js";
import { loadBusinessBudgetAreaMonth, type BusinessBudgetAreaMonthResult } from "./budgets.js";
import { loadBusinessCampaignNumbers } from "./campaign-numbers.js";
import { grantFinanceCardAudience, repairFinanceCardAudiences } from "./card-audience.js";
import {
  budgetRequestCardTexts,
  connectionRequestCardTexts,
  overrunCardTexts,
  type ConnectionCardFlow,
  type FinanceCardTexts,
} from "./card-texts.js";
import {
  BUSINESS_DECISIONS_SYSTEM_ACTOR,
  BUSINESS_FINANCE_CARD_ORIGIN_KIND,
  businessBudgetSubjectLockKey,
  decisionNoteOf,
  settleDecisionLink,
  settleStaleBudgetRequests,
  type BusinessDecisionLinkRow,
  type BusinessOverrunCardDetails,
} from "./decision-hook.js";
import { agentName, businessBudgetView, cardActorName, overrunToWholeDollars, previousAreaRequests, userName } from "./decision-numbers.js";
import { currentFinanceMonth } from "./settings.js";
import { financeTimeZone, type FinanceDbExecutor, type FinanceTx } from "./sources.js";

type BudgetRow = typeof businessBudgets.$inferSelect;

/** At most this many links are settled per read (§10.6). */
export const BUSINESS_DECISION_SETTLE_LIMIT = 50;
/** The route source finance records for its owner-decided cards (§10.1). */
export const BUSINESS_FINANCE_OWNERS_ROUTE_SOURCE = "business_finance_owners";
/** Overrun card states that block a second card for the same area and month (the partial unique index). */
const OVERRUN_BLOCKING_STATES: BusinessDecisionLinkState[] = ["open", "approved", "rejected", "changes_requested"];
const HOUR_MS = 3_600_000;

/**
 * The area of a budget card, locked inside the card's transaction after the subject's advisory lock (decision 2 of the
 * phase-1b integration, 2026-11-29): an archive of the same area waits for the card or the card sees the archive (409
 * `area_archived`), so an archived area never gets an open card.
 */
async function lockOpenCardArea(tx: FinanceTx, companyId: string, areaId: string) {
  const area = await loadBusinessArea(tx, companyId, areaId, { forUpdate: true });
  assertBusinessAreaOpen(area);
  return area;
}

/** The area's entry of a month from the Bütçe loader (decision 4); a live area is always listed. */
function areaMonthEntry(loaded: BusinessBudgetAreaMonthResult) {
  if (!loaded.entry) throw financeError("area_archived", "Bu alan arşivlendi");
  return loaded.entry;
}

/** Who opens a card: a person, or an agent inside a run (the card names that run as its source). */
export interface FinanceCardActor {
  actorType: "user" | "agent";
  userId: string | null;
  agentId: string | null;
  runId: string | null;
  identityContextId: string | null;
  agentApiKeyId: string | null;
}

function actorIdOf(actor: FinanceCardActor): string {
  return (actor.actorType === "agent" ? actor.agentId : actor.userId) ?? "unknown";
}

// ---------------------------------------------------------------------------
// §10.6 Settle on read
// ---------------------------------------------------------------------------

/** How long after a "no" a read leaves the card to the answer hook while the route has no outcome yet (review #14). */
export const BUSINESS_DECISION_ANSWER_GRACE_MS = 120_000;

interface SettleCandidate {
  kind: string;
  status: string;
  result: unknown;
  resolvedAt: Date | null;
  routeOutcome: string | null;
}

/**
 * Review #14 of phase 1b (2026-11-29): the answer route stores a "change it" as `rejected` first and records
 * `changes_requested` on the route a moment later, right before its hook settles the card. A read in between must not
 * settle it as a plain "no", so a `rejected` card whose route has no outcome yet is left to the hook while its answer
 * is younger than `BUSINESS_DECISION_ANSWER_GRACE_MS`; after that, a read settles it from the interaction alone (the
 * fallback for a hook that never ran).
 */
function awaitsAnswerHook(row: Pick<SettleCandidate, "status" | "routeOutcome" | "resolvedAt">, now: Date): boolean {
  if (row.status !== "rejected" || row.routeOutcome !== null || !row.resolvedAt) return false;
  return now.getTime() - row.resolvedAt.getTime() < BUSINESS_DECISION_ANSWER_GRACE_MS;
}

/** The ending settle-on-read applies to a card, or null while there is none (or the hook still decides it). */
function settleOutcomeOf(row: SettleCandidate, now: Date) {
  if (awaitsAnswerHook(row, now)) return null;
  return effectiveDecisionOutcome(row.routeOutcome, interactionOutcome({ kind: row.kind, status: row.status, result: row.result }));
}

/** The card's interaction and route outcome as they are now (read again under the link's lock, review #14). */
async function readSettleCandidate(tx: FinanceTx, companyId: string, interactionId: string): Promise<SettleCandidate | null> {
  const [row] = await tx
    .select({
      kind: issueThreadInteractions.kind,
      status: issueThreadInteractions.status,
      result: issueThreadInteractions.result,
      resolvedAt: issueThreadInteractions.resolvedAt,
      routeOutcome: decisionRoutes.outcome,
    })
    .from(issueThreadInteractions)
    .leftJoin(decisionRoutes, and(eq(decisionRoutes.subjectKind, "interaction"), eq(decisionRoutes.subjectId, issueThreadInteractions.id)))
    .where(and(eq(issueThreadInteractions.id, interactionId), eq(issueThreadInteractions.companyId, companyId)));
  return row ?? null;
}

/**
 * Settles the company's open links whose card ended (§10.6): accepted → approved, rejected → rejected or (with the
 * recorded "change it") changes_requested, superseded or withdrawn or closed → cancelled, expired → expired. A
 * requested budget whose card ended without an answer goes back to `draft`. A fresh "no" without a route outcome is
 * left to the answer hook (`awaitsAnswerHook`), and each ending is read again under the link's lock. Written as the
 * system actor `business-finance-decisions`; at most 50 links per call, oldest first. Each link settles in its own
 * transaction (a savepoint when `executor` is a transaction); a link that fails is logged and left for the next read,
 * so the read never fails because of it. Then stale requests (requested with no open link, decision A) go back to a
 * draft (`settleStaleBudgetRequests`), and (decision B of the phase-2 review) the deciders and owners of every open card
 * on a private host task get the read grants they lack (`repairFinanceCardAudiences`), so an open card that blocks the
 * next card for the same work is always visible to the people who decide it. Returns the number of links settled.
 */
export async function settleBusinessDecisionLinks(executor: FinanceDbExecutor, companyId: string, now: Date): Promise<number> {
  const settled = await settleEndedDecisionLinks(executor, companyId, now);
  await settleStaleBudgetRequests(executor, companyId, now);
  await repairFinanceCardAudiences(executor, companyId);
  return settled;
}

async function settleEndedDecisionLinks(executor: FinanceDbExecutor, companyId: string, now: Date): Promise<number> {
  let rows: Array<SettleCandidate & { link: BusinessDecisionLinkRow; resolvedByUserId: string | null }>;
  try {
    rows = await executor
      .select({
        link: businessDecisionLinks,
        kind: issueThreadInteractions.kind,
        status: issueThreadInteractions.status,
        result: issueThreadInteractions.result,
        resolvedAt: issueThreadInteractions.resolvedAt,
        resolvedByUserId: issueThreadInteractions.resolvedByUserId,
        routeOutcome: decisionRoutes.outcome,
      })
      .from(businessDecisionLinks)
      .innerJoin(
        issueThreadInteractions,
        and(eq(issueThreadInteractions.id, businessDecisionLinks.interactionId), eq(issueThreadInteractions.companyId, companyId)),
      )
      .leftJoin(
        decisionRoutes,
        and(eq(decisionRoutes.subjectKind, "interaction"), eq(decisionRoutes.subjectId, businessDecisionLinks.interactionId)),
      )
      .where(
        and(
          eq(businessDecisionLinks.companyId, companyId),
          eq(businessDecisionLinks.state, "open"),
          ne(issueThreadInteractions.status, "pending"),
        ),
      )
      .orderBy(asc(businessDecisionLinks.createdAt))
      .limit(BUSINESS_DECISION_SETTLE_LIMIT);
  } catch (err) {
    logger.warn({ err, companyId }, "failed to read finance decision links to settle");
    return 0;
  }
  let settled = 0;
  for (const row of rows) {
    const outcome = settleOutcomeOf(row, now);
    if (!outcome) continue;
    const interactionId = row.link.interactionId as string;
    try {
      const done = await settleDecisionLink(executor, row.link, outcome, BUSINESS_DECISIONS_SYSTEM_ACTOR, {
        now,
        deciderUserId: row.resolvedByUserId,
        note: decisionNoteOf(row.result),
        refreshOutcome: async (tx) => {
          const current = await readSettleCandidate(tx, companyId, interactionId);
          return current ? settleOutcomeOf(current, now) : null;
        },
      });
      if (done) settled += 1;
    } catch (err) {
      logger.warn({ err, companyId, linkId: row.link.id }, "failed to settle a finance decision link on read");
    }
  }
  return settled;
}

// ---------------------------------------------------------------------------
// §10.1 The card core
// ---------------------------------------------------------------------------

type LinkInsert = typeof businessDecisionLinks.$inferInsert;

export interface PreparedFinanceCard<T> {
  link: Omit<LinkInsert, "id" | "companyId" | "kind" | "state" | "openedByActorType" | "openedById" | "interactionId" | "issueId">;
  texts: FinanceCardTexts;
  /** The host task's product (the area's or the requested source's). */
  projectId: string | null;
  /**
   * Fork (finance, phase 2): who decides when it is not the company's owners: a stop card goes to the deciders of the
   * room that decides marketing, else the owners; an area's own room is not used (§10.4, `stop-cards.ts`). Left out,
   * the active owners decide (§10.1).
   */
  route?: { departmentId: string | null; deciderUserIds: string[]; source: string };
  /** The finance activity row (§12.1): ids only. */
  activity(linkId: string): { action: string; entityType: string; entityId: string; details: Record<string, unknown> };
  /** What the opener returns besides the link and the task (the requested budget row). */
  result: T;
}

/**
 * The §10.1 sequence in one transaction: advisory locks, `prepare` (duplicate checks and the budget change), the card
 * lint, the host task, the link, the routed card on the same transaction handle, the link's interaction id and the
 * activity rows. A link unique violation (a concurrent duplicate) answers the kind's 409.
 */
export async function openFinanceDecisionCard<T>(
  db: Db,
  spec: {
    companyId: string;
    kind: BusinessDecisionLinkKind;
    category: DecisionCategory;
    actor: FinanceCardActor;
    now: Date;
    lockKeys: string[];
    duplicate: { code: BusinessFinanceErrorCode; message: string };
    prepare: (tx: FinanceTx) => Promise<PreparedFinanceCard<T>>;
  },
): Promise<{ link: BusinessDecisionLinkRow; issue: { id: string; identifier: string | null }; result: T }> {
  const { companyId, actor, now } = spec;
  const publications: ActivityPublication[] = [];
  const created = await db.transaction(async (tx) => {
    for (const key of spec.lockKeys) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
    }
    // An agent writes only while its run may write (a stopped or handed-off run is refused, 403), checked in this
    // transaction as every agent write is; the card helper records the run only as the card's source.
    if (actor.actorType === "agent") {
      await assertAgentRunWriteAllowed(tx as unknown as Db, companyId, { agentId: actor.agentId, runId: actor.runId });
    }
    const prepared = await spec.prepare(tx);
    const { texts } = prepared;
    const payload = { version: 1 as const, prompt: texts.card.question, acceptLabel: texts.acceptLabel, rejectLabel: texts.rejectLabel };
    const problems = lintDecisionCard({ kind: "request_confirmation", payload, category: spec.category, card: texts.card });
    if (problems.length > 0) throw financeError("decision_card_invalid", "The finance card does not follow the decision card rules", { problems });
    const deciderUserIds = prepared.route?.deciderUserIds ?? (await departmentService(tx as unknown as Db).activeOwnerUserIds(companyId));
    const linkId = randomUUID();
    const issue = await issueService(db).create(
      companyId,
      {
        title: texts.taskTitle,
        description: texts.taskDescription,
        status: "todo",
        projectId: prepared.projectId,
        assigneeAgentId: null,
        assigneeUserId: null,
        createdByUserId: actor.actorType === "user" ? actor.userId : null,
        createdByAgentId: actor.actorType === "agent" ? actor.agentId : null,
        originKind: BUSINESS_FINANCE_CARD_ORIGIN_KIND,
        originId: linkId,
      },
      tx,
    );
    // Decision B of the phase-2 review: on a private product the host task is private, so the card's audience (its
    // deciders and the active owners, who may answer every routed card) gets read grants here (`card-audience.ts`).
    if (issue.visibility === "private") {
      const owners = prepared.route ? await departmentService(tx as unknown as Db).activeOwnerUserIds(companyId) : [];
      await grantFinanceCardAudience(tx, {
        companyId,
        issueId: issue.id,
        userIds: [...deciderUserIds, ...owners],
        actor: {
          actorType: actor.actorType,
          actorId: actorIdOf(actor),
          userId: actor.actorType === "user" ? actor.userId : null,
          agentId: actor.actorType === "agent" ? actor.agentId : null,
          runId: actor.actorType === "agent" ? actor.runId : null,
          agentApiKeyId: actor.actorType === "agent" ? actor.agentApiKeyId : null,
        },
        publications,
      });
    }
    let inserted: BusinessDecisionLinkRow | undefined;
    try {
      [inserted] = await tx
        .insert(businessDecisionLinks)
        .values({
          ...prepared.link,
          id: linkId,
          companyId,
          kind: spec.kind,
          state: "open",
          issueId: issue.id,
          openedByActorType: actor.actorType,
          openedById: actorIdOf(actor),
          createdAt: now,
          updatedAt: now,
        })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error)) throw financeError(spec.duplicate.code, spec.duplicate.message);
      throw error;
    }
    if (!inserted) throw new Error("Decision link insert returned no row");
    const route: PreparedDecisionRoute = {
      category: spec.category,
      departmentId: prepared.route?.departmentId ?? null,
      deciderUserIds,
      card: texts.card,
      urgency: "normal",
      deadlineAt: new Date(now.getTime() + DECISION_DEADLINE_HOURS.normal * HOUR_MS),
      source: prepared.route?.source ?? BUSINESS_FINANCE_OWNERS_ROUTE_SOURCE,
    };
    const cardActor: DecisionCardActor = {
      actorType: actor.actorType,
      actorId: actorIdOf(actor),
      userId: actor.actorType === "user" ? actor.userId : null,
      agentId: actor.actorType === "agent" ? actor.agentId : null,
      runId: actor.actorType === "agent" ? actor.runId : null,
      identityContextId: actor.identityContextId,
      agentApiKeyId: actor.agentApiKeyId,
    };
    const { interaction } = await createRoutedDecisionCard(tx as unknown as Db, {
      issue: { id: issue.id, companyId },
      actor: cardActor,
      kind: "request_confirmation",
      title: texts.title,
      payload,
      continuationPolicy: "wake_assignee",
      idempotencyKey: `business-finance:link:${linkId}`,
      route,
    });
    const [linked] = await tx
      .update(businessDecisionLinks)
      .set({ interactionId: interaction.id, updatedAt: now })
      .where(and(eq(businessDecisionLinks.companyId, companyId), eq(businessDecisionLinks.id, linkId)))
      .returning();
    const activityActor = {
      companyId,
      actorType: actor.actorType,
      actorId: actorIdOf(actor),
      agentId: actor.actorType === "agent" ? actor.agentId : null,
      runId: actor.actorType === "agent" ? actor.runId : null,
      agentApiKeyId: actor.actorType === "agent" ? actor.agentApiKeyId : null,
    };
    await logActivity(
      tx as unknown as Db,
      {
        ...activityActor,
        action: "issue.created",
        entityType: "issue",
        entityId: issue.id,
        details: {
          title: issue.title,
          identifier: issue.identifier,
          status: issue.status,
          assigneeAgentId: null,
          source: BUSINESS_FINANCE_CARD_ORIGIN_KIND,
          linkId,
          kind: spec.kind,
        },
      },
      publications,
    );
    await logActivity(tx as unknown as Db, { ...activityActor, ...prepared.activity(linkId) }, publications);
    return {
      link: linked ?? { ...inserted, interactionId: interaction.id },
      issue: { id: issue.id, identifier: issue.identifier ?? null },
      result: prepared.result,
    };
  });
  for (const publication of publications) publishActivity(publication);
  return created;
}

function openedResult(link: BusinessDecisionLinkRow, issue: { id: string; identifier: string | null }): BusinessCardOpenedResult {
  return { link: { id: link.id, interactionId: link.interactionId }, issue };
}

// ---------------------------------------------------------------------------
// §10.2 Budget request ("Bütçe ve para")
// ---------------------------------------------------------------------------

/** The ad campaigns of the area among `ids` (mapped to it, or with spend rows in it); 422 `campaign_not_in_area` otherwise. */
async function areaCampaigns(executor: FinanceDbExecutor, companyId: string, areaId: string, ids: string[]) {
  if (ids.length === 0) return [];
  const rows = await executor
    .select({ id: businessCampaigns.id, name: businessCampaigns.name, areaId: businessCampaigns.areaId, brandSearch: businessCampaigns.brandSearch })
    .from(businessCampaigns)
    .where(and(eq(businessCampaigns.companyId, companyId), inArray(businessCampaigns.id, ids)));
  const withSpend = new Set(
    (await executor
      .selectDistinct({ id: businessLedgerEntries.businessCampaignId })
      .from(businessLedgerEntries)
      .where(
        and(
          eq(businessLedgerEntries.companyId, companyId),
          eq(businessLedgerEntries.areaId, areaId),
          inArray(businessLedgerEntries.businessCampaignId, ids),
          isNull(businessLedgerEntries.voidedAt),
        ),
      ))
      .map((row) => row.id),
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  const outside = ids.filter((id) => {
    const row = byId.get(id);
    return !row || !(row.areaId === areaId || (row.areaId === null && withSpend.has(id)));
  });
  if (outside.length > 0) {
    throw financeError("campaign_not_in_area", "Seçilen kampanyalardan biri bu alana ait değil", { campaignIds: outside });
  }
  return ids.map((id) => byId.get(id)!);
}

/** Σ month spend of each campaign inside the area, through the month's covered days. */
async function campaignMonthSpend(
  executor: FinanceDbExecutor,
  input: { companyId: string; areaId: string; campaignIds: string[]; from: string; to: string | null },
): Promise<Map<string, string>> {
  if (input.campaignIds.length === 0 || input.to === null) return new Map();
  const rows = await executor
    .select({ id: businessLedgerEntries.businessCampaignId, total: sql<string>`sum(${businessLedgerEntries.usdCents})::text` })
    .from(businessLedgerEntries)
    .where(
      and(
        eq(businessLedgerEntries.companyId, input.companyId),
        eq(businessLedgerEntries.areaId, input.areaId),
        inArray(businessLedgerEntries.businessCampaignId, input.campaignIds),
        isNull(businessLedgerEntries.voidedAt),
        gte(businessLedgerEntries.day, input.from),
        lte(businessLedgerEntries.day, input.to),
      ),
    )
    .groupBy(businessLedgerEntries.businessCampaignId);
  return new Map(rows.filter((row) => row.id).map((row) => [row.id as string, normalizeCents(row.total)]));
}

/**
 * `POST /budget-requests` (§6.3.5, §10.2): an area budget for the current or a later month as a card for the owners.
 * The requested row is the draft named by `fromDraftId` (moved to `requested` in place, keeping who drafted it and,
 * when the body leaves `expected` out, the draft's expected targets) or a new row; its evidence and expected effect are
 * frozen now. A Paperclip campaign's own budget (`roadmapItemId`) opens through `openCampaignBudgetRequestCard`
 * (`campaign-budgets.ts`, phase-2 integration); the route sends such a request there.
 */
export async function openBudgetRequestCard(
  db: Db,
  input: { companyId: string; actor: FinanceCardActor; body: BusinessBudgetRequestBody; settings: BusinessFinanceSettingsRow | null; now: Date },
): Promise<BusinessBudgetRequestCreated> {
  const { companyId, body, settings, now } = input;
  // H2 with the one shared rule (decision 3): the route opens requests for people only (agents 403), so this guards a
  // future agent caller; a person's reason may carry numbers.
  if (input.actor.actorType === "agent" && businessTextHasNumbers(body.reason)) {
    throw financeError("reason_has_numbers", "An agent's reason may not contain numbers; the numbers come from Finance");
  }
  // Unreachable through the route: the schema asks for a month with an area, and campaign requests go elsewhere.
  if (!body.areaId || !body.month) throw financeError("area_required", "Bir alan ve ay seçin");
  const areaId = body.areaId;
  const month = body.month;
  // Read without a lock for the early refusals; the card's transaction locks the row and checks it again.
  const area = await loadBusinessArea(db, companyId, areaId);
  assertBusinessAreaOpen(area);
  const currentMonth = currentFinanceMonth(settings, now);
  if (month < currentMonth) throw financeError("budget_month_past", "Yalnız bu ay ya da sonraki aylar için bütçe istenir");
  const campaignIds = [...new Set(body.campaignIds ?? [])];
  const campaigns = await areaCampaigns(db, companyId, areaId, campaignIds);
  if (body.fromDraftId) {
    const [draft] = await db
      .select({ id: businessBudgets.id, status: businessBudgets.status, areaId: businessBudgets.areaId, month: businessBudgets.month })
      .from(businessBudgets)
      .where(and(eq(businessBudgets.companyId, companyId), eq(businessBudgets.id, body.fromDraftId)));
    if (!draft || draft.status !== "draft" || draft.areaId !== areaId || draft.month !== month) {
      throw financeError("not_found", "Taslak bulunamadı");
    }
  }
  const asOf = financeAsOfDay(now, financeTimeZone(settings));
  const userId = input.actor.userId as string;

  const opened = await openFinanceDecisionCard(db, {
    companyId,
    kind: "budget_request",
    category: "budget",
    actor: input.actor,
    now,
    lockKeys: [businessBudgetSubjectLockKey(areaId, month)],
    duplicate: { code: "budget_request_open", message: "Bu alan ve ay için açık bir bütçe isteği var" },
    prepare: async (tx) => {
      await lockOpenCardArea(tx, companyId, areaId);
      const [open] = await tx
        .select({ id: businessBudgets.id })
        .from(businessBudgets)
        .where(and(eq(businessBudgets.companyId, companyId), eq(businessBudgets.areaId, areaId), eq(businessBudgets.month, month), eq(businessBudgets.status, "requested")));
      if (open) throw financeError("budget_request_open", "Bu alan ve ay için açık bir bütçe isteği var", { budgetId: open.id });

      // Decision 4: this month's status and the requested month's plan from the Bütçe loader itself.
      const currentLoad = await loadBusinessBudgetAreaMonth(tx, { companyId, settings, month: currentMonth, now, areaId });
      const current = areaMonthEntry(currentLoad);
      const plan = month === currentMonth
        ? current.plan
        : areaMonthEntry(await loadBusinessBudgetAreaMonth(tx, { companyId, settings, month, now, areaId })).plan;
      const spend = await campaignMonthSpend(tx, { companyId, areaId, campaignIds, from: currentLoad.view.firstDay, to: currentLoad.view.throughDay });
      // Fork (finance, phase 2): each selected campaign judged with Getiri's rules (`campaign-numbers.ts`); its 60-day
      // ratio and the matured spend behind it weigh the expected effect (§4.10).
      const numbers = (await loadBusinessCampaignNumbers(tx, { companyId, settings, campaignIds, now, month: currentMonth })).campaigns;
      const evidence: BusinessBudgetEvidence = {
        campaignIds,
        campaigns: campaigns.map((campaign) => {
          const own = numbers.get(campaign.id);
          return {
            id: campaign.id,
            name: campaign.name,
            monthSpendCents: spend.get(campaign.id) ?? normalizeCents("0"),
            ratio60: own?.ratios.d60 ?? null,
            verdict: own?.verdict.verdict ?? "early",
            brandSearch: campaign.brandSearch,
            ratios: own?.ratios ?? { d7: null, d30: null, d60: null },
            paybackDay: own?.payback.day ?? null,
            paidSubscribers: own?.paidSubscribers ?? null,
            costPerSubscriberCents: own?.costPerSubscriberCents ?? null,
          };
        }),
        monthStatus: {
          planCents: current.calc.planCents ?? normalizeCents("0"),
          spentCents: current.calc.spentCents,
          forecastCents: current.calc.forecastCents,
          fillDay: current.calc.fillDay,
        },
      };
      const effect = expectedEffect({
        currentPlanCents: plan?.amountCents ?? null,
        requestedCents: body.amountCents,
        selectedCampaigns: evidence.campaigns.map((campaign) => ({
          id: campaign.id,
          ratio60: campaign.ratio60,
          maturedSpendCents: numbers.get(campaign.id)?.maturedSpend60Cents ?? "0",
          brandSearch: campaign.brandSearch,
        })),
      });
      // Review #6 (2026-11-29): a draft's expected targets (an agent's proposal included) reach the card unless the
      // request names its own; `expected: {}` drops them. Read under the subject's lock, which every draft write takes.
      let expected: BusinessBudgetExpected = { ...(body.expected ?? {}) };
      if (body.fromDraftId && body.expected === undefined) {
        const [draft] = await tx
          .select({ expected: businessBudgets.expected })
          .from(businessBudgets)
          .where(and(eq(businessBudgets.companyId, companyId), eq(businessBudgets.id, body.fromDraftId), eq(businessBudgets.status, "draft")));
        expected = { ...((draft?.expected ?? {}) as BusinessBudgetExpected) };
      }
      const values = {
        amountCents: body.amountCents,
        status: "requested" as const,
        reason: body.reason,
        expected,
        evidence: evidence as unknown as Record<string, unknown>,
        expectedEffect: effect,
        previousBudgetId: plan?.budgetId ?? null,
        requestedByUserId: userId,
        requestedAt: now,
        decisionNote: null,
        updatedAt: now,
      };
      let budget: BudgetRow | undefined;
      try {
        if (body.fromDraftId) {
          [budget] = await tx
            .update(businessBudgets)
            .set(values)
            .where(and(eq(businessBudgets.companyId, companyId), eq(businessBudgets.id, body.fromDraftId), eq(businessBudgets.status, "draft")))
            .returning();
          if (!budget) throw financeError("not_found", "Taslak bulunamadı");
        } else {
          [budget] = await tx
            .insert(businessBudgets)
            .values({ ...values, companyId, areaId, month, draftedByUserId: null, createdAt: now })
            .returning();
        }
      } catch (error) {
        if (isUniqueViolation(error)) throw financeError("budget_request_open", "Bu alan ve ay için açık bir bütçe isteği var");
        throw error;
      }
      if (!budget) throw new Error("Budget request write returned no row");
      const previousRequests = await previousAreaRequests(tx, { companyId, areaId, excludeBudgetId: budget.id, asOf });
      const texts = budgetRequestCardTexts({
        areaName: area.name,
        channel: area.channel as BusinessAreaChannel,
        month,
        currentPlanCents: plan?.amountCents ?? null,
        carriedOverFrom: plan?.carriedOverFrom ?? null,
        requestedCents: body.amountCents,
        reason: body.reason,
        campaigns: evidence.campaigns,
        monthStatus: { month: currentMonth, planCents: current.calc.planCents, spentCents: current.calc.spentCents, forecastCents: current.calc.forecastCents, fillDay: current.calc.fillDay },
        expectedEffect: effect ? { increaseCents: effect.increaseCents, revenue60Cents: effect.revenue60Cents } : null,
        expected,
        previousRequests,
        requesterName: await userName(tx, userId),
        draftedByAgentName: await agentName(tx, companyId, budget.draftedByAgentId),
      });
      const budgetId = budget.id;
      return {
        link: {
          budgetId,
          areaId,
          month,
          details: { currentPlanCents: plan?.amountCents ?? null, currentPlanBudgetId: plan?.budgetId ?? null, carriedOverFrom: plan?.carriedOverFrom ?? null },
        },
        texts,
        projectId: area.projectId,
        result: budget,
        activity: (linkId: string) => ({
          action: "business_finance.budget_requested",
          entityType: "business_budget",
          entityId: budgetId,
          details: { budgetId, linkId, areaId, roadmapItemId: null, month, campaignCount: campaignIds.length },
        }),
      };
    },
  });
  return { budget: businessBudgetView(opened.result), ...openedResult(opened.link, opened.issue) };
}

// ---------------------------------------------------------------------------
// §10.3 Overrun ("Bütçe ve para")
// ---------------------------------------------------------------------------

/**
 * `POST /budget-overruns` (§6.3.5, §10.3): an area of the current month whose forecast passes its plan, while overrun
 * cards are on; one card per area and month (an expired or cancelled one may be opened again). The plan, spend,
 * forecast, the overrun rounded up to whole dollars, the new amount, the fill day and the pace are frozen in the link.
 */
export async function openBudgetOverrunCard(
  db: Db,
  input: { companyId: string; actor: FinanceCardActor; body: BusinessBudgetOverrunBody; settings: BusinessFinanceSettingsRow | null; now: Date },
): Promise<BusinessCardOpenedResult> {
  const { companyId, body, settings, now } = input;
  if (!(settings?.overrunCardsEnabled ?? BUSINESS_FINANCE_SETTINGS_DEFAULTS.overrunCardsEnabled)) {
    throw financeError("overrun_cards_off", "Overrun cards are switched off in the finance settings");
  }
  // Read without a lock for the early refusals; the card's transaction locks the row and checks it again.
  const area = await loadBusinessArea(db, companyId, body.areaId);
  assertBusinessAreaOpen(area);
  if (body.month !== currentFinanceMonth(settings, now)) {
    throw financeError("no_overrun", "Overrun cards are opened only for the current month");
  }
  const opened = await openFinanceDecisionCard(db, {
    companyId,
    kind: "budget_overrun",
    category: "budget",
    actor: input.actor,
    now,
    lockKeys: [businessBudgetSubjectLockKey(area.id, body.month)],
    duplicate: { code: "overrun_card_exists", message: "This area already has an overrun card for this month" },
    prepare: async (tx) => {
      await lockOpenCardArea(tx, companyId, area.id);
      const [existing] = await tx
        .select({ id: businessDecisionLinks.id, state: businessDecisionLinks.state })
        .from(businessDecisionLinks)
        .where(
          and(
            eq(businessDecisionLinks.companyId, companyId),
            eq(businessDecisionLinks.kind, "budget_overrun"),
            eq(businessDecisionLinks.areaId, area.id),
            eq(businessDecisionLinks.month, body.month),
            inArray(businessDecisionLinks.state, OVERRUN_BLOCKING_STATES),
          ),
        );
      if (existing) throw financeError("overrun_card_exists", "This area already has an overrun card for this month", { linkId: existing.id, state: existing.state });
      // Decision 4: the numbers Bütçe shows for the area, frozen from the same loader.
      const numbers = await loadBusinessBudgetAreaMonth(tx, { companyId, settings, month: body.month, now, areaId: area.id });
      const asOf = numbers.asOfDay;
      const { calc, plan } = areaMonthEntry(numbers);
      if (calc.paceStatus !== "will_exceed" || !plan || calc.overByCents === null) {
        throw financeError("no_overrun", "The month-end forecast of this area does not pass its plan", { paceStatus: calc.paceStatus });
      }
      const overByCents = overrunToWholeDollars(calc.overByCents);
      const details: BusinessOverrunCardDetails = {
        planBudgetId: plan.budgetId,
        planMonth: plan.carriedOverFrom ?? body.month,
        carriedOverFrom: plan.carriedOverFrom,
        planCents: plan.amountCents,
        spentCents: calc.spentCents,
        spentPercent: calc.spentPercent,
        forecastCents: calc.forecastCents,
        overByCents,
        newAmountCents: addCents(plan.amountCents, overByCents),
        fillDay: calc.fillDay,
        filled: calc.filled,
        paceCentsPerDay: calc.paceCentsPerDay,
        dataThroughDay: calc.dataThroughDay,
        missingDays: calc.missingDays,
        asOfDay: asOf,
      };
      const texts = overrunCardTexts({
        areaName: area.name,
        channel: area.channel as BusinessAreaChannel,
        month: body.month,
        planCents: details.planCents,
        carriedOverFrom: details.carriedOverFrom,
        spentCents: details.spentCents,
        spentPercent: details.spentPercent,
        forecastCents: details.forecastCents,
        overByCents: details.overByCents,
        newAmountCents: details.newAmountCents,
        fillDay: details.fillDay,
        filled: details.filled,
        paceCentsPerDay: details.paceCentsPerDay,
        dataThroughDay: details.dataThroughDay,
        missingDays: details.missingDays,
        openerName: await cardActorName(tx, companyId, input.actor.actorType, actorIdOf(input.actor)),
        openerKind: input.actor.actorType,
      });
      return {
        link: { areaId: area.id, month: body.month, details: details as unknown as Record<string, unknown> },
        texts,
        projectId: area.projectId,
        result: null,
        activity: (linkId: string) => ({
          action: "business_finance.overrun_card_opened",
          entityType: "business_decision_link",
          entityId: linkId,
          details: { linkId, areaId: area.id, month: body.month },
        }),
      };
    },
  });
  return openedResult(opened.link, opened.issue);
}

// ---------------------------------------------------------------------------
// §7.6 / §10.5 Connection request ("Erişim ve güvenlik")
// ---------------------------------------------------------------------------

/** The flow a service's connection takes: key entry for a server pull, device setup for a device push. */
export function connectionFlowOf(service: BusinessSourceService): ConnectionCardFlow {
  return BUSINESS_SOURCE_SERVICES[service].mode === "device_push" ? "device_setup" : "key_entry";
}

/** The name of the device the agent is pinned to (its default environment's device), or null. */
async function pinnedDeviceName(db: Db, companyId: string, agentId: string): Promise<string | null> {
  const [agent] = await db
    .select({ environmentId: agents.defaultEnvironmentId })
    .from(agents)
    .where(and(eq(agents.companyId, companyId), eq(agents.id, agentId)));
  if (!agent?.environmentId) return null;
  const devices = await devicesForEnvironmentIds(db, [agent.environmentId], { create: false });
  return devices.get(agent.environmentId)?.name ?? null;
}

/**
 * `POST /connection-requests` (§6.3.6, §7.6, §10.5): an agent asks the owners for a connection, never for a key. The
 * caller is an authorized agent, or the bound device agent of the existing source for that service and product (403
 * `business_finance_forbidden` otherwise); the route already required a run. One open request per service and
 * product (409 `connection_request_open`); a connected source answers 409 `source_already_connected`.
 */
export async function openConnectionRequestCard(
  db: Db,
  input: { companyId: string; actor: FinanceCardActor; authorizedAgent: boolean; body: BusinessConnectionRequestBody; now: Date },
): Promise<BusinessCardOpenedResult> {
  const { companyId, body, now } = input;
  const agentId = input.actor.agentId as string;
  if (!isBusinessSourceServiceCreatable(body.service)) {
    throw financeError("service_not_available", "This service cannot be connected in this phase");
  }
  const reason = body.reason && body.reason.length > 0 ? body.reason : null;
  // H2 with the one shared rule (decision 3): any Unicode number character, "½" and "Ⅻ" included.
  if (businessTextHasNumbers(reason)) {
    throw financeError("reason_has_numbers", "An agent's reason may not contain digits; the server adds every number");
  }
  const [project] = await db
    .select({ id: projects.id, companyId: projects.companyId, name: projects.name })
    .from(projects)
    .where(eq(projects.id, body.projectId));
  if (!project) throw financeError("not_found", "Project not found");
  if (project.companyId !== companyId) throw financeError("link_not_in_company", "The project belongs to another company");
  const findSource = async (executor: FinanceDbExecutor) =>
    executor
      .select({
        id: businessDataSources.id,
        connectionStatus: businessDataSources.connectionStatus,
        deviceAgentId: businessDataSources.deviceAgentId,
        deviceId: businessDataSources.deviceId,
      })
      .from(businessDataSources)
      .where(
        and(
          eq(businessDataSources.companyId, companyId),
          eq(businessDataSources.service, body.service),
          // Fork (finance) DigitalOcean (doc §8.11): a company-wide service has one source whatever its product.
          ...(BUSINESS_SOURCE_SERVICES[body.service].perProduct ? [eq(businessDataSources.projectId, project.id)] : []),
          isNull(businessDataSources.archivedAt),
        ),
      )
      .then((rows) => rows[0] ?? null);
  const source = await findSource(db);
  if (!input.authorizedAgent && (!source || source.deviceAgentId !== agentId)) {
    throw financeError("business_finance_forbidden", "Only authorized agents and the source's own device agent may ask for a connection");
  }
  if (source?.connectionStatus === "connected") {
    throw financeError("source_already_connected", "This product's source is already connected", { sourceId: source.id });
  }
  const flow = connectionFlowOf(body.service);
  const opened = await openFinanceDecisionCard(db, {
    companyId,
    kind: "connection_request",
    category: "access_security",
    actor: input.actor,
    now,
    lockKeys: [`paperclip:business-finance:connection_request:${companyId}:${body.service}:${project.id}`],
    duplicate: { code: "connection_request_open", message: "A connection request for this service and product is already open" },
    prepare: async (tx) => {
      const [open] = await tx
        .select({ id: businessDecisionLinks.id })
        .from(businessDecisionLinks)
        .where(
          and(
            eq(businessDecisionLinks.companyId, companyId),
            eq(businessDecisionLinks.kind, "connection_request"),
            eq(businessDecisionLinks.requestedService, body.service),
            eq(businessDecisionLinks.requestedProjectId, project.id),
            eq(businessDecisionLinks.state, "open"),
          ),
        );
      if (open) throw financeError("connection_request_open", "A connection request for this service and product is already open", { linkId: open.id });
      const current = await findSource(tx);
      if (current?.connectionStatus === "connected") {
        throw financeError("source_already_connected", "This product's source is already connected", { sourceId: current.id });
      }
      // The device: the one the source is already bound to, else the requesting agent's pinned device (§7.6).
      let deviceName: string | null = null;
      if (flow === "device_setup") {
        if (current?.deviceId) {
          const [host] = await tx.select({ name: aiAccountHosts.name }).from(aiAccountHosts).where(eq(aiAccountHosts.id, current.deviceId));
          deviceName = host?.name ?? null;
        }
        deviceName = deviceName ?? (await pinnedDeviceName(tx as unknown as Db, companyId, agentId));
      }
      const texts = connectionRequestCardTexts({
        service: body.service,
        productName: project.name,
        flow,
        deviceName,
        reason,
        requesterName: await agentName(tx, companyId, agentId),
        existingSourceState: current?.connectionStatus ?? null,
      });
      return {
        link: {
          sourceId: current?.id ?? null,
          requestedService: body.service,
          requestedProjectId: project.id,
          details: { flow, deviceName },
        },
        texts,
        projectId: project.id,
        result: null,
        activity: (linkId: string) => ({
          action: "business_finance.connection_requested",
          entityType: "business_decision_link",
          entityId: linkId,
          details: { linkId, service: body.service, projectId: project.id },
        }),
      };
    },
  });
  return openedResult(opened.link, opened.issue);
}

/** The total of a budget request's increase (requested − current plan; the whole amount without a plan). */
export function budgetRequestIncrease(requestedCents: string, currentPlanCents: string | null): string {
  return subtractCents(requestedCents, currentPlanCents ?? "0");
}
