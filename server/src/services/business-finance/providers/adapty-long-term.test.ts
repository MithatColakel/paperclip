import { describe, expect, it } from "vitest";
import { ADAPTY_COHORT_URL, adaptyCohortBody, createAdaptyRequestSpacer, parseAdaptyCohortResponse } from "./adapty.js";
import { adaptyReturnsReader } from "./adapty-returns.js";
import { BUSINESS_LONG_TERM_COHORT_AGES } from "../pull-long-term.js";
import { syntheticAdaptyCohortAnswer } from "../../../__tests__/fixtures/business-finance/adapty-returns-synthetic.js";

// Fork (finance, phase 3): the Adapty reads beyond 60 days (doc/business-finance.md §6.5, §8.8.2's phase-3 row). Synthetic
// answers in the Phase 0 cohort shape (made-up numbers: a campaign key, installs and revenue per install); nothing here
// reaches Adapty.
const AS_OF = "2026-11-27";
const ZONE = "Europe/Istanbul";
const KEY = "1500000001";
const ZERO = "0.0000000";

/** Installs per install day: the campaign has none on the 5th of a month, the app none on the 10th. */
const installs = (key: string, day: string) => {
  const date = Number(day.slice(8, 10));
  if (key === "") return date === 10 ? 0 : 100;
  return date === 5 ? 0 : 20;
};
/** Cumulative revenue per install: 0,60 $ at day 60, then 0,10 $ more every 60 days (made up). */
const revenuePerInstall = (period: number) => 0.6 + Math.floor(Math.max(0, period - 60) / 60) * 0.1;

function fakeAdapty() {
  const calls: Array<{ url: string; body: { filters: { date: [string, string]; attribution_campaign?: string[] }; renewal_days: number[] } }> = [];
  const fetcher = async (url: string, init: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init.body));
    calls.push({ url, body });
    const answer = syntheticAdaptyCohortAnswer(body, { asOfDay: AS_OF, installs, revenuePerInstall });
    return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { fetcher, calls };
}
const call = (fetcher: (url: string, init: RequestInit) => Promise<Response>) => ({
  apiKey: "synthetic-adapty-key-0000", timeZone: ZONE, signal: new AbortController().signal, fetcher, claimState: { shortRetryUsed: false },
});

