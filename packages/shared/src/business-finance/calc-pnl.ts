/**
 * Fork (finance): company P&L rules (doc §4.1): the month's P&L, products, six months and the comparison, and the
 * recurring invoice reminders. Inputs are plain objects with cents strings; "rows" are non-voided rows and "in
 * month M" means days firstDay … min(lastDay, asOfDay). Public through `../business-finance.ts`.
 */
import { centsToUnits, normalizeCents, unitsToCents, type MoneyInput } from "../money.js";
import {
  BUSINESS_LEDGER_CATEGORIES, BUSINESS_LEDGER_CATEGORY_KEYS, BUSINESS_PNL_EXPENSE_GROUPS, BUSINESS_PNL_GROUP_LABELS,
  businessCategoryMeta, isBusinessCategoryCounted, type BusinessAcquisition, type BusinessCents,
  type BusinessCertainty, type BusinessDay, type BusinessLedgerCategory, type BusinessLedgerDirection,
  type BusinessMonth, type BusinessPercent, type BusinessPnlExpenseGroup, type BusinessPnlGroup,
  type BusinessSubscriptionKind,
} from "./constants.js";
import { businessRecurringKey } from "./format.js";
import { addTo, inView, isBasisSubscriptionCategory } from "./internal/calc.js";
import { dayToMs, pad2 } from "./internal/days.js";
import { unitsPercent } from "./internal/decimal.js";
import { changePercent } from "./money.js";
import type { BusinessIncomeBasis } from "./settings.js";
import {
  businessAddMonths, businessDaysInMonth, businessMonthDays, businessMonthFirstDay, businessMonthLastDay,
} from "./time.js";

// §4.1 Company P&L -----------------------------------------------------------

export interface BusinessPnlRow {
  day: BusinessDay;
  direction: BusinessLedgerDirection;
  category: BusinessLedgerCategory;
  usdCents: MoneyInput;
  projectId: string | null;
  areaId: string | null;
  subscriptionKind: BusinessSubscriptionKind | null;
  acquisition: BusinessAcquisition | null;
  effectiveCertainty: BusinessCertainty;
}
export interface PnlInput {
  month: BusinessMonth;
  asOfDay: BusinessDay;
  incomeBasis: BusinessIncomeBasis;
  includeSalaries: boolean;
  includeFixedCosts: boolean;
  rows: readonly BusinessPnlRow[];
  /** Σ cost_events.cost_cents in the month window of the finance time zone (H8). */
  aiCostCents: MoneyInput;
  /** Optional area names for the ad-spend lines (the UI may resolve names itself from `areaId`). */
  areaNames?: Readonly<Record<string, string>>;
}
export interface PnlExpenseLine {
  key: string;
  label: string;
  cents: BusinessCents;
  areaId?: string;
}
export interface PnlExpenseGroup {
  group: BusinessPnlExpenseGroup;
  cents: BusinessCents;
  sharePercent: BusinessPercent | null;
  lines: PnlExpenseLine[];
}
export interface PnlResult {
  income: {
    /** Deductions (store tax, refunds, store commission) are ≤ 0. */
    customersPaidCents: BusinessCents;
    storeTaxCents: BusinessCents;
    refundsCents: BusinessCents;
    storeCommissionCents: BusinessCents;
    /** The four summed (always computed, for the gross warning). */
    subscriptionNetCents: BusinessCents;
    /** Net basis: = subscriptionNetCents; gross basis: = customersPaidCents. */
    subscriptionTotalCents: BusinessCents;
    split: { newCents: BusinessCents; renewalCents: BusinessCents; unknownCents: BusinessCents; newPercent: BusinessPercent | null; renewalPercent: BusinessPercent | null };
    inAppAdsCents: BusinessCents;
    inAppAdsEstimated: boolean;
    otherIncomeCents: BusinessCents;
    totalCents: BusinessCents;
  };
  expense: { groups: PnlExpenseGroup[]; totalCents: BusinessCents };
  /** "şirketin kendi vergisi öncesi". */
  profitCents: BusinessCents;
  marginPercent: BusinessPercent | null;
  basis: BusinessIncomeBasis;
  /** "Brüt satış seçili: kâr ve getiri olduğundan yüksek görünür". */
  grossWarning: boolean;
}
interface DraftLine {
  key: string;
  label: string;
  units: bigint;
  areaId?: string;
}

