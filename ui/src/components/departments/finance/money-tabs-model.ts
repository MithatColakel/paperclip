/**
 * Fork (finance, phase 2): the rules of the two "Para" tabs outside Finans, kept free of React so every role, phase and
 * state can be tested (doc/business-finance.md §4.4–§4.9, §6.4, §10.4, §11.1, §11.3):
 *
 * - a campaign's money (`RoadmapItemPage`, `?tab=money`, draft FinansKampanya, `GET /roadmap-items/:id/money` and
 *   `PUT /roadmap-items/:id/money-settings`);
 * - the marketing room's money (`RoomPage`, `?tab=money`, draft FinansPazarlama, `GET /budgets`, `GET /returns` and the
 *   room's open finance cards from the Decision Center).
 *
 * Every §4 number comes from the server or from the shared rules; this file only picks what a screen shows, reads what a
 * person types and works out display differences (a bar's height, a day's revenue above the baseline).
 */
import {
  BUSINESS_SCREEN_FILTERS,
  BUSINESS_STOP_CARD_COOLDOWN_DAYS,
  addDays,
  businessCampaignMoneySettingsSchema,
  compareCents,
  compareDecimal,
  percent,
  scaleCents,
  subtractCents,
  sumCents,
  type BusinessBudgetsView,
  type BusinessCampaignMoney,
  type BusinessCampaignMoneySettingsBody,
  type BusinessDay,
  type BusinessDecisionMoneyBlock,
  type BusinessFinanceAccess,
  type BusinessFinanceLocale,
  type BusinessReturnsView,
  type BusinessScreenFilter,
  type BusinessSourceView,
  type BusinessVerdict,
  type DecisionCenterItem,
  type DepartmentSummary,
} from "@paperclipai/shared";
import { handlesMarketing, sortDecisionsByUrgency } from "../rooms/room-helpers";
import { budgetBarWidth, budgetHasProposals, budgetProposalRows, parseRatioInput, ratioInputText } from "./budget-model";
import { financeErrorDetail, financeErrorIndex, financeErrorReason } from "./finance-errors";
import { seesFinance, type FinanceTone } from "./finance-model";
import { stopKeepWait } from "./returns-model";

type AccessLike = Partial<Pick<BusinessFinanceAccess, "enabled" | "role" | "features">> | null | undefined;

// ---------------------------------------------------------------------------
// Which tab a person sees
// ---------------------------------------------------------------------------

/**
 * The campaign "Para" tab: a roadmap item of kind `campaign`, Finans on in the company, an owner or a marketing
 * decider (the plan's §7 wins over "Kampanyayı görenler", §5.2 note and §11.4 #45; authorized agents read the route
 * but use no screen), and phase 2's campaign money switched on (`BUSINESS_FINANCE_FEATURES.campaignMoney`, §11.3).
 * While the access is unknown it is false, so the tab never appears and then disappears.
 */
export function campaignMoneyTabVisible(access: AccessLike, item: { kind: string } | null | undefined): boolean {
  return (
    item?.kind === "campaign"
    && access?.enabled === true
    && seesFinance(access.role)
    && access.features?.campaignMoney === true
  );
}

/**
 * The marketing room's "Para" tab: the room decides `marketing` (`handlesMarketing`), Finans is on, the person is an
 * owner or a marketing decider, and returns shipped (`BUSINESS_FINANCE_FEATURES.returns`): the tab is a phase-2 screen
 * built around "harcanan para geri geliyor mu?" and the stop cards (§11.1, §11.3).
 */
export function roomMoneyTabVisible(access: AccessLike, room: Pick<DepartmentSummary, "categories"> | null | undefined): boolean {
  return (
    Boolean(room && handlesMarketing(room))
    && access?.enabled === true
    && seesFinance(access.role)
    && access.features?.returns === true
  );
}

// ---------------------------------------------------------------------------
// Verdicts
// ---------------------------------------------------------------------------

/** Pill tones of the four verdicts (§4.5): Kârlı green, Sınırda amber, Zararda red, Erken violet. */
export const VERDICT_TONE: Record<BusinessVerdict, FinanceTone> = {
  profitable: "ok",
  borderline: "warn",
  losing: "danger",
  early: "progress",
};

export interface VerdictRuleLine {
  verdict: BusinessVerdict;
  params: Record<string, string | number>;
}

/**
 * "Hüküm ne demek?": the rule of each verdict with the company's own thresholds (`GET /returns` `rule`). Boundaries are
 * inclusive (§4.5): the borderline minimum is Sınırda, the profitable minimum is Kârlı. "Erken" also covers a campaign
 * whose `verdictDays` value does not exist yet (owner, 2026-11-28: the first verdict comes at day 60).
 */
