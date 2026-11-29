/**
 * Fork (finance): the rules of Bütçe, the budget request and the Decision Center's money block, kept free of React so
 * every state can be tested (doc/business-finance.md §4.3, §6.3.5, §6.3.6, §10.7, §11.1). Every §4 number comes from
 * the server (`GET /budgets`, `GET /decision-links/:id`) or from the shared rules; this file only picks what a screen
 * shows, reads what a person types and works out display differences.
 */
import {
  BUSINESS_FINANCE_FEATURES,
  addCents,
  budgetBarTone,
  businessAddMonths,
  compareCents,
  formatMoneyCents,
  formatMonthLabel,
  majorToCents,
  percent,
  subtractCents,
  type BusinessBudgetBarTone,
  type BusinessBudgetLite,
  type BusinessBudgetPaceStatus,
  type BusinessBudgetsAreaView,
  type BusinessBudgetsView,
  type BusinessFinanceLocale,
  type BusinessMonth,
  type BusinessVerdict,
  type DecisionCenterItem,
} from "@paperclipai/shared";
import type { FinanceTone } from "./finance-model";

/** At most this many ad campaigns go with one budget request (`businessBudgetRequestSchema.campaignIds`). */
export const BUDGET_REQUEST_MAX_CAMPAIGNS = 20;
/** The reason of a request, a draft or a direct change (`businessBudgetSetSchema`, `businessBudgetRequestSchema`). */
export const BUDGET_REASON_MAX = 1000;

// ---------------------------------------------------------------------------
// Months
// ---------------------------------------------------------------------------

/** A past month reads as a closed table, the current month as the live table, a later month as its proposal. */
export type BudgetViewKind = "past" | "current" | "proposal";

export function budgetViewKind(month: BusinessMonth, currentMonth: BusinessMonth): BudgetViewKind {
  if (month < currentMonth) return "past";
  return month === currentMonth ? "current" : "proposal";
}

/**
 * The month whose `GET /budgets` answer a screen reads for a month: a later month's proposals are the `next` of the
 * month before it; a past or the current month reads itself.
 */
export function budgetSourceMonth(month: BusinessMonth, currentMonth: BusinessMonth): BusinessMonth {
  return budgetViewKind(month, currentMonth) === "proposal" ? businessAddMonths(month, -1) : month;
}

export type BudgetMonthTag = "current" | "proposal" | "empty" | "past";
export interface BudgetMonthTab {
  month: BusinessMonth;
  /** Null while the month's proposals are not read yet. */
  tag: BudgetMonthTag | null;
  pressed: boolean;
}

/** Any area with a draft, an open request or an approval for the month after the view's month. */
export function budgetHasProposals(view: Pick<BusinessBudgetsView, "areas">): boolean {
  return view.areas.some((area) => Boolean(area.next.draft || area.next.requested || area.next.approved));
}

/**
 * The draft's month switch ("Kasım 2026 · bu ay", "Aralık 2026 · öneri", "Ocak 2027 · boş"): the current month and the
 * two after it; a past month picked in the header (or a later month from a link) is added where it belongs.
 */
export function budgetMonthTabs(input: {
  currentMonth: BusinessMonth;
  selected: BusinessMonth;
  views: ReadonlyArray<BusinessBudgetsView | null | undefined>;
}): BudgetMonthTab[] {
  const months = [input.currentMonth, businessAddMonths(input.currentMonth, 1), businessAddMonths(input.currentMonth, 2)];
  if (!months.includes(input.selected)) {
    if (input.selected < input.currentMonth) months.unshift(input.selected);
    else months.push(input.selected);
  }
  const viewOf = (month: BusinessMonth) => input.views.find((view) => view?.month === month) ?? null;
  return months.map((month) => {
    const kind = budgetViewKind(month, input.currentMonth);
    let tag: BudgetMonthTag | null;
    if (kind === "current") tag = "current";
    else if (kind === "past") tag = "past";
    else {
      const source = viewOf(businessAddMonths(month, -1));
      tag = source ? (budgetHasProposals(source) ? "proposal" : "empty") : null;
    }
    return { month, tag, pressed: month === input.selected };
  });
}

