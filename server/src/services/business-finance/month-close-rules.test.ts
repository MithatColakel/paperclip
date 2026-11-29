import { describe, expect, it } from "vitest";
import { computeProfitAndLoss, type BusinessPnlRow, type PnlInput } from "@paperclipai/shared";
import {
  businessClosedMonthDeltas,
  businessClosedMonthNewKey,
  businessDayInClosedMonth,
  type BusinessClosedMonthLedger,
} from "./month-adjustments.js";
import {
  monthCloseAdjustmentKey,
  monthCloseAdjustments,
  monthCloseDiff,
  monthCloseEstimateRows,
  monthCloseEvidence,
  monthCloseInvoices,
  monthCloseMissing,
  monthCloseReady,
  monthCloseSourceCheck,
  monthCloseSummary,
  storeReportDiffPercent,
  storeReportLineTotals,
  type BusinessMonthCloseChecklist,
} from "./month-close-rules.js";
import {
  firstOpenBusinessMonthAfter,
  nextPriorPeriodRevision,
  parsePriorPeriodAdjustmentKey,
  priorPeriodAdjustmentKey,
  priorPeriodBookingDay,
} from "./month-locks.js";

/**
 * Fork (finance, phase 3): the pure rules of the month close and of prior-period adjustments (doc/business-finance.md
 * §6.5, §6.6.6 step 6; synthetic amounts in the shape of the sample month, §12.5).
 */

const usd = (dollars: number) => `${dollars * 100}.0000000`;
const source = (overrides: Partial<Parameters<typeof monthCloseSourceCheck>[1]> = {}) => ({
  lastDataDay: "2026-12-02",
  firstDataDay: "2026-09-01",
  backfillFrom: null,
  backfillReached: null,
  resendFrom: null,
  unreadDays: [],
  ...overrides,
});

describe("month close: a source's days (monthCloseSourceCheck)", () => {
  it("is complete when every day of the month is read", () => {
    expect(monthCloseSourceCheck("2026-11", source())).toEqual({ daysWithData: 30, daysInMonth: 30, complete: true });
  });

  it("counts the days after the last data day as missing", () => {
    expect(monthCloseSourceCheck("2026-11", source({ lastDataDay: "2026-11-28" }))).toEqual({ daysWithData: 28, daysInMonth: 30, complete: false });
  });

  it("owes the days from the source's first data day only, and nothing for a month before it", () => {
    expect(monthCloseSourceCheck("2026-11", source({ firstDataDay: "2026-11-19" }))).toEqual({ daysWithData: 12, daysInMonth: 12, complete: true });
    expect(monthCloseSourceCheck("2026-08", source())).toBeNull();
  });

  it("counts an outage day not read again yet, a pending backfill day and a day read again as missing", () => {
    expect(monthCloseSourceCheck("2026-11", source({ unreadDays: ["2026-11-10", "2026-11-11", "2026-10-02"] })))
      .toEqual({ daysWithData: 28, daysInMonth: 30, complete: false });
    // The owner asked for history from 1 Oct; the backfill read back to 20 Nov so far.
    expect(monthCloseSourceCheck("2026-11", source({ firstDataDay: "2026-11-20", backfillFrom: "2026-10-01", backfillReached: "2026-11-20" })))
      .toEqual({ daysWithData: 11, daysInMonth: 30, complete: false });
    expect(monthCloseSourceCheck("2026-10", source({ firstDataDay: "2026-10-01", backfillFrom: "2026-10-01", backfillReached: "2026-10-01" })))
      .toEqual({ daysWithData: 31, daysInMonth: 31, complete: true });
    // "Şu günden yeniden çek" from 25 Nov: those days may still change.
    expect(monthCloseSourceCheck("2026-11", source({ resendFrom: "2026-11-25" }))).toEqual({ daysWithData: 24, daysInMonth: 30, complete: false });
    expect(monthCloseSourceCheck("2026-10", source({ resendFrom: "2026-11-25" }))).toEqual({ daysWithData: 31, daysInMonth: 31, complete: true });
  });

  it("owes the whole month from a connected source that never delivered", () => {
    expect(monthCloseSourceCheck("2026-11", source({ lastDataDay: null, firstDataDay: null }))).toEqual({ daysWithData: 0, daysInMonth: 30, complete: false });
    // Unless the history the owner asked for starts after the month.
    expect(monthCloseSourceCheck("2026-11", source({ lastDataDay: null, firstDataDay: null, backfillFrom: "2026-12-01" }))).toBeNull();
  });
});

