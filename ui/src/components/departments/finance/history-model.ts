/**
 * Fork (finance, phase 2): the rules of the phase-2 screens that sit on pages of phase 1 (doc/business-finance.md
 * §4.5, §4.8, §10.4, §11.1, §11.3): Bütçe's history table (expected against actual per approved request), the stop
 * card's money block in the Decision Center, Ayarlar's verdict counts and the phone's Getiri block. Free of React so
 * each state is tested. Every figure comes from the server (`GET /budgets`, `GET /decision-links/:id`, `GET /returns`),
 * which computes it with the shared §4 rules; this file only orders rows, picks words and scales display bars.
 */
import {
  BUSINESS_FINANCE_FEATURES,
  BUSINESS_VERDICTS,
  compareCents,
  compareDecimal,
  isBusinessTimeZone,
  localDay,
  percent,
  requestResult,
  summarizeRequestResults,
  type BusinessBudgetsView,
  type BusinessDay,
  type BusinessDecisionMoneyBlock,
  type BusinessRatio,
  type BusinessRequestResult,
  type BusinessReturnsView,
  type BusinessVerdict,
  type DecisionCenterItem,
  type DecisionHistoryItem,
} from "@paperclipai/shared";
import { financeDecisionInteractionId } from "./budget-model";
import type { FinanceTone } from "./finance-model";

// ---------------------------------------------------------------------------
// Bütçe: earlier requests, expected against actual (§4.8)
// ---------------------------------------------------------------------------

export type BudgetHistoryRow = BusinessBudgetsView["history"][number];

/** The result pill's tone: met green, partly met amber, missed red, running violet, the rest grey (the draft's colours). */
export const REQUEST_RESULT_TONE: Record<BusinessRequestResult, FinanceTone> = {
  met: "ok",
  partial: "warn",
  missed: "danger",
  running: "progress",
  not_started: "neutral",
  not_evaluated: "neutral",
};

/** The draft's order: the budget month, oldest first; within a month the earlier decision, then the area's name. */
export function budgetHistoryRows(history: readonly BudgetHistoryRow[]): BudgetHistoryRow[] {
  return [...history].sort(
    (a, b) =>
      a.month.localeCompare(b.month) ||
      (a.decidedAt ?? "").localeCompare(b.decidedAt ?? "") ||
      a.areaName.localeCompare(b.areaName, "tr") ||
      a.budgetId.localeCompare(b.budgetId),
  );
}

/**
 * "Sonuçlanan 2 istek: 1 tuttu · 1 kısmen": settled requests only (met, partly met, missed). The server's
 * `historySummary` when it sends one, else the shared count over the rows.
 */
export function budgetHistorySummary(
  view: Pick<BusinessBudgetsView, "history" | "historySummary">,
): ReturnType<typeof summarizeRequestResults> {
  return view.historySummary ?? summarizeRequestResults(view.history.map((row) => row.result));
}

/** The evaluated targets a request named (§4.8: only these two count); none is "Hedef yazılmadı". */
export function budgetHistoryTargets(expected: BudgetHistoryRow["expected"]): { subscribers: number | null; ratio60Min: BusinessRatio | null } {
  return {
    subscribers: typeof expected.newSubscribersPerMonth === "number" ? expected.newSubscribersPerMonth : null,
    ratio60Min: typeof expected.ratio60Min === "string" && expected.ratio60Min.length > 0 ? expected.ratio60Min : null,
  };
}

/**
 * The day a request's 60-day result becomes final: the server's `finalOn`, else the shared rule's (`requestResult`'s
 * `finalOn`, the month's last day + 60).
 */
export function budgetHistoryFinalDay(row: Pick<BudgetHistoryRow, "month" | "expected" | "actual" | "finalOn">, asOfDay: BusinessDay): BusinessDay {
  return row.finalOn ?? requestResult({ budget: { month: row.month, expected: row.expected }, actuals: row.actual, asOfDay }).finalOn;
}