export function verdictRuleLines(rule: BusinessReturnsView["rule"]): VerdictRuleLine[] {
  return [
    { verdict: "profitable", params: { days: rule.verdictDays, min: rule.profitableMin } },
    { verdict: "borderline", params: { low: rule.borderlineMin, high: rule.profitableMin } },
    { verdict: "losing", params: { low: rule.borderlineMin } },
    { verdict: "early", params: { early: rule.earlyAgeDays, spend: rule.earlySpendMinCents, days: rule.verdictDays } },
  ];
}

// ---------------------------------------------------------------------------
// The campaign "Para" tab
// ---------------------------------------------------------------------------

/** At most this many Adapty screens per campaign (`businessCampaignMoneySettingsSchema.screens`, §6.4). */
export const CAMPAIGN_SCREENS_MAX = 10;
/** A screen's label, as the schema takes it. */
export const CAMPAIGN_SCREEN_LABEL_MAX = 80;
const EXTERNAL_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

export interface CampaignBudgetUse {
  /** Bar width between 0 and 100 (the server's percent, capped). */
  width: number;
  percent: string | null;
  /** Budget − cost while the cost stays inside the budget. */
  leftCents: string | null;
  /** Cost − budget once the cost passed the budget. */
  overCents: string | null;
}

/**
 * "Bütçenin %68 kadarı · 190 $ kaldı" (or how far the cost passed it); null without a campaign budget. The budget's use
 * counts the manual and the agent cost only (§4.9): the spend of linked ad campaigns is part of the total and the
 * verdict, not of the campaign budget (it has its own area's budget; phase-2 integration). The server's
 * `budgetLeftCents` decides when it sends it, and its null (no approved budget) draws no use.
 */
export function campaignBudgetUse(money: Pick<BusinessCampaignMoney, "budget" | "cost">): CampaignBudgetUse | null {
  if (!money.budget || money.cost.budgetLeftCents === null) return null;
  const left = money.cost.budgetLeftCents ?? subtractCents(money.budget.amountCents, sumCents([money.cost.manualCents, money.cost.agentCents]));
  const over = compareCents(left, "0") < 0;
  return {
    width: budgetBarWidth(money.cost.budgetUsePercent),
    percent: money.cost.budgetUsePercent,
    leftCents: over ? null : left,
    overCents: over ? subtractCents("0", left) : null,
  };
}

export type CampaignRevenueMode = "total" | "extra";

export interface CampaignRevenueBar {
  day: BusinessDay;
  /** The day's revenue (total mode) or its difference from the baseline (extra mode); null while not measured yet. */
  cents: string | null;
  /** 0–100, of the chart's height. */
  height: number;
  pending: boolean;
  negative: boolean;
}

export interface CampaignRevenueChart {
  bars: CampaignRevenueBar[];
  /** The baseline's height (total mode only), null without a baseline. */
  baselineHeight: number | null;
  /** Days with a measured value, the first and the last of them. */
  measuredDays: number;
  from: BusinessDay | null;
  to: BusinessDay | null;
  /** Extra mode needs a baseline (§4.9: revenue − the 7 days' average before the start). */
  extraAvailable: boolean;
  /**
   * The list starts after the campaign's start: the server sends at most 92 days (the most recent ones), so the chart
   * shows part of the campaign and its note sums the shown days (`shownCents`) instead of the campaign's totals.
   */
  truncated: boolean;
  /** The sum of the drawn values (revenue in total mode, revenue above the baseline in extra mode). */
  shownCents: string;
}

const HEADROOM_NUMERATOR = 112n;
const HEADROOM_DENOMINATOR = 100n;

function maxCents(values: readonly string[]): string {
  return values.reduce((best, value) => (compareCents(value, best) > 0 ? value : best), "0");
}

/** A display height (0–100) of `cents` on a scale; the shared `percent` rounds once from the cents strings. */
function heightOf(cents: string, scale: string): number {
  if (compareCents(scale, "0") <= 0 || compareCents(cents, "0") <= 0) return 0;
  return Math.min(100, Number(percent(cents, scale, 1) ?? "0"));
}

/**
 * "Gelir: gün gün": one bar per day of `revenue.daily` in the server's order. Total mode draws the day's revenue with
 * the baseline as a dashed line; extra mode draws revenue − baseline (a day under the baseline reads negative and draws
 * no bar). Days the server sends without a value (not measured yet) read "bekleniyor". The scale leaves the drafts'
 * headroom (12 %) above the tallest bar.
 */
