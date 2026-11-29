/**
 * Fork (finance): budget writes (doc/business-finance.md §6.3.5, §2.3.3, §13.3 items 4, 5 and 23). Split out of
 * `budgets.ts`, which reads (both stay under the 1,000-line cap of rules/pull-request-review.mdc).
 *
 * - `setBusinessAreaBudget`: the owner's direct approval (`PUT /budgets/areas/:areaId/months/:month`).
 * - `saveBusinessBudgetDraft`: `PUT /budget-drafts` (owner, marketing decider, authorized agent; an agent's reason
 *   holds no number, H2).
 * - `copyBusinessBudgetMonth`: `POST /budgets/copy-month` (drafts only; nothing goes to a card).
 *
 * Marketing budgets never stop anything (H4): nothing here pauses an agent, a run or an ad campaign, and upstream
 * `budget_policies` are neither read nor written. Activity rows carry ids and months only, never an amount or a name
 * (H11). Every query filters by `company_id` (H5).
 *
 * Lock order, the one the card paths take (`decision-cards.ts`, `decision-hook.ts`): the area-and-month advisory lock
 * (`lockBusinessBudgetSubject`) first, then the area row (`loadBusinessArea(tx, …, { forUpdate: true })`, refused with
 * `assertBusinessAreaOpen` once archived: decision 2 of the phase-1b integration, 2026-11-29), then the budget rows. So
 * a direct approval, a draft, a copy, a card, a card answer, settle-on-read and an archive of the same area serialize;
 * the copy takes its locks in area id order. The partial unique indexes of `business_budgets` stay the last guard.
 */
import { and, asc, eq, inArray, lte, ne } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { businessAreas, businessBudgets, roadmapItems } from "@paperclipai/db";
import {
  businessTextHasNumbers,
  compareCents,
  compareDecimal,
  effectiveBudget,
  normalizeCents,
  type BusinessBudgetCopyMonthBody,
  type BusinessBudgetDraftBody,
  type BusinessBudgetExpected,
  type BusinessBudgetSetBody,
  type BusinessMonth,
} from "@paperclipai/shared";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { financeError, type BusinessFinanceSettingsRow } from "./access.js";
import { assertBusinessAreaOpen, loadBusinessArea } from "./areas.js";
import { businessBudgetCurrentMonth, type BusinessBudgetActor, type BusinessBudgetRow } from "./budgets.js";
import { lockBusinessBudgetSubject, lockBusinessCampaignBudget } from "./decision-hook.js";
import type { FinanceTx } from "./sources.js";

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

function activityActor(actor: BusinessBudgetActor) {
  return actor.kind === "user"
    ? { actorType: "user" as const, actorId: actor.userId }
    : { actorType: "agent" as const, actorId: actor.agentId, agentId: actor.agentId, runId: actor.runId };
}


function cleanReason(text: string | undefined | null): string | null {
  const trimmed = typeof text === "string" ? text.trim() : "";
  return trimmed.length > 0 ? trimmed : null;
}

function cleanExpected(expected: BusinessBudgetDraftBody["expected"]): BusinessBudgetExpected {
  const result: BusinessBudgetExpected = {};
  if (expected?.newSubscribersPerMonth !== undefined) result.newSubscribersPerMonth = expected.newSubscribersPerMonth;
  if (expected?.ratio60Min !== undefined) result.ratio60Min = expected.ratio60Min;
  return result;
}

function sameExpected(stored: BusinessBudgetRow["expected"] | null | undefined, next: BusinessBudgetExpected): boolean {
  const left = stored ?? {};
  if ((left.newSubscribersPerMonth ?? null) !== (next.newSubscribersPerMonth ?? null)) return false;
  const a = left.ratio60Min ?? null;
  const b = next.ratio60Min ?? null;
  if (a === null || b === null) return a === b;
  return compareDecimal(a, b) === 0;
}