describe("month close: recurring invoices (monthCloseInvoices)", () => {
  const entry = (overrides: Partial<Parameters<typeof monthCloseInvoices>[1][number]>) => ({
    recurringKey: "servers:ornek-sunucu",
    recurring: true,
    vendor: "Örnek sunucu",
    category: "servers" as const,
    day: "2026-10-05",
    usdCents: usd(2140),
    createdAt: "2026-10-05T08:00:00.000Z",
    ...overrides,
  });

  it("lists the invoices the month expects, entered or not, and the ones first marked recurring in it", () => {
    const invoices = monthCloseInvoices("2026-11", [
      entry({}),
      entry({ day: "2026-11-04", usdCents: usd(2100), recurring: false }),
      entry({ day: "2026-11-20", usdCents: usd(40), recurring: false }),
      entry({ recurringKey: "tools:ornek-arac", vendor: "Örnek araç", category: "tools", day: "2026-10-12", usdCents: usd(390) }),
      // Marked recurring for the first time in the month.
      entry({ recurringKey: "subscriptions:ornek-abonelik", vendor: "Örnek abonelik", category: "subscriptions", day: "2026-11-02", usdCents: usd(15) }),
      // Its latest entry before the month is not recurring any more.
      entry({ recurringKey: null, vendor: "Eski tedarikçi", category: "tools", day: "2026-10-01", recurring: false }),
      // After the month: not read.
      entry({ recurringKey: "tools:ornek-arac", vendor: "Örnek araç", category: "tools", day: "2026-12-01", usdCents: usd(390) }),
    ], ["tools:ornek-arac"]);
    expect(invoices).toEqual([
      { recurringKey: "servers:ornek-sunucu", vendor: "Örnek sunucu", category: "servers", entered: true, dismissed: false, usdCents: usd(2140) },
      { recurringKey: "tools:ornek-arac", vendor: "Örnek araç", category: "tools", entered: false, dismissed: true, usdCents: null },
      { recurringKey: "subscriptions:ornek-abonelik", vendor: "Örnek abonelik", category: "subscriptions", entered: true, dismissed: false, usdCents: usd(15) },
    ]);
  });
});

function checklist(overrides: Partial<BusinessMonthCloseChecklist> = {}): BusinessMonthCloseChecklist {
  return {
    sources: [{ sourceId: "s-adapty", name: "Adapty · Örnek uygulama A", daysWithData: 30, daysInMonth: 30, complete: true }],
    invoices: [{ recurringKey: "servers:ornek-sunucu", vendor: "Örnek sunucu", category: "servers", entered: true, dismissed: false, usdCents: usd(2140) }],
    storeReports: [{ sourceId: "s-store", name: "Mağaza ödeme raporu · Örnek uygulama A", received: true, diffPercent: "0.8" }],
    inAppAds: { final: true, estimatedCents: usd(1130), finalCents: usd(1162) },
    ...overrides,
  };
}