describe("Adapty reads beyond 60 days (phase 3)", () => {
  it("has the app's read only with the long-term option, and asks the campaign cohort at 60 to 365 days", async () => {
    expect(adaptyReturnsReader().appCohorts).toBeUndefined();
    const reader = adaptyReturnsReader({ spacer: createAdaptyRequestSpacer(0), longTerm: true });
    expect(typeof reader.appCohorts).toBe("function");
    const adapty = fakeAdapty();
    const rows = await reader.campaignCohorts({
      ...call(adapty.fetcher), campaignKey: KEY, installFrom: "2026-06-01", installTo: "2026-06-30", asOfDay: AS_OF, ages: BUSINESS_LONG_TERM_COHORT_AGES,
    });
    expect(adapty.calls).toHaveLength(1);
    expect(adapty.calls[0]!.url).toBe(ADAPTY_COHORT_URL);
    expect(adapty.calls[0]!.body).toMatchObject({
      filters: { date: ["2026-06-01", "2026-06-30"], attribution_campaign: [KEY] },
      period_unit: "day", period_type: "days", renewal_days: [60, 120, 180, 270, 365], accounting_type: "net_revenue",
    });
    // Finality: on 27 Nov a June install day has its final 60- and 120-day values (120 days ended 28 Oct–27 Nov) and no
    // 180-day value yet; nothing else is written.
    expect(new Set(rows.map((row) => row.ageDays))).toEqual(new Set([60, 120]));
    expect(rows.every((row) => row.scope === "campaign" && row.campaignKey === KEY)).toBe(true);
    expect(rows).toHaveLength(30 * 2);
    const june15 = rows.filter((row) => row.installDay === "2026-06-15");
    expect(june15.map((row) => [row.ageDays, row.grossCents])).toEqual([[60, "1200.0000000"], [120, "1400.0000000"]]);
    // 5 Jun has no install from the campaign: zero rows keep it on record, so the day's spend still counts.
    expect(rows.filter((row) => row.installDay === "2026-06-05")).toEqual([
      { scope: "campaign", campaignKey: KEY, installDay: "2026-06-05", ageDays: 60, grossCents: ZERO, proceedsCents: ZERO, netCents: ZERO, paidSubscribers: 0, installs: 0 },
      { scope: "campaign", campaignKey: KEY, installDay: "2026-06-05", ageDays: 120, grossCents: ZERO, proceedsCents: ZERO, netCents: ZERO, paidSubscribers: 0, installs: 0 },
    ]);
    // Without `ages` the read stays the phase-2 one (7 … 60 days).
    await reader.campaignCohorts({ ...call(adapty.fetcher), campaignKey: KEY, installFrom: "2026-11-01", installTo: "2026-11-02", asOfDay: AS_OF });
    expect(adapty.calls[1]!.body.renewal_days).toEqual([7, 14, 21, 30, 45, 60]);
  });

  it("reads the app's every install without a campaign filter as scope all rows, final ages only", async () => {
    const reader = adaptyReturnsReader({ spacer: createAdaptyRequestSpacer(0), longTerm: true });
    const adapty = fakeAdapty();
    const rows = await reader.appCohorts!({ ...call(adapty.fetcher), installFrom: "2025-11-01", installTo: "2025-11-30", asOfDay: AS_OF, ages: BUSINESS_LONG_TERM_COHORT_AGES });
    expect(adapty.calls[0]!.body.filters).toEqual({ date: ["2025-11-01", "2025-11-30"] });
    expect(rows.every((row) => row.scope === "all" && row.campaignKey === undefined)).toBe(true);
    // 27 Nov 2025 is 365 days old on 27 Nov 2026: final at every age; 28 Nov 2025 is not 365 days old yet.
    expect(rows.filter((row) => row.installDay === "2025-11-27").map((row) => row.ageDays)).toEqual([60, 120, 180, 270, 365]);
    expect(rows.filter((row) => row.installDay === "2025-11-28").map((row) => row.ageDays)).toEqual([60, 120, 180, 270]);
    // 100 installs × 1,10 $ at day 365 (made up).
    expect(rows.find((row) => row.installDay === "2025-11-27" && row.ageDays === 365)).toMatchObject({ grossCents: "11000.0000000", installs: 100 });
    // 10 Nov 2025 had no install: zero rows at its final ages.
    expect(rows.filter((row) => row.installDay === "2025-11-10").every((row) => row.grossCents === ZERO && row.installs === 0)).toBe(true);
  });

  it("keeps the phase-2 body and checks for a campaign read, and never sends Apple's test id", async () => {
    expect(adaptyCohortBody({ installFrom: "2026-11-01", installTo: "2026-11-02", attributionCampaign: KEY }).filters).toEqual({
      date: ["2026-11-01", "2026-11-02"], attribution_campaign: [KEY],
    });
    expect(adaptyCohortBody({ installFrom: "2026-11-01", installTo: "2026-11-02", attributionCampaign: null }).filters).toEqual({ date: ["2026-11-01", "2026-11-02"] });
    expect(() => parseAdaptyCohortResponse({ data: [] }, { installFrom: "2026-11-01", installTo: "2026-11-01", asOfDay: AS_OF, timeZone: ZONE, campaignKey: "not a key" }))
      .toThrow();
    const reader = adaptyReturnsReader({ spacer: createAdaptyRequestSpacer(0), longTerm: true });
    const adapty = fakeAdapty();
    await expect(reader.campaignCohorts({
      ...call(adapty.fetcher), campaignKey: "1234567890", installFrom: "2026-06-01", installTo: "2026-06-30", asOfDay: AS_OF, ages: BUSINESS_LONG_TERM_COHORT_AGES,
    })).rejects.toMatchObject({ failure: { code: "bad_request" } });
    expect(adapty.calls).toHaveLength(0);
  });
});