/** What the "Gerçekleşen" cell explains after the figures, from the server's result. */
export type BudgetHistoryExplanation =
  | { kind: "notStarted" }
  | { kind: "running"; finalDay: BusinessDay }
  | { kind: "notEvaluatedNoTarget" }
  | { kind: "notEvaluated" }
  | { kind: "missed" }
  | { kind: "partial"; missed: "both" | "subscribers" | "ratio" }
  | { kind: "met" };

/**
 * The sentence under a request's figures. A partly met request says which target fell short: the result is the
 * server's (§4.8 rules 5–6); the screen only names the target it compared, with the same inclusive comparisons.
 */
export function budgetHistoryExplanation(row: BudgetHistoryRow, asOfDay: BusinessDay): BudgetHistoryExplanation {
  const targets = budgetHistoryTargets(row.expected);
  switch (row.result) {
    case "not_started":
      return { kind: "notStarted" };
    case "running":
      return { kind: "running", finalDay: budgetHistoryFinalDay(row, asOfDay) };
    case "not_evaluated":
      return targets.subscribers === null && targets.ratio60Min === null ? { kind: "notEvaluatedNoTarget" } : { kind: "notEvaluated" };
    case "missed":
      return { kind: "missed" };
    case "met":
      return { kind: "met" };
    case "partial": {
      const subscribersShort =
        targets.subscribers !== null && (row.actual.newSubscribers === null || row.actual.newSubscribers < targets.subscribers);
      const ratioShort =
        targets.ratio60Min !== null && (row.actual.ratio60 === null || compareDecimal(row.actual.ratio60, targets.ratio60Min) < 0);
      return { kind: "partial", missed: subscribersShort && ratioShort ? "both" : subscribersShort ? "subscribers" : "ratio" };
    }
  }
}

/**
 * The calendar day of an instant in this browser's time zone (a decision's day; `GET /budgets` sends no finance time
 * zone, and marketing deciders cannot read the settings). Null for a missing or unreadable instant.
 */
export function instantDay(iso: string | null | undefined): BusinessDay | null {
  if (!iso) return null;
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;
  let zone = "UTC";
  try {
    const resolved = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isBusinessTimeZone(resolved)) zone = resolved;
  } catch {
    zone = "UTC";
  }
  return localDay(instant, zone);
}

// ---------------------------------------------------------------------------
// The stop card's money block (§10.4)
// ---------------------------------------------------------------------------

export type StopRatioKey = "d7" | "d30" | "d60";
export const STOP_RATIO_KEYS: readonly StopRatioKey[] = ["d7", "d30", "d60"];

export interface StopRatioBar {
  key: StopRatioKey;
  ratio: BusinessRatio | null;
  /** Height as a share (0–100) of the chart's scale; 0 for a ratio not measured yet. */
  height: number;
  /** Below the target ("hedef çizgisinin altında"); null when not measured. */
  below: boolean | null;
}

function maxDecimal(values: readonly string[]): string {
  return values.reduce((max, value) => (compareDecimal(value, max) > 0 ? value : max), "0");
}

/** A display share (0–100) of a ratio on the chart's scale, through the shared percent (rounded once). */
function displayShare(value: string, scale: string): number {
  if (compareDecimal(scale, "0") <= 0 || compareDecimal(value, "0") <= 0) return 0;
  const share = Number(percent(value, scale, 1) ?? "0");
  return Number.isFinite(share) ? Math.min(100, Math.max(0, share)) : 0;
}

/**
 * The draft's chart "Her 1 $ kaç $ getirdi": the 7-, 30- and 60-day returns as bars on one scale with the target line
 * (the target or the largest value, whichever is higher, is the top). Display only; the ratios are the server's.
 */