export function campaignRevenueChart(
  money: Pick<BusinessCampaignMoney, "revenue"> & Partial<Pick<BusinessCampaignMoney, "startDate">>,
  mode: CampaignRevenueMode,
): CampaignRevenueChart {
  const baseline = money.revenue.baselinePerDayCents;
  const extraAvailable = baseline !== null;
  const shownMode: CampaignRevenueMode = mode === "extra" && extraAvailable ? "extra" : "total";
  const measured = money.revenue.daily.filter((entry): entry is { day: BusinessDay; cents: string } => entry.cents !== null);
  const values = money.revenue.daily.map((entry) => {
    if (entry.cents === null) return null;
    return shownMode === "extra" && baseline !== null ? subtractCents(entry.cents, baseline) : entry.cents;
  });
  const drawn = values.filter((value): value is string => value !== null);
  const peaks = shownMode === "total" && baseline !== null ? [...drawn, baseline] : drawn;
  const scale = scaleCents(maxCents(peaks), HEADROOM_NUMERATOR, HEADROOM_DENOMINATOR);
  return {
    bars: money.revenue.daily.map((entry, index) => {
      const value = values[index] ?? null;
      return {
        day: entry.day,
        cents: value,
        height: value === null ? 0 : heightOf(value, scale),
        pending: value === null,
        negative: value !== null && compareCents(value, "0") < 0,
      };
    }),
    baselineHeight: shownMode === "total" && baseline !== null ? heightOf(baseline, scale) : null,
    measuredDays: measured.length,
    from: measured[0]?.day ?? null,
    to: measured[measured.length - 1]?.day ?? null,
    extraAvailable,
    truncated: Boolean(money.startDate && money.revenue.daily[0] && money.revenue.daily[0].day > money.startDate),
    shownCents: sumCents(drawn),
  };
}

/**
 * "Kampanyaya bağlı 15 görev ve 2 elle giriş": the tasks linked to the campaign and the entries behind its manual lines.
 * The tasks are the server's `cost.taskCount` (phase-2 integration): a task two agents worked on counts once, where the
 * agent lines' own counts would count it for each agent. A manual line sums `entryCount` entries (one per line from a
 * server that does not send it). Ad lines are neither tasks nor manual entries. Without `cost.taskCount` (an older
 * server) the busiest agent line's tasks stand in: a floor, never a double count.
 */
export function campaignCostSummary(money: Pick<BusinessCampaignMoney, "cost">): { taskCount: number; manualCount: number } {
  let agentTasks = 0;
  let manualCount = 0;
  for (const line of money.cost.lines) {
    if (line.source === "agent") agentTasks = Math.max(agentTasks, line.taskCount ?? 0);
    else if (line.source === "manual") manualCount += line.entryCount ?? 1;
  }
  return { taskCount: money.cost.taskCount ?? agentTasks, manualCount };
}

/**
 * The cents a campaign's cost puts into area budgets: its manual entries that sit in an area and the spend of its linked
 * ad campaigns (each counts in its own area); agent cost never does (§4.9). Review 2 #9: only a marketing category takes
 * an area (servers, tools, subscriptions and the rest are refused one, 422 `area_not_allowed`), so a manual line without
 * `areaName` counts in no area budget; the server groups manual lines by category, area and person, so a line never
 * mixes rows with and without an area. Ad cents come from `cost.adCents`, else the ad lines.
 */
export function campaignAreaCents(money: Pick<BusinessCampaignMoney, "cost">): { totalCents: string; manualCents: string; adCents: string } {
  const adCents = money.cost.adCents ?? sumCents(money.cost.lines.filter((line) => line.source === "ad").map((line) => line.cents));
  const manualCents = sumCents(money.cost.lines.filter((line) => line.source === "manual" && Boolean(line.areaName)).map((line) => line.cents));
  return { totalCents: sumCents([manualCents, adCents]), manualCents, adCents };
}

/** The tile tone of "Harcanan her 1 $": the verdict's tone once there is a verdict; a plain card while early. */
export function campaignRatioTone(verdict: BusinessVerdict): FinanceTone | null {
  return verdict === "early" ? null : VERDICT_TONE[verdict];
}

/** A campaign that is still going (or not started): its end date is still ahead ("Sonra ne olacak"). */
export function campaignStillRunning(status: string): boolean {
  return !["finished", "cancelled", "stopped"].includes(status);
}

// --- The settings form (PUT money-settings) ----------------------------------

export interface MoneyScreenDraft {
  /** A stable key for the row while it is edited (an existing screen's id, or a new row's key). */
  key: string;
  sourceId: string;
  filter: BusinessScreenFilter;
  externalId: string;
  label: string;
}

export interface MoneySettingsForm {
  /** The campaign's own target ("her 1 $ en az … $") as typed in the UI language; empty clears it. */
  target: string;
  screens: MoneyScreenDraft[];
}

