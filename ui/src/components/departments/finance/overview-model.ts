/**
 * Fork (finance): the rules of Genel bakış, the phone summary and Tüm şirketler (doc/business-finance.md §11.1),
 * kept free of React so every state can be tested. Every figure comes from the server (`GET /summary`,
 * `GET /budgets`, `GET /api/me/business-finance/summary`), which computes it with the shared §4 rules; this file only
 * picks, orders and scales what the screens draw: which lines show, how tall a bar is, where a link goes.
 */
import {
  BUSINESS_ATTENTION_KINDS,
  BUSINESS_FINANCE_FEATURES,
  BUSINESS_VERDICTS,
  asOfDay as businessAsOfDay,
  compareCents,
  isBusinessMonth,
  isBusinessTimeZone,
  isCurrentBusinessMonth,
  businessMonthDays,
  percent,
  subtractCents,
  type BusinessAttentionItem,
  type BusinessAttentionKind,
  type BusinessBudgetsAreaView,
  type BusinessBudgetsView,
  type BusinessCents,
  type BusinessDay,
  type BusinessFinanceAccess,
  type BusinessFinanceCompaniesSummary,
  type BusinessFinanceSummary,
  type BusinessMonth,
  type BusinessPercent,
  type BusinessPnlExpenseGroup,
  type BusinessSixMonthsPoint,
  type BusinessVerdict,
  type Company,
  type DecisionCenterItem,
  type PnlResult,
} from "@paperclipai/shared";
import type { CurrentBoardAccess } from "../../../api/access";
import { normalizeCompanyPrefix } from "../../../lib/company-routes";
import { decisionDetailPath } from "../decisions/decision-list-model";
import { areaOpenOverrunCard } from "./budget-model";
import {
  FINANCE_OVERVIEW_PATH,
  FINANCE_PATH,
  FINANCE_SETUP_PAGE,
  FINANCE_SOURCES_PATH,
  currentFinanceMonth,
  type FinanceTone,
} from "./finance-model";

const ZERO = "0";

function isZero(cents: BusinessCents): boolean {
  return compareCents(cents, ZERO) === 0;
}

function isNegative(cents: BusinessCents): boolean {
  return compareCents(cents, ZERO) < 0;
}

