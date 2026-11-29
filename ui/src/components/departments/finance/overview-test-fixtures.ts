/**
 * Fork (finance): sample data for the Genel bakış, phone summary and Tüm şirketler tests. The figures are the made-up
 * sample month of doc §12.5 ("Örnek şirket", "Örnek uygulama A/B", November 2026, data through the 27th), computed
 * with the shared §4 rules, so the screens are tested against the server's real response shape.
 */
import {
  BUSINESS_LEDGER_CATEGORIES,
  businessDayStartUtc,
  compareMonths,
  computeProducts,
  computeProfitAndLoss,
  computeSubscriberMovement,
  localDay,
  monthComparisonWindow,
  subtractCents,
  usdToCents,
  type BusinessAttentionItem,
  type BusinessBudgetsAreaView,
  type BusinessBudgetsView,
  type BusinessFinanceCompaniesSummary,
  type BusinessFinanceSummary,
  type BusinessLedgerCategory,
  type BusinessPnlRow,
  type BusinessSixMonthsPoint,
  type DecisionCenterItem,
  type PnlInput,
} from "@paperclipai/shared";
import { SAMPLE_AS_OF, SAMPLE_MONTH, SAMPLE_TIME_ZONE } from "./finance-test-fixtures";

export const usd = (amount: number | string) => usdToCents(amount);
export const PRODUCT_A = "project-a";
export const PRODUCT_B = "project-b";
export const AREA_A = "area-apple-a";
export const AREA_B = "area-apple-b";
export const OVERRUN_CARD = "11111111-1111-4111-8111-111111111111";
export const REQUEST_CARD = "22222222-2222-4222-8222-222222222222";
export const OTHER_CARD = "33333333-3333-4333-8333-333333333333";
export const PROJECTS = [
  { id: PRODUCT_A, name: "Örnek uygulama A" },
  { id: PRODUCT_B, name: "Örnek uygulama B" },
];
const AREA_NAMES = { [AREA_A]: "Apple Ads · Örnek uygulama A", [AREA_B]: "Apple Ads · Örnek uygulama B" };

function row(fields: Partial<BusinessPnlRow> & { day: string; category: BusinessLedgerCategory; usdCents: string }): BusinessPnlRow {
  return {
    direction: BUSINESS_LEDGER_CATEGORIES[fields.category].direction,
    projectId: null,
    areaId: null,
    subscriptionKind: null,
    acquisition: null,
    effectiveCertainty: "estimated",
    ...fields,
  };
}

/** Net subscription income per product × kind × acquisition: paid 33.600, net 24.980 (new 9.240, renewal 15.740). */
const SUBSCRIPTION_GROUPS = [
  { projectId: PRODUCT_A, kind: "new", acquisition: "ad", paid: 3890, tax: -280, refunds: -80, commission: -640 },
  { projectId: PRODUCT_A, kind: "new", acquisition: "organic", paid: 4790, tax: -340, refunds: -110, commission: -780 },
  { projectId: PRODUCT_B, kind: "new", acquisition: "ad", paid: 1460, tax: -110, refunds: -30, commission: -230 },
  { projectId: PRODUCT_B, kind: "new", acquisition: "organic", paid: 2290, tax: -160, refunds: -50, commission: -380 },
  { projectId: PRODUCT_A, kind: "renewal", acquisition: "organic", paid: 14380, tax: -1020, refunds: -320, commission: -2350 },
  { projectId: PRODUCT_B, kind: "renewal", acquisition: "organic", paid: 6790, tax: -490, refunds: -150, commission: -1100 },
] as const;