export function emptyScreenDraft(key: string, sourceId = ""): MoneyScreenDraft {
  return { key, sourceId, filter: BUSINESS_SCREEN_FILTERS[0], externalId: "", label: "" };
}

/** The form filled from what the campaign has: its target and its screens. */
export function moneySettingsForm(money: Pick<BusinessCampaignMoney, "verdict" | "budget" | "screens">, locale: BusinessFinanceLocale): MoneySettingsForm {
  const target = campaignTargetRatio(money);
  return {
    target: target ? ratioInputText(target, locale) : "",
    screens: money.screens.map((screen) => ({
      key: screen.id,
      sourceId: screen.sourceId,
      filter: screen.filter,
      externalId: screen.externalId,
      label: screen.label,
    })),
  };
}

/** The campaign's own target ratio: the verdict's, else the budget row's (where it is stored, §6.4). */
export function campaignTargetRatio(money: Pick<BusinessCampaignMoney, "verdict" | "budget">): string | null {
  return money.verdict.target ?? money.budget?.targetRatio ?? null;
}

export type ScreenFieldProblem = "required" | "invalid" | "duplicate" | "tooLong";
export interface MoneySettingsProblems {
  target?: "invalid";
  tooMany?: true;
  screens: Record<string, Partial<Record<"sourceId" | "externalId" | "label", ScreenFieldProblem>>>;
}

export interface MoneySettingsResult {
  /** Null while a field has a problem or nothing changed. */
  body: BusinessCampaignMoneySettingsBody | null;
  problems: MoneySettingsProblems;
  changed: boolean;
}

function screenSignature(screen: Pick<MoneyScreenDraft, "sourceId" | "filter" | "externalId" | "label">): string {
  return [screen.sourceId, screen.filter, screen.externalId.trim(), screen.label.trim()].join("\u0000");
}

function sameScreens(form: readonly MoneyScreenDraft[], saved: BusinessCampaignMoney["screens"]): boolean {
  if (form.length !== saved.length) return false;
  const left = form.map(screenSignature).sort();
  const right = saved.map(screenSignature).sort();
  return left.every((value, index) => value === right[index]);
}

/**
 * What "Kaydet" sends: `targetRatio` only when the target changed (empty → null) and `screens` only when the set changed
 * (it replaces the set, §6.4). Each field is checked first so nothing is sent with a problem, and the body is checked
 * with the shared schema last (the server parses the same one).
 */
export function moneySettingsBody(
  form: MoneySettingsForm,
  money: Pick<BusinessCampaignMoney, "verdict" | "budget" | "screens">,
): MoneySettingsResult {
  const problems: MoneySettingsProblems = { screens: {} };
  const body: BusinessCampaignMoneySettingsBody = {};
  let changed = false;

  const savedTarget = campaignTargetRatio(money);
  if (form.target.trim() === "") {
    if (savedTarget !== null) {
      body.targetRatio = null;
      changed = true;
    }
  } else {
    const parsed = parseRatioInput(form.target);
    if (!parsed.ok) problems.target = "invalid";
    else if (savedTarget === null || compareDecimal(parsed.ratio, savedTarget) !== 0) {
      body.targetRatio = parsed.ratio;
      changed = true;
    }
  }

  if (form.screens.length > CAMPAIGN_SCREENS_MAX) problems.tooMany = true;
  const seen = new Map<string, string>();
  for (const screen of form.screens) {
    const fields: MoneySettingsProblems["screens"][string] = {};
    const externalId = screen.externalId.trim();
    const label = screen.label.trim();
    if (!screen.sourceId) fields.sourceId = "required";
    if (!externalId) fields.externalId = "required";
    else if (!EXTERNAL_ID_PATTERN.test(externalId)) fields.externalId = "invalid";
    else {
      const key = [screen.sourceId, screen.filter, externalId].join("\u0000");
      if (seen.has(key)) fields.externalId = "duplicate";
      else seen.set(key, screen.key);
    }
    if (!label) fields.label = "required";
    else if (label.length > CAMPAIGN_SCREEN_LABEL_MAX) fields.label = "tooLong";
    if (Object.keys(fields).length > 0) problems.screens[screen.key] = fields;
  }
  if (!sameScreens(form.screens, money.screens)) {
    body.screens = form.screens.map((screen) => ({
      sourceId: screen.sourceId,
      filter: screen.filter,
      externalId: screen.externalId.trim(),
      label: screen.label.trim(),
    }));
    changed = true;
  }

  const hasProblem = Boolean(problems.target || problems.tooMany || Object.keys(problems.screens).length > 0);
  if (hasProblem || !changed) return { body: null, problems, changed };
  return { body: businessCampaignMoneySettingsSchema.safeParse(body).success ? body : null, problems, changed };
}

