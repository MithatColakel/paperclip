/**
 * Fork (finance, phase 2): the rules of Getiri (draft FinansGetiri, doc/business-finance.md §11.1) and of the verdict
 * surfaces on phase-1 pages (Bütçe, the budget request, Kayıtlar), kept free of React so every state can be tested.
 * Every figure comes from the server (`GET /returns`, `GET /returns/campaigns/:id`, `GET /budgets`), which computes it
 * once with the shared §4.4–§4.7 rules (`returnCurve`, `paybackDay`, `verdictFor`, `totalPicture`, `funnelFor`); this
 * file only filters, orders, picks words and scales display bars. The verdict rule is the owner's (plan §11 item 3,
 * confirmed 2026-11-28): Kârlı at or above the profitable minimum, Sınırda from the borderline minimum, Zararda below,
 * and Erken while a campaign is younger than the early age, spent less than the early minimum or has no value at the
 * measurement age yet, so its first verdict comes at day 60 (no projected verdict between day 30 and day 59).
 */
import {
  BUSINESS_AREA_CHANNELS,
  BUSINESS_VERDICTS,
  compareCents,
  compareDecimal,
  countVerdicts,
  dayDiff,
  returnRatioAt,
  subtractCents,
  type BusinessArea,
  type BusinessAreaChannel,
  type BusinessBudgetsAreaView,
  type BusinessCents,
  type BusinessDay,
  type BusinessFinanceAccess,
  type BusinessFinanceLocale,
  type BusinessFunnelStep,
  type BusinessFunnelStepKey,
  type BusinessMonth,
  type BusinessPayback,
  type BusinessReturnCurvePoint,
  type BusinessReturnsView,
  type BusinessTotalPicture,
  type BusinessVerdict,
} from "@paperclipai/shared";
import { FINANCE_RETURNS_PATH, type FinanceTone } from "./finance-model";
import { instantDay } from "./history-model";

export type ReturnsRow = BusinessReturnsView["rows"][number];
export type ReturnsRule = BusinessReturnsView["rule"];

/** Pill tones of the four verdicts: the drafts' green (Kârlı), amber (Sınırda), red (Zararda) and violet (Erken). */
export const RETURNS_VERDICT_TONE: Record<BusinessVerdict, FinanceTone> = {
  profitable: "ok",
  borderline: "warn",
  losing: "danger",
  early: "progress",
};

/** The four counts in the verdict order with their total ("Hükümler (8 iş)"); zeros stay so the rule reads whole. */
export function verdictCountItems(counts: Partial<Record<BusinessVerdict, number>> | null | undefined): {
  items: Array<{ verdict: BusinessVerdict; count: number }>;
  total: number;
} {
  const items = BUSINESS_VERDICTS.map((verdict) => ({ verdict, count: counts?.[verdict] ?? 0 }));
  return { items, total: items.reduce((sum, item) => sum + item.count, 0) };
}

// ---------------------------------------------------------------------------
// Erken: when the first verdict comes
// ---------------------------------------------------------------------------

export type VerdictWait =
  /** The first verdict's day (`verdictFrom`): the day the measurement-age value exists; `days` are counted from `asOfDay`. */
  | { kind: "day"; day: BusinessDay; days: number; spendLeftCents: string | null }
  /** Old enough, but its lifetime spend is still below the early minimum (that condition cannot be dated). */
  | { kind: "spend"; spendLeftCents: string }
  /** Old enough and spent enough, but the value at the measurement age has not arrived (a pull gap). */
  | { kind: "measuring" }
  /**
   * Fork (finance, owner 2026-12-04, plan K2): the value at the measurement age (`age`) stands on too few install days,
   * installs or paying subscribers for a verdict ("veri az"); what it stands on (null: the rows carry no count).
   */
  | { kind: "sample"; age: number; installDays: number; installs: number | null; paidSubscribers: number | null }
  /** No day with spend yet. */
  | { kind: "noSpend" };