/** Income rows that count on the basis (gross leaves the three deductions out). */
function isBasisIncomeCategory(category: BusinessLedgerCategory, basis: BusinessIncomeBasis): boolean {
  const meta = businessCategoryMeta(category);
  return meta.direction === "income" && (basis === "net" || meta.sign === 1);
}
function categoriesOfGroup(group: BusinessPnlGroup): readonly BusinessLedgerCategory[] {
  return BUSINESS_LEDGER_CATEGORY_KEYS.filter((category) => businessCategoryMeta(category).pnlGroup === group);
}
/** Expense line keys in P&L order (categories, with the virtual `ai_agents` line in its group's place). */
const EXPENSE_LINE_ORDER: ReadonlyArray<BusinessLedgerCategory | "ai_agents"> = BUSINESS_PNL_EXPENSE_GROUPS.flatMap(
  (group): Array<BusinessLedgerCategory | "ai_agents"> => (group === "ai_agents" ? ["ai_agents"] : [...categoriesOfGroup(group)]),
);
function expenseLineLabel(key: BusinessLedgerCategory | "ai_agents"): string {
  return key === "ai_agents" ? BUSINESS_PNL_GROUP_LABELS.ai_agents : businessCategoryMeta(key).tr;
}
function categoryLine(category: BusinessLedgerCategory, totals: Map<BusinessLedgerCategory, bigint>): DraftLine {
  return { key: category, label: businessCategoryMeta(category).tr, units: totals.get(category) ?? 0n };
}
function expenseGroupLines(
  group: BusinessPnlExpenseGroup,
  totals: Map<BusinessLedgerCategory, bigint>,
  adByArea: Map<string, bigint>,
  aiCost: bigint,
  areaNames: Readonly<Record<string, string>> | undefined,
): DraftLine[] {
  if (group === "ai_agents") return [{ key: "ai_agents", label: BUSINESS_PNL_GROUP_LABELS.ai_agents, units: aiCost }];
  if (group !== "marketing") return categoriesOfGroup(group).map((category) => categoryLine(category, totals));
  const adLabel = BUSINESS_LEDGER_CATEGORIES.ad_spend.tr;
  const ad: DraftLine[] = [...adByArea.entries()]
    .sort((a, b) => (a[1] === b[1] ? (a[0] < b[0] ? -1 : 1) : a[1] > b[1] ? -1 : 1))
    .map(([areaId, units]): DraftLine => (areaId
      ? { key: `ad_spend:${areaId}`, label: areaNames?.[areaId] ?? adLabel, units, areaId }
      : { key: "ad_spend", label: adLabel, units }));
  if (ad.length === 0) ad.push({ key: "ad_spend", label: adLabel, units: 0n });
  return [...ad, ...(["creative", "store_page", "content"] as const).map((category) => categoryLine(category, totals))];
}

