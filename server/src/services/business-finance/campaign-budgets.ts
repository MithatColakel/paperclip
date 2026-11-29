/**
 * Fork (finance, phase-2 integration, 2026-11-29): a Paperclip campaign's own budget (doc/business-finance.md §2.3.3,
 * §4.9, §6.3.5, §6.4, §10.2, §10.6). One budget for the whole campaign (`business_budgets.roadmap_item_id`, no month);
 * it pays for the preparation: manual entries and agent cost count against it (§4.9), while the linked ad campaigns'
 * spend stays in their area's budget.
 *
 * - `setBusinessCampaignBudget`: the owner's direct approval, `PUT /budgets/campaigns/:roadmapItemId` (§6.4, as
 *   `PUT /budgets/areas/:areaId/months/:month` for an area).
 * - `openCampaignBudgetRequestCard`: `POST /budget-requests` with `roadmapItemId`: a "Bütçe ve para" card for the
 *   company's active owners (§10.2; never room routing), opened through the finance card core
 *   (`openFinanceDecisionCard`), with the campaign's money frozen in the budget's evidence (`evidence.campaign`).
 * The answer hook and settle-on-read (`decision-hook.ts`) settle such a request as they settle an area's, under the
 * campaign budget lock; the stale-request reset covers it too, and a request that goes back to a draft supersedes the
 * campaign's other drafts (one draft per campaign).
 *
 * The campaign's target (`target_ratio`, informational, §2.3.3) lives on every live budget row: a new approved or
 * requested row takes the campaign's current target, and a target sent with the owner's approval is written on the
 * campaign's drafts as well, as the money settings write it.
 *
 * Lock order of every write of a campaign's budget rows: the campaign budget lock (`lockBusinessCampaignBudget`), then
 * the campaign item (read: a live `kind = 'campaign'` item), then the budget rows `FOR UPDATE`. The money settings take
 * their own lock first and this one second, and nothing here takes theirs, so the two never deadlock. Activity rows carry
 * ids only (H11). Marketing budgets never stop anything (H4). Every query filters by `company_id` (H5).
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { businessBudgets, projects, roadmapItems } from "@paperclipai/db";
import {
  addCents,
  businessTextHasNumbers,
  compareCents,
  compareDecimal,
  normalizeCents,
  type BusinessBudgetEvidence,
  type BusinessBudgetExpected,
  type BusinessBudgetRequestBody,
  type BusinessBudgetRequestCreated,
  type BusinessCampaignBudgetEvidence,
  type BusinessCampaignBudgetSetBody,
} from "@paperclipai/shared";
import { isUniqueViolation } from "../../db-errors.js";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { financeError, type BusinessFinanceSettingsRow } from "./access.js";
import type { BusinessBudgetRow } from "./budgets.js";
import { BUSINESS_CAMPAIGN_LIVE_BUDGET_STATUSES, computeBusinessCampaignMoney, type BusinessCampaignItemRow } from "./campaign-money.js";
import { campaignBudgetRequestCardTexts } from "./card-texts.js";
import { openFinanceDecisionCard, type FinanceCardActor } from "./decision-cards.js";
import { businessCampaignBudgetLockKey, lockBusinessCampaignBudget } from "./decision-hook.js";
import { agentName, businessBudgetView, userName } from "./decision-numbers.js";
import type { FinanceDbExecutor, FinanceTx } from "./sources.js";

/**
 * The campaign of a budget write: a roadmap item of this company with `kind = 'campaign'` that is not archived; 404
 * otherwise (another company's item, a release, an archived campaign: budget drafts refuse those the same way).
 */
export async function loadLiveBusinessCampaign(executor: FinanceDbExecutor, companyId: string, roadmapItemId: string): Promise<BusinessCampaignItemRow> {
  const [row] = await executor
    .select()
    .from(roadmapItems)
    .where(and(eq(roadmapItems.companyId, companyId), eq(roadmapItems.id, roadmapItemId)));
  if (!row || row.kind !== "campaign" || row.archivedAt) throw financeError("not_found", "Kampanya bulunamadı");
  return row;
}