/**
 * Why an early row has no verdict yet and when it gets one ("hüküm 52 gün sonra"). `verdictFrom` comes from the shared
 * `verdictFor`: the later of the day the campaign turns the early age and the day its first cohort reaches the
 * measurement age (60 days by default, owner 2026-11-28), so the count runs to day 60, never to day 30. Null for a row
 * that has a verdict.
 */
export function verdictWait(
  row: Pick<ReturnsRow, "verdict" | "verdictFrom" | "lifetimeSpendCents" | "ageDays" | "verdictSample">,
  rule: Pick<ReturnsRule, "earlySpendMinCents"> & Partial<Pick<ReturnsRule, "verdictDays">>,
  asOfDay: BusinessDay,
): VerdictWait | null {
  if (row.verdict !== "early") return null;
  // Fork (finance, owner 2026-12-04): early only because the value is thin ("veri az"): say what it stands on.
  if (row.verdictSample) return { kind: "sample", age: rule.verdictDays ?? 60, ...row.verdictSample };
  const spendLeftCents =
    compareCents(row.lifetimeSpendCents, rule.earlySpendMinCents) < 0 ? subtractCents(rule.earlySpendMinCents, row.lifetimeSpendCents) : null;
  if (row.verdictFrom !== null && row.verdictFrom > asOfDay) {
    return { kind: "day", day: row.verdictFrom, days: dayDiff(row.verdictFrom, asOfDay), spendLeftCents };
  }
  if (row.ageDays <= 0 || compareCents(row.lifetimeSpendCents, "0") <= 0) return { kind: "noSpend" };
  if (spendLeftCents !== null) return { kind: "spend", spendLeftCents };
  return { kind: "measuring" };
}

/** The age at which the first verdict can come: the measurement age, or the early age when it is longer (§4.5). */
export function firstVerdictAge(rule: Pick<ReturnsRule, "verdictDays" | "earlyAgeDays">): number {
  return Math.max(rule.verdictDays, rule.earlyAgeDays);
}

// ---------------------------------------------------------------------------
// Stop cards and the advice column
// ---------------------------------------------------------------------------

export type ReturnsDecision =
  /** The stop-or-continue card waits for an answer in the Decision Center. */
  | { kind: "open"; interactionId: string | null }
  /** "Durdur": Getiri reads "Durduruldu (karar)"; the verdict is still computed (§4.5, §10.4). */
  | { kind: "stopped"; interactionId: string | null }
  /**
   * "Devam et": the 14-day wait (`BUSINESS_STOP_CARD_COOLDOWN_DAYS`, §10.4) runs to `until`, the viewer's day of the
   * server's `reopenAfter`; null when the server sent no end (an older payload).
   */
  | { kind: "kept"; interactionId: string | null; until: BusinessDay | null };

/**
 * Fork (finance, review 2 decision C): where a "Devam et" wait stands. `reopenAfter` is the instant a new card may open;
 * once it passed, the wait is over and the row has no decision any more (the server then sends `decision: null`; a page
 * read before that instant clears by itself). Without a readable instant the end is unknown.
 */
export function stopKeepWait(
  decision: { reopenAfter?: string | null },
  now: Date = new Date(),
): { ended: boolean; until: BusinessDay | null } {
  const iso = decision.reopenAfter ?? null;
  const instant = iso ? new Date(iso) : null;
  if (!iso || !instant || Number.isNaN(instant.getTime())) return { ended: false, until: null };
  if (instant.getTime() <= now.getTime()) return { ended: true, until: null };
  return { ended: false, until: instantDay(iso) };
}

/**
 * The row's stop card as the screens word it; null without one, for a card that ended without an answer, and for a
 * "Devam et" whose 14-day wait is over (decision C).
 */
export function rowDecision(row: Pick<ReturnsRow, "decision">, now: Date = new Date()): ReturnsDecision | null {
  const decision = row.decision;
  if (!decision) return null;
  const interactionId = decision.interactionId;
  if (decision.state === "open") return { kind: "open", interactionId };
  if (decision.state === "approved" || decision.answer === "stop") return { kind: "stopped", interactionId };
  if (decision.state === "rejected" || decision.state === "changes_requested" || decision.answer === "keep") {
    const wait = stopKeepWait(decision, now);
    return wait.ended ? null : { kind: "kept", interactionId, until: wait.until };
  }
  return null;
}

