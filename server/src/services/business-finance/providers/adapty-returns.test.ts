import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BusinessPullError } from "../pull-schedule.js";
import {
  ADAPTY_APPLE_TEST_CAMPAIGN_ID,
  ADAPTY_COHORT_URL,
  ADAPTY_FUNNEL_URL,
  ADAPTY_MIN_INTERVAL_MS,
  createAdaptyRequestSpacer,
  parseAdaptyCohortResponse,
  parseAdaptyFunnelResponse,
} from "./adapty.js";
import { adaptyFunnelMeasures, adaptyReadableCampaignKey, adaptyReturnsReader } from "./adapty-returns.js";

// Synthetic fixtures only (each says so in its `_fixture` field; made-up numbers); no test reaches Adapty.
const FIXTURES = new URL("../../../__tests__/fixtures/business-finance/", import.meta.url);
function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(name, FIXTURES), "utf8")) as T;
}
type CohortFixture = { request: { installFrom: string; installTo: string; asOfDay: string; attributionCampaign: string }; response: unknown };
type FunnelFixture = { request: { installFrom: string; installTo: string }; response: { data: Array<{ title: string; type: string; values: Array<{ title: string; value: number }> }> } };
const cohortFixture = fixture<CohortFixture>("adapty-cohort.synthetic.json");
const funnelFixture = fixture<FunnelFixture>("adapty-funnel.synthetic.json");

const KEY = "synthetic-adapty-key-0000";
const ZONE = "Europe/Istanbul";
const ZERO = "0.0000000";

interface Call {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
  at: number;
}

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

function fakeAdapty(answer: (call: Call) => Response) {
  const calls: Call[] = [];
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    const call: Call = { url, init, body: JSON.parse(String(init.body)) as Record<string, unknown>, at: Date.now() };
    calls.push(call);
    return answer(call);
  });
  return { fetcher, calls };
}