function novemberRows(options: { inAppAdsEstimated: boolean }): BusinessPnlRow[] {
  const rows: BusinessPnlRow[] = [];
  SUBSCRIPTION_GROUPS.forEach((group, index) => {
    const base = { day: `2026-11-${10 + index}`, projectId: group.projectId, subscriptionKind: group.kind, acquisition: group.acquisition } as const;
    rows.push(row({ ...base, category: "customers_paid", usdCents: usd(group.paid) }));
    rows.push(row({ ...base, category: "store_tax", usdCents: usd(group.tax) }));
    rows.push(row({ ...base, category: "refunds", usdCents: usd(group.refunds) }));
    rows.push(row({ ...base, category: "store_commission", usdCents: usd(group.commission) }));
  });
  rows.push(row({ day: "2026-11-20", category: "in_app_ads", usdCents: usd(760), projectId: PRODUCT_A, effectiveCertainty: options.inAppAdsEstimated ? "estimated" : "final" }));
  rows.push(row({ day: "2026-11-15", category: "in_app_ads", usdCents: usd(370), projectId: PRODUCT_B, effectiveCertainty: "final" }));
  rows.push(row({ day: "2026-11-05", category: "ad_spend", usdCents: usd(4180), areaId: AREA_A, projectId: PRODUCT_A }));
  rows.push(row({ day: "2026-11-05", category: "ad_spend", usdCents: usd(2240), areaId: AREA_B, projectId: PRODUCT_B }));
  rows.push(row({ day: "2026-11-06", category: "creative", usdCents: usd(380), projectId: PRODUCT_A }));
  rows.push(row({ day: "2026-11-07", category: "creative", usdCents: usd(230), projectId: PRODUCT_B }));
  rows.push(row({ day: "2026-11-08", category: "store_page", usdCents: usd(120), projectId: PRODUCT_A }));
  rows.push(row({ day: "2026-11-02", category: "servers", usdCents: usd(4960) }));
  rows.push(row({ day: "2026-11-04", category: "tools", usdCents: usd(1160) }));
  return rows;
}

/** October 1–27: income 23.520 $, expenses 13.940 $, profit 9.580 $ (so November reads +%11, +%7 and +%17). */
const OCTOBER_ROWS: BusinessPnlRow[] = [
  row({ day: "2026-10-12", category: "customers_paid", usdCents: usd(23520), projectId: PRODUCT_A }),
  row({ day: "2026-10-03", category: "servers", usdCents: usd(13940) }),
];

function sixMonths(current: { incomeCents: string; expenseCents: string; profitCents: string }): BusinessSixMonthsPoint[] {
  const past: Array<[string, number, number]> = [
    ["2026-06", 17200, 12100],
    ["2026-07", 18900, 12600],
    ["2026-08", 20400, 13000],
    ["2026-09", 21800, 13400],
    ["2026-10", 23500, 13900],
  ];
  return [
    ...past.map(([month, income, expense]): BusinessSixMonthsPoint => ({
      month,
      incomeCents: usd(income),
      expenseCents: usd(expense),
      profitCents: subtractCents(usd(income), usd(expense)),
      partial: false,
      throughDay: `${month}-${month === "2026-06" || month === "2026-09" ? "30" : "31"}`,
    })),
    { month: SAMPLE_MONTH, ...current, partial: true, throughDay: SAMPLE_AS_OF },
  ];
}

/** Today 07:02 in the finance time zone ("bugün 07:02" whatever the hour of the test). */
export function todayAt0702(): string {
  const today = localDay(new Date(), SAMPLE_TIME_ZONE);
  return new Date(businessDayStartUtc(today, SAMPLE_TIME_ZONE).getTime() + (7 * 60 + 2) * 60_000).toISOString();
}

/**
 * The attention items of the sample month. `title` and `detail` stand for the server's Turkish fallback text and are
 * worded differently on purpose: the screen words an item from its kind and `params` (decision 11), so the server's
 * words show only for the items without values (the phase-2 stop card, the estimated-rate item).
 */
export function attentionItems(): BusinessAttentionItem[] {
  return [
    {
      kind: "source_late",
      severity: "normal",
      title: "Apple Ads · Örnek uygulama B 2 gündür veri göndermedi",
      detail: "Reklam harcaması 25 Kas değeriyle duruyor; gerçek gider biraz daha yüksek olabilir.",
      link: { path: "/finance/sources" },
      params: { sourceId: "apple-b", sourceName: "Apple Ads · Örnek uygulama B", statusCode: null, lastDataDay: "2026-11-25", missingDays: 2 },
    },
    {
      kind: "budget_overrun",
      severity: "high",
      title: "Apple Ads · Örnek uygulama A bütçesi 30 Kas tarihinde dolacak",
      detail: "4.500 $'ın 4.180 $'ı harcandı; ay sonu tahmini 4.640 $.",
      link: { path: "/finance/budget", interactionId: OVERRUN_CARD },
      params: {
        areaId: AREA_A,
        areaName: "Apple Ads · Örnek uygulama A",
        planCents: usd(4500),
        spentCents: usd(4180),
        spentPercent: "93",
        forecastCents: usd(4640),
        fillDay: "2026-11-30",
        overByCents: usd(140),
        filled: false,
        cardNeeded: true,
        interactionId: OVERRUN_CARD,
      },
    },
    {
      kind: "stop_card",
      severity: "high",
      title: "Örnek kampanya zararda",
      detail: "Getiri sayfasında durdurma kartı bekliyor.",
      link: { path: "/finance/returns" },
    },
    {
      kind: "missing_invoice",
      severity: "normal",
      title: "Örnek sunucu faturası girilmedi",
      detail: "Geçen ay 2.140 $ girilmişti.",
      link: { path: "/finance/entries?new=expense&recurringKey=servers%3Aornek-sunucu" },
      params: { recurringKey: "servers:ornek-sunucu", vendor: "Örnek sunucu", category: "servers", lastEnteredDay: "2026-10-25" },
    },
    {
      kind: "fx_estimated",
      severity: "normal",
      title: "Bir kur eksik",
      detail: "Bir satır son bilinen kurla hesaplandı.",
      link: { path: "https://outside.example/finance" },
    },
  ];
}