export type ReturnsAdvice =
  | "decide"
  | "stopped"
  | "kept"
  /** A losing ad campaign: the stop card is the next step. */
  | "stop"
  /** A losing ad campaign while stop cards are switched off in Ayarlar (review 2 #18): review it in the ad panel. */
  | "stopCardsOff"
  /** A losing campaign without a stop card (a Paperclip campaign, a non-ad area): look at it again. */
  | "review"
  /** A borderline ad campaign: watch it and consider a lower bid. */
  | "watch"
  /** A borderline Paperclip campaign or non-ad area (review 2 #18): no bid to lower; watch it. */
  | "watchWork"
  /** A profitable brand-search campaign: switch it off in one country for 7 days and watch the total. */
  | "test"
  | "keep"
  | "wait";

export interface RowAdviceOptions {
  now?: Date;
  /**
   * Whether stop cards are on (`can.openStopCard`: an owner or marketing decider while "Zararda görünen kampanya için
   * durdurma kartı öner" is on). Unknown (undefined) reads as on.
   */
  stopCards?: boolean;
}

/**
 * "Öneri" in the words of the verdict rule ("Hüküm nasıl veriliyor?"): Kârlı → keep it or grow it, Sınırda → watch it
 * (an ad campaign also lowers its bid), Zararda → the stop card (or a review while stop cards are off, and for work
 * without a stop card), Erken → wait. A stop card's answer comes first.
 */
export function rowAdvice(row: Pick<ReturnsRow, "decision" | "verdict" | "kind" | "brandSearch">, options: RowAdviceOptions = {}): ReturnsAdvice {
  const decision = rowDecision(row, options.now);
  if (decision) return decision.kind === "open" ? "decide" : decision.kind;
  if (row.verdict === "losing") {
    if (row.kind !== "ad_campaign") return "review";
    return options.stopCards === false ? "stopCardsOff" : "stop";
  }
  if (row.verdict === "borderline") return row.kind === "ad_campaign" ? "watch" : "watchWork";
  if (row.verdict === "profitable") return row.brandSearch ? "test" : "keep";
  return "wait";
}

/**
 * "Durdurma kartı aç": a losing ad campaign without an open card or a "Durdur" answer, for a viewer the server allows
 * (`can.openStopCard`: stop cards on in Ayarlar, an owner or a marketing decider). Decision C: while a "Devam et" wait
 * with a known end runs, no card is offered (the server would answer 409 `stop_card_too_soon`); once it ended the row
 * has no decision and the card is offered again. A wait whose end the payload does not carry stays the server's to check.
 */
export function canOpenStopCard(
  row: Pick<ReturnsRow, "kind" | "verdict" | "decision">,
  access: Pick<BusinessFinanceAccess, "can">,
  now: Date = new Date(),
): boolean {
  if (row.kind !== "ad_campaign" || row.verdict !== "losing" || !access.can.openStopCard) return false;
  const decision = rowDecision(row, now);
  return decision === null || (decision.kind === "kept" && decision.until === null);
}

// ---------------------------------------------------------------------------
// The product filter and the selected row
// ---------------------------------------------------------------------------

/** A row belongs to a product when it names it; a row naming none (shared by every product) shows under each. */
export function rowInProduct(row: Pick<ReturnsRow, "projectIds">, productId: string | null): boolean {
  return productId === null || row.projectIds.length === 0 || row.projectIds.includes(productId);
}

export interface ProductChip {
  /** Null: "Tümü". */
  projectId: string | null;
  /** Null for "Tümü", and for a product the viewer may not read (the server hides its name). */
  name: string | null;
  count: number;
}

/** "Tümü" and each product with its rows; shown only when the company has more than one product. */
export function productChips(view: Pick<BusinessReturnsView, "products" | "rows">): ProductChip[] {
  return [
    { projectId: null, name: null, count: view.rows.length },
    ...view.products.map((product) => ({
      projectId: product.projectId,
      name: product.name,
      count: view.rows.filter((row) => rowInProduct(row, product.projectId)).length,
    })),
  ];
}