describe("month close: readiness and the 409 details", () => {
  it("is ready only when the four checks are done; a dismissed invoice counts as entered", () => {
    expect(monthCloseReady(checklist())).toBe(true);
    const dismissed = checklist({ invoices: [{ recurringKey: "tools:x", vendor: "X", category: "tools", entered: false, dismissed: true, usdCents: null }] });
    expect(monthCloseReady(dismissed)).toBe(true);
    const open = checklist({
      sources: [{ sourceId: "s-apple", name: "Apple Ads", daysWithData: 28, daysInMonth: 30, complete: false }],
      invoices: [{ recurringKey: "tools:x", vendor: "X", category: "tools", entered: false, dismissed: false, usdCents: null }],
      storeReports: [{ sourceId: "s-store", name: "Rapor", received: false, diffPercent: null }],
      inAppAds: { final: false, estimatedCents: usd(1130), finalCents: null },
    });
    expect(monthCloseReady(open)).toBe(false);
    expect(monthCloseMissing(open)).toEqual({ sources: ["s-apple"], invoices: ["tools:x"], storeReports: ["s-store"], inAppAds: true });
    expect(monthCloseEvidence(open)).toEqual({ subscription_net: false, in_app_ads: false, ad_spend: false, other_expense_total: false });
    expect(monthCloseEvidence(checklist({ storeReports: [{ sourceId: "s-store", name: "Rapor", received: false, diffPercent: null }] })))
      .toEqual({ subscription_net: false, in_app_ads: true, ad_spend: true, other_expense_total: true });
  });
});

// The sample month's lines (§12.5): estimated from the month's rows, final after the close.
const base: Omit<PnlInput, "rows" | "aiCostCents"> = { month: "2026-11", asOfDay: "2026-12-02", incomeBasis: "net", includeSalaries: false, includeFixedCosts: false };
const row = (category: BusinessPnlRow["category"], dollars: number, extra: Partial<BusinessPnlRow> = {}): BusinessPnlRow => ({
  day: "2026-11-15",
  direction: ["customers_paid", "store_tax", "refunds", "store_commission", "in_app_ads", "other_income"].includes(category) ? "income" : "expense",
  category,
  usdCents: usd(dollars),
  projectId: "p-a",
  areaId: category === "ad_spend" ? "area-a" : null,
  subscriptionKind: null,
  acquisition: null,
  effectiveCertainty: "estimated",
  ...extra,
});

describe("month close: estimated against final (monthCloseDiff)", () => {
  const rows = [
    row("customers_paid", 33600), row("store_tax", -2400), row("refunds", -740), row("store_commission", -5480),
    row("in_app_ads", 1162, { effectiveCertainty: "final" }), row("ad_spend", 6420), row("servers", 4960, { projectId: null }),
    row("creative", 610), row("store_page", 120), row("tools", 1160, { projectId: null }),
  ];
  const estimatedInApp = row("in_app_ads", 1130);
  const finalInApp = rows[4]!;
  const estimated = computeProfitAndLoss({ ...base, rows: monthCloseEstimateRows(rows, [{ replacement: finalInApp, root: estimatedInApp }]), aiCostCents: usd(1640) });
  const adjustments = monthCloseAdjustments(
    [{ category: "store_commission", projectId: "p-a", areaId: null, usdCents: usd(-5320) }],
    rows,
  );
  const final = computeProfitAndLoss({
    ...base,
    rows: [...rows, row("store_commission", 0, { usdCents: adjustments[0]!.deltaCents, day: "2026-11-30" })],
    aiCostCents: usd(1640),
  });

  it("gives the five lines, the final replacement counted as the estimate it replaced", () => {
    expect(adjustments).toEqual([{ category: "store_commission", projectId: "p-a", areaId: null, usdCents: usd(-5320), deltaCents: usd(160) }]);
    expect(monthCloseDiff(estimated, final, { subscription_net: true, in_app_ads: true, ad_spend: true, other_expense_total: true })).toEqual([
      { line: "subscription_net", estimatedCents: usd(24980), finalCents: usd(25140), diffCents: usd(160) },
      { line: "in_app_ads", estimatedCents: usd(1130), finalCents: usd(1162), diffCents: usd(32) },
      { line: "ad_spend", estimatedCents: usd(6420), finalCents: usd(6420), diffCents: usd(0) },
      { line: "other_expense_total", estimatedCents: usd(8490), finalCents: usd(8490), diffCents: usd(0) },
      { line: "profit", estimatedCents: usd(11200), finalCents: usd(11392), diffCents: usd(192) },
    ]);
  });

  it("keeps a line's final value null until its evidence is in, and profit until all four are", () => {
    const diff = monthCloseDiff(estimated, final, { subscription_net: false, in_app_ads: true, ad_spend: true, other_expense_total: true });
    expect(diff.find((line) => line.line === "subscription_net")).toMatchObject({ finalCents: null, diffCents: null });
    expect(diff.find((line) => line.line === "in_app_ads")).toMatchObject({ finalCents: usd(1162) });
    expect(diff.find((line) => line.line === "profit")).toMatchObject({ estimatedCents: usd(11200), finalCents: null, diffCents: null });
  });

  it("builds the month summary from the final P&L, leaving out the parts without data", () => {
    expect(monthCloseSummary({ final, previousProfitCents: usd(9580), budget: { areaCount: 5, areasOver: 1 }, verdicts: { profitable: 4, borderline: 1, losing: 1, early: 2 }, subscribers: { start: 3180, end: 3412 } }))
      .toEqual({
        pnl: { incomeCents: usd(26302), expenseCents: usd(14910), profitCents: usd(11392), previousProfitCents: usd(9580) },
        marketing: { spentCents: usd(7150), areaCount: 5, areasOver: 1 },
        verdicts: { profitable: 4, borderline: 1, losing: 1, early: 2 },
        subscribers: { start: 3180, end: 3412 },
      });
    expect(monthCloseSummary({ final, previousProfitCents: null, budget: null, verdicts: null, subscribers: null }))
      .toEqual({ pnl: expect.objectContaining({ previousProfitCents: null }), marketing: { spentCents: usd(7150), areaCount: null, areasOver: null } });
  });
});