export interface SummaryOptions {
  basis?: "net" | "gross";
  includeSalaries?: boolean;
  inAppAdsEstimated?: boolean;
}

/** `GET /summary` of the sample month, computed with the shared rules (income 26.110 $, expenses 14.910 $, profit 11.200 $). */
export function sampleSummary(options: SummaryOptions = {}): BusinessFinanceSummary {
  const input: PnlInput = {
    month: SAMPLE_MONTH,
    asOfDay: SAMPLE_AS_OF,
    incomeBasis: options.basis ?? "net",
    includeSalaries: options.includeSalaries ?? false,
    includeFixedCosts: false,
    rows: novemberRows({ inAppAdsEstimated: options.inAppAdsEstimated ?? true }),
    aiCostCents: usd(1640),
    areaNames: AREA_NAMES,
  };
  const pnl = computeProfitAndLoss(input);
  const window = monthComparisonWindow(SAMPLE_MONTH, SAMPLE_AS_OF)!;
  const previous = computeProfitAndLoss({ ...input, month: window.previousMonth, asOfDay: window.previousAsOfDay, rows: OCTOBER_ROWS, aiCostCents: "0" });
  const { products, shared } = computeProducts({ ...input, projects: PROJECTS });
  const subscribers = computeSubscriberMovement({
    month: SAMPLE_MONTH,
    asOfDay: SAMPLE_AS_OF,
    snapshots: [
      { day: "2026-10-31", projectId: PRODUCT_A, value: 2230 },
      { day: "2026-10-31", projectId: PRODUCT_B, value: 950 },
      { day: "2026-11-27", projectId: PRODUCT_A, value: 2390 },
      { day: "2026-11-27", projectId: PRODUCT_B, value: 1010 },
    ],
    gained: [
      { day: "2026-11-05", projectId: PRODUCT_A, acquisition: "ad", value: 328 },
      { day: "2026-11-06", projectId: PRODUCT_A, acquisition: "organic", value: 402 },
      { day: "2026-11-07", projectId: PRODUCT_B, acquisition: "ad", value: 118 },
      { day: "2026-11-08", projectId: PRODUCT_B, acquisition: "organic", value: 192 },
    ],
    expired: [
      { day: "2026-11-03", projectId: PRODUCT_A, value: 620 },
      { day: "2026-11-12", projectId: PRODUCT_B, value: 230 },
    ],
    projects: PROJECTS,
  });
  return {
    month: SAMPLE_MONTH,
    asOfDay: SAMPLE_AS_OF,
    partial: true,
    financeTimeZone: SAMPLE_TIME_ZONE,
    pnl,
    comparison: compareMonths(pnl, previous, window),
    products,
    shared,
    subscribers,
    totalPicture: {
      ratio: "1.2923",
      adRatio: "0.6199",
      newIncomeCents: usd(9240),
      marketingSpendCents: usd(7150),
      adSpendCents: usd(6420),
    },
    sixMonths: sixMonths({ incomeCents: pnl.income.totalCents, expenseCents: pnl.expense.totalCents, profitCents: pnl.profitCents }),
    freshness: [
      { sourceId: "adapty-a", name: "Adapty · Örnek uygulama A", displayStatus: "connected", lastDataDay: SAMPLE_AS_OF, lastSuccessAt: todayAt0702(), missingDays: 0, mode: "server_pull" },
      { sourceId: "apple-b", name: "Apple Ads · Örnek uygulama B", displayStatus: "late", lastDataDay: "2026-11-25", lastSuccessAt: "2020-11-25T02:08:00.000Z", missingDays: 2, mode: "device_push" },
      { sourceId: "manual-expenses", name: "Sunucu, araç ve abonelik giderleri", displayStatus: "connected", lastDataDay: null, lastSuccessAt: null, missingDays: 0, mode: "manual", reminders: ["Örnek sunucu", "Örnek araç"] },
      { sourceId: "manual-income", name: "Uygulama içi reklam geliri", displayStatus: "connected", lastDataDay: null, lastSuccessAt: null, missingDays: 0, mode: "manual", reminders: [] },
      { sourceId: "paperclip-costs", name: "Yapay zekâ ve ajan maliyeti", displayStatus: "connected", lastDataDay: null, lastSuccessAt: null, missingDays: 0, mode: "internal" },
      // An older server sends no way: the row reads by its dates only.
      { sourceId: "older", name: "Adapty · Örnek uygulama B", displayStatus: "setting_up", lastDataDay: null, lastSuccessAt: null, missingDays: 0 },
    ],
    certainty: "estimated",
    attention: attentionItems(),
  };
}