/** What a saved `PUT …/money-settings` left on the campaign (review 2 decision E: the screen says what is saved). */
export interface MoneySettingsSaved {
  target: string | null;
  screenCount: number;
  /** No budget row yet: the target waits on the server's target-only row for the campaign's first budget. */
  noBudget: boolean;
}

export function moneySettingsSaved(money: Pick<BusinessCampaignMoney, "verdict" | "budget" | "screens">): MoneySettingsSaved {
  return { target: campaignTargetRatio(money), screenCount: money.screens.length, noBudget: money.budget === null };
}

export interface MoneySettingsRefusal {
  /** The text key under `financeTabs.settings.refusals`; null keeps the code's general text. */
  key: "screenInOtherCampaign" | "notAScreen" | "budgetMissing" | null;
  field: "screens" | "target" | null;
  /** The refused screen's position in the sent list. */
  index: number | null;
}

/**
 * A refused save in the words of its `details` (review 2 #13): the 400s without a code name the screen another
 * campaign holds (`screen_in_other_campaign`), an id that is no screen (`not_a_screen`) and, from a server older than
 * decision E, a target without a budget (`campaign_budget_missing`); `details.field` and `details.index` mark the field.
 */
export function moneySettingsRefusal(error: unknown): MoneySettingsRefusal {
  const reason = financeErrorReason(error);
  const fieldName = financeErrorDetail(error, "field");
  const key =
    reason === "screen_in_other_campaign"
      ? "screenInOtherCampaign"
      : reason === "not_a_screen"
        ? "notAScreen"
        : reason === "campaign_budget_missing"
          ? "budgetMissing"
          : null;
  const field = fieldName === "screens" ? "screens" : fieldName === "targetRatio" ? "target" : null;
  return { key, field, index: financeErrorIndex(error) };
}

export interface ScreenSourceChoice {
  sourceId: string;
  /** Null for a source a saved screen names that the screen cannot name (the server did not list it). */
  name: string | null;
}

/**
 * The Adapty sources a screen may name: the server's list on the money view (`screenSources`, owners and marketing
 * deciders) when it sends one, else the owner's own `GET /sources` (Adapty sources that are not archived), plus every
 * source a saved screen already names, so a saved screen never loses its source in the form.
 */
export function screenSourceChoices(input: {
  money: Pick<BusinessCampaignMoney, "screens"> & { screenSources?: BusinessCampaignMoney["screenSources"] };
  ownerSources?: readonly Pick<BusinessSourceView, "id" | "name" | "service">[] | null;
}): ScreenSourceChoice[] {
  const choices: ScreenSourceChoice[] = [];
  const add = (sourceId: string, name: string | null) => {
    if (!choices.some((choice) => choice.sourceId === sourceId)) choices.push({ sourceId, name });
  };
  if (input.money.screenSources) {
    for (const source of input.money.screenSources) add(source.sourceId, source.name);
  } else if (input.ownerSources) {
    for (const source of input.ownerSources) if (source.service === "adapty") add(source.id, source.name);
  }
  for (const screen of input.money.screens) add(screen.sourceId, null);
  return choices;
}

// ---------------------------------------------------------------------------
// The marketing room's "Para" tab
// ---------------------------------------------------------------------------

type ReturnRow = BusinessReturnsView["rows"][number];

export type ReturnRowDecision = "open" | "stopped" | "kept" | null;

/**
 * A row's stop card as the room reads it: waiting, answered "Durdur" (approved) or "Devam et" (rejected), else none. A
 * "Devam et" whose 14-day wait is over is none (review 2 decision C, `stopKeepWait`).
 */
export function returnRowDecision(row: Pick<ReturnRow, "decision">, now: Date = new Date()): ReturnRowDecision {
  const decision = row.decision;
  if (!decision) return null;
  if (decision.state === "open") return "open";
  if (decision.answer === "stop" || (!decision.answer && decision.state === "approved")) return "stopped";
  if (decision.answer === "keep" || (!decision.answer && decision.state === "rejected")) return stopKeepWait(decision, now).ended ? null : "kept";
  return null;
}

export type ReturnAdviceKey = "decisionOpen" | "stopped" | "kept" | "stop" | "review" | "watch" | "continue" | "wait";

export interface ReturnRowAdvice {
  key: ReturnAdviceKey;
  tone: FinanceTone;
  /** Which note goes under the pill. */
  note: "openCard" | "stopDecided" | "cooldown" | "keptUntil" | "noCard" | "cardsOff" | "brandSearch" | "verdictOn" | null;
  verdictFrom: BusinessDay | null;
  /** The day a "Devam et" wait ends (note `keptUntil`); null otherwise. */
  keptUntil: BusinessDay | null;
  interactionId: string | null;
}