/** The campaign's live budget rows (approved, requested, draft), newest first, locked for the write. */
async function lockedCampaignBudgets(tx: FinanceTx, companyId: string, roadmapItemId: string): Promise<BusinessBudgetRow[]> {
  return tx
    .select()
    .from(businessBudgets)
    .where(
      and(
        eq(businessBudgets.companyId, companyId),
        eq(businessBudgets.roadmapItemId, roadmapItemId),
        inArray(businessBudgets.status, BUSINESS_CAMPAIGN_LIVE_BUDGET_STATUSES),
      ),
    )
    .orderBy(desc(businessBudgets.updatedAt), desc(businessBudgets.id))
    .for("update");
}

/** The campaign's target: the approved row's, else the requested row's, else a draft's (the money settings write all). */
function currentCampaignTarget(rows: readonly BusinessBudgetRow[]): string | null {
  const rank = (status: string) => (status === "approved" ? 0 : status === "requested" ? 1 : 2);
  return [...rows].sort((a, b) => rank(a.status) - rank(b.status)).find((row) => row.targetRatio !== null)?.targetRatio ?? null;
}

function sameRatio(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return compareDecimal(a, b) === 0;
}

function cleanNote(text: string | undefined | null): string | null {
  const trimmed = typeof text === "string" ? text.trim() : "";
  return trimmed.length > 0 ? trimmed : null;
}

// ---------------------------------------------------------------------------
// PUT /budgets/campaigns/:roadmapItemId (§6.4)
// ---------------------------------------------------------------------------

/**
 * The owner approves a campaign's own budget directly (no card; owners also while the module is off). The approved
 * budget of the campaign becomes `superseded` and the new one names it in `previous_budget_id`. `targetRatio` sets (null
 * clears) the campaign's target, on the new row and on the campaign's drafts; left out, the new row keeps the current
 * target. 404 for a campaign that is not a live campaign of this company, 409 `budget_request_open` while a request card
 * asks (answer the card instead). The same amount, target and note (or no note) change nothing and write no activity;
 * the note is stored as the budget's reason; drafts stay. Activity: `business_finance.budget_set`
 * `{ budgetId, roadmapItemId, previousBudgetId }`.
 */
export async function setBusinessCampaignBudget(
  db: Db,
  input: { companyId: string; roadmapItemId: string; userId: string; body: BusinessCampaignBudgetSetBody; now: Date },
): Promise<{ budget: BusinessBudgetRow; changed: boolean }> {
  const { companyId, roadmapItemId, userId, body, now } = input;
  const amountCents = normalizeCents(body.amountCents);
  const note = cleanNote(body.note);
  const publications: ActivityPublication[] = [];
  const result = await db.transaction(async (tx) => {
    await lockBusinessCampaignBudget(tx, roadmapItemId);
    const item = await loadLiveBusinessCampaign(tx, companyId, roadmapItemId);
    const rows = await lockedCampaignBudgets(tx, companyId, item.id);
    const requested = rows.find((row) => row.status === "requested");
    if (requested) {
      throw financeError("budget_request_open", "Bu kampanya için açık bir bütçe isteği var; önce kartı yanıtlayın", { budgetId: requested.id });
    }
    const approved = rows.find((row) => row.status === "approved") ?? null;
    const target = body.targetRatio !== undefined ? body.targetRatio : currentCampaignTarget(rows);
    if (
      approved
      && compareCents(approved.amountCents, amountCents) === 0
      && (note === null || note === approved.reason)
      && sameRatio(approved.targetRatio, target)
    ) {
      return { budget: approved, changed: false };
    }
    if (approved) {
      // The partial unique index of a campaign's approved budget is checked per statement: supersede the old one first.
      await tx
        .update(businessBudgets)
        .set({ status: "superseded", updatedAt: now })
        .where(and(eq(businessBudgets.companyId, companyId), eq(businessBudgets.id, approved.id), eq(businessBudgets.status, "approved")));
    }
    const [created] = await tx
      .insert(businessBudgets)
      .values({
        companyId,
        roadmapItemId: item.id,
        amountCents,
        status: "approved",
        reason: note,
        targetRatio: target,
        previousBudgetId: approved?.id ?? null,
        decidedByUserId: userId,
        decidedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!created) throw new Error("Campaign budget insert returned no row");
    // The target is the campaign's: written on its drafts too (`updated_at` untouched, as the money settings write it).
    if (body.targetRatio !== undefined) {
      const stale = rows.filter((row) => row.status === "draft" && !sameRatio(row.targetRatio, target)).map((row) => row.id);
      if (stale.length > 0) {
        await tx
          .update(businessBudgets)
          .set({ targetRatio: target })
          .where(and(eq(businessBudgets.companyId, companyId), inArray(businessBudgets.id, stale)));
      }
    }
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "business_finance.budget_set",
        entityType: "business_budget",
        entityId: created.id,
        details: { budgetId: created.id, roadmapItemId: item.id, previousBudgetId: approved?.id ?? null },
      },
      publications,
    );
    return { budget: created, changed: true };
  });
  for (const publication of publications) publishActivity(publication);
  return result;
}