/** The month choices of the request dialog: the current month and the two after it (422 `budget_month_past` before). */
export function budgetRequestMonths(currentMonth: BusinessMonth): BusinessMonth[] {
  return [currentMonth, businessAddMonths(currentMonth, 1), businessAddMonths(currentMonth, 2)];
}

/** The dialog opens on the month it was asked for when it can be chosen, else on next month (the draft's default). */
export function defaultRequestMonth(currentMonth: BusinessMonth, wanted: BusinessMonth | null): BusinessMonth {
  return wanted && budgetRequestMonths(currentMonth).includes(wanted) ? wanted : businessAddMonths(currentMonth, 1);
}

// ---------------------------------------------------------------------------
// One area of the table
// ---------------------------------------------------------------------------

export type BudgetPaceKey = BusinessBudgetPaceStatus | "willExceedOn" | "filledOn";

/** The status pill: "Doldu · {gün}", "Aşacak · {gün}" (one pill, the amount stays in the row, §11.4 #12) or the status. */
export function budgetPacePill(area: Pick<BusinessBudgetsAreaView, "paceStatus" | "fillDay" | "filled">): {
  key: BudgetPaceKey;
  tone: FinanceTone;
  day: string | null;
} {
  if (area.filled && area.fillDay) {
    return { key: "filledOn", tone: area.paceStatus === "will_exceed" ? "danger" : "warn", day: area.fillDay };
  }
  if (area.paceStatus === "will_exceed") {
    return area.fillDay ? { key: "willExceedOn", tone: "danger", day: area.fillDay } : { key: "will_exceed", tone: "danger", day: null };
  }
  if (area.paceStatus === "on_track") return { key: "on_track", tone: "ok", day: null };
  return { key: area.paceStatus, tone: "neutral", day: null };
}

export type BudgetForecastDiff = { kind: "over" | "left" | "exact"; cents: string } | null;

/** "+140 $ aşar", "{n} $ kalır" or "tam bütçe" next to the forecast; none without a plan. */
export function budgetForecastDiff(
  area: Pick<BusinessBudgetsAreaView, "plan" | "forecastCents" | "overByCents">,
): BudgetForecastDiff {
  if (!area.plan) return null;
  const order = compareCents(area.forecastCents, area.plan.amountCents);
  if (order > 0) return { kind: "over", cents: area.overByCents ?? subtractCents(area.forecastCents, area.plan.amountCents) };
  if (order < 0) return { kind: "left", cents: subtractCents(area.plan.amountCents, area.forecastCents) };
  return { kind: "exact", cents: subtractCents(area.plan.amountCents, area.forecastCents) };
}

/** §4.3 item 10 through the shared rule: red over the plan, amber at the warning, otherwise the neutral bar colour. */
export function budgetAreaBarTone(area: Pick<BusinessBudgetsAreaView, "plan" | "forecastCents" | "warn">): BusinessBudgetBarTone {
  return budgetBarTone({ planCents: area.plan?.amountCents ?? null, forecastCents: area.forecastCents, warn: area.warn });
}

/** The token hue behind a bar tone (the draft's blue, amber and red are these status hues). */
export const BUDGET_BAR_HUE: Record<BusinessBudgetBarTone, string> = {
  over: "--status-task-blocked",
  warn: "--status-task-todo",
  neutral: "--status-task-in_progress",
};

/** A server percent ("93") as a bar width between 0 and 100. */
export function budgetBarWidth(percent: string | null | undefined): number {
  const value = Number(percent);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(100, value);
}

type AreaOpenLink = BusinessBudgetsAreaView["openLinks"][number];

/**
 * Whether an open overrun link is the card of the view's month. `openLinks` lists links of any month, and a card
 * left unanswered when the month turned stays open (review 1b #8), so the link's own `month` decides. A server that
 * does not name the month yet: an area whose month still needs a card (`cardNeeded`) has no card of its own, so every
 * open overrun card is another month's; otherwise the card counts as the month's (the earlier rule).
 */
