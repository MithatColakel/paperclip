/**
 * Fork (finance): fixtures the business-finance test files share: the sample month of doc §12.5 (made-up figures in
 * the shape of the owner-approved drafts) and fixed ids. Test code only; `../business-finance.ts` does not
 * re-export it.
 */
import { subtractCents, usdToCents } from "../money.js";
import {
  BUSINESS_LEDGER_CATEGORIES, sumCents, type BusinessLedgerCategory, type BusinessPnlRow, type BusinessSubscriberGain,
  type BusinessSubscriberLoss, type BusinessSubscriberSnapshot, type PnlInput,
} from "../business-finance.js";

// ---------------------------------------------------------------------------
// Sample month (doc/business-finance.md §12.5): "Örnek şirket", November 2026, data through 27 Nov.
// ---------------------------------------------------------------------------

export const NBSP = " ";
export const MINUS = "−";
export const TR = { locale: "tr" as const };
export const EN = { locale: "en" as const };
export const usd = (amount: number | string) => usdToCents(amount);

export const MONTH = "2026-11";
export const AS_OF = "2026-11-27";
export const PRODUCT_A = "aaaaaaaa-0000-4000-8000-00000000000a";
export const PRODUCT_B = "bbbbbbbb-0000-4000-8000-00000000000b";
export const AREA_A = "a1a1a1a1-0000-4000-8000-000000000011";
export const AREA_B = "b2b2b2b2-0000-4000-8000-000000000012";
export const AREA_CREATIVE = "c3c3c3c3-0000-4000-8000-000000000013";
export const AREA_STORE = "d4d4d4d4-0000-4000-8000-000000000014";
export const AREA_CONTENT = "e5e5e5e5-0000-4000-8000-000000000015";
export const PROJECTS = [
  { id: PRODUCT_A, name: "Örnek uygulama A" },
  { id: PRODUCT_B, name: "Örnek uygulama B" },
];
const AREA_NAMES = { [AREA_A]: "Apple Ads · Örnek uygulama A", [AREA_B]: "Apple Ads · Örnek uygulama B" };