/** `?product=` read against the view's products; anything else reads as every product. */
export function parseReturnsProduct(value: string | null | undefined, view: Pick<BusinessReturnsView, "products"> | null | undefined): string | null {
  if (!value || !view) return null;
  return view.products.some((product) => product.projectId === value) ? value : null;
}

/** The total picture of the chosen product, else of every product. */
export function totalPictureFor(view: Pick<BusinessReturnsView, "totalPicture">, productId: string | null): BusinessTotalPicture | null {
  return (productId ? view.totalPicture[productId] : undefined) ?? view.totalPicture.all ?? null;
}

/** The row `?campaign=` names when it is listed, else the first row (an open decision comes first in the server's order). */
export function selectedReturnsRow(rows: readonly ReturnsRow[], wantedId: string | null | undefined): ReturnsRow | null {
  return rows.find((row) => row.id === wantedId) ?? rows[0] ?? null;
}

/** Getiri with a campaign selected (and a month other than the current one): links from Bütçe, Kayıtlar and the phone. */
export function returnsHref(input: { campaignId?: string | null; month?: BusinessMonth | null } = {}): string {
  const params = new URLSearchParams();
  if (input.month) params.set("month", input.month);
  if (input.campaignId) params.set("campaign", input.campaignId);
  const query = params.toString();
  return query ? `${FINANCE_RETURNS_PATH}?${query}` : FINANCE_RETURNS_PATH;
}

// ---------------------------------------------------------------------------
// Display bars and the curve
// ---------------------------------------------------------------------------

/** A ratio as a number for display bars only (amounts never go through floating point). */
function ratioNumber(ratio: string | null | undefined): number | null {
  if (ratio === null || ratio === undefined) return null;
  const value = Number(ratio);
  return Number.isFinite(value) ? value : null;
}

/** Width (0–100) of a "Her 1 $" bar: full at 1,00 $, the point where the spend came back (the draft's note). */
export function ratioBarWidth(ratio: string | null | undefined): number {
  const value = ratioNumber(ratio);
  if (value === null || value <= 0) return 0;
  return Math.min(100, Math.round(value * 100));
}

/** Each area's own return target (`GET /areas` `returnTargetRatio`) by area id; areas without one are left out. */
export function areaTargetMap(areas: ReadonlyArray<Pick<BusinessArea, "id" | "returnTargetRatio">> | null | undefined): Map<string, string> {
  const targets = new Map<string, string>();
  for (const area of areas ?? []) if (area.returnTargetRatio) targets.set(area.id, area.returnTargetRatio);
  return targets;
}

/**
 * Review 2 #16: the thresholds a row's figures are coloured against, as the server judged its verdict
 * (`businessVerdictRule`, doc §4.5): the row's area's own target as the profitable minimum when it has one, else the
 * company's; the borderline minimum is always the company's.
 */
export function rowRule(
  row: Pick<ReturnsRow, "areaId">,
  rule: Pick<ReturnsRule, "profitableMin" | "borderlineMin">,
  targets?: ReadonlyMap<string, string> | null,
): Pick<ReturnsRule, "profitableMin" | "borderlineMin"> {
  const own = row.areaId ? targets?.get(row.areaId) : undefined;
  return { profitableMin: own ?? rule.profitableMin, borderlineMin: rule.borderlineMin };
}

/** A ratio's colour against the rule: at or above the profitable minimum green, from the borderline minimum amber. */
export function ratioTone(ratio: string | null | undefined, rule: Pick<ReturnsRule, "profitableMin" | "borderlineMin">): FinanceTone {
  if (ratio === null || ratio === undefined) return "neutral";
  if (compareDecimal(ratio, rule.profitableMin) >= 0) return "ok";
  if (compareDecimal(ratio, rule.borderlineMin) >= 0) return "warn";
  return "neutral";
}

export interface CurveBar {
  ageDays: number;
  ratio: string | null;
  /** 0–100 of the chart's height; 0 for an age not measured yet. */
  heightPercent: number;
  /** The spend had come back by this age (1,00 $ or more). */
  back: boolean;
}