function overrunLinkInMonth(link: AreaOpenLink, area: Pick<BusinessBudgetsAreaView, "cardNeeded">, month: BusinessMonth | null): boolean {
  if (link.month) return month === null || link.month === month;
  return !area.cardNeeded;
}

function openOverrunLinks(area: Pick<BusinessBudgetsAreaView, "openLinks">): AreaOpenLink[] {
  return area.openLinks.filter((entry) => entry.kind === "budget_overrun" && entry.state === "open" && entry.interactionId);
}

/**
 * The open overrun card of an area for the view's `month`, if any (its "Kartı aç", the tile's "kart sende"). An open
 * card of another month is never this month's card (review 1b #8); the newest one wins when the month is unknown.
 */
export function areaOpenOverrunCard(
  area: Pick<BusinessBudgetsAreaView, "openLinks" | "cardNeeded">,
  month: BusinessMonth | null = null,
): string | null {
  const own = openOverrunLinks(area).filter((link) => overrunLinkInMonth(link, area, month));
  return own[own.length - 1]?.interactionId ?? null;
}

/** An ad campaign a budget request may name; phase 2 adds the server's verdict and "Dikkat" mark (`children[]`). */
export interface BudgetRequestCampaign {
  id: string;
  name: string;
  spentCents: string;
  verdict?: BusinessVerdict;
  brandSearch?: boolean;
}

/** Ad campaigns of an area with spend this month: the ones a budget request may name. */
export function areaAdCampaigns(area: Pick<BusinessBudgetsAreaView, "children"> | null | undefined): BudgetRequestCampaign[] {
  if (!area) return [];
  return area.children
    .filter((child) => child.kind === "ad_campaign" && child.id !== null)
    .map((child) => ({
      id: child.id as string,
      name: child.name,
      spentCents: child.spentCents,
      // Fork (finance, phase 2): the verdict and the "Dikkat" mark the dialog shows once returns ship.
      ...(child.verdict ? { verdict: child.verdict } : {}),
      ...(child.brandSearch !== undefined ? { brandSearch: child.brandSearch } : {}),
    }));
}

/** "A", "A veya B", "A, B veya C" (the names of the people who decide). */
export function joinNames(names: readonly string[], or: string): string {
  const clean = names.map((name) => name.trim()).filter(Boolean);
  if (clean.length <= 1) return clean[0] ?? "";
  return `${clean.slice(0, -1).join(", ")} ${or} ${clean[clean.length - 1]}`;
}

/** Every marketing decider named on the areas, once each (the side panel's rule line). */
export function budgetMarketingDeciders(view: Pick<BusinessBudgetsView, "areas">): string[] {
  const names = new Map<string, string>();
  for (const area of view.areas) for (const person of area.deciders.marketing) names.set(person.userId, person.name);
  return [...names.values()];
}

/** The areas that will overrun (or overran, in a past month), in the table's order. */
export function budgetOverAreas(view: Pick<BusinessBudgetsView, "areas">): BusinessBudgetsAreaView[] {
  return view.areas.filter((area) => area.paceStatus === "will_exceed");
}

export interface BudgetPendingCard {
  linkId: string;
  kind: "budget_request" | "budget_overrun";
  interactionId: string;
  area: BusinessBudgetsAreaView;
  /** The card's month when it is known: the link's own, or the month of the area's `next` request. */
  month: BusinessMonth | null;
  /**
   * An overrun card of the view's month: its title and numbers are the view's. Another month's overrun card is named
   * with its month (or as an earlier month's) and gets none of the view's numbers (review 1b #8).
   */
  viewMonth: boolean;
}