export function stopRatioChart(
  ratios: Record<StopRatioKey, BusinessRatio | null>,
  target: BusinessRatio,
): { bars: StopRatioBar[]; targetHeight: number } {
  const measured = STOP_RATIO_KEYS.map((key) => ratios[key]).filter((value): value is string => value !== null);
  const scale = maxDecimal([target, ...measured]);
  return {
    bars: STOP_RATIO_KEYS.map((key) => {
      const ratio = ratios[key];
      return {
        key,
        ratio,
        height: ratio === null ? 0 : displayShare(ratio, scale),
        below: ratio === null ? null : compareDecimal(ratio, target) < 0,
      };
    }),
    targetHeight: displayShare(target, scale),
  };
}

export type StopAnswer = { kind: "stopped" } | { kind: "kept"; reopenDay: BusinessDay | null } | { kind: "ended" } | null;

/**
 * How an answered stop card ended (§10.4): "Durdur" (approved, `answer: "stop"`), "Devam et" (rejected or a change
 * request, `answer: "keep"`, with the day a new card may open), or an ending without an answer (expired, cancelled).
 * The server's `answer` decides when it sends one; null while the card is open.
 */
export function stopAnswer(
  state: BusinessDecisionMoneyBlock["state"],
  stop: Pick<NonNullable<BusinessDecisionMoneyBlock["stop"]>, "answer" | "reopenAfter">,
): StopAnswer {
  if (state === "open") return null;
  const kept = { kind: "kept" as const, reopenDay: instantDay(stop.reopenAfter ?? null) };
  if (stop.answer === "stop") return { kind: "stopped" };
  if (stop.answer === "keep") return kept;
  if (state === "approved") return { kind: "stopped" };
  if (state === "rejected" || state === "changes_requested") return kept;
  return { kind: "ended" };
}

/** The line under the chart: every measured point below the target ("all", with how many), only the 60-day one, or none. */
export function stopBelowTarget(bars: readonly StopRatioBar[]): { kind: "all"; count: number } | { kind: "d60" } | null {
  const measured = bars.filter((bar) => bar.below !== null);
  if (measured.length === 0) return null;
  if (measured.every((bar) => bar.below)) return { kind: "all", count: measured.length };
  return bars.find((bar) => bar.key === "d60")?.below ? { kind: "d60" } : null;
}

/**
 * A finance card that its route sends to the company's owners (polish after phase 1b): a routed card (it has a route)
 * of a finance category (`financeDecisionInteractionId`) with no room. Budget, overrun and connection cards name the
 * owners explicitly (§10.1), and a stop card falls back to them when no room decides marketing, so such a card shows
 * "Şirket sahibi" where an unrouted card shows "Odaya yönlenmemiş".
 */
export function financeCardForOwners(
  item: Pick<DecisionCenterItem, "routeId" | "department" | "subjectKind" | "subjectId" | "kind" | "category">,
  features: { returns: boolean } = BUSINESS_FINANCE_FEATURES,
): boolean {
  return Boolean(item.routeId) && !item.department && financeDecisionInteractionId(item, features) !== null;
}

/**
 * The same rule for an answered decision of "Verdiğim kararlar" (decision 6 of the phase-2 integration): it carries the
 * route's room and category only (a decision that was not routed has neither), so a finance category with no room is a
 * finance card that went to the owners.
 */
export function financeHistoryForOwners(
  item: Pick<DecisionHistoryItem, "room" | "subjectKind" | "subjectId" | "kind" | "category">,
  features: { returns: boolean } = BUSINESS_FINANCE_FEATURES,
): boolean {
  return !item.room && financeDecisionInteractionId(item, features) !== null;
}

// ---------------------------------------------------------------------------
// Verdict counts (Ayarlar, the phone): "3 Kârlı · 1 Sınırda · 1 Zararda · 3 Erken"
// ---------------------------------------------------------------------------

/** The tone of a verdict pill (the draft's green, amber, red and violet). */
export const VERDICT_TONE: Record<BusinessVerdict, FinanceTone> = {
  profitable: "ok",
  borderline: "warn",
  losing: "danger",
  early: "progress",
};