/**
 * The bars of "Harcanan her 1 $, gün geçtikçe ne kadar geri geldi?": one per age on one scale with the drafts' 12 %
 * headroom above the tallest bar (never below 1,00 $, so the payback line always shows), and that line's height.
 */
export function curveBars(curve: readonly BusinessReturnCurvePoint[]): { bars: CurveBar[]; targetPercent: number; measured: number } {
  const values = curve.map((point) => ratioNumber(point.ratio)).filter((value): value is number => value !== null);
  const top = Math.max(1, ...values) * 1.12;
  const bars = curve.map((point) => {
    const value = ratioNumber(point.ratio);
    return {
      ageDays: point.ageDays,
      ratio: point.ratio,
      heightPercent: value === null ? 0 : Math.max(2, Math.round((Math.max(0, value) / top) * 100)),
      back: value !== null && value >= 1,
    };
  });
  return { bars, targetPercent: Math.round((1 / top) * 100), measured: values.length };
}

export type CurveNote =
  /** The spend came back on day `day` (the interpolated payback, §4.4). */
  | { kind: "payback"; day: number; ratio60: string | null }
  /** The 60-day value is below 1,00 $: the campaign does not earn its spend back within 60 days. */
  | { kind: "notBack"; ratio60: string }
  /** Not 60 days old yet: the latest measured age so far. */
  | { kind: "soFar"; ageDays: number; ratio: string }
  | { kind: "none" };

/** The sentence under the curve, from the server's payback and the curve's last measured age. */
export function curveNote(curve: readonly BusinessReturnCurvePoint[], payback: BusinessPayback): CurveNote {
  const ratio60 = returnRatioAt(curve, 60);
  if (payback.day !== null) return { kind: "payback", day: payback.day, ratio60 };
  if (ratio60 !== null) return { kind: "notBack", ratio60 };
  const last = [...curve].filter((point) => point.ratio !== null).sort((a, b) => b.ageDays - a.ageDays)[0];
  return last && last.ratio !== null ? { kind: "soFar", ageDays: last.ageDays, ratio: last.ratio } : { kind: "none" };
}

// ---------------------------------------------------------------------------
// The funnel and the country table
// ---------------------------------------------------------------------------

/** The weak steps by the strict plan rule (§4.7), as the server marked them. */
export function funnelWeakSteps(funnel: readonly BusinessFunnelStep[]): BusinessFunnelStepKey[] {
  return funnel.filter((step) => step.weak).map((step) => step.step);
}

/** The funnel has something to draw: a step with a count. */
export function funnelHasData(funnel: readonly BusinessFunnelStep[]): boolean {
  return funnel.some((step) => step.count !== null && step.count > 0);
}

/** Per-country paid subscribers and 60-day values are measured only with the cohort country split (§6.4, §13.3 item 13). */
export function countriesHaveReturns(countries: ReadonlyArray<{ paidSubscribers: number | null; ratio60: string | null }>): boolean {
  return countries.some((country) => country.paidSubscribers !== null || country.ratio60 !== null);
}

const regionNames = new Map<BusinessFinanceLocale, Intl.DisplayNames | null>();

/** "US" → "Amerika Birleşik Devletleri" / "United States"; the code itself when the browser cannot name it. */
export function countryName(code: string, locale: BusinessFinanceLocale): string {
  if (!regionNames.has(locale)) {
    let names: Intl.DisplayNames | null = null;
    try {
      names = new Intl.DisplayNames([locale === "tr" ? "tr-TR" : "en-US"], { type: "region" });
    } catch {
      names = null;
    }
    regionNames.set(locale, names);
  }
  const upper = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return code;
  try {
    return regionNames.get(locale)?.of(upper) ?? upper;
  } catch {
    return upper;
  }
}

// ---------------------------------------------------------------------------
// Summary tiles
// ---------------------------------------------------------------------------