export function novemberDay(day: number): string {
  return `2026-11-${String(day).padStart(2, "0")}`;
}
export function row(fields: Partial<BusinessPnlRow> & { day: string; category: BusinessLedgerCategory; usdCents: string }): BusinessPnlRow {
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

/** Net subscription income per product × kind × acquisition (sums: new 9.240, renewal 15.740, net 24.980). */
const SUBSCRIPTION_GROUPS = [
  { projectId: PRODUCT_A, kind: "new", acquisition: "ad", paid: 3890, tax: -280, refunds: -80, commission: -640 },
  { projectId: PRODUCT_A, kind: "new", acquisition: "organic", paid: 4790, tax: -340, refunds: -110, commission: -780 },
  { projectId: PRODUCT_B, kind: "new", acquisition: "ad", paid: 1460, tax: -110, refunds: -30, commission: -230 },
  { projectId: PRODUCT_B, kind: "new", acquisition: "organic", paid: 2290, tax: -160, refunds: -50, commission: -380 },
  { projectId: PRODUCT_A, kind: "renewal", acquisition: "organic", paid: 14380, tax: -1020, refunds: -320, commission: -2350 },
  { projectId: PRODUCT_B, kind: "renewal", acquisition: "organic", paid: 6790, tax: -490, refunds: -150, commission: -1100 },
] as const;

/** Daily rows of one area: fixed last-7-day values, a flat middle, and day 1 carrying the rest of `total`. */
function areaRows(areaId: string, projectId: string, total: string, lastDay: number, lastSeven: string[], middle: string): BusinessPnlRow[] {
  const rows: BusinessPnlRow[] = [];
  lastSeven.forEach((cents, index) => rows.push(row({ day: novemberDay(lastDay - 6 + index), category: "ad_spend", usdCents: cents, areaId, projectId })));
  for (let day = 2; day <= lastDay - 7; day += 1) rows.push(row({ day: novemberDay(day), category: "ad_spend", usdCents: middle, areaId, projectId }));
  rows.push(row({ day: novemberDay(1), category: "ad_spend", usdCents: subtractCents(total, sumCents(rows.map((r) => r.usdCents))), areaId, projectId }));
  return rows;
}

function sampleRows(): BusinessPnlRow[] {
  const rows: BusinessPnlRow[] = [];
  SUBSCRIPTION_GROUPS.forEach((group, index) => {
    const day = novemberDay(10 + index);
    const base = { day, projectId: group.projectId, subscriptionKind: group.kind, acquisition: group.acquisition } as const;
    rows.push(row({ ...base, category: "customers_paid", usdCents: usd(group.paid) }));
    rows.push(row({ ...base, category: "store_tax", usdCents: usd(group.tax) }));
    rows.push(row({ ...base, category: "refunds", usdCents: usd(group.refunds) }));
    rows.push(row({ ...base, category: "store_commission", usdCents: usd(group.commission) }));
  });
  rows.push(row({ day: novemberDay(27), category: "in_app_ads", usdCents: usd(760), projectId: PRODUCT_A, effectiveCertainty: "estimated" }));
  rows.push(row({ day: novemberDay(15), category: "in_app_ads", usdCents: usd(370), projectId: PRODUCT_B, effectiveCertainty: "final" }));
  // Apple Ads · A: 4.180 $ through 27 Nov, last 7 days 1.073,33 $ (pace 153,33 $/day).
  rows.push(...areaRows(AREA_A, PRODUCT_A, usd(4180), 27, [...Array(6).fill("15333.3333333"), "15333.3333336"], "15000"));
  // Apple Ads · B: device last delivered 25 Nov; 2.240 $, last 7 days 583,33 $.
  rows.push(...areaRows(AREA_B, PRODUCT_B, usd(2240), 25, [...Array(6).fill("8333.3333333"), "8333.3333336"], "9000"));
  // Kreatif üretim 610 $ (A 380, B 230); its last 7 days hold 163,33 $.
  rows.push(row({ day: novemberDay(5), category: "creative", usdCents: usd(380), areaId: AREA_CREATIVE, projectId: PRODUCT_A }));
  rows.push(row({ day: novemberDay(24), category: "creative", usdCents: "16333.3333334", areaId: AREA_CREATIVE, projectId: PRODUCT_B }));
  rows.push(row({ day: novemberDay(10), category: "creative", usdCents: "6666.6666666", areaId: AREA_CREATIVE, projectId: PRODUCT_B }));
  rows.push(row({ day: novemberDay(8), category: "store_page", usdCents: usd(120), areaId: AREA_STORE, projectId: PRODUCT_A }));
  rows.push(row({ day: novemberDay(2), category: "servers", usdCents: usd(2140) }));
  rows.push(row({ day: novemberDay(3), category: "servers", usdCents: usd(2820) }));
  rows.push(row({ day: novemberDay(4), category: "tools", usdCents: usd(1160) }));
  // Rows that must not count: salaries while the switch is off, a day after asOfDay, the previous month.
  rows.push(row({ day: novemberDay(15), category: "salaries", usdCents: usd(3000) }));
  rows.push(row({ day: novemberDay(28), category: "ad_spend", usdCents: usd(999), areaId: AREA_A, projectId: PRODUCT_A }));
  rows.push(row({ day: "2026-10-31", category: "servers", usdCents: usd(500) }));
  return rows;
}

export const SAMPLE_ROWS = sampleRows();
export const AI_COST = usd(1640);
export const PNL_INPUT: PnlInput = {
  month: MONTH,
  asOfDay: AS_OF,
  incomeBasis: "net",
  includeSalaries: false,
  includeFixedCosts: false,
  rows: SAMPLE_ROWS,
  aiCostCents: AI_COST,
  areaNames: AREA_NAMES,
};

export const SNAPSHOTS: BusinessSubscriberSnapshot[] = [
  { day: "2026-10-31", projectId: PRODUCT_A, value: 2230 },
  { day: "2026-10-31", projectId: PRODUCT_B, value: 950 },
  { day: "2026-11-27", projectId: PRODUCT_A, value: 2390 },
  { day: "2026-11-27", projectId: PRODUCT_B, value: 1010 },
];
export const GAINED: BusinessSubscriberGain[] = [
  { day: "2026-11-05", projectId: PRODUCT_A, acquisition: "ad", value: 200 },
  { day: "2026-11-20", projectId: PRODUCT_A, acquisition: "ad", value: 128 },
  { day: "2026-11-06", projectId: PRODUCT_A, acquisition: "organic", value: 402 },
  { day: "2026-11-07", projectId: PRODUCT_B, acquisition: "ad", value: 118 },
  { day: "2026-11-08", projectId: PRODUCT_B, acquisition: "organic", value: 192 },
  { day: "2026-11-28", projectId: PRODUCT_A, acquisition: "ad", value: 50 },
  { day: "2026-10-30", projectId: PRODUCT_B, acquisition: "organic", value: 70 },
];
/** Adapty's `subscriptions_expired` rows (synthetic): 570 + 250 = 820 inside the view, two rows outside it. */
export const EXPIRED: BusinessSubscriberLoss[] = [
  { day: "2026-11-03", projectId: PRODUCT_A, value: 300 },
  { day: "2026-11-19", projectId: PRODUCT_A, value: 270 },
  { day: "2026-11-12", projectId: PRODUCT_B, value: 250 },
  { day: "2026-11-28", projectId: PRODUCT_A, value: 40 },
  { day: "2026-10-31", projectId: PRODUCT_B, value: 15 },
];

// ---------------------------------------------------------------------------
// Ids
// ---------------------------------------------------------------------------

export const ID_1 = "11111111-1111-4111-8111-111111111111";
export const ID_2 = "22222222-2222-4222-8222-222222222222";