const callInput = (fetcher: (url: string, init: RequestInit) => Promise<Response>, signal = new AbortController().signal) => ({
  apiKey: KEY, timeZone: ZONE, signal, fetcher, claimState: { shortRetryUsed: false },
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Adapty returns reader (doc/business-finance.md §8.8.2 phase 2)", () => {
  it("zero-fills the final ages of an install day without a segment, and nothing for a day that is too young", () => {
    const request = cohortFixture.request;
    // 26 Sep has no segment (no install from the campaign that day): every age is final by 27 Nov, so six zero rows.
    const rows = parseAdaptyCohortResponse(cohortFixture.response, {
      installFrom: "2026-09-26", installTo: request.installTo, asOfDay: request.asOfDay, timeZone: ZONE, campaignKey: request.attributionCampaign,
    });
    const zeroDay = rows.filter((row) => row.installDay === "2026-09-26");
    expect(zeroDay.map((row) => row.ageDays)).toEqual([7, 14, 21, 30, 45, 60]);
    expect(zeroDay[0]).toEqual({
      scope: "campaign", campaignKey: "1500000001", installDay: "2026-09-26", ageDays: 7,
      grossCents: ZERO, proceedsCents: ZERO, netCents: ZERO, paidSubscribers: 0, installs: 0,
    });
    // The days with segments are read as before (11 final rows), sorted by install day and age.
    expect(rows.filter((row) => row.installDay !== "2026-09-26")).toHaveLength(11);
    expect(rows.map((row) => row.installDay)).toEqual([...rows.map((row) => row.installDay)].sort());
    // 20 Nov is 7 days old on 27 Nov (day 7 final); 21 Nov has no final age yet, so no row at all.
    const young = parseAdaptyCohortResponse({ data: [] }, {
      installFrom: "2026-11-20", installTo: "2026-11-21", asOfDay: "2026-11-27", timeZone: ZONE, campaignKey: "1500000001",
    });
    expect(young.map((row) => `${row.installDay}:${row.ageDays}`)).toEqual(["2026-11-20:7"]);
  });

  it("maps one install day's funnel to trials and paid per campaign (zeros kept) and the app's installs", () => {
    const parsed = parseAdaptyFunnelResponse(funnelFixture.response);
    expect(adaptyFunnelMeasures("2026-11-20", parsed)).toEqual([
      { day: "2026-11-20", metric: "trials_started_by_install", value: "28", campaignExternalId: "1500000001" },
      { day: "2026-11-20", metric: "new_paid_by_install", value: "6", campaignExternalId: "1500000001" },
      { day: "2026-11-20", metric: "trials_started_by_install", value: "21", campaignExternalId: "1500000002" },
      { day: "2026-11-20", metric: "new_paid_by_install", value: "5", campaignExternalId: "1500000002" },
      // The total series: every install of the day (Apple's test id and "No Data" included), the read's record.
      { day: "2026-11-20", metric: "installs", value: "640" },
    ]);
    // A campaign Adapty lists with no trial and no payment keeps its zeros ("0 paid" is not "no data").
    const quiet = structuredClone(funnelFixture.response);
    for (const step of quiet.data[1]!.values) if (step.title === "Trial" || step.title === "Paid") step.value = 0;
    const rows = adaptyFunnelMeasures("2026-11-20", parseAdaptyFunnelResponse(quiet));
    expect(rows.filter((row) => row.campaignExternalId === "1500000002").map((row) => row.value)).toEqual(["0", "0"]);
  });

  it("reads one campaign's cohorts with the attribution_campaign filter in the finance zone", async () => {
    const { fetcher, calls } = fakeAdapty(() => json(cohortFixture.response));
    const reader = adaptyReturnsReader({ spacer: createAdaptyRequestSpacer(0) });
    expect(reader.requestsPerRead).toBe(1);
    const rows = await reader.campaignCohorts({
      ...callInput(fetcher), campaignKey: "1500000001", installFrom: "2026-09-27", installTo: "2026-09-28", asOfDay: "2026-11-27",
    });
    expect(rows).toHaveLength(11);
    expect(rows.every((row) => row.scope === "campaign" && row.campaignKey === "1500000001")).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(ADAPTY_COHORT_URL);
    expect(calls[0]!.body).toEqual({
      filters: { date: ["2026-09-27", "2026-09-28"], attribution_campaign: ["1500000001"] },
      period_unit: "day", period_type: "days", renewal_days: [7, 14, 21, 30, 45, 60],
      value_type: "absolute", value_field: "revenue", accounting_type: "net_revenue", format: "json",
    });
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers["Adapty-Tz"]).toBe(ZONE);
    expect(headers.Authorization).toBe(`Api-Key ${KEY}`);
    expect(calls[0]!.init.redirect).toBe("error");
  });

  it("reads one install day's funnel for every campaign at once", async () => {
    const { fetcher, calls } = fakeAdapty(() => json(funnelFixture.response));
    const rows = await adaptyReturnsReader({ spacer: createAdaptyRequestSpacer(0) }).installDayFunnel({ ...callInput(fetcher), installDay: "2026-11-20" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(ADAPTY_FUNNEL_URL);
    expect(calls[0]!.body).toEqual({
      filters: { date: ["2026-11-20", "2026-11-20"] }, show_value_as: "absolute", segmentation: "attribution_campaign", format: "json",
    });
    expect(rows.map((row) => `${row.metric}:${row.campaignExternalId ?? "-"}:${row.value}`)).toEqual([
      "trials_started_by_install:1500000001:28", "new_paid_by_install:1500000001:6",
      "trials_started_by_install:1500000002:21", "new_paid_by_install:1500000002:5",
      "installs:-:640",
    ]);
  });

  it("accepts only campaign keys the cohort read can ask for", () => {
    expect(adaptyReadableCampaignKey("1500000001")).toBe(true);
    expect(adaptyReadableCampaignKey("ak-6.v2:x")).toBe(true);
    expect(adaptyReadableCampaignKey(ADAPTY_APPLE_TEST_CAMPAIGN_ID)).toBe(false);
    expect(adaptyReadableCampaignKey("No Data")).toBe(false);
    expect(adaptyReadableCampaignKey("")).toBe(false);
    expect(adaptyReadableCampaignKey("1".repeat(65))).toBe(false);
  });

  it("keeps every cohort and funnel read at least 550 ms apart and stops at a refused key", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const { fetcher, calls } = fakeAdapty((call) => json(call.url === ADAPTY_COHORT_URL ? cohortFixture.response : funnelFixture.response));
    const reader = adaptyReturnsReader({ spacer: createAdaptyRequestSpacer() });
    const cohort = (key: string) => reader.campaignCohorts({
      ...callInput(fetcher), campaignKey: key, installFrom: "2026-09-27", installTo: "2026-09-28", asOfDay: "2026-11-27",
    });
    const reads = Promise.all([
      cohort("1500000001"),
      reader.installDayFunnel({ ...callInput(fetcher), installDay: "2026-11-19" }),
      cohort("1500000002"),
      reader.installDayFunnel({ ...callInput(fetcher), installDay: "2026-11-20" }),
    ]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(ADAPTY_MIN_INTERVAL_MS - 1);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(3 * ADAPTY_MIN_INTERVAL_MS);
    await reads;
    expect(calls.map((call) => call.url)).toEqual([ADAPTY_COHORT_URL, ADAPTY_FUNNEL_URL, ADAPTY_COHORT_URL, ADAPTY_FUNNEL_URL]);
    for (let index = 1; index < calls.length; index += 1) {
      expect(calls[index]!.at - calls[index - 1]!.at).toBeGreaterThanOrEqual(ADAPTY_MIN_INTERVAL_MS);
    }
    vi.useRealTimers();

    const refused = fakeAdapty(() => json({ errors: [], error_code: "unauthorized", status_code: 401 }, 401));
    const error = await adaptyReturnsReader({ spacer: createAdaptyRequestSpacer(0) })
      .installDayFunnel({ ...callInput(refused.fetcher), installDay: "2026-11-20" })
      .then(() => null, (caught: unknown) => caught);
    expect(error).toBeInstanceOf(BusinessPullError);
    expect((error as BusinessPullError).failure).toMatchObject({ code: "auth_rejected", permanent: true });
    expect(String((error as Error).message)).not.toContain(KEY);
    expect(refused.calls).toHaveLength(1);
  });
});