/** §4.1: the month's P&L from ledger rows and the AI cost read from `cost_events`. */
export function computeProfitAndLoss(input: PnlInput): PnlResult {
  const view = businessMonthDays(input.month, input.asOfDay);
  const totals = new Map<BusinessLedgerCategory, bigint>();
  const adByArea = new Map<string, bigint>();
  let newUnits = 0n;
  let renewalUnits = 0n;
  let unknownUnits = 0n;
  let inAppAdsEstimated = false;
  for (const row of input.rows) {
    if (!inView(row.day, view) || !isBusinessCategoryCounted(row.category, input)) continue;
    const amount = centsToUnits(row.usdCents);
    addTo(totals, row.category, amount);
    if (row.category === "ad_spend") addTo(adByArea, row.areaId ?? "", amount);
    if (isBasisSubscriptionCategory(row.category, input.incomeBasis)) {
      if (row.subscriptionKind === "new") newUnits += amount;
      else if (row.subscriptionKind === "renewal") renewalUnits += amount;
      else unknownUnits += amount;
    }
    if (row.category === "in_app_ads" && row.effectiveCertainty === "estimated") inAppAdsEstimated = true;
  }
  const sum = (category: BusinessLedgerCategory): bigint => totals.get(category) ?? 0n;
  const customersPaid = sum("customers_paid");
  const subscriptionNet = customersPaid + sum("store_tax") + sum("refunds") + sum("store_commission");
  const subscriptionTotal = input.incomeBasis === "gross" ? customersPaid : subscriptionNet;
  const incomeTotal = subscriptionTotal + sum("in_app_ads") + sum("other_income");
  const aiCost = centsToUnits(input.aiCostCents);
  const drafts: Array<{ group: BusinessPnlExpenseGroup; units: bigint; lines: DraftLine[] }> = [];
  let expenseTotal = 0n;
  for (const group of BUSINESS_PNL_EXPENSE_GROUPS) {
    if ((group === "salaries" && !input.includeSalaries) || (group === "fixed_other" && !input.includeFixedCosts)) continue;
    const lines = expenseGroupLines(group, totals, adByArea, aiCost, input.areaNames);
    const units = lines.reduce((total, line) => total + line.units, 0n);
    expenseTotal += units;
    drafts.push({ group, units, lines });
  }
  const profit = incomeTotal - expenseTotal;
  return {
    income: {
      customersPaidCents: unitsToCents(customersPaid),
      storeTaxCents: unitsToCents(sum("store_tax")),
      refundsCents: unitsToCents(sum("refunds")),
      storeCommissionCents: unitsToCents(sum("store_commission")),
      subscriptionNetCents: unitsToCents(subscriptionNet),
      subscriptionTotalCents: unitsToCents(subscriptionTotal),
      split: {
        newCents: unitsToCents(newUnits),
        renewalCents: unitsToCents(renewalUnits),
        unknownCents: unitsToCents(unknownUnits),
        newPercent: unitsPercent(newUnits, subscriptionTotal, 0),
        renewalPercent: unitsPercent(renewalUnits, subscriptionTotal, 0),
      },
      inAppAdsCents: unitsToCents(sum("in_app_ads")),
      inAppAdsEstimated,
      otherIncomeCents: unitsToCents(sum("other_income")),
      totalCents: unitsToCents(incomeTotal),
    },
    expense: {
      groups: drafts.map(({ group, units, lines }) => ({
        group,
        cents: unitsToCents(units),
        sharePercent: unitsPercent(units, expenseTotal, 0),
        lines: lines.map((line) => ({ key: line.key, label: line.label, cents: unitsToCents(line.units), ...(line.areaId ? { areaId: line.areaId } : {}) })),
      })),
      totalCents: unitsToCents(expenseTotal),
    },
    profitCents: unitsToCents(profit),
    marginPercent: unitsPercent(profit, incomeTotal, 0),
    basis: input.incomeBasis,
    grossWarning: input.incomeBasis === "gross",
  };
}

// §4.1.1 Products ------------------------------------------------------------