/** The area's approved budget of `month`, else its latest approved budget of an earlier month (the plan in effect). */
async function planInEffect(tx: FinanceTx, companyId: string, areaId: string, month: BusinessMonth): Promise<BusinessBudgetRow | null> {
  const rows = await tx
    .select()
    .from(businessBudgets)
    .where(
      and(
        eq(businessBudgets.companyId, companyId),
        eq(businessBudgets.areaId, areaId),
        eq(businessBudgets.status, "approved"),
        lte(businessBudgets.month, month),
      ),
    );
  const plan = effectiveBudget(
    areaId,
    month,
    rows.map((row) => ({ id: row.id, areaId: row.areaId, month: row.month, amountCents: row.amountCents, status: "approved" as const, decidedAt: iso(row.decidedAt) })),
  );
  return plan ? rows.find((row) => row.id === plan.budgetId) ?? null : null;
}

/** 422 `budget_month_past` unless `month` is the current month of the finance time zone or a later one. */
function assertMonthNotPast(month: BusinessMonth, settings: BusinessFinanceSettingsRow | null, now: Date): void {
  if (month < businessBudgetCurrentMonth(settings, now)) {
    throw financeError("budget_month_past", "Bütçe yalnız bu ay ya da sonraki aylar için yazılır", { month });
  }
}

/**
 * `PUT /budgets/areas/:areaId/months/:month` (§6.3.5): the owner approves an area's budget directly (§13.3 item 5),
 * for the current or a later month only (422 `budget_month_past`, §13.3 item 23). The previous approved budget of
 * the same month becomes `superseded` and the new one names it (or, without one, the carried-over plan it follows)
 * in `previous_budget_id`; a draft area becomes active. 404 for an unknown or another company's area, 409
 * `area_archived`, 409 `budget_request_open` while a card asks for that month (answer the card instead). The same
 * amount and note again change nothing and write no activity. The note is stored as the budget's reason. Drafts of
 * the month stay as they are.
 */
export async function setBusinessAreaBudget(
  db: Db,
  input: {
    companyId: string;
    areaId: string;
    month: BusinessMonth;
    userId: string;
    body: BusinessBudgetSetBody;
    settings: BusinessFinanceSettingsRow | null;
    now: Date;
  },
): Promise<{ budget: BusinessBudgetRow; changed: boolean }> {
  const { companyId, areaId, month, userId, body, settings, now } = input;
  assertMonthNotPast(month, settings, now);
  const amountCents = normalizeCents(body.amountCents);
  const note = cleanReason(body.note);
  const publications: ActivityPublication[] = [];
  const result = await db.transaction(async (tx) => {
    await lockBusinessBudgetSubject(tx, areaId, month);
    // Decision 2 (2026-11-29): the area row locked, so an archive and this approval cannot cross.
    const area = await loadBusinessArea(tx, companyId, areaId, { forUpdate: true });
    assertBusinessAreaOpen(area);
    const requested = await tx
      .select({ id: businessBudgets.id })
      .from(businessBudgets)
      .where(
        and(
          eq(businessBudgets.companyId, companyId),
          eq(businessBudgets.areaId, areaId),
          eq(businessBudgets.month, month),
          eq(businessBudgets.status, "requested"),
        ),
      )
      .then((rows) => rows[0] ?? null);
    if (requested) {
      throw financeError("budget_request_open", "Bu ay için açık bir bütçe isteği var; önce kartı yanıtlayın", { budgetId: requested.id });
    }
    const approved = await tx
      .select()
      .from(businessBudgets)
      .where(
        and(
          eq(businessBudgets.companyId, companyId),
          eq(businessBudgets.areaId, areaId),
          eq(businessBudgets.month, month),
          eq(businessBudgets.status, "approved"),
        ),
      )
      .then((rows) => rows[0] ?? null);
    if (approved && compareCents(approved.amountCents, amountCents) === 0 && (note === null || note === approved.reason)) {
      return { budget: approved, changed: false };
    }
    const previous = approved ?? (await planInEffect(tx, companyId, areaId, month));
    if (approved) {
      await tx
        .update(businessBudgets)
        .set({ status: "superseded", updatedAt: now })
        .where(and(eq(businessBudgets.companyId, companyId), eq(businessBudgets.id, approved.id), eq(businessBudgets.status, "approved")));
    }
    const [created] = await tx
      .insert(businessBudgets)
      .values({
        companyId,
        areaId,
        month,
        amountCents,
        status: "approved",
        reason: note,
        previousBudgetId: previous?.id ?? null,
        decidedByUserId: userId,
        decidedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!created) throw new Error("Budget insert returned no row");
    if (area.status === "draft") {
      await tx
        .update(businessAreas)
        .set({ status: "active", updatedAt: now })
        .where(and(eq(businessAreas.companyId, companyId), eq(businessAreas.id, areaId), eq(businessAreas.status, "draft")));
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
        details: { budgetId: created.id, areaId, month, previousBudgetId: previous?.id ?? null },
      },
      publications,
    );
    return { budget: created, changed: true };
  });
  for (const publication of publications) publishActivity(publication);
  return result;
}