// ---------------------------------------------------------------------------
// POST /budget-requests with roadmapItemId (§6.3.5, §10.2)
// ---------------------------------------------------------------------------

/** 404 unless `draftId` is a draft of this campaign (the request turns that row into the request). */
async function assertCampaignDraft(executor: FinanceDbExecutor, companyId: string, roadmapItemId: string, draftId: string): Promise<void> {
  const [draft] = await executor
    .select({ status: businessBudgets.status, roadmapItemId: businessBudgets.roadmapItemId })
    .from(businessBudgets)
    .where(and(eq(businessBudgets.companyId, companyId), eq(businessBudgets.id, draftId)));
  if (!draft || draft.status !== "draft" || draft.roadmapItemId !== roadmapItemId) throw financeError("not_found", "Taslak bulunamadı");
}

/**
 * A Paperclip campaign's own budget as a card for the company's active owners (category `budget`). The requested row is
 * the campaign's draft named by `fromDraftId` (moved to `requested` in place, keeping who drafted it and, when the body
 * leaves `expected` out, the draft's expected targets) or a new row. Refusals: 404 (not a live campaign of this company;
 * a `fromDraftId` that is not a draft of it), 409 `budget_request_open` (the campaign already has an open request). The
 * route allows owners and marketing deciders only, and the shared schema refuses ad campaigns (`campaignIds`) and a month
 * for a campaign. Its numbers are the campaign's "Para" tab (`computeBusinessCampaignMoney`), frozen in
 * `evidence.campaign`; `monthStatus` carries the campaign budget's plan and what counts against it. No expected effect
 * (§4.10 multiplies extra ad spend by a 60-day ratio; this budget is no ad spend).
 */
