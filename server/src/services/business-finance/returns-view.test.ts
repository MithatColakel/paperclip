import { describe, expect, it } from "vitest";
import type { BusinessReturnsRow } from "@paperclipai/shared";
import { businessReturnsViewOf, type BusinessReturnsData } from "./returns.js";

/**
 * Fork (finance) phase-2 integration (2026-11-29): "Zararda duran harcama" (`summary.lossSpendCents`) counts the ad spend
 * of a losing ad campaign once, even when a losing Paperclip campaign linked to it carries the same spend in its cost
 * (the campaign money rule counts linked ad spend, §4.9). Pure: synthetic rows and amounts only.
 */

const usd = (dollars: number) => `${Math.round(dollars * 100)}.0000000`;

function row(id: string, kind: BusinessReturnsRow["kind"], verdict: BusinessReturnsRow["verdict"], monthSpendCents: string): BusinessReturnsRow {
  return {
    id, kind, name: id, projectIds: [], areaId: null, channel: kind === "ad_campaign" ? "apple_ads" : "paperclip", monthSpendCents,
    paidSubscribers: null, costPerSubscriberCents: null, ratios: { d7: null, d30: null, d60: null }, estimated: false,
    payback: { day: null, exact: null }, verdict, verdictFrom: null, brandSearch: false, decision: null, ageDays: 90, lifetimeSpendCents: monthSpendCents,
  };
}

function data(rows: BusinessReturnsRow[], shared: Array<[string, string, string]>): BusinessReturnsData {
  const sharedAdSpend: BusinessReturnsData["sharedAdSpend"] = new Map();
  for (const [paperclipId, campaignId, cents] of shared) sharedAdSpend.set(paperclipId, [...(sharedAdSpend.get(paperclipId) ?? []), { campaignId, cents }]);
  return {
    month: "2026-11", asOfDay: "2026-11-27", basis: "net",
    rule: { verdictDays: 60, profitableMin: "1.0000", borderlineMin: "0.8000", earlyAgeDays: 30, earlySpendMinCents: usd(200) },
    rows, adInputs: new Map(), totalPicture: {}, products: [], sources: [], sharedAdSpend,
  };
}

describe("returns summary: spend in losing rows (lossSpendCents)", () => {
  it("counts a losing ad campaign's spend once when a losing Paperclip campaign carries it too", () => {
    const rows = [row("ad-1", "ad_campaign", "losing", usd(300)), row("pc-1", "paperclip_campaign", "losing", usd(500))];
    // 200 $ of the Paperclip campaign's 500 $ is the ad campaign's spend on the month's days of the campaign.
    expect(businessReturnsViewOf(data(rows, [["pc-1", "ad-1", usd(200)]])).summary.lossSpendCents).toBe(usd(600));
  });

  it("keeps the linked spend in the Paperclip campaign's share while the ad row does not count it", () => {
    const profitableAd = [row("ad-1", "ad_campaign", "profitable", usd(300)), row("pc-1", "paperclip_campaign", "losing", usd(500))];
    expect(businessReturnsViewOf(data(profitableAd, [["pc-1", "ad-1", usd(200)]])).summary.lossSpendCents).toBe(usd(500));
    // The ad row filtered out of the view (another area): nothing is counted twice, so nothing is taken off.
    const onlyPaperclip = [row("pc-1", "paperclip_campaign", "losing", usd(500))];
    expect(businessReturnsViewOf(data(onlyPaperclip, [["pc-1", "ad-1", usd(200)]])).summary.lossSpendCents).toBe(usd(500));
  });
});