/** "Bekleyen bütçe kararları": every open budget and overrun card of the view's areas, whatever its month. */
export function budgetPendingCards(view: Pick<BusinessBudgetsView, "areas"> & { month?: BusinessMonth }): BudgetPendingCard[] {
  const cards: BudgetPendingCard[] = [];
  const viewMonth = view.month ?? null;
  for (const area of view.areas) {
    for (const link of area.openLinks) {
      if (link.state !== "open" || !link.interactionId) continue;
      if (link.kind === "budget_overrun") {
        const own = overrunLinkInMonth(link, area, viewMonth);
        cards.push({
          linkId: link.linkId,
          kind: link.kind,
          interactionId: link.interactionId,
          area,
          month: link.month ?? (own ? viewMonth : null),
          viewMonth: own,
        });
      } else if (link.kind === "budget_request") {
        const nextRequest = area.next.requested?.interactionId === link.interactionId;
        const month = link.month ?? (nextRequest ? area.next.month : null);
        cards.push({ linkId: link.linkId, kind: link.kind, interactionId: link.interactionId, area, month, viewMonth: month !== null && month === viewMonth });
      }
    }
  }
  return cards;
}

// ---------------------------------------------------------------------------
// Next month's proposal
// ---------------------------------------------------------------------------

export type BudgetProposalState = "requested" | "draft" | "approved" | "same";

type MonthProposals = Pick<BusinessBudgetsAreaView["next"], "draft" | "approved">;

function timeOf(value: string | null | undefined): number {
  const time = Date.parse(value ?? "");
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
}

/**
 * A month's draft that still proposes something: one written after the month's approval, or with no approval. The
 * owner's direct change and an approved card leave the month's drafts in place (§6.3.5), so a draft written before
 * the approval is history and the approval is what the month gets (review 1b #4).
 */
export function liveDraft(next: MonthProposals): BusinessBudgetLite | null {
  if (!next.draft) return null;
  if (!next.approved) return next.draft;
  return timeOf(next.draft.updatedAt) > timeOf(next.approved.updatedAt) ? next.draft : null;
}

/** A draft written before (or with) the month's approval: a note under the approval, never the proposal. */
export function staleDraft(next: MonthProposals): BusinessBudgetLite | null {
  return next.draft && !liveDraft(next) ? next.draft : null;
}

export interface BudgetProposalRow {
  areaId: string;
  name: string;
  /** The view month's plan (approved, or carried over), null without one. */
  currentCents: string | null;
  /**
   * What the next month gets: the open request, else a draft newer than the approval, else the approval, else the plan
   * carried over.
   */
  proposalCents: string | null;
  /** proposal − current (the proposal itself for a new area); null when neither exists. */
  diffCents: string | null;
  state: BudgetProposalState;
  /** The budget row the line shows (none for "Aynı kalıyor"). */
  budget: BusinessBudgetLite | null;
  interactionId: string | null;
  /** The month's approved budget when the line shows something newer (a later draft or an open request). */
  approvedCents: string | null;
  /** A draft written before the month's approval, shown as a note under it (review 1b #4). */
  staleDraft: BusinessBudgetLite | null;
}

type ProposalPart = Pick<BudgetProposalRow, "state" | "budget" | "interactionId" | "approvedCents" | "staleDraft">;

function proposalOf(area: BusinessBudgetsAreaView): ProposalPart {
  const { next } = area;
  const approvedCents = next.approved?.amountCents ?? null;
  if (next.requested) {
    return { state: "requested", budget: next.requested, interactionId: next.requested.interactionId, approvedCents, staleDraft: null };
  }
  const draft = liveDraft(next);
  if (draft) return { state: "draft", budget: draft, interactionId: null, approvedCents, staleDraft: null };
  if (next.approved) return { state: "approved", budget: next.approved, interactionId: null, approvedCents: null, staleDraft: staleDraft(next) };
  return { state: "same", budget: null, interactionId: null, approvedCents: null, staleDraft: null };
}

/**
 * The proposal table of the month after a view's month ("Aralık 2026: öneri"): each live area with the view month's
 * plan, what the next month gets and the difference. Areas that are not approved keep the plan (§4.3 item 1).
 */