/**
 * The "Öneri" column, from the row's verdict and its stop card only (no other source of advice exists): a waiting card
 * first ("Karar bekliyor · kartı gör"), an answered one next ("Durduruldu", or "İzle" until the 14-day wait after
 * "Devam et" ends, with that day, §10.4, decision C), then by verdict: Zararda "Durdur" for an ad campaign ("durdurma
 * kartları kapalı" while they are off) and "Gözden geçir" for work without a stop card (review 2 #18), Sınırda "İzle",
 * Kârlı "Devam" (a brand-search campaign adds the "Dikkat" note, §4.5), Erken "Bekle" with the day its verdict can come.
 */
export function returnRowAdvice(
  row: Pick<ReturnRow, "decision" | "verdict" | "verdictFrom" | "brandSearch"> & Partial<Pick<ReturnRow, "kind">>,
  options: { now?: Date; stopCards?: boolean } = {},
): ReturnRowAdvice {
  const now = options.now ?? new Date();
  const decision = returnRowDecision(row, now);
  const interactionId = row.decision?.interactionId ?? null;
  const base = { verdictFrom: null, keptUntil: null, interactionId: null };
  if (decision === "open") return { ...base, key: "decisionOpen", tone: "warn", note: interactionId ? "openCard" : null, interactionId };
  if (decision === "stopped") return { ...base, key: "stopped", tone: "neutral", note: "stopDecided" };
  if (decision === "kept") {
    const until = row.decision ? stopKeepWait(row.decision, now).until : null;
    return { ...base, key: "kept", tone: "neutral", note: until ? "keptUntil" : "cooldown", keptUntil: until };
  }
  if (row.verdict === "losing") {
    if (row.kind && row.kind !== "ad_campaign") return { ...base, key: "review", tone: "danger", note: null };
    return { ...base, key: "stop", tone: "danger", note: options.stopCards === false ? "cardsOff" : "noCard" };
  }
  if (row.verdict === "borderline") return { ...base, key: "watch", tone: "neutral", note: null };
  if (row.verdict === "profitable") return { ...base, key: "continue", tone: "ok", note: row.brandSearch ? "brandSearch" : null };
  return { ...base, key: "wait", tone: "neutral", note: row.verdictFrom ? "verdictOn" : null, verdictFrom: row.verdictFrom };
}

/** The cooldown after "Devam et" (§10.4): a new stop card is allowed this many days later. */
export const STOP_CARD_COOLDOWN_DAYS = BUSINESS_STOP_CARD_COOLDOWN_DAYS;

export interface ReturnRowRatio {
  value: string | null;
  /** The total method's ratio ("Tahmini · toplam yöntemle", §4.6). */
  estimated: boolean;
}

/**
 * The "60 günde her 1 $ için" cell: an ad campaign's 60-day ratio; a Paperclip campaign's revenue ÷ cost and a row
 * without ads its product's total ratio (`flatRatio`, §4.6, §4.9).
 */
export function returnRowRatio(row: Pick<ReturnRow, "kind" | "ratios" | "flatRatio" | "estimated">): ReturnRowRatio {
  if (row.kind === "ad_campaign") return { value: row.ratios.d60, estimated: false };
  return { value: row.flatRatio ?? row.ratios.d60, estimated: row.estimated };
}

export type ReturnRowNote =
  | { key: "totalMethod" }
  | { key: "revenue"; cents: string }
  | { key: "age"; days: number; d7: string | null }
  | { key: "payback"; day: number }
  | { key: "noPayback"; days: number };

/** The line under the ratio: how the row is measured, how old it is or when it paid back (§4.4, §4.6, §4.9). */
export function returnRowNote(
  row: Pick<ReturnRow, "kind" | "verdict" | "ageDays" | "ratios" | "payback" | "revenueCents">,
  verdictDays: number,
): ReturnRowNote {
  if (row.kind === "non_ad") return { key: "totalMethod" };
  if (row.kind === "paperclip_campaign") {
    if (row.payback.day !== null) return { key: "payback", day: row.payback.day };
    return { key: "revenue", cents: row.revenueCents ?? "0" };
  }
  if (row.verdict === "early") return { key: "age", days: row.ageDays, d7: row.ratios.d7 };
  if (row.payback.day !== null) return { key: "payback", day: row.payback.day };
  return { key: "noPayback", days: verdictDays };
}

export type RoomLossNote =
  | { kind: "none" }
  /** `keptUntil`: the day a "Devam et" wait ends (decision C); null while unknown or for another decision. */
  | { kind: "one"; name: string; decision: ReturnRowDecision; keptUntil: BusinessDay | null }
  | { kind: "many"; count: number; waiting: number };