export async function openCampaignBudgetRequestCard(
  db: Db,
  input: { companyId: string; actor: FinanceCardActor; body: BusinessBudgetRequestBody; settings: BusinessFinanceSettingsRow | null; now: Date },
): Promise<BusinessBudgetRequestCreated> {
  const { companyId, body, settings, now } = input;
  const roadmapItemId = body.roadmapItemId;
  // Unreachable through the route, which sends campaign requests only; kept so the type narrows.
  if (!roadmapItemId) throw financeError("not_found", "Kampanya bulunamadı");
  // H2 with the one shared rule (decision 3): people only today (agents 403), so this guards a future agent caller.
  if (input.actor.actorType === "agent" && businessTextHasNumbers(body.reason)) {
    throw financeError("reason_has_numbers", "An agent's reason may not contain numbers; the numbers come from Finance");
  }
  // Read without a lock for the early refusals; the card's transaction reads both again under the campaign budget lock.
  await loadLiveBusinessCampaign(db, companyId, roadmapItemId);
  if (body.fromDraftId) await assertCampaignDraft(db, companyId, roadmapItemId, body.fromDraftId);
  const userId = input.actor.userId as string;

  const opened = await openFinanceDecisionCard(db, {
    companyId,
    kind: "budget_request",
    category: "budget",
    actor: input.actor,
    now,
    lockKeys: [businessCampaignBudgetLockKey(roadmapItemId)],
    duplicate: { code: "budget_request_open", message: "Bu kampanya için açık bir bütçe isteği var" },
    prepare: async (tx) => {
      const item = await loadLiveBusinessCampaign(tx, companyId, roadmapItemId);
      const rows = await lockedCampaignBudgets(tx, companyId, item.id);
      const open = rows.find((row) => row.status === "requested");
      if (open) throw financeError("budget_request_open", "Bu kampanya için açık bir bütçe isteği var", { budgetId: open.id });
      const money = await computeBusinessCampaignMoney(tx, { companyId, settings, item, now });
      const current = money.approvedBudget;
      const currentPlanCents = current ? normalizeCents(current.amountCents) : null;
      const target = currentCampaignTarget(rows);
      const campaign: BusinessCampaignBudgetEvidence = {
        roadmapItemId: item.id,
        startDay: money.startDay,
        endDay: money.endDay,
        asOfDay: money.asOfDay,
        manualCents: money.manualCents,
        agentCents: money.agentCents,
        adCents: money.adCents,
        totalCostCents: money.calc.totalCostCents,
        budgetUsePercent: money.calc.budgetUsePercent,
        revenueCents: money.calc.revenueCents,
        ratio: money.calc.ratio,
        paybackDay: money.calc.paybackDay,
        verdict: money.calc.verdict.verdict,
        targetRatio: target,
      };
      const budgetCost = addCents(money.manualCents, money.agentCents);
      const evidence: BusinessBudgetEvidence = {
        campaignIds: [],
        campaigns: [],
        monthStatus: { planCents: currentPlanCents ?? normalizeCents("0"), spentCents: budgetCost, forecastCents: budgetCost, fillDay: null },
        campaign,
      };
      // As for an area (review #6): a draft's expected targets reach the card unless the request names its own.
      let expected: BusinessBudgetExpected = { ...(body.expected ?? {}) };
      if (body.fromDraftId && body.expected === undefined) {
        const draft = rows.find((row) => row.id === body.fromDraftId && row.status === "draft");
        expected = { ...((draft?.expected ?? {}) as BusinessBudgetExpected) };
      }
      const values = {
        amountCents: body.amountCents,
        status: "requested" as const,
        reason: body.reason,
        expected,
        evidence: evidence as unknown as Record<string, unknown>,
        expectedEffect: null,
        targetRatio: target,
        previousBudgetId: current?.id ?? null,
        requestedByUserId: userId,
        requestedAt: now,
        decisionNote: null,
        updatedAt: now,
      };
      let budget: BusinessBudgetRow | undefined;
      try {
        if (body.fromDraftId) {
          [budget] = await tx
            .update(businessBudgets)
            .set(values)
            .where(
              and(
                eq(businessBudgets.companyId, companyId),
                eq(businessBudgets.id, body.fromDraftId),
                eq(businessBudgets.roadmapItemId, item.id),
                eq(businessBudgets.status, "draft"),
              ),
            )
            .returning();
          if (!budget) throw financeError("not_found", "Taslak bulunamadı");
        } else {
          [budget] = await tx
            .insert(businessBudgets)
            .values({ ...values, companyId, roadmapItemId: item.id, draftedByUserId: null, createdAt: now })
            .returning();
        }
      } catch (error) {
        if (isUniqueViolation(error)) throw financeError("budget_request_open", "Bu kampanya için açık bir bütçe isteği var");
        throw error;
      }
      if (!budget) throw new Error("Campaign budget request write returned no row");
      const [project] = item.projectId
        ? await tx.select({ name: projects.name }).from(projects).where(and(eq(projects.companyId, companyId), eq(projects.id, item.projectId)))
        : [];
      const texts = campaignBudgetRequestCardTexts({
        campaignTitle: item.title,
        productName: project?.name ?? null,
        currentPlanCents,
        requestedCents: body.amountCents,
        reason: body.reason,
        startDay: campaign.startDay,
        endDay: campaign.endDay,
        asOfDay: campaign.asOfDay,
        manualCents: campaign.manualCents,
        agentCents: campaign.agentCents,
        adCents: campaign.adCents,
        budgetUsePercent: campaign.budgetUsePercent,
        revenueCents: campaign.revenueCents,
        ratio: campaign.ratio,
        paybackDay: campaign.paybackDay,
        verdict: campaign.verdict,
        targetRatio: target,
        expected,
        requesterName: await userName(tx, userId),
        draftedByAgentName: await agentName(tx, companyId, budget.draftedByAgentId),
      });
      const budgetId = budget.id;
      return {
        link: { budgetId, roadmapItemId: item.id, details: { currentPlanCents, currentPlanBudgetId: current?.id ?? null } },
        texts,
        projectId: item.projectId,
        result: budget,
        activity: (linkId: string) => ({
          action: "business_finance.budget_requested",
          entityType: "business_budget",
          entityId: budgetId,
          details: { budgetId, linkId, areaId: null, roadmapItemId: item.id, month: null, campaignCount: 0 },
        }),
      };
    },
  });
  return {
    budget: businessBudgetView(opened.result),
    link: { id: opened.link.id, interactionId: opened.link.interactionId },
    issue: opened.issue,
  };
}