export function budgetProposalRows(view: Pick<BusinessBudgetsView, "areas">): {
  rows: BudgetProposalRow[];
  totals: { currentCents: string; proposalCents: string; diffCents: string };
} {
  const rows: BudgetProposalRow[] = [];
  let current = addCents();
  let proposal = addCents();
  for (const area of view.areas) {
    if (area.status === "archived") continue;
    const shown = proposalOf(area);
    const currentCents = area.plan?.amountCents ?? null;
    const proposalCents = shown.budget?.amountCents ?? currentCents;
    const diffCents = proposalCents === null ? null : subtractCents(proposalCents, currentCents ?? "0");
    if (currentCents !== null) current = addCents(current, currentCents);
    if (proposalCents !== null) proposal = addCents(proposal, proposalCents);
    rows.push({ areaId: area.areaId, name: area.name, currentCents, proposalCents, diffCents, ...shown });
  }
  return { rows, totals: { currentCents: current, proposalCents: proposal, diffCents: subtractCents(proposal, current) } };
}

/** Pill tone of a proposal line: waiting amber, draft violet, approved green, unchanged grey. */
export const PROPOSAL_STATE_TONE: Record<BudgetProposalState, FinanceTone> = {
  requested: "warn",
  draft: "progress",
  approved: "ok",
  same: "neutral",
};

// ---------------------------------------------------------------------------
// The request dialog
// ---------------------------------------------------------------------------

export type BudgetPlanState = "approved" | "carried" | "none" | "unknown";

export interface BudgetRequestContext {
  /** The area's row of the current month (this month's status and its campaigns). */
  area: BusinessBudgetsAreaView | null;
  /** The chosen month's effective plan (§4.3 item 1); null without one or while unknown. */
  planCents: string | null;
  planState: BudgetPlanState;
  /** The month whose approved budget carries over. */
  carriedFrom: BusinessMonth | null;
  /** A saved draft of this area and month that still proposes something (`liveDraft`), if the screen knows it. */
  draft: BusinessBudgetLite | null;
  /** An open request of this area and month, if the screen knows it. */
  requested: (BusinessBudgetLite & { interactionId: string }) | null;
  /** The month's drafts and open requests were read (false while that `GET /budgets` answer is missing). */
  proposalsKnown: boolean;
  campaigns: BudgetRequestCampaign[];
}

/**
 * An area's draft and open request of `month`, from the `next` of the month before (`source`, `GET /budgets` of
 * month − 1): `GET /budgets` reports drafts and requests only for the month after the one it reads. Null while that
 * answer is missing or belongs to another month.
 */
export function areaMonthProposals(
  source: BusinessBudgetsView | null | undefined,
  month: BusinessMonth,
  areaId: string,
): { draft: BusinessBudgetLite | null; requested: (BusinessBudgetLite & { interactionId: string }) | null } | null {
  if (!source || source.month !== businessAddMonths(month, -1)) return null;
  const area = source.areas.find((entry) => entry.areaId === areaId);
  return area ? { draft: liveDraft(area.next), requested: area.next.requested } : { draft: null, requested: null };
}

/**
 * What the dialog knows about an area in a month. The current month reads its own row for the plan and the `next` of
 * the month before (`previous`) for its draft and open request (review 1b #5); a later month reads the `next` of the
 * month before it (`current` for next month, `next` for the month after), where its draft, its open request and its
 * approval are. A month whose answer is not read yet is "unknown"; a draft older than the month's approval is left out.
 */