/** "Zararda duran harcama": the losing campaigns behind the tile and where their stop cards stand. */
export function roomLossNote(returns: Pick<BusinessReturnsView, "rows">, now: Date = new Date()): RoomLossNote {
  const losing = returns.rows.filter((row) => row.verdict === "losing");
  if (losing.length === 0) return { kind: "none" };
  if (losing.length === 1) {
    const row = losing[0];
    const decision = returnRowDecision(row, now);
    const keptUntil = decision === "kept" && row.decision ? stopKeepWait(row.decision, now).until : null;
    return { kind: "one", name: row.name, decision, keptUntil };
  }
  return { kind: "many", count: losing.length, waiting: losing.filter((row) => returnRowDecision(row, now) === "open").length };
}

/** The interactions of the open finance cards a room view knows: stop cards (`GET /returns`) and budget cards (`GET /budgets`). */
export function openFinanceInteractions(input: {
  returns: Pick<BusinessReturnsView, "rows"> | null | undefined;
  budgets: Pick<BusinessBudgetsView, "areas"> | null | undefined;
}): { stop: Set<string>; budget: Set<string> } {
  const stop = new Set<string>();
  const budget = new Set<string>();
  for (const row of input.returns?.rows ?? []) {
    if (row.decision?.state === "open" && row.decision.interactionId) stop.add(row.decision.interactionId);
  }
  for (const area of input.budgets?.areas ?? []) {
    for (const link of area.openLinks) {
      if (link.state === "open" && link.interactionId && (link.kind === "budget_request" || link.kind === "budget_overrun")) {
        budget.add(link.interactionId);
      }
    }
  }
  return { stop, budget };
}

const answerableInteraction = (item: DecisionCenterItem) =>
  item.subjectKind === "interaction" && (item.viewerCanAnswer ?? item.isMine) === true;

/**
 * The marketing cards whose decision link (`GET /decision-links/:id`) the room tab reads to find the open stop cards
 * that the viewed month's returns rows do not name (phase-2 integration: a campaign without spend in that month has no
 * row, but its card still waits): open marketing confirmations the viewer may answer that are not known yet as a stop
 * or a budget card.
 */
export function stopCardCandidates(input: {
  items: readonly DecisionCenterItem[];
  returns: Pick<BusinessReturnsView, "rows"> | null | undefined;
  budgets: Pick<BusinessBudgetsView, "areas"> | null | undefined;
}): string[] {
  const known = openFinanceInteractions(input);
  return unknownMarketingCards(input.items, new Set([...known.stop, ...known.budget]));
}

/** Open marketing confirmations the viewer may answer that `known` does not name (the phone's Kararlar uses it too). */
export function unknownMarketingCards(items: readonly DecisionCenterItem[], known: ReadonlySet<string>): string[] {
  return items
    .filter((item) => answerableInteraction(item) && item.kind === "request_confirmation" && item.category === "marketing")
    .filter((item) => !known.has(item.subjectId))
    .map((item) => item.subjectId);
}

/**
 * Open budget confirmations the viewer may answer that `known` does not name (phase-2 integration, the phone's
 * Kararlar): a Paperclip campaign's own budget request, which `GET /budgets` (areas only) never lists.
 */
export function unknownBudgetCards(items: readonly DecisionCenterItem[], known: ReadonlySet<string>): string[] {
  return items
    .filter((item) => answerableInteraction(item) && item.kind === "request_confirmation" && item.category === "budget")
    .filter((item) => !known.has(item.subjectId))
    .map((item) => item.subjectId);
}

/** The candidates whose decision link is an open budget request or overrun card (a campaign's request included). */
export function openBudgetCardLinks(
  reads: ReadonlyArray<{ interactionId: string; block: BusinessDecisionMoneyBlock | null | undefined }>,
): Set<string> {
  const cards = new Set<string>();
  for (const { interactionId, block } of reads) {
    if ((block?.kind === "budget_request" || block?.kind === "budget_overrun") && block.state === "open") cards.add(interactionId);
  }
  return cards;
}

export type StopLinkFigures = NonNullable<BusinessDecisionMoneyBlock["stop"]>;

/** The decision links read for the candidates that are open stop cards, by interaction (their frozen figures). */
export function openStopLinks(
  reads: ReadonlyArray<{ interactionId: string; block: BusinessDecisionMoneyBlock | null | undefined }>,
): Map<string, StopLinkFigures> {
  const stops = new Map<string, StopLinkFigures>();
  for (const { interactionId, block } of reads) {
    if (block?.kind === "campaign_stop" && block.state === "open" && block.stop) stops.set(interactionId, block.stop);
  }
  return stops;
}