export interface BusinessProductContribution {
  projectId: string;
  name: string;
  incomeCents: BusinessCents;
  directCents: BusinessCents;
  directLines: Array<{ key: string; label: string; cents: BusinessCents }>;
  contributionCents: BusinessCents;
  sharePercent: BusinessPercent | null;
}
/** "Ortak giderler": rows without a product plus the AI line (not split by product, plan §5.3). */
export interface BusinessSharedCosts {
  incomeCents: BusinessCents;
  costCents: BusinessCents;
  lines: Array<{ key: string; label: string; cents: BusinessCents }>;
}
function orderedLines(lines: Map<BusinessLedgerCategory | "ai_agents", bigint>): Array<{ key: string; label: string; cents: BusinessCents }> {
  return EXPENSE_LINE_ORDER.filter((key) => (lines.get(key) ?? 0n) !== 0n).map((key) => ({
    key,
    label: expenseLineLabel(key),
    cents: unitsToCents(lines.get(key) ?? 0n),
  }));
}
/** §4.1.1: contribution per product; Σ contributions + (shared income − shared cost) = profit. */
export function computeProducts(input: PnlInput & { projects: ReadonlyArray<{ id: string; name: string }> }): {
  products: BusinessProductContribution[];
  shared: BusinessSharedCosts;
} {
  const view = businessMonthDays(input.month, input.asOfDay);
  const perProject = new Map<string, { income: bigint; direct: bigint; lines: Map<BusinessLedgerCategory | "ai_agents", bigint> }>();
  const appearance: string[] = [];
  const sharedLines = new Map<BusinessLedgerCategory | "ai_agents", bigint>();
  let sharedIncome = 0n;
  let sharedCost = 0n;
  let totalIncome = 0n;
  const accountFor = (projectId: string) => {
    let entry = perProject.get(projectId);
    if (!entry) {
      entry = { income: 0n, direct: 0n, lines: new Map() };
      perProject.set(projectId, entry);
      appearance.push(projectId);
    }
    return entry;
  };
  for (const row of input.rows) {
    if (!inView(row.day, view) || !isBusinessCategoryCounted(row.category, input)) continue;
    const amount = centsToUnits(row.usdCents);
    if (businessCategoryMeta(row.category).direction === "income") {
      if (!isBasisIncomeCategory(row.category, input.incomeBasis)) continue;
      totalIncome += amount;
      if (row.projectId) accountFor(row.projectId).income += amount;
      else sharedIncome += amount;
    } else if (row.projectId) {
      const entry = accountFor(row.projectId);
      entry.direct += amount;
      addTo(entry.lines, row.category, amount);
    } else {
      sharedCost += amount;
      addTo(sharedLines, row.category, amount);
    }
  }
  const aiCost = centsToUnits(input.aiCostCents);
  sharedCost += aiCost;
  addTo(sharedLines, "ai_agents", aiCost);
  const names = new Map(input.projects.map((project) => [project.id, project.name] as const));
  const order = [...input.projects.map((project) => project.id).filter((id) => perProject.has(id)), ...appearance.filter((id) => !names.has(id))];
  const products = order.map((projectId): BusinessProductContribution => {
    const entry = perProject.get(projectId) ?? { income: 0n, direct: 0n, lines: new Map<BusinessLedgerCategory | "ai_agents", bigint>() };
    return {
      projectId,
      name: names.get(projectId) ?? projectId,
      incomeCents: unitsToCents(entry.income),
      directCents: unitsToCents(entry.direct),
      directLines: orderedLines(entry.lines),
      contributionCents: unitsToCents(entry.income - entry.direct),
      sharePercent: unitsPercent(entry.income, totalIncome, 0),
    };
  });
  return {
    products,
    shared: { incomeCents: unitsToCents(sharedIncome), costCents: unitsToCents(sharedCost), lines: orderedLines(sharedLines) },
  };
}

// §4.1.2 Six months and the comparison ---------------------------------------

export interface BusinessSixMonthsPoint {
  month: BusinessMonth;
  incomeCents: BusinessCents;
  expenseCents: BusinessCents;
  profitCents: BusinessCents;
  partial: boolean;
  throughDay: BusinessDay | null;
}
/** M and the five months before, oldest first (`aiCostByMonth` holds each month's AI cost). */
export function computeSixMonths(input: Omit<PnlInput, "aiCostCents"> & { aiCostByMonth: Readonly<Record<string, MoneyInput>> }): BusinessSixMonthsPoint[] {
  const points: BusinessSixMonthsPoint[] = [];
  for (let offset = -5; offset <= 0; offset += 1) {
    const month = businessAddMonths(input.month, offset);
    const result = computeProfitAndLoss({ ...input, month, aiCostCents: input.aiCostByMonth[month] ?? "0" });
    const view = businessMonthDays(month, input.asOfDay);
    points.push({
      month,
      incomeCents: result.income.totalCents,
      expenseCents: result.expense.totalCents,
      profitCents: result.profitCents,
      partial: view.throughDay !== null && view.throughDay < view.lastDay,
      throughDay: view.throughDay,
    });
  }
  return points;
}
export interface BusinessComparisonWindow {
  previousMonth: BusinessMonth;
  /** Days 1…throughDay of the previous month are compared. */
  throughDay: number;
  /** Pass as `asOfDay` when computing the previous month's P&L. */
  previousAsOfDay: BusinessDay;
}
/** "Ekim'in aynı gününe göre": the same days of the previous month for the current month, the whole month for a past one. */
export function monthComparisonWindow(month: BusinessMonth, asOf: BusinessDay): BusinessComparisonWindow | null {
  const view = businessMonthDays(month, asOf);
  if (view.throughDay === null) return null;
  const previousMonth = businessAddMonths(month, -1);
  const previousDays = businessDaysInMonth(previousMonth);
  const throughDay = view.throughDay === view.lastDay ? previousDays : Math.min(Number(view.throughDay.slice(8, 10)), previousDays);
  return { previousMonth, throughDay, previousAsOfDay: `${previousMonth}-${pad2(throughDay)}` };
}
export interface BusinessMonthComparison {
  previousMonth: BusinessMonth;
  throughDay: number;
  incomeChangePercent: BusinessPercent | null;
  expenseChangePercent: BusinessPercent | null;
  profitChangePercent: BusinessPercent | null;
  /** "Ekim'de aynı gün 9.580 $ idi". */
  previousProfitCents: BusinessCents;
}
export function compareMonths(current: PnlResult, previous: PnlResult, window: BusinessComparisonWindow): BusinessMonthComparison {
  return {
    previousMonth: window.previousMonth,
    throughDay: window.throughDay,
    incomeChangePercent: changePercent(current.income.totalCents, previous.income.totalCents),
    expenseChangePercent: changePercent(current.expense.totalCents, previous.expense.totalCents),
    profitChangePercent: changePercent(current.profitCents, previous.profitCents),
    previousProfitCents: previous.profitCents,
  };
}