export function budgetRequestContext(input: {
  areaId: string;
  month: BusinessMonth;
  current: BusinessBudgetsView;
  next: BusinessBudgetsView | null;
  /** `GET /budgets` of the month before the current one (its `next` holds the current month's draft and request). */
  previous?: BusinessBudgetsView | null;
}): BudgetRequestContext {
  const area = input.current.areas.find((entry) => entry.areaId === input.areaId) ?? null;
  const campaigns = areaAdCampaigns(area);
  if (input.month === input.current.month) {
    const plan = area?.plan ?? null;
    const own = areaMonthProposals(input.previous, input.month, input.areaId);
    return {
      area,
      planCents: plan?.amountCents ?? null,
      planState: plan ? (plan.carriedOverFrom ? "carried" : "approved") : "none",
      carriedFrom: plan?.carriedOverFrom ?? null,
      draft: own?.draft ?? null,
      requested: own?.requested ?? null,
      proposalsKnown: own !== null,
      campaigns,
    };
  }
  const before = businessAddMonths(input.month, -1);
  const base = before === input.current.month ? input.current : input.next?.month === before ? input.next : null;
  if (!base) {
    return { area, planCents: null, planState: "unknown", carriedFrom: null, draft: null, requested: null, proposalsKnown: false, campaigns };
  }
  const baseArea = base.areas.find((entry) => entry.areaId === input.areaId) ?? null;
  const approved = baseArea?.next.approved ?? null;
  const plan = baseArea?.plan ?? null;
  return {
    area,
    planCents: approved?.amountCents ?? plan?.amountCents ?? null,
    planState: approved ? "approved" : plan ? "carried" : "none",
    carriedFrom: approved ? null : plan ? (plan.carriedOverFrom ?? base.month) : null,
    draft: baseArea ? liveDraft(baseArea.next) : null,
    requested: baseArea?.next.requested ?? null,
    proposalsKnown: true,
    campaigns,
  };
}

export type BudgetAmountInput = { ok: true; cents: string } | { ok: false; reason: "empty" | "invalid" };

const AMOUNT_PATTERNS: Record<BusinessFinanceLocale, { grouped: RegExp; plain: RegExp; group: string; decimal: string }> = {
  tr: { grouped: /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/, plain: /^\d{1,12}(?:,\d{1,2})?$/, group: ".", decimal: "," },
  en: { grouped: /^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/, plain: /^\d{1,12}(?:\.\d{1,2})?$/, group: ",", decimal: "." },
};

/**
 * A dollar amount as the person types it in the UI language ("6.000", "6.000,50", "6000" in Turkish; "6,000.50" in
 * English) → cents. Anything else is refused rather than guessed: "6.5" in Turkish could mean either.
 */