/** A month without a single figure: no rows, no AI cost, no subscriber counts. */
export function emptySummary(overrides: Partial<BusinessFinanceSummary> = {}): BusinessFinanceSummary {
  const input: PnlInput = {
    month: SAMPLE_MONTH,
    asOfDay: SAMPLE_AS_OF,
    incomeBasis: "net",
    includeSalaries: false,
    includeFixedCosts: false,
    rows: [],
    aiCostCents: "0",
  };
  const pnl = computeProfitAndLoss(input);
  return {
    month: SAMPLE_MONTH,
    asOfDay: SAMPLE_AS_OF,
    partial: true,
    financeTimeZone: SAMPLE_TIME_ZONE,
    pnl,
    comparison: null,
    products: [],
    shared: { incomeCents: "0", costCents: "0", lines: [] },
    subscribers: null,
    totalPicture: { ratio: null, adRatio: null, newIncomeCents: "0", marketingSpendCents: "0", adSpendCents: "0" },
    sixMonths: [],
    freshness: [],
    attention: [],
    certainty: "estimated",
    ...overrides,
  };
}

function budgetArea(overrides: Partial<BusinessBudgetsAreaView> & Pick<BusinessBudgetsAreaView, "areaId" | "name">): BusinessBudgetsAreaView {
  return {
    key: overrides.areaId,
    channel: "apple_ads",
    projectId: PRODUCT_A,
    projectName: "Örnek uygulama A",
    status: "active",
    returnMeasure: "campaign",
    plan: { budgetId: `budget-${overrides.areaId}`, amountCents: usd(4500), carriedOverFrom: null, decidedAt: null, decidedByName: null },
    spentCents: usd(4180),
    spentPercent: "93",
    dataThroughDay: SAMPLE_AS_OF,
    missingDays: 0,
    paceCentsPerDay: usd(153),
    forecastCents: usd(4640),
    forecastPercent: "103",
    paceStatus: "on_track",
    overByCents: null,
    fillDay: null,
    filled: false,
    warn: false,
    cardNeeded: false,
    deciders: { budget: "owners", marketing: [] },
    children: [],
    next: { month: "2026-12", draft: null, requested: null, approved: null },
    openLinks: [],
    ...overrides,
  };
}

/** `GET /budgets` of the sample month: two areas over plan, A with its open overrun card, B with a December request. */
export function sampleBudgets(): BusinessBudgetsView {
  return {
    month: SAMPLE_MONTH,
    asOfDay: SAMPLE_AS_OF,
    daysInMonth: 30,
    daysElapsed: 27,
    monthElapsedPercent: "90",
    totals: {
      planCents: usd(9100),
      spentCents: usd(7150),
      forecastCents: "809666.6666667",
      spentPercent: "79",
      areasOver: 2,
      approvedCount: 5,
      areaCount: 5,
      underByCents: "100333.3333333",
    },
    areas: [
      budgetArea({
        areaId: AREA_A,
        name: "Apple Ads · Örnek uygulama A",
        paceStatus: "will_exceed",
        overByCents: usd(140),
        fillDay: "2026-11-30",
        openLinks: [{ linkId: "link-overrun", kind: "budget_overrun", interactionId: OVERRUN_CARD, state: "open" }],
      }),
      budgetArea({
        areaId: AREA_B,
        name: "Apple Ads · Örnek uygulama B",
        projectId: PRODUCT_B,
        projectName: "Örnek uygulama B",
        paceStatus: "will_exceed",
        overByCents: "15666.6666667",
        fillDay: "2026-11-29",
        next: {
          month: "2026-12",
          draft: null,
          requested: { budgetId: "budget-next-b", amountCents: usd(3000), status: "requested", reason: null, draftedByAgentName: null, updatedAt: "2026-11-27T10:00:00.000Z", interactionId: REQUEST_CARD },
          approved: null,
        },
      }),
    ],
    unmapped: null,
    history: [],
  };
}