/** A body link (`areaId`, `roadmapItemId`): 404 when it does not exist, 422 `link_not_in_company` for another company's (§2.2). */
function assertLinkCompany(row: { companyId: string } | null, companyId: string, notFound: string, otherCompany: string): void {
  if (!row) throw financeError("not_found", notFound);
  if (row.companyId !== companyId) throw financeError("link_not_in_company", otherCompany);
}

/**
 * `PUT /budget-drafts` (§6.3.5): saves the one draft of an area and month (or of a Paperclip campaign) for an owner,
 * a marketing decider or an authorized agent; a draft never reaches a card by itself (a person opens the request). An
 * agent's reason may hold no number (422 `reason_has_numbers`, H2), a person's may. The month is the current one or a
 * later one (422 `budget_month_past`, as for requests and copies). The body replaces the draft's amount, reason and
 * expected result, and the writer becomes its drafter ("Ajan taslağı" only while an agent wrote it last). 404 / 422
 * `link_not_in_company` for the subject (§2.2); a campaign subject must be a live `kind = 'campaign'` roadmap item
 * (404 otherwise); 409 `area_archived`. The same draft again changes nothing and writes no activity.
 */
export async function saveBusinessBudgetDraft(
  db: Db,
  input: {
    companyId: string;
    actor: BusinessBudgetActor;
    body: BusinessBudgetDraftBody;
    settings: BusinessFinanceSettingsRow | null;
    now: Date;
  },
): Promise<{ budget: BusinessBudgetRow; changed: boolean }> {
  const { companyId, actor, body, settings, now } = input;
  const reason = cleanReason(body.reason);
  if (actor.kind === "agent" && businessTextHasNumbers(reason)) {
    throw financeError("reason_has_numbers", "An agent's reason may not contain numbers; the numbers come from Finance");
  }
  if (body.areaId !== undefined && body.month !== undefined) assertMonthNotPast(body.month, settings, now);
  const amountCents = normalizeCents(body.amountCents);
  const expected = cleanExpected(body.expected);
  const drafter = {
    draftedByAgentId: actor.kind === "agent" ? actor.agentId : null,
    draftedByUserId: actor.kind === "user" ? actor.userId : null,
  };
  const publications: ActivityPublication[] = [];
  const result = await db.transaction(async (tx) => {
    let existing: BusinessBudgetRow | null;
    let previous: BusinessBudgetRow | null;
    let subject: { areaId: string | null; roadmapItemId: string | null; month: BusinessMonth | null };
    let campaignTarget: string | null = null;
    if (body.areaId !== undefined && body.month !== undefined) {
      const link = await tx
        .select({ companyId: businessAreas.companyId })
        .from(businessAreas)
        .where(eq(businessAreas.id, body.areaId))
        .then((rows) => rows[0] ?? null);
      assertLinkCompany(link, companyId, "Alan bulunamadı", "Area belongs to another company");
      // A card that goes back to a draft frees this slot under the same lock (decision-hook.ts).
      await lockBusinessBudgetSubject(tx, body.areaId, body.month);
      const area = await loadBusinessArea(tx, companyId, body.areaId, { forUpdate: true });
      assertBusinessAreaOpen(area);
      subject = { areaId: area.id, roadmapItemId: null, month: body.month };
      existing = await tx
        .select()
        .from(businessBudgets)
        .where(
          and(
            eq(businessBudgets.companyId, companyId),
            eq(businessBudgets.areaId, area.id),
            eq(businessBudgets.month, body.month),
            eq(businessBudgets.status, "draft"),
          ),
        )
        .then((rows) => rows[0] ?? null);
      previous = await planInEffect(tx, companyId, area.id, body.month);
    } else if (body.roadmapItemId !== undefined) {
      const item = await tx
        .select({ id: roadmapItems.id, companyId: roadmapItems.companyId, kind: roadmapItems.kind, archivedAt: roadmapItems.archivedAt })
        .from(roadmapItems)
        .where(eq(roadmapItems.id, body.roadmapItemId))
        .then((rows) => rows[0] ?? null);
      assertLinkCompany(item, companyId, "Kampanya bulunamadı", "Roadmap item belongs to another company");
      if (!item || item.kind !== "campaign" || item.archivedAt) throw financeError("not_found", "Kampanya bulunamadı");
      // No partial unique index guards campaign drafts: one draft per campaign is kept under this lock, which a campaign
      // request, its answer and settle-on-read take too (phase-2 integration).
      await lockBusinessCampaignBudget(tx, item.id);
      subject = { areaId: null, roadmapItemId: item.id, month: null };
      // Fork (finance, phase-2 integration): a new draft takes the campaign's target (kept on every live budget row,
      // §2.3.3), so a request made from it and its approval keep the target.
      campaignTarget = await tx
        .select({ status: businessBudgets.status, targetRatio: businessBudgets.targetRatio })
        .from(businessBudgets)
        .where(
          and(
            eq(businessBudgets.companyId, companyId),
            eq(businessBudgets.roadmapItemId, item.id),
            inArray(businessBudgets.status, ["approved", "requested", "draft"]),
          ),
        )
        .then((rows) => {
          const rank = (status: string) => (status === "approved" ? 0 : status === "requested" ? 1 : 2);
          return rows.sort((a, b) => rank(a.status) - rank(b.status)).find((row) => row.targetRatio !== null)?.targetRatio ?? null;
        });
      existing = await tx
        .select()
        .from(businessBudgets)
        .where(
          and(
            eq(businessBudgets.companyId, companyId),
            eq(businessBudgets.roadmapItemId, item.id),
            eq(businessBudgets.status, "draft"),
          ),
        )
        .orderBy(asc(businessBudgets.createdAt), asc(businessBudgets.id))
        .then((rows) => rows[0] ?? null);
      previous = await tx
        .select()
        .from(businessBudgets)
        .where(
          and(
            eq(businessBudgets.companyId, companyId),
            eq(businessBudgets.roadmapItemId, item.id),
            eq(businessBudgets.status, "approved"),
          ),
        )
        .then((rows) => rows[0] ?? null);
    } else {
      // Unreachable: the schema asks for exactly one subject, and a month with an area.
      throw financeError("invalid_query", "Name an area and month, or a campaign");
    }

    if (
      existing
      && compareCents(existing.amountCents, amountCents) === 0
      && (existing.reason ?? null) === reason
      && sameExpected(existing.expected, expected)
      && (existing.draftedByAgentId ?? null) === drafter.draftedByAgentId
      && (existing.draftedByUserId ?? null) === drafter.draftedByUserId
    ) {
      return { budget: existing, changed: false };
    }
    let saved: BusinessBudgetRow | undefined;
    if (existing) {
      [saved] = await tx
        .update(businessBudgets)
        .set({ amountCents, reason, expected, ...drafter, previousBudgetId: previous?.id ?? null, updatedAt: now })
        .where(and(eq(businessBudgets.companyId, companyId), eq(businessBudgets.id, existing.id), eq(businessBudgets.status, "draft")))
        .returning();
    } else {
      [saved] = await tx
        .insert(businessBudgets)
        .values({
          companyId,
          ...subject,
          amountCents,
          status: "draft",
          reason,
          expected,
          ...drafter,
          ...(subject.roadmapItemId ? { targetRatio: campaignTarget } : {}),
          previousBudgetId: previous?.id ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
    }
    if (!saved) throw new Error("Budget draft write returned no row");
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        ...activityActor(actor),
        action: "business_finance.budget_draft_saved",
        entityType: "business_budget",
        entityId: saved.id,
        details: {
          budgetId: saved.id,
          areaId: subject.areaId,
          roadmapItemId: subject.roadmapItemId,
          month: subject.month,
          byAgent: actor.kind === "agent",
        },
      },
      publications,
    );
    return { budget: saved, changed: true };
  });
  for (const publication of publications) publishActivity(publication);
  return result;
}