export function parseBudgetAmount(text: string, locale: BusinessFinanceLocale): BudgetAmountInput {
  const raw = text.replace(/[\s $]/g, "");
  if (raw === "") return { ok: false, reason: "empty" };
  const rules = AMOUNT_PATTERNS[locale];
  if (!rules.grouped.test(raw) && !rules.plain.test(raw)) return { ok: false, reason: "invalid" };
  const major = raw.split(rules.group).join("").replace(rules.decimal, ".");
  try {
    return { ok: true, cents: majorToCents(major) };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

/** An amount written back into the amount field in the UI language ("6.000", "6.000,50"; en "6,000.50"). */
export function budgetAmountInputText(cents: string, locale: BusinessFinanceLocale): string {
  const text = formatMoneyCents(cents, { locale, decimals: 2 }).replace(/[\s $−+]/g, "");
  const rules = AMOUNT_PATTERNS[locale];
  return text.endsWith(`${rules.decimal}00`) ? text.slice(0, -3) : text;
}

/** A stored 60-day minimum ("1.2000") as the field shows it in the UI language ("1,2" tr, "1.2" en). */
export function ratioInputText(ratio: string, locale: BusinessFinanceLocale): string {
  const plain = ratio.includes(".") ? ratio.replace(/0+$/, "").replace(/\.$/, "") : ratio;
  return locale === "tr" ? plain.replace(".", ",") : plain;
}

/** The 60-day minimum per dollar ("1,20" or "1.20") → "1.20"; above 0 with at most 4 decimals. */
export function parseRatioInput(text: string): { ok: true; ratio: string } | { ok: false; reason: "empty" | "invalid" } {
  const raw = text.replace(/[\s $]/g, "");
  if (raw === "") return { ok: false, reason: "empty" };
  const value = raw.replace(",", ".");
  if (!/^\d{1,8}(?:\.\d{1,4})?$/.test(value) || !/[1-9]/.test(value)) return { ok: false, reason: "invalid" };
  return { ok: true, ratio: value };
}

/** New subscribers per month: a whole number (grouping of the UI language allowed). */
export function parseCountInput(text: string, locale: BusinessFinanceLocale): { ok: true; count: number } | { ok: false; reason: "empty" | "invalid" } {
  const raw = text.replace(/[\s ]/g, "");
  if (raw === "") return { ok: false, reason: "empty" };
  const group = AMOUNT_PATTERNS[locale].group === "." ? /^\d{1,3}(?:\.\d{3})+$/ : /^\d{1,3}(?:,\d{3})+$/;
  const digits = group.test(raw) ? raw.replace(/[.,]/g, "") : raw;
  if (!/^\d{1,9}$/.test(digits)) return { ok: false, reason: "invalid" };
  const count = Number(digits);
  return count <= 100_000_000 ? { ok: true, count } : { ok: false, reason: "invalid" };
}

export type BudgetChange = { kind: "increase" | "decrease" | "same" | "new"; cents: string };

/** The help line under the amount: "Artış: +1.500 $ (ayda)", "Azalış", "Bugünkü bütçeyle aynı" or a new budget. */
export function budgetChange(planCents: string | null, requestedCents: string): BudgetChange {
  if (planCents === null) return { kind: "new", cents: requestedCents };
  const cents = subtractCents(requestedCents, planCents);
  const order = compareCents(requestedCents, planCents);
  return { kind: order > 0 ? "increase" : order < 0 ? "decrease" : "same", cents };
}

/** "+140 $" / "−500 $": a difference with its sign, whole dollars (§3.3). */
export function formatSignedMoney(cents: string, locale: BusinessFinanceLocale): string {
  return formatMoneyCents(cents, { locale, sign: "always" });
}

/** The month's name without its year, as the card question writes it ("Aralık", "December"). */
export function budgetMonthName(month: BusinessMonth, locale: BusinessFinanceLocale): string {
  return formatMonthLabel(month, locale).replace(/\s\d{4}$/, "");
}

/** The card question of §10.2: up, down, or "olsun mu?" for an area without a plan (or the same amount). */
export function budgetQuestionKey(planCents: string | null, requestedCents: string): "questionUp" | "questionDown" | "questionNew" {
  const change = budgetChange(planCents, requestedCents);
  if (change.kind === "increase") return "questionUp";
  if (change.kind === "decrease") return "questionDown";
  return "questionNew";
}

// ---------------------------------------------------------------------------
// The Decision Center's money block (§10.7)
// ---------------------------------------------------------------------------

/**
 * The interaction whose money block a Decision Center card reads, or null when the card cannot be a finance card.
 * Finance cards are routed confirmations of the categories `budget` and `access_security`; `marketing` (stop cards)
 * joins once returns ship (`BUSINESS_FINANCE_FEATURES.returns`, phase 2), so phase 1 asks nothing for marketing cards.
 */
export function financeDecisionInteractionId(
  item: Pick<DecisionCenterItem, "subjectKind" | "subjectId" | "kind" | "category">,
  features: { returns: boolean } = BUSINESS_FINANCE_FEATURES,
): string | null {
  if (item.subjectKind !== "interaction" || item.kind !== "request_confirmation" || !item.subjectId) return null;
  if (item.category === "budget" || item.category === "access_security") return item.subjectId;
  if (item.category === "marketing" && features.returns) return item.subjectId;
  return null;
}

/** Widths (0–100) of the overrun bar: spent and the cap on one scale, the forecast past the cap in red (§10.7). */
export function overrunBarWidths(input: { planCents: string; spentCents: string; forecastCents: string }): {
  spent: number;
  cap: number;
  over: number;
} {
  const scale = maxCents(input.planCents, input.forecastCents);
  // Display widths only: the shared percent rounds once from the cents strings.
  const share = (cents: string) => Math.min(100, Math.max(0, Number(percent(cents, scale, 1) ?? "0")));
  const cap = share(input.planCents);
  return { spent: Math.min(share(input.spentCents), cap), cap, over: Math.max(0, share(input.forecastCents) - cap) };
}

function maxCents(a: string, b: string): string {
  return compareCents(a, b) >= 0 ? a : b;
}