describe("month close: store reports and close adjustment keys", () => {
  it("reads a report's lines in the ledger's sign convention and measures its difference", () => {
    const totals = storeReportLineTotals([
      { category: "customers_paid", amountCents: usd(17900) },
      { category: "store_commission", amountCents: usd(2600) },
      { category: "store_commission", amountCents: usd(-100) },
      { category: "refunds", amountCents: usd(-300) },
      { category: "not_a_category", amountCents: usd(5) },
    ]);
    expect([...totals]).toEqual([["customers_paid", usd(17900)], ["store_commission", usd(-2700)], ["refunds", usd(-300)]]);
    expect(storeReportDiffPercent(usd(10080), usd(10000))).toBe("0.8");
    expect(storeReportDiffPercent(usd(9970), usd(10000))).toBe("-0.3");
    expect(storeReportDiffPercent(usd(5), usd(0))).toBeNull();
  });

  it("keys close adjustments by month, category, product and area", () => {
    expect(monthCloseAdjustmentKey("2026-11", "customers_paid", "p-a", null)).toBe("close:2026-11:customers_paid:p-a:-");
    expect(monthCloseAdjustmentKey("2026-11", "ad_spend", null, "area-a")).toBe("close:2026-11:ad_spend:-:area-a");
  });
});

describe("prior-period adjustments (month-locks.ts, month-adjustments.ts)", () => {
  it("books on the first day of the first open month after the closed one", () => {
    expect(firstOpenBusinessMonthAfter("2026-10", new Set(["2026-10"]))).toBe("2026-11");
    expect(firstOpenBusinessMonthAfter("2026-10", new Set(["2026-10", "2026-11", "2026-12"]))).toBe("2027-01");
    expect(priorPeriodBookingDay("2026-10", new Set(["2026-10", "2026-11"]))).toBe("2026-12-01");
  });

  it("numbers the adjustments of a row after its own revision and every earlier adjustment, voided ones included", () => {
    const key = "src:s1:l:2026-11-24:ad_spend:1500000101:TR";
    expect(priorPeriodAdjustmentKey(key, 2)).toBe(`ppa:${key}:r2`);
    expect(parsePriorPeriodAdjustmentKey(`ppa:${key}:r12`)).toEqual({ originalKey: key, revision: 12 });
    expect(parsePriorPeriodAdjustmentKey(`manual:${key}`)).toBeNull();
    expect(parsePriorPeriodAdjustmentKey(`ppa:${key}:r0`)).toBeNull();
    expect(nextPriorPeriodRevision(1, [], key)).toBe(2);
    expect(nextPriorPeriodRevision(3, [`ppa:${key}:r2`], key)).toBe(4);
    expect(nextPriorPeriodRevision(1, [`ppa:${key}:r2`, `ppa:${key}:r5`, `ppa:other:r9`], key)).toBe(6);
  });

  it("brings what is booked for a closed month's key to the re-sent value, per currency", () => {
    const original = { amountCents: usd(100), currency: "EUR" };
    expect(businessClosedMonthDeltas({ original, booked: undefined, target: { amountCents: usd(100), currency: "EUR" } })).toEqual([]);
    expect(businessClosedMonthDeltas({ original, booked: undefined, target: { amountCents: usd(110), currency: "EUR" } })).toEqual([{ currency: "EUR", amountCents: usd(10) }]);
    // Earlier adjustments count as booked: the same value again books nothing; a new one books the difference.
    const booked = new Map([["EUR", 1000n * 10_000_000n]]);
    expect(businessClosedMonthDeltas({ original, booked, target: { amountCents: usd(110), currency: "EUR" } })).toEqual([]);
    expect(businessClosedMonthDeltas({ original, booked, target: { amountCents: usd(105), currency: "EUR" } })).toEqual([{ currency: "EUR", amountCents: usd(-5) }]);
    // A key the window no longer carries goes to zero; a changed currency zeroes the old one and books the new one.
    expect(businessClosedMonthDeltas({ original, booked, target: null })).toEqual([{ currency: "EUR", amountCents: usd(-110) }]);
    expect(businessClosedMonthDeltas({ original, booked: undefined, target: { amountCents: usd(120), currency: "USD" } }))
      .toEqual([{ currency: "EUR", amountCents: usd(-100) }, { currency: "USD", amountCents: usd(120) }]);
  });

  it("holds a new key of a closed month with a zero row there and books its amount", () => {
    const state: BusinessClosedMonthLedger = { closed: new Set(["2026-11"]), booked: new Map(), keys: new Map() };
    expect(businessDayInClosedMonth(state, "2026-11-30")).toBe(true);
    expect(businessDayInClosedMonth(state, "2026-12-01")).toBe(false);
    expect(businessDayInClosedMonth(null, "2026-11-30")).toBe(false);
    const insert = {
      companyId: "c1", day: "2026-11-24", direction: "expense", category: "ad_spend", entryKind: "source", areaId: "area-a", projectId: "p-a",
      businessCampaignId: "camp-1", country: "TR", sourceId: "s1", amountCents: usd(44), currency: "EUR", fxRate: "1.05", usdCents: "4620.0000000",
      certainty: "estimated", dedupeKey: "src:s1:l:2026-11-24:ad_spend:1500000101:TR", writerKind: "device",
    };
    const { placeholder, pending } = businessClosedMonthNewKey(state, insert);
    expect(placeholder).toMatchObject({ amountCents: "0.0000000", usdCents: "0.0000000", certainty: "final", dedupeKey: insert.dedupeKey, day: "2026-11-24" });
    expect(pending).toEqual({
      original: {
        dedupeKey: insert.dedupeKey, day: "2026-11-24", revision: 1, direction: "expense", category: "ad_spend", areaId: "area-a", projectId: "p-a",
        roadmapItemId: null, businessCampaignId: "camp-1", country: "TR", subscriptionKind: null, acquisition: null,
      },
      deltas: [{ currency: "EUR", amountCents: usd(44) }],
    });
    expect(businessClosedMonthNewKey(state, { ...insert, amountCents: "0.0000000" }).pending).toBeNull();
  });
});
