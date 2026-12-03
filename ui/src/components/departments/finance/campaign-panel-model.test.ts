import { describe, expect, it } from "vitest";
import {
  DEFAULT_CAMPAIGN_WINDOW,
  campaignAgeDays,
  campaignWindowParam,
  campaignWindowQuery,
  campaignWindowValid,
  curveBarDays,
  parseCampaignWindowParam,
} from "./campaign-panel-model";

/** Fork (finance campaign panel, owner 2026-12-03): the window a person picks and the labels of the curve's bars. */
describe("campaign panel model", () => {
  const context = { asOfDay: "2026-11-27", startDay: "2026-09-10" };

  it("asks for the server's default, the last N days, since the start or a custom window", () => {
    expect(campaignWindowQuery(DEFAULT_CAMPAIGN_WINDOW, context)).toBeNull();
    expect(campaignWindowQuery({ preset: "d30", from: null, to: null }, context)).toEqual({ from: "2026-10-29", to: "2026-11-27" });
    expect(campaignWindowQuery({ preset: "d90", from: null, to: null }, context)).toEqual({ from: "2026-08-30", to: "2026-11-27" });
    expect(campaignWindowQuery({ preset: "all", from: null, to: null }, context)).toEqual({ from: "2026-09-10", to: "2026-11-27" });
    // "Başından beri" stops at 366 days back for an older campaign, and counts from 366 days back without a start.
    expect(campaignWindowQuery({ preset: "all", from: null, to: null }, { ...context, startDay: "2024-01-01" })).toEqual({ from: "2025-11-27", to: "2026-11-27" });
    expect(campaignWindowQuery({ preset: "all", from: null, to: null }, { ...context, startDay: null })).toEqual({ from: "2025-11-27", to: "2026-11-27" });
    expect(campaignWindowQuery({ preset: "custom", from: "2026-09-01", to: "2026-09-30" }, context)).toEqual({ from: "2026-09-01", to: "2026-09-30" });
    expect(campaignWindowQuery({ preset: "custom", from: "2026-09-30", to: "2026-09-01" }, context)).toBeNull();
  });

  it("checks a custom window the way the server does", () => {
    expect(campaignWindowValid("2026-01-01", "2026-12-31")).toBe(true);
    expect(campaignWindowValid("2025-12-31", "2026-12-31")).toBe(true);
    expect(campaignWindowValid("2025-12-30", "2026-12-31")).toBe(false);
    expect(campaignWindowValid("2026-02-30", "2026-03-01")).toBe(false);
    expect(campaignWindowValid(null, "2026-03-01")).toBe(false);
  });

  it("keeps the choice in the address and reads it back", () => {
    for (const choice of [
      { preset: "d60" as const, from: null, to: null },
      { preset: "all" as const, from: null, to: null },
      { preset: "custom" as const, from: "2026-09-01", to: "2026-09-30" },
    ]) {
      expect(parseCampaignWindowParam(campaignWindowParam(choice))).toEqual(choice);
    }
    expect(campaignWindowParam(DEFAULT_CAMPAIGN_WINDOW)).toBeNull();
    expect(parseCampaignWindowParam(null)).toEqual(DEFAULT_CAMPAIGN_WINDOW);
    expect(parseCampaignWindowParam("custom")).toEqual(DEFAULT_CAMPAIGN_WINDOW);
    expect(parseCampaignWindowParam("2026-09-30..2026-09-01")).toEqual(DEFAULT_CAMPAIGN_WINDOW);
    expect(parseCampaignWindowParam("bogus")).toEqual(DEFAULT_CAMPAIGN_WINDOW);
  });

  it("labels a bar by the install days it counted, and ages a campaign from its start", () => {
    expect(curveBarDays({ installFromDay: "2026-09-01", installThroughDay: "2026-10-20" })).toEqual({ kind: "range", from: "2026-09-01", to: "2026-10-20" });
    expect(curveBarDays({ installFromDay: "2026-09-15", installThroughDay: "2026-09-15" })).toEqual({ kind: "day", day: "2026-09-15" });
    expect(curveBarDays({ installFromDay: null, installThroughDay: null })).toEqual({ kind: "none" });
    expect(curveBarDays({})).toEqual({ kind: "none" });
    expect(campaignAgeDays("2026-11-19", "2026-11-27")).toBe(9);
    expect(campaignAgeDays(null, "2026-11-27")).toBeNull();
    expect(campaignAgeDays("2026-11-28", "2026-11-27")).toBeNull();
  });
});