/**
 * "Senden beklenen karar": the room's open finance cards the viewer may answer, from the Decision Center's items: the
 * stop cards of the room's campaigns first (decided by the deciders of the room that decides marketing; owners may
 * answer too), then the budget cards of the marketing areas (decided by the owners), each list in the Decision Center's
 * urgency order. A stop card is known from its campaign's returns row or, when the viewed month has no row for it, from
 * its decision link (`linkedStops`). A card the viewer may not answer (a budget card for a marketing decider) is left
 * out: it waits for the owner.
 */
export function roomFinanceCards(input: {
  items: readonly DecisionCenterItem[];
  returns: Pick<BusinessReturnsView, "rows"> | null | undefined;
  budgets: Pick<BusinessBudgetsView, "areas"> | null | undefined;
  /** Open stop cards found through their decision links (`openStopLinks`). */
  linkedStops?: ReadonlyMap<string, StopLinkFigures>;
}): { stop: DecisionCenterItem[]; budget: DecisionCenterItem[] } {
  const known = openFinanceInteractions(input);
  const interactions = input.items.filter(answerableInteraction);
  const isStop = (item: DecisionCenterItem) => known.stop.has(item.subjectId) || Boolean(input.linkedStops?.has(item.subjectId));
  return {
    stop: sortDecisionsByUrgency(interactions.filter(isStop)),
    budget: sortDecisionsByUrgency(interactions.filter((item) => known.budget.has(item.subjectId))),
  };
}

/** The returns row behind a stop card (its 7/30/60-day figures for the card's "Her 1 $ kaç $ getirdi"). */
export function stopCardRow(returns: Pick<BusinessReturnsView, "rows"> | null | undefined, interactionId: string): ReturnRow | null {
  return returns?.rows.find((row) => row.decision?.interactionId === interactionId) ?? null;
}

export interface RatioBar {
  age: 7 | 30 | 60;
  ratio: string | null;
  /** 0–100 of the track, whose right end is the target. */
  width: number;
}

/** "Her 1 $ kaç $ getirdi": 7, 30 and 60 days against the target at the track's right end (capped there). */
export function ratioBars(ratios: ReturnRow["ratios"], target: string): RatioBar[] {
  const width = (ratio: string | null) => {
    if (ratio === null || compareDecimal(target, "0") <= 0) return 0;
    return Math.min(100, Math.max(0, Number(percent(ratio, target, 1) ?? "0")));
  };
  return [
    { age: 7, ratio: ratios.d7, width: width(ratios.d7) },
    { age: 30, ratio: ratios.d30, width: width(ratios.d30) },
    { age: 60, ratio: ratios.d60, width: width(ratios.d60) },
  ];
}

export interface RoomProposalNote {
  month: string;
  totalCents: string;
  waiting: Array<{ areaId: string; name: string; cents: string }>;
}

/**
 * The note under "Bu ayın bütçesi": next month's proposed total and the requests that wait for the owner (drafts' "Aralık
 * için önerilen toplam … onayını bekliyor", without names). Null while next month has no draft, request or approval.
 */
export function roomProposalNote(view: Pick<BusinessBudgetsView, "areas">): RoomProposalNote | null {
  if (!budgetHasProposals(view)) return null;
  const month = view.areas.find((area) => area.status !== "archived")?.next.month ?? view.areas[0]?.next.month;
  if (!month) return null;
  const { rows, totals } = budgetProposalRows(view);
  return {
    month,
    totalCents: totals.proposalCents,
    waiting: rows
      .filter((row) => row.state === "requested" && row.proposalCents !== null)
      .map((row) => ({ areaId: row.areaId, name: row.name, cents: row.proposalCents as string })),
  };
}

export interface RoomLateSource {
  sourceId: string;
  name: string;
  status: "late" | "error";
  /** The days after the last data day up to the view's last complete day; null when none is missing or no data came. */
  missing: { from: BusinessDay; to: BusinessDay } | null;
  noData: boolean;
}

/** Sources behind the returns that are late or failing: the verdicts of their campaigns use the last data that came. */
export function roomLateSources(returns: Pick<BusinessReturnsView, "sources" | "asOfDay">): RoomLateSource[] {
  return returns.sources
    .filter((source): source is typeof source & { displayStatus: "late" | "error" } => source.displayStatus === "late" || source.displayStatus === "error")
    .map((source) => {
      const last = source.lastDataDay;
      const missing = last !== null && last < returns.asOfDay ? { from: addDays(last, 1), to: returns.asOfDay } : null;
      return { sourceId: source.sourceId, name: source.name, status: source.displayStatus, missing, noData: last === null };
    });
}