// §4.1.3 Recurring invoice reminders -----------------------------------------

export interface BusinessReminderEntry {
  /** Null on rows typed without "Her ay tekrarlansın"; the key is then derived from category and vendor. */
  recurringKey?: string | null;
  recurring: boolean;
  vendor: string | null;
  category: BusinessLedgerCategory;
  day: BusinessDay;
  usdCents: MoneyInput;
  createdAt?: string | null;
}
export interface BusinessRecurringReminder {
  recurringKey: string;
  vendor: string;
  category: BusinessLedgerCategory;
  lastEnteredDay: BusinessDay;
  lastUsdCents: BusinessCents;
}
/**
 * §4.1.3: every recurring invoice whose latest non-voided manual entry before M is marked recurring and that has
 * no entry in M, from day 25 of M (or for a past month), unless dismissed for M. Nothing is created automatically.
 */
export function recurringReminders(
  month: BusinessMonth,
  today: BusinessDay,
  manualEntries: readonly BusinessReminderEntry[],
  dismissedKeys: readonly string[] = [],
): BusinessRecurringReminder[] {
  const firstDay = businessMonthFirstDay(month);
  const lastDay = businessMonthLastDay(month);
  dayToMs(today);
  if (today < firstDay || (today <= lastDay && today < `${month}-25`)) return [];
  const slots = new Map<string, { latest: BusinessReminderEntry | null; inMonth: boolean }>();
  const isLater = (a: BusinessReminderEntry, b: BusinessReminderEntry) => a.day > b.day || (a.day === b.day && (a.createdAt ?? "") > (b.createdAt ?? ""));
  for (const entry of manualEntries) {
    const key = entry.recurringKey ?? (entry.vendor && entry.vendor.trim() ? businessRecurringKey(entry.category, entry.vendor) : null);
    if (!key) continue;
    const slot = slots.get(key) ?? { latest: null, inMonth: false };
    if (entry.day >= firstDay && entry.day <= lastDay) slot.inMonth = true;
    else if (entry.day < firstDay && (slot.latest === null || isLater(entry, slot.latest))) slot.latest = entry;
    slots.set(key, slot);
  }
  const dismissed = new Set(dismissedKeys);
  const reminders: BusinessRecurringReminder[] = [];
  for (const [recurringKey, slot] of slots) {
    if (slot.inMonth || slot.latest === null || !slot.latest.recurring || dismissed.has(recurringKey)) continue;
    reminders.push({
      recurringKey,
      vendor: slot.latest.vendor ?? "",
      category: slot.latest.category,
      lastEnteredDay: slot.latest.day,
      lastUsdCents: normalizeCents(slot.latest.usdCents),
    });
  }
  const rank = (category: BusinessLedgerCategory) => BUSINESS_LEDGER_CATEGORY_KEYS.indexOf(category);
  return reminders.sort((a, b) => rank(a.category) - rank(b.category) || (a.vendor.toLowerCase() < b.vendor.toLowerCase() ? -1 : a.vendor.toLowerCase() > b.vendor.toLowerCase() ? 1 : 0));
}