/** The losing rows behind "Zararda duran harcama", biggest spend first. */
export function lossRows(rows: readonly ReturnsRow[]): ReturnsRow[] {
  return rows.filter((row) => row.verdict === "losing").sort((a, b) => compareCents(b.monthSpendCents, a.monthSpendCents));
}

/**
 * Decision 8 of the phase-3 integration (2026-11-29): the month's ad spend that no ad campaign holds (for example an
 * ad invoice typed by hand without a campaign). The top tile shows only the campaign rows' spend (`summary.adSpendCents`)
 * and names it so; the total picture counts every ad spend row of the month (`totalPicture.all.adSpendCents`, the same
 * days), so the tile says how much it leaves out instead of contradicting the picture. Null when nothing is left out.
 */
export function unlinkedAdSpendCents(view: Pick<BusinessReturnsView, "summary" | "totalPicture">): BusinessCents | null {
  const total = view.totalPicture.all?.adSpendCents;
  if (total === undefined) return null;
  const rest = subtractCents(total, view.summary.adSpendCents);
  return compareCents(rest, "0") > 0 ? rest : null;
}

/** The channels of the month's ad campaigns ("6 reklam kampanyası · Apple Ads"), in the order the rows name them. */
export function adChannels(rows: readonly ReturnsRow[]): string[] {
  const channels: string[] = [];
  for (const row of rows) {
    if (row.kind === "ad_campaign" && !channels.includes(row.channel)) channels.push(row.channel);
  }
  return channels;
}

/** A channel key with a label of its own (`financeReturns.channels.*`); others read as the generic "Diğer kanal". */
export function returnsChannelKey(channel: string): BusinessAreaChannel | "adapty" {
  if (channel === "adapty") return "adapty";
  return (BUSINESS_AREA_CHANNELS as readonly string[]).includes(channel) ? (channel as BusinessAreaChannel) : "other";
}

// ---------------------------------------------------------------------------
// Bütçe: an area's verdicts
// ---------------------------------------------------------------------------

export type AreaVerdictSummary =
  /** The verdict counts of the area's ad campaigns ("Getiri: 2 Kârlı · 1 Sınırda · 1 Zararda"). */
  | { kind: "counts"; counts: Record<BusinessVerdict, number> }
  /** Store page and content areas: one estimated row with the total method (§4.6). */
  | { kind: "total" }
  /** Creative production: measured in the campaigns it works for. */
  | { kind: "notMeasured" }
  /** Nothing spent in the month. */
  | { kind: "noSpend" };

/**
 * What an area row of Bütçe says about returns once they ship (draft FinansButce "Getiri: …"). The counts are the
 * verdicts the server put on the area's ad campaigns (`children[].verdict`), counted with the shared `countVerdicts`;
 * null while none has one.
 */
export function areaVerdictSummary(
  area: Pick<BusinessBudgetsAreaView, "returnMeasure" | "children" | "spentCents">,
): AreaVerdictSummary | null {
  if (area.returnMeasure === "not_measured") return { kind: "notMeasured" };
  if (compareCents(area.spentCents, "0") <= 0) return { kind: "noSpend" };
  if (area.returnMeasure === "total_method") return { kind: "total" };
  const verdicts = area.children
    .filter((child) => child.kind === "ad_campaign" && child.verdict !== undefined)
    .map((child) => child.verdict as BusinessVerdict);
  return verdicts.length > 0 ? { kind: "counts", counts: countVerdicts(verdicts) } : null;
}

/** The non-zero counts in the verdict order ("2 Kârlı · 1 Sınırda"), for the compact lines of Bütçe. */
export function nonZeroVerdicts(counts: Partial<Record<BusinessVerdict, number>>): Array<{ verdict: BusinessVerdict; count: number }> {
  return verdictCountItems(counts).items.filter((item) => item.count > 0);
}

/** The picked campaigns of a budget request that the card will flag: Sınırda or Zararda (draft FinansButceIstegi). */
export function weakPickedCampaigns<T extends { verdict?: BusinessVerdict }>(picked: readonly T[]): T[] {
  return picked.filter((campaign) => campaign.verdict === "borderline" || campaign.verdict === "losing");
}