/**
 * `POST /budgets/copy-month` (§6.3.5): a draft in `toMonth` for every live area that has a plan in effect in
 * `fromMonth` (carry-over included) and no draft, request or approval in `toMonth`; the draft takes the plan's amount
 * and names it in `previous_budget_id`. `toMonth` is the current month or a later one (422 `budget_month_past`).
 * Nothing goes to a card. One activity row when at least one draft was made; none otherwise.
 */
export async function copyBusinessBudgetMonth(
  db: Db,
  input: {
    companyId: string;
    actor: BusinessBudgetActor;
    body: BusinessBudgetCopyMonthBody;
    settings: BusinessFinanceSettingsRow | null;
    now: Date;
  },
): Promise<{ created: number; budgetIds: string[] }> {
  const { companyId, actor, body, settings, now } = input;
  const { fromMonth, toMonth } = body;
  assertMonthNotPast(toMonth, settings, now);
  const publications: ActivityPublication[] = [];
  const result = await db.transaction(async (tx) => {
    // Every live area of the company: the target month's subject locks in area id order, then the area rows (the lock
    // order of every budget write, so no deadlock). Each row is locked with `loadBusinessArea` (decision 2, 2026-11-29);
    // an area archived meanwhile is skipped rather than refused, since the caller named no area.
    const candidates = await tx
      .select({ id: businessAreas.id })
      .from(businessAreas)
      .where(and(eq(businessAreas.companyId, companyId), ne(businessAreas.status, "archived")))
      .orderBy(asc(businessAreas.id));
    if (candidates.length === 0) return { created: 0, budgetIds: [] as string[] };
    for (const candidate of candidates) await lockBusinessBudgetSubject(tx, candidate.id, toMonth);
    const areas: Array<{ id: string }> = [];
    for (const candidate of candidates) {
      const area = await loadBusinessArea(tx, companyId, candidate.id, { forUpdate: true });
      if (area.status !== "archived") areas.push({ id: area.id });
    }
    if (areas.length === 0) return { created: 0, budgetIds: [] as string[] };
    const areaIds = areas.map((area) => area.id);
    const approved = await tx
      .select()
      .from(businessBudgets)
      .where(
        and(
          eq(businessBudgets.companyId, companyId),
          eq(businessBudgets.status, "approved"),
          inArray(businessBudgets.areaId, areaIds),
          lte(businessBudgets.month, fromMonth),
        ),
      );
    const taken = new Set(
      (
        await tx
          .select({ areaId: businessBudgets.areaId })
          .from(businessBudgets)
          .where(
            and(
              eq(businessBudgets.companyId, companyId),
              inArray(businessBudgets.areaId, areaIds),
              eq(businessBudgets.month, toMonth),
              inArray(businessBudgets.status, ["draft", "requested", "approved"]),
            ),
          )
      ).map((row) => row.areaId),
    );
    const plans = approved.map((row) => ({
      id: row.id,
      areaId: row.areaId,
      month: row.month,
      amountCents: row.amountCents,
      status: "approved" as const,
      decidedAt: iso(row.decidedAt),
    }));
    const budgetIds: string[] = [];
    for (const area of areas) {
      if (taken.has(area.id)) continue;
      const plan = effectiveBudget(area.id, fromMonth, plans);
      if (!plan) continue;
      const [draft] = await tx
        .insert(businessBudgets)
        .values({
          companyId,
          areaId: area.id,
          month: toMonth,
          amountCents: plan.amountCents,
          status: "draft",
          previousBudgetId: plan.budgetId,
          draftedByAgentId: actor.kind === "agent" ? actor.agentId : null,
          draftedByUserId: actor.kind === "user" ? actor.userId : null,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: businessBudgets.id });
      if (draft) budgetIds.push(draft.id);
    }
    if (budgetIds.length > 0) {
      await logActivity(
        tx as unknown as Db,
        {
          companyId,
          ...activityActor(actor),
          action: "business_finance.budgets_copied",
          entityType: "business_budget",
          entityId: companyId,
          details: { fromMonth, toMonth, created: budgetIds.length },
        },
        publications,
      );
    }
    return { created: budgetIds.length, budgetIds };
  });
  for (const publication of publications) publishActivity(publication);
  return result;
}