export function decisionItem(subjectId: string, overrides: Partial<DecisionCenterItem> = {}): DecisionCenterItem {
  return {
    routeId: `route-${subjectId}`,
    subjectKind: "interaction",
    subjectId,
    kind: "request_confirmation",
    status: "pending",
    issue: { id: `issue-${subjectId}`, identifier: "TES-1", title: "Kart görevi" },
    title: null,
    summary: null,
    category: "budget",
    department: null,
    card: {
      question: "Apple Ads · Örnek uygulama A bütçesi ay bitmeden dolacak: 140 $ ek verilsin mi?",
      what: "4.500 $'ın 4.180 $'ı harcandı; bu hızla 30 Kas tarihinde dolar.",
      why: "Ay sonu tahmini 4.640 $; son 7 günün harcama hızıyla hesaplandı.",
      ifYes: "Tavan 4.640 $ olur.",
      ifNo: "Tavan 4.500 $ kalır.",
    },
    urgency: "normal",
    deadlineAt: null,
    escalated: false,
    deciders: [{ userId: "user-owner", name: "Sahip" }],
    isMine: true,
    createdByAgent: null,
    createdAt: "2026-11-27T09:00:00.000Z",
    payload: {},
    viewerCanAnswer: true,
    ...overrides,
  };
}

/**
 * `GET /api/me/business-finance/summary`: two companies with Finance on (one at a loss) and one still to set up. Each
 * company with Finance on carries the same-days comparison of `GET /summary` (decision 9: always sent, null without a
 * day); the sample company's is the overview's own (October through the 27th: 9.580 $, +%17).
 */
export function sampleCompanies(): BusinessFinanceCompaniesSummary {
  const months = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
  return {
    month: SAMPLE_MONTH,
    companies: [
      {
        companyId: "company-2",
        name: "İkinci örnek şirket",
        issuePrefix: "IKI",
        enabled: true,
        pnl: { incomeCents: usd(6840), expenseCents: usd(9320), profitCents: usd(-2480), marginPercent: "-36", partial: true, throughDay: SAMPLE_AS_OF },
        marketing: { spentCents: usd(5100), planCents: "0", forecastCents: usd(5600) },
        waitingMoneyDecisions: 1,
        dataHealth: { lateSources: 0, errorSources: 0 },
        sixMonths: [-3900, -3600, -3200, -3000, -2700, -2480].map((value, index) => ({ month: months[index]!, profitCents: usd(value) })),
        comparison: {
          previousMonth: "2026-10",
          throughDay: 27,
          incomeChangePercent: "6",
          expenseChangePercent: "4",
          profitChangePercent: "-1",
          previousProfitCents: usd(-2450),
        },
      },
      {
        companyId: "company-1",
        name: "Örnek şirket",
        issuePrefix: "TES",
        enabled: true,
        pnl: { incomeCents: usd(26110), expenseCents: usd(14910), profitCents: usd(11200), marginPercent: "43", partial: true, throughDay: SAMPLE_AS_OF },
        marketing: { spentCents: usd(7150), planCents: usd(9100), forecastCents: "809666.6666667" },
        waitingMoneyDecisions: 3,
        dataHealth: { lateSources: 1, errorSources: 0 },
        sixMonths: [5100, 6300, 7400, 8400, 9600, 11200].map((value, index) => ({ month: months[index]!, profitCents: usd(value) })),
        comparison: sampleSummary().comparison,
      },
      { companyId: "company-3", name: "Üçüncü örnek şirket", issuePrefix: "UCU", enabled: false, comparison: null },
    ],
    totals: { incomeCents: usd(32950), expenseCents: usd(24230), profitCents: usd(8720), waitingMoneyDecisions: 4, companyCount: 3, enabledCount: 2 },
  };
}