/** A display share (0–100) for a bar's width or height; never used for money. */
function barShare(part: BusinessCents | string | null | undefined, whole: BusinessCents | string | null | undefined): number {
  if (part === null || part === undefined || whole === null || whole === undefined) return 0;
  if (compareCents(whole, ZERO) <= 0 || compareCents(part, ZERO) <= 0) return 0;
  const value = Number(percent(part, whole, 1) ?? "0");
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

/** A share percent the server sent ("43"), as a bar width (0–100). */
export function percentWidth(value: BusinessPercent | null | undefined): number {
  const number = Number(value ?? "0");
  if (!Number.isFinite(number)) return 0;
  return Math.min(100, Math.max(0, number));
}

// ---------------------------------------------------------------------------
// The period
// ---------------------------------------------------------------------------

/** The days a month's view covers ("1–27 Kas"); null for a month that has not started yet. */
export function summaryDays(month: BusinessMonth, asOfDay: BusinessDay): { firstDay: BusinessDay; throughDay: BusinessDay } | null {
  const view = businessMonthDays(month, asOfDay);
  return view.throughDay === null ? null : { firstDay: view.firstDay, throughDay: view.throughDay };
}

/** Covered days of the month (the "27" of "Kasım, 27 gün"); 0 before it starts. */
export function summaryDayCount(month: BusinessMonth, asOfDay: BusinessDay): number {
  const days = summaryDays(month, asOfDay);
  return days ? Number(days.throughDay.slice(8, 10)) : 0;
}

/**
 * An empty month: no income, no expense (AI cost included), no product rows and no subscriber counts. The page then
 * says why instead of drawing a table of zeros; freshness and attention stay, because they tell what to fix.
 */
export function summaryIsEmpty(summary: Pick<BusinessFinanceSummary, "pnl" | "products" | "subscribers">): boolean {
  return (
    isZero(summary.pnl.income.totalCents) &&
    isZero(summary.pnl.expense.totalCents) &&
    summary.products.length === 0 &&
    summary.subscribers === null
  );
}

/** Why an empty month is empty: it has not started, its first day has no data yet (today is day 1), or no rows. */
export function emptyMonthReason(month: BusinessMonth, asOfDay: BusinessDay): "future" | "notStarted" | "noData" {
  if (summaryDays(month, asOfDay)) return "noData";
  return isCurrentBusinessMonth(month, asOfDay) ? "notStarted" : "future";
}

// ---------------------------------------------------------------------------
// Fork (finance, polish after phase 1b): the tiles' comparison and the total picture's judgement
// ---------------------------------------------------------------------------

export type OverviewTileComparison =
  /** No comparison at all (a month without a complete day, a future month). */
  | { kind: "none" }
  /** The previous month's figure was zero, so there is no change to show ("karşılaştıracak rakam yok"). */
  | { kind: "noBase"; month: BusinessMonth }
  /** The change against the same days of the previous month; the profit tile also names the previous profit. */
  | { kind: "change"; month: BusinessMonth; percent: BusinessPercent; previousProfitCents: BusinessCents | null };

/**
 * One rule for the income, expense and profit tiles (and the phone's profit card): a change shows only when the server
 * gives one, else every tile says the previous month has nothing to compare with. The profit tile once said "Ekim ayında
 * aynı gün 0 $ idi" where the others said "karşılaştıracak rakam yok" for the same empty month.
 */
export function overviewTileComparison(
  comparison: BusinessFinanceSummary["comparison"],
  tile: "income" | "expense" | "profit",
): OverviewTileComparison {
  if (!comparison) return { kind: "none" };
  const value =
    tile === "income" ? comparison.incomeChangePercent : tile === "expense" ? comparison.expenseChangePercent : comparison.profitChangePercent;
  if (value === null) return { kind: "noBase", month: comparison.previousMonth };
  return { kind: "change", month: comparison.previousMonth, percent: value, previousProfitCents: tile === "profit" ? comparison.previousProfitCents : null };
}

/**
 * Whether a revenue source delivered the month's subscription data: Adapty's subscriber counts, or any subscription income
 * line. Without it the total ratio is 0 and "Yeni abone kazanımı kendi parasını çıkarmıyor" would blame the spend for
 * data that never came, so the paragraph says the data is missing instead of judging.
 */
export function summaryHasRevenueData(summary: Pick<BusinessFinanceSummary, "subscribers" | "pnl">): boolean {
  const income = summary.pnl.income;
  if (summary.subscribers !== null) return true;
  return [income.customersPaidCents, income.storeTaxCents, income.refundsCents, income.storeCommissionCents].some((cents) => !isZero(cents));
}

// ---------------------------------------------------------------------------
// The breakdown (PnlBreakdown)
// ---------------------------------------------------------------------------

export type PnlIncomeLineKey =
  | "customersPaid"
  | "storeTax"
  | "refunds"
  | "storeCommission"
  | "subscriptionNet"
  | "subscriptionGross"
  | "subscriptionNetInfo"
  | "newSubscriptions"
  | "renewals"
  | "unknownKind"
  | "inAppAds"
  | "otherIncome";

export interface PnlIncomeLine {
  key: PnlIncomeLineKey;
  cents: BusinessCents;
  /** "main": a line of its own; "sub": indented under the line above; "subtotal": the subscription total. */
  level: "main" | "sub" | "subtotal";
  /** Share of the subscription total: the new and renewal split only. */
  sharePercent?: BusinessPercent | null;
  /** In-app ad income: estimated ("Tahmini · ay sonunda kesinleşir"), final ("Kesin"), or null (nothing entered). */
  certainty?: "estimated" | "final" | null;
  /** Gross basis: the line is listed but not added to the total. */
  outsideTotal?: boolean;
}

/**
 * §4.1 rules 1–3 as lines: customers paid, the three deductions (always ≤ 0), the subscription total of the basis,
 * the new and renewal split (an unknown kind only when not zero), in-app ad income with its certainty and other
 * income when not zero. On the gross basis the deductions are listed but not subtracted and the net figure follows
 * as an information line (the screen also shows the gross warning).
 */
export function pnlIncomeLines(pnl: Pick<PnlResult, "income" | "basis">): PnlIncomeLine[] {
  const income = pnl.income;
  const gross = pnl.basis === "gross";
  const lines: PnlIncomeLine[] = [
    { key: "customersPaid", cents: income.customersPaidCents, level: "main" },
    { key: "storeTax", cents: income.storeTaxCents, level: "sub", outsideTotal: gross },
    { key: "refunds", cents: income.refundsCents, level: "sub", outsideTotal: gross },
    { key: "storeCommission", cents: income.storeCommissionCents, level: "sub", outsideTotal: gross },
    gross
      ? { key: "subscriptionGross", cents: income.subscriptionTotalCents, level: "subtotal" }
      : { key: "subscriptionNet", cents: income.subscriptionTotalCents, level: "subtotal" },
  ];
  if (gross) lines.push({ key: "subscriptionNetInfo", cents: income.subscriptionNetCents, level: "sub", outsideTotal: true });
  lines.push(
    { key: "newSubscriptions", cents: income.split.newCents, level: "sub", sharePercent: income.split.newPercent },
    { key: "renewals", cents: income.split.renewalCents, level: "sub", sharePercent: income.split.renewalPercent },
  );
  if (!isZero(income.split.unknownCents)) lines.push({ key: "unknownKind", cents: income.split.unknownCents, level: "sub" });
  lines.push({
    key: "inAppAds",
    cents: income.inAppAdsCents,
    level: "main",
    certainty: income.inAppAdsEstimated ? "estimated" : isZero(income.inAppAdsCents) ? null : "final",
  });
  if (!isZero(income.otherIncomeCents)) lines.push({ key: "otherIncome", cents: income.otherIncomeCents, level: "main" });
  return lines;
}

export interface PnlExpenseRow {
  /** `group:<group>`, or the line's key (`ad_spend:<areaId>`, a ledger category, `ai_agents`). */
  id: string;
  kind: "group" | "line";
  group: BusinessPnlExpenseGroup;
  /** A line's key: a ledger category, `ad_spend:<areaId>` or `ai_agents`. */
  lineKey?: string;
  /** The server's label (an area's own name on its ad-spend line). */
  label?: string;
  cents: BusinessCents;
  /** Share of the total expense (groups only). */
  sharePercent?: BusinessPercent | null;
}

/** Groups drawn even at zero: the drafts' four, and salaries and fixed costs, which the server sends only when switched on. */
const ALWAYS_SHOWN_GROUPS: ReadonlySet<BusinessPnlExpenseGroup> = new Set<BusinessPnlExpenseGroup>([
  "marketing",
  "servers",
  "ai_agents",
  "tools",
  "salaries",
  "fixed_other",
]);

/**
 * §4.1 rule 4 as rows: each group of the server's order with its share, then its lines that are not zero
 * (marketing always lists them: ad spend per area, creative, store page, content; another group only when more than
 * one line carries money). "Diğer giderler" shows only when it is not zero.
 */
export function pnlExpenseRows(expense: PnlResult["expense"]): PnlExpenseRow[] {
  const rows: PnlExpenseRow[] = [];
  for (const group of expense.groups) {
    if (!ALWAYS_SHOWN_GROUPS.has(group.group) && isZero(group.cents)) continue;
    rows.push({ id: `group:${group.group}`, kind: "group", group: group.group, cents: group.cents, sharePercent: group.sharePercent });
    const lines = group.lines.filter((line) => !isZero(line.cents));
    if (group.group === "marketing" ? lines.length === 0 : lines.length < 2) continue;
    for (const line of lines) {
      rows.push({ id: line.key, kind: "line", group: group.group, lineKey: line.key, label: line.label, cents: line.cents });
    }
  }
  return rows;
}

/** The text key of an expense line in `financeOverview.lines`; null when the line carries its own name (an area's ad spend). */
export function expenseLineTextKey(lineKey: string): string | null {
  return lineKey.startsWith("ad_spend:") ? null : lineKey;
}

/** Salaries and fixed costs are in the P&L only while switched on (§4.1 rule 4): the server then sends their group. */
export function pnlSwitches(expense: PnlResult["expense"]): { salaries: boolean; fixedCosts: boolean } {
  return {
    salaries: expense.groups.some((group) => group.group === "salaries"),
    fixedCosts: expense.groups.some((group) => group.group === "fixed_other"),
  };
}

// ---------------------------------------------------------------------------
// Products (ProductContribution)
// ---------------------------------------------------------------------------

export interface ProductContributionRow {
  id: string;
  /** Null for the "Ortak giderler" row. */
  name: string | null;
  shared: boolean;
  /** Null: "—" (the shared row without income). */
  incomeCents: BusinessCents | null;
  directCents: BusinessCents;
  lines: Array<{ key: string; label: string; cents: BusinessCents }>;
  contributionCents: BusinessCents;
  sharePercent: BusinessPercent | null;
}

/** §4.1.1 as rows: each product, then "Ortak giderler" (rows without a product and the AI line); Σ = profit. */
export function productContributionRows(summary: Pick<BusinessFinanceSummary, "products" | "shared">): ProductContributionRow[] {
  const rows: ProductContributionRow[] = summary.products.map((product) => ({
    id: product.projectId,
    name: product.name,
    shared: false,
    incomeCents: product.incomeCents,
    directCents: product.directCents,
    lines: product.directLines,
    contributionCents: product.contributionCents,
    sharePercent: product.sharePercent,
  }));
  const shared = summary.shared;
  if (!isZero(shared.costCents) || !isZero(shared.incomeCents)) {
    rows.push({
      id: "shared",
      name: null,
      shared: true,
      incomeCents: isZero(shared.incomeCents) ? null : shared.incomeCents,
      directCents: shared.costCents,
      lines: shared.lines,
      contributionCents: subtractCents(shared.incomeCents, shared.costCents),
      sharePercent: null,
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Six months (SixMonthsChart) and the companies' profit bars
// ---------------------------------------------------------------------------

export interface SixMonthsBar extends BusinessSixMonthsPoint {
  /** Height of the income and the expense bar, as a share (0–100) of the six months' largest bar. */
  incomeHeight: number;
  expenseHeight: number;
}

/** The six months with bar heights on one scale (a negative income draws no bar). */
export function sixMonthsBars(points: readonly BusinessSixMonthsPoint[]): SixMonthsBar[] {
  let max: BusinessCents = ZERO;
  for (const point of points) {
    if (compareCents(point.incomeCents, max) > 0) max = point.incomeCents;
    if (compareCents(point.expenseCents, max) > 0) max = point.expenseCents;
  }
  return points.map((point) => ({
    ...point,
    incomeHeight: barShare(point.incomeCents, max),
    expenseHeight: barShare(point.expenseCents, max),
  }));
}

function absCents(cents: BusinessCents): BusinessCents {
  return isNegative(cents) ? subtractCents(ZERO, cents) : cents;
}

/** "iki grafik aynı ölçekte": the largest profit or loss of every company's six months. */
export function profitScale(companies: BusinessFinanceCompaniesSummary["companies"]): BusinessCents {
  let max: BusinessCents = ZERO;
  for (const company of companies) {
    for (const point of company.sixMonths ?? []) {
      const size = absCents(point.profitCents);
      if (compareCents(size, max) > 0) max = size;
    }
  }
  return max;
}

export interface ProfitBar {
  month: BusinessMonth;
  profitCents: BusinessCents;
  negative: boolean;
  /** Share (0–100) of the common scale. */
  height: number;
}

export function profitBars(points: ReadonlyArray<{ month: BusinessMonth; profitCents: BusinessCents }>, scale: BusinessCents): ProfitBar[] {
  return points.map((point) => ({
    month: point.month,
    profitCents: point.profitCents,
    negative: isNegative(point.profitCents),
    height: barShare(absCents(point.profitCents), scale),
  }));
}

/**
 * How a company's chart is drawn: bars up from the zero line (no loss month), down from it (no profit month, the
 * draft's loss chart), or both ways around a middle zero line when the months are mixed.
 */
export function profitChartMode(points: ReadonlyArray<{ profitCents: BusinessCents }>): "up" | "down" | "mixed" {
  const losses = points.some((point) => isNegative(point.profitCents));
  const profits = points.some((point) => compareCents(point.profitCents, ZERO) > 0);
  if (!losses) return "up";
  return profits ? "mixed" : "down";
}

export type ProfitTrend = "profitUp" | "profitDown" | "lossShrinking" | "lossGrowing" | "flat";

/**
 * The card's pill ("Kâr artıyor", "Zarar küçülüyor"): the first month against the last whole one. A month still
 * running is left out, so the first days of a month never read as a fall.
 */
export function profitTrend(points: ReadonlyArray<{ profitCents: BusinessCents }>, lastIsPartial: boolean): ProfitTrend | null {
  const whole = lastIsPartial ? points.slice(0, -1) : points;
  if (whole.length < 2) return null;
  const first = whole[0]!.profitCents;
  const last = whole[whole.length - 1]!.profitCents;
  const change = compareCents(last, first);
  if (change === 0) return "flat";
  if (!isNegative(last)) return change > 0 ? "profitUp" : "profitDown";
  return change > 0 ? "lossShrinking" : "lossGrowing";
}

export const PROFIT_TREND_TONE: Record<ProfitTrend, FinanceTone> = {
  profitUp: "ok",
  profitDown: "warn",
  lossShrinking: "neutral",
  lossGrowing: "danger",
  flat: "neutral",
};

// ---------------------------------------------------------------------------
// Attention ("Dikkat isteyenler")
// ---------------------------------------------------------------------------

/** Kinds whose content belongs to a later phase (§11.3): hidden until that feature ships. */
const ATTENTION_FEATURE: Partial<Record<BusinessAttentionKind, keyof BusinessFinanceAccess["features"]>> = {
  stop_card: "returns",
  unmapped_spend: "returns",
};

/** The pill of an attention item: the drafts' "Bütçe ve para", "Pazarlama" and "Veri". */
export type AttentionGroup = "budget" | "marketing" | "data";
export const ATTENTION_GROUPS: Record<BusinessAttentionKind, AttentionGroup> = {
  source_error: "data",
  budget_overrun: "budget",
  stop_card: "marketing",
  source_late: "data",
  source_expiring: "data",
  missing_invoice: "data",
  budget_warn: "budget",
  fx_estimated: "data",
  unmapped_spend: "marketing",
};

export type AttentionAction =
  | "openCard"
  | "openSources"
  | "openFlow"
  | "openBudget"
  | "enterExpense"
  | "openRates"
  | "openEstimated"
  | "openReturns"
  | "openMapping";

const ATTENTION_ACTIONS: Record<BusinessAttentionKind, AttentionAction> = {
  source_error: "openSources",
  budget_overrun: "openBudget",
  stop_card: "openReturns",
  source_late: "openSources",
  source_expiring: "openFlow",
  missing_invoice: "enterExpense",
  budget_warn: "openBudget",
  fx_estimated: "openRates",
  unmapped_spend: "openMapping",
};

const KIND_ORDER = new Map<string, number>(BUSINESS_ATTENTION_KINDS.map((kind, index) => [kind, index] as const));

/** The items to draw: phase-gated kinds left out, most severe first, then in the §4.1.4 kind order (stable). */
export function visibleAttention(
  items: readonly BusinessAttentionItem[],
  features: Partial<BusinessFinanceAccess["features"]> | null | undefined,
): BusinessAttentionItem[] {
  return items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => {
      if (!KIND_ORDER.has(item.kind)) return false;
      const feature = ATTENTION_FEATURE[item.kind];
      return !feature || features?.[feature] === true;
    })
    .sort((a, b) => {
      const severity = (a.item.severity === "high" ? 0 : 1) - (b.item.severity === "high" ? 0 : 1);
      if (severity !== 0) return severity;
      const kind = (KIND_ORDER.get(a.item.kind) ?? 0) - (KIND_ORDER.get(b.item.kind) ?? 0);
      return kind !== 0 ? kind : a.index - b.index;
    })
    .map(({ item }) => item);
}

/** Kayıtlar's path, with or without a query or fragment (`/finance/entries?new=expense&recurringKey=…`). */
const ENTRIES_LINK = /^\/finance\/entries(?:[?#]|$)/;

/**
 * A card waiting for an answer opens in the Decision Center; everything else names its own action. Rows priced with a
 * last-known rate lead to Kayıtlar's estimated rows (`finance/entries?estimated=1`, decision 7 of the phase-1b
 * integration); an older server's link to Ayarlar › Kurlar keeps "Kurları aç", so the label always fits the link.
 */
export function attentionAction(item: Pick<BusinessAttentionItem, "kind" | "link">): AttentionAction {
  if (item.link.interactionId) return "openCard";
  if (item.kind === "fx_estimated" && ENTRIES_LINK.test(item.link.path)) return "openEstimated";
  return ATTENTION_ACTIONS[item.kind];
}

/** Company-relative pages a server link may name (anything else is not followed). */
const SAFE_LINK = /^\/(?:finance|decision-center)(?:[/?#][^\s\\]*)?$/;

/** Only a company-relative Finans or Decision Center path the server named; never an outside address. */
export function safeFinanceLink(path: string | null | undefined): string | null {
  if (typeof path !== "string" || path.includes("//") || !SAFE_LINK.test(path)) return null;
  return path;
}

/**
 * A Kayıtlar link of a month other than the current one opens that month (`?month=`), so a past month's missing
 * invoice finds its reminder and its estimated rows are the ones listed; a month the server named itself stays.
 */
function withLedgerMonth(path: string, month: BusinessMonth | null | undefined): string {
  if (!month || !isBusinessMonth(month) || !ENTRIES_LINK.test(path)) return path;
  const hashAt = path.indexOf("#");
  const hash = hashAt >= 0 ? path.slice(hashAt) : "";
  const beforeHash = hashAt >= 0 ? path.slice(0, hashAt) : path;
  const queryAt = beforeHash.indexOf("?");
  const params = new URLSearchParams(queryAt >= 0 ? beforeHash.slice(queryAt + 1) : "");
  if (params.has("month")) return path;
  params.set("month", month);
  return `${queryAt >= 0 ? beforeHash.slice(0, queryAt) : beforeHash}?${params.toString()}${hash}`;
}

/**
 * Where an item's action goes: its open card in the Decision Center, else the page the server named; null: none.
 * `month`: the month the list belongs to when it is not the current one (`attentionLinkMonth`).
 */
export function attentionHref(item: Pick<BusinessAttentionItem, "link">, options: { month?: BusinessMonth | null } = {}): string | null {
  const interactionId = item.link.interactionId;
  if (typeof interactionId === "string" && interactionId.trim()) {
    return decisionDetailPath({ subjectKind: "interaction", subjectId: interactionId });
  }
  const path = safeFinanceLink(item.link.path);
  return path ? withLedgerMonth(path, options.month) : null;
}

/** The month an attention list's ledger links carry: the summary's own month unless it is the current one (null). */
export function attentionLinkMonth(summary: Pick<BusinessFinanceSummary, "month" | "asOfDay">): BusinessMonth | null {
  return summary.month === currentFinanceMonth(summary.asOfDay) ? null : summary.month;
}

// ---------------------------------------------------------------------------
// The phone summary (FinancePhoneSummary)
// ---------------------------------------------------------------------------

/**
 * The cards of open money decisions (budget requests, overruns, stop cards): their interactions, read from
 * `GET /budgets` (each area's open links and its next month's request) and from the attention items that link a card.
 * Connection requests are not money decisions; they stay in the Decision Center.
 */
export function moneyCardInteractionIds(input: {
  budgets?: Pick<BusinessBudgetsView, "areas"> | null;
  attention?: readonly BusinessAttentionItem[] | null;
}): Set<string> {
  const ids = new Set<string>();
  for (const area of input.budgets?.areas ?? []) {
    for (const link of area.openLinks) {
      if (link.state === "open" && link.kind !== "connection_request" && link.interactionId) ids.add(link.interactionId);
    }
    if (area.next.requested?.interactionId) ids.add(area.next.requested.interactionId);
  }
  for (const item of input.attention ?? []) {
    if (item.link.interactionId) ids.add(item.link.interactionId);
  }
  return ids;
}

/** "Kararlar": the viewer's open Decision Center cards that are money decisions of Finans, in the center's order. */
export function phoneMoneyCards(items: readonly DecisionCenterItem[], ids: ReadonlySet<string>): DecisionCenterItem[] {
  return items.filter(
    (item) => item.subjectKind === "interaction" && ids.has(item.subjectId) && (item.viewerCanAnswer ?? item.isMine),
  );
}

export interface PhoneBudgetAlert {
  area: BusinessBudgetsAreaView;
  /** The area's open overrun card, when one waits. */
  interactionId: string | null;
  /** Other areas that will overrun too. */
  others: number;
}

/**
 * The amber line under the budget bar: the area that fills soonest (§4.3 `will_exceed`), with the open overrun card of
 * the budget's own month (an earlier month's card left open is not this month's, review 1b #8).
 */
export function phoneBudgetAlert(
  budgets: (Pick<BusinessBudgetsView, "areas"> & { month?: BusinessMonth }) | null | undefined,
): PhoneBudgetAlert | null {
  const over = (budgets?.areas ?? []).filter((area) => area.paceStatus === "will_exceed");
  if (over.length === 0) return null;
  const sorted = [...over].sort((a, b) => {
    if (a.fillDay && b.fillDay && a.fillDay !== b.fillDay) return a.fillDay < b.fillDay ? -1 : 1;
    if (a.fillDay && !b.fillDay) return -1;
    if (!a.fillDay && b.fillDay) return 1;
    return compareCents(b.overByCents ?? ZERO, a.overByCents ?? ZERO);
  });
  const area = sorted[0]!;
  return { area, interactionId: areaOpenOverrunCard(area, budgets?.month ?? null), others: over.length - 1 };
}

/**
 * How the phone words the budget block (review 1b #20): a past month's budget is a result ("Ay sonu", "doldu",
 * "aştı"), not a forecast or a day still to come; an area that already reached its plan "doldu" in any month.
 */
export function phoneBudgetWording(
  budgets: Pick<BusinessBudgetsView, "month" | "asOfDay">,
  alert: Pick<PhoneBudgetAlert, "area"> | null,
): { past: boolean; alert: "filled" | "fillsOn" | "overPast" | "noDay" | null } {
  const past = budgets.month < currentFinanceMonth(budgets.asOfDay);
  if (!alert) return { past, alert: null };
  if (alert.area.filled && alert.area.fillDay) return { past, alert: "filled" };
  if (past) return { past, alert: "overPast" };
  return { past, alert: alert.area.fillDay ? "fillsOn" : "noDay" };
}

/** "Bütçeyi aç" from the phone opens Bütçe on the budget's own month (no `month` for the current one). */
export function phoneBudgetHref(budgetPath: string, budgets: Pick<BusinessBudgetsView, "month" | "asOfDay"> | null | undefined): string {
  if (!budgets || budgets.month === currentFinanceMonth(budgets.asOfDay)) return budgetPath;
  return `${budgetPath}?${new URLSearchParams({ month: budgets.month }).toString()}`;
}

/** The marketing budget bar: spent against the month's plan (0 without a plan). */
export function budgetSpentShare(totals: Pick<BusinessBudgetsView["totals"], "planCents" | "spentCents">): number {
  return barShare(totals.spentCents, totals.planCents);
}

/** A bar share for a company card's marketing line (spent against the plan). */
export function spentShare(spentCents: BusinessCents, planCents: BusinessCents): number {
  return barShare(spentCents, planCents);
}

// ---------------------------------------------------------------------------
// Tüm şirketler (FinanceCompaniesPage) and the header's link to it
// ---------------------------------------------------------------------------

/**
 * The live companies the person owns, the rule `GET /api/me/business-finance/summary` applies (§6.3.7): active owner
 * memberships, archived companies left out. The implicit local board without a membership list owns every live
 * company (local_trusted gives it an owner row in each).
 */
export function ownedLiveCompanyIds(
  access: Pick<CurrentBoardAccess, "source" | "memberships"> | null | undefined,
  companies: ReadonlyArray<Pick<Company, "id" | "status">> | null | undefined,
): string[] {
  if (!access) return [];
  const live = (companies ?? []).filter((company) => company.status !== "archived").map((company) => company.id);
  if (!Array.isArray(access.memberships)) return access.source === "local_implicit" ? live : [];
  const owned = new Set(
    access.memberships
      .filter((membership) => membership.status === "active" && membership.membershipRole === "owner")
      .map((membership) => membership.companyId),
  );
  return live.filter((id) => owned.has(id));
}

/** The header's "Tüm şirketler" link: an owner of this company who owns at least one more live company. */
export function showsAllCompaniesLink(
  role: BusinessFinanceAccess["role"] | null | undefined,
  ownedCompanyIds: readonly string[],
): boolean {
  return role === "owner" && ownedCompanyIds.length > 1;
}

/** A company's own page: the prefix in front opens that company (the layout follows it). */
export function companyPagePath(issuePrefix: string | null | undefined, path: string): string | null {
  if (!issuePrefix || !issuePrefix.trim()) return null;
  return `/${encodeURIComponent(normalizeCompanyPrefix(issuePrefix))}${path}`;
}

/** "Kurulumu başlat": Kurulum once it exists, else the module's root (owners land on their first page). */
export function companySetupPath(issuePrefix: string | null | undefined): string | null {
  return companyPagePath(issuePrefix, FINANCE_SETUP_PAGE ?? FINANCE_PATH);
}

export function companyOverviewPath(issuePrefix: string | null | undefined): string | null {
  return companyPagePath(issuePrefix, FINANCE_OVERVIEW_PATH);
}

export function companySourcesPath(issuePrefix: string | null | undefined): string | null {
  return companyPagePath(issuePrefix, FINANCE_SOURCES_PATH);
}

export function companyDecisionsPath(issuePrefix: string | null | undefined): string | null {
  return companyPagePath(issuePrefix, "/decision-center");
}

export type CompanyDataHealth = { kind: "error" | "late"; count: number; tone: FinanceTone } | { kind: "ok"; count: 0; tone: FinanceTone };

/** The "Veri" pill: sources in Hata first, then late ones, else "Güncel". */
export function companyDataHealth(health: { lateSources: number; errorSources: number } | null | undefined): CompanyDataHealth {
  if (health && health.errorSources > 0) return { kind: "error", count: health.errorSources, tone: "danger" };
  if (health && health.lateSources > 0) return { kind: "late", count: health.lateSources, tone: "warn" };
  return { kind: "ok", count: 0, tone: "ok" };
}

/** Companies with Finance on first (in the server's order), then the ones still to set up. */
export function orderCompanies<T extends { enabled: boolean }>(companies: readonly T[]): T[] {
  return [...companies.filter((company) => company.enabled), ...companies.filter((company) => !company.enabled)];
}

/**
 * Fork (finance, phase-2 integration): the "Reklamın getirisi" column of Tüm şirketler shows once returns ship and the
 * server sends the figure (`adReturn30` on a company's row; null while that company has no 30-day value yet). A summary
 * that carries no `adReturn30` at all draws no column of dashes.
 */
export function companiesShowAdReturn(
  companies: BusinessFinanceCompaniesSummary["companies"],
  features: { returns: boolean } = BUSINESS_FINANCE_FEATURES,
): boolean {
  return features.returns && companies.some((company) => company.adReturn30 !== undefined);
}

export interface CompanyAdReturnLine {
  /** The month's 30-day return of the ads (`adReturn30`); null while the company has no 30-day value yet. */
  ratio: string | null;
  /** The month's verdict counts with a value above zero, in the verdict order; null when the row carries none. */
  verdicts: Array<{ verdict: BusinessVerdict; count: number }> | null;
}

/**
 * Fork (finance, phase-2 integration): a company card's "Reklamın getirisi (30 günde her 1 $)" line with its verdict
 * counts (draft FinansSirketler: "4 Kârlı · 1 Sınırda · …"), from the row's `adReturn30` and `verdictCounts`, which the
 * all-companies read fills for a company with Finans on (§6.3.7). Null when the row carries neither.
 */
export function companyAdReturnLine(
  company: Pick<BusinessFinanceCompaniesSummary["companies"][number], "adReturn30" | "verdictCounts">,
): CompanyAdReturnLine | null {
  if (company.adReturn30 === undefined && company.verdictCounts === undefined) return null;
  const counts = company.verdictCounts;
  const verdicts = counts
    ? BUSINESS_VERDICTS.map((verdict) => ({ verdict, count: counts[verdict] ?? 0 })).filter((entry) => entry.count > 0)
    : null;
  return { ratio: company.adReturn30 ?? null, verdicts };
}

/** The six months' range of the cards ("Haziran–Kasım 2026"): the first and last month any company has. */
export function companiesMonthRange(companies: BusinessFinanceCompaniesSummary["companies"]): { from: BusinessMonth; to: BusinessMonth } | null {
  let from: BusinessMonth | null = null;
  let to: BusinessMonth | null = null;
  for (const company of companies) {
    for (const point of company.sixMonths ?? []) {
      if (from === null || point.month < from) from = point.month;
      if (to === null || point.month > to) to = point.month;
    }
  }
  return from && to ? { from, to } : null;
}

/**
 * "Yesterday" in this browser's time zone: the period menu of Tüm şirketler, which spans companies whose finance time
 * zones may differ (each company's own figures still end at its own `throughDay`).
 */
export function browserAsOfDay(now: Date = new Date()): BusinessDay {
  let zone = "UTC";
  try {
    const resolved = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isBusinessTimeZone(resolved)) zone = resolved;
  } catch {
    zone = "UTC";
  }
  return businessAsOfDay(now, zone);
}

/** The latest covered day among the companies with Finance on (their finance time zones may differ by a day). */
export function companiesThroughDay(companies: BusinessFinanceCompaniesSummary["companies"]): BusinessDay | null {
  let latest: BusinessDay | null = null;
  for (const company of companies) {
    const day = company.pnl?.throughDay ?? null;
    if (day && (latest === null || day > latest)) latest = day;
  }
  return latest;
}

// ---------------------------------------------------------------------------
// Phone width
// ---------------------------------------------------------------------------

/** Below 768 px Genel bakış becomes the phone summary (the app's mobile breakpoint, `SidebarContext`). */
export const FINANCE_PHONE_MEDIA_QUERY = "(max-width: 767px)";