/** The four counts in the verdict order, zeros included (the rule always names all four). */
export function verdictCountItems(counts: Partial<Record<BusinessVerdict, number>> | null | undefined): Array<{ verdict: BusinessVerdict; count: number }> {
  return BUSINESS_VERDICTS.map((verdict) => ({ verdict, count: counts?.[verdict] ?? 0 }));
}

// ---------------------------------------------------------------------------
// The phone's Getiri block
// ---------------------------------------------------------------------------

type ReturnsRow = BusinessReturnsView["rows"][number];

export interface PhoneReturnRow {
  id: string;
  name: string;
  /** The row's product name when it has exactly one (the draft's "ABD genel arama · Örnek uygulama A"). */
  productName: string | null;
  verdict: BusinessVerdict;
  /** How the row is measured: its line is worded by kind (review 2 #14). */
  kind: ReturnsRow["kind"];
  /**
   * The figure behind the verdict: an ad campaign's value at its latest measured age (60, else 30, else 7 days); a
   * Paperclip campaign's revenue ÷ cost to date and a row without ads its product's total-method ratio (`flatRatio`,
   * §4.6, §4.9). Null while nothing is measured.
   */
  ratio: BusinessRatio | null;
  /** The age of an ad campaign's `ratio`; null for the other kinds and while nothing is measured. */
  ratioAge: 7 | 30 | 60 | null;
  ageDays: number;
  verdictFrom: BusinessDay | null;
}

/** An ad campaign's latest measured value (60, else 30, else 7 days) and its age; the other kinds' `flatRatio`. */
function phoneRowRatio(row: ReturnsRow): Pick<PhoneReturnRow, "ratio" | "ratioAge"> {
  if (row.kind !== "ad_campaign") return { ratio: row.flatRatio ?? row.ratios.d60 ?? null, ratioAge: null };
  if (row.ratios.d60 !== null) return { ratio: row.ratios.d60, ratioAge: 60 };
  if (row.ratios.d30 !== null) return { ratio: row.ratios.d30, ratioAge: 30 };
  if (row.ratios.d7 !== null) return { ratio: row.ratios.d7, ratioAge: 7 };
  return { ratio: null, ratioAge: null };
}

/**
 * The campaigns the phone lists under the counts (draft TelefonFinans): the losing ones first, then the borderline ones
 * (each by this month's spend), then early ones whose first verdict has a day (soonest first); at most `limit`.
 */
export function phoneReturnRows(view: Pick<BusinessReturnsView, "rows" | "products">, limit = 3): PhoneReturnRow[] {
  const names = new Map(view.products.map((product) => [product.projectId, product.name] as const));
  const bySpend = (a: ReturnsRow, b: ReturnsRow) => compareCents(b.monthSpendCents, a.monthSpendCents) || a.name.localeCompare(b.name, "tr");
  const losing = view.rows.filter((row) => row.verdict === "losing").sort(bySpend);
  const borderline = view.rows.filter((row) => row.verdict === "borderline").sort(bySpend);
  const early = view.rows
    .filter((row) => row.verdict === "early" && row.verdictFrom !== null)
    .sort((a, b) => (a.verdictFrom ?? "").localeCompare(b.verdictFrom ?? "") || bySpend(a, b));
  return [...losing, ...borderline, ...early].slice(0, limit).map((row) => ({
    id: row.id,
    name: row.name,
    productName: row.projectIds.length === 1 ? (names.get(row.projectIds[0]!) ?? null) : null,
    verdict: row.verdict,
    kind: row.kind,
    ...phoneRowRatio(row),
    ageDays: row.ageDays,
    verdictFrom: row.verdictFrom,
  }));
}

/** The open stop cards of the returns rows: their interactions join the phone's money cards. */
export function openStopCardInteractionIds(view: Pick<BusinessReturnsView, "rows"> | null | undefined): string[] {
  const ids: string[] = [];
  for (const row of view?.rows ?? []) {
    if (row.decision?.state === "open" && row.decision.interactionId) ids.push(row.decision.interactionId);
  }
  return ids;
}
