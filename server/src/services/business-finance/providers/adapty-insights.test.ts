import { describe, expect, it } from "vitest";
import type { BusinessInsightRead } from "@paperclipai/shared";
import {
  adaptyCohortEnd,
  adaptyDurationOf,
  adaptyInsightBody,
  parseAdaptyCurves,
  parseAdaptyEvents,
  parseAdaptyKeywordFunnel,
  parseAdaptyRetention,
  pullAdaptyInsight,
} from "./adapty-insights.js";
import { createAdaptyRequestSpacer, parseAdaptyFunnelResponse } from "./adapty.js";
import { adaptyFunnelMeasures } from "./adapty-returns.js";

// Synthetic answers in the shapes measured on 2026-12-04 (doc/business-finance.md §8.8.8); made-up numbers only.
const TZ = "Europe/Istanbul";
const AS_OF = "2026-12-03";
const monthCurves: Extract<BusinessInsightRead, { read: "curves" }> = {
  read: "curves", segment: { kind: "all", value: "" }, unit: "month", from: "2026-09-01", to: AS_OF,
};

function value(period: number, net: number, active = false, subscribers = 10) {
  return { period, revenue_usd: net * 1.4, proceeds_usd: net * 1.1, net_revenue_usd: net, subscribers, currently_active_period: active };
}
/** A `predict` object: the 12-month amounts given (gross, proceeds, net, net LTV), 3 months passed (status 2) when shown. */
function predict(status: number, amounts: { gross: number; proceeds: number; net: number; ltv: number } | null) {
  const block = (rev12: number | null, ltv12: number | null) => ({
    rev3: rev12 === null ? null : 1, rev6: null, rev9: null, rev12, rev18: null, rev24: null,
    ltv3: null, ltv6: null, ltv9: null, ltv12, ltv18: null, ltv24: null,
  });
  return {
    revenue: block(amounts?.gross ?? null, null),
    revenue_v2: block(amounts === null ? null : amounts.gross - 1, null),
    proceeds: block(amounts?.proceeds ?? null, null),
    after_tax: block(amounts?.net ?? null, amounts?.ltv ?? null),
    status: { status_3: status === 1 ? 2 : status, status_6: 0, status_9: 0, status_12: status, status_18: 0, status_24: 0 },
  };
}

describe("Adapty insight bodies (doc §8.8.8)", () => {
  it("asks for cohorts by days with the curve ages, filtered by plan type, country or keyword", () => {
    expect(adaptyInsightBody(monthCurves)).toEqual({
      url: "https://api-admin.adapty.io/api/v1/client-api/metrics/cohort/",
      body: {
        filters: { date: ["2026-09-01", AS_OF] }, period_unit: "month", period_type: "days", renewal_days: [7, 14, 30, 60, 90, 180, 270, 365],
        value_type: "absolute", value_field: "revenue", accounting_type: "net_revenue", prediction_months: 12, format: "json",
      },
    });
    const filters = (segment: { kind: "duration" | "country" | "keyword"; value: string }) =>
      (adaptyInsightBody({ ...monthCurves, segment }).body.filters as Record<string, unknown>);
    expect(filters({ kind: "duration", value: "weekly" })).toMatchObject({ duration: ["Weekly"] });
    expect(filters({ kind: "duration", value: "six_months" })).toMatchObject({ duration: ["6 months"] });
    expect(filters({ kind: "country", value: "AE" })).toMatchObject({ country: ["AE"] });
    expect(filters({ kind: "keyword", value: "2200000001" })).toMatchObject({ attribution_creative: ["2200000001"] });
  });

  it("asks for one cohort month's retention, daily events split by their dimension, and the keyword funnel", () => {
    expect(adaptyInsightBody({ read: "retention", segment: { kind: "duration", value: "monthly" }, withTrial: false, from: "2026-10-01", to: "2026-10-31" })).toEqual({
      url: "https://api-admin.adapty.io/api/v1/client-api/metrics/retention/",
      body: { filters: { date: ["2026-10-01", "2026-10-31"], duration: ["Monthly"] }, use_trial: false, format: "json" },
    });
    expect(adaptyInsightBody({ read: "events", event: "billing_issue", dimension: "campaign", from: "2026-11-27", to: AS_OF }).body).toEqual({
      chart_id: "billing_issue", filters: { date: ["2026-11-27", AS_OF] }, period_unit: "day", segmentation: "attribution_campaign", format: "json",
    });
    expect(adaptyInsightBody({ read: "events", event: "grace_period", dimension: "duration", from: "2026-11-27", to: AS_OF }).body)
      .toMatchObject({ segmentation: "duration" });
    expect(adaptyInsightBody({ read: "keywordFunnel", weekStart: "2026-11-30", to: AS_OF }).body).toEqual({
      filters: { date: ["2026-11-30", AS_OF] }, show_value_as: "absolute", segmentation: "attribution_creative", format: "json",
    });
  });

  it("names plan types from Adapty's labels, and the last day of a cohort", () => {
    expect([adaptyDurationOf("Weekly"), adaptyDurationOf("6 months"), adaptyDurationOf("annual"), adaptyDurationOf("Uncategorized")])
      .toEqual(["weekly", "six_months", "annual", null]);
    expect([adaptyCohortEnd("week", "2026-11-30"), adaptyCohortEnd("month", "2026-02-01"), adaptyCohortEnd("month", "2026-12-01")])
      .toEqual(["2026-12-06", "2026-02-28", "2026-12-31"]);
  });
});

describe("Adapty cohort curves and forecasts (doc §8.8.8)", () => {
  it("keeps the final ages of each cohort and the horizons Adapty shows today", () => {
    const answer = {
      data: [
        { segment_start_date: "2026-09-01", type: "total", title: "Total", values: [] },
        {
          segment_start_date: "2026-09-01", type: "single", title: "2026-09-01", total_installs: 19007, total_paid_subscribers: 265,
          total_net_revenue_usd: 8555.4, predict: predict(1, { gross: 18227.75, proceeds: 14722.5, net: 14021.35161840672, ltv: 52.9 }),
          values: [value(7, 1806), value(14, 2856), value(30, 4491), value(60, 7294), value(90, 8555.4, true), value(180, 8555.4, true)],
        },
        {
          // November: day 30 of its last install day (30 Nov) is not final on 3 Dec, whatever Adapty marks.
          segment_start_date: "2026-11-01", type: "single", title: "2026-11-01", total_installs: 17330, total_paid_subscribers: 187,
          total_net_revenue_usd: 2674, predict: predict(1, { gross: 9772, proceeds: 8307, net: 7873, ltv: 37.9 }),
          values: [value(7, 1428), value(14, 2105), value(30, 2617, false), value(60, 2674, true)],
        },
        {
          segment_start_date: "2026-12-01", type: "single", title: "2026-12-01", total_installs: 1588, total_paid_subscribers: 3,
          total_net_revenue_usd: 29, predict: predict(0, null), values: [value(7, 29, true)],
        },
      ],
    };
    const { curves, predictions } = parseAdaptyCurves(answer, monthCurves, { asOfDay: AS_OF, timeZone: TZ });
    expect(curves.map((row) => [row.cohortStart, row.ageDays, row.netCents])).toEqual([
      ["2026-09-01", 7, "180600.0000000"], ["2026-09-01", 14, "285600.0000000"], ["2026-09-01", 30, "449100.0000000"],
      ["2026-09-01", 60, "729400.0000000"],
    ]);
    expect(curves[0]).toMatchObject({ segment: { kind: "all", value: "" }, unit: "month", grossCents: "252840.0000000", proceedsCents: "198660.0000000", paidSubscribers: 10, installs: 19007 });
    // Status 1 at 12 months only (3 months passed: status 2); the December cohort has none (status 0).
    expect(predictions).toEqual([
      // Adapty's long decimals are rounded once, to the 7 decimals of a cent.
      expect.objectContaining({ cohortStart: "2026-09-01", horizonMonths: 12, netCents: "1402135.1618407", proceedsCents: "1472250.0000000", grossCents: "1822775.0000000", ltvNetCents: "5290.0000000", paidSubscribers: 265, installs: 19007, realizedNetCents: "855540.0000000" }),
      expect.objectContaining({ cohortStart: "2026-11-01", horizonMonths: 12, netCents: "787300.0000000" }),
    ]);
  });

  it("keeps the curves when the forecast is unreadable, and refuses a cohort outside the read or a repeated one", () => {
    const segment = (start: string, extra: Record<string, unknown> = {}) => ({
      segment_start_date: start, type: "single", total_installs: 10, values: [value(7, 1)], ...extra,
    });
    const odd = parseAdaptyCurves({ data: [segment("2026-10-01", { predict: { status: "soon" } })] }, monthCurves, { asOfDay: AS_OF, timeZone: TZ });
    expect(odd.curves).toHaveLength(1);
    expect(odd.predictions).toEqual([]);
    expect(() => parseAdaptyCurves({ data: [segment("2026-08-01")] }, monthCurves, { asOfDay: AS_OF, timeZone: TZ })).toThrow(expect.objectContaining({ name: "BusinessPullError" }));
    expect(() => parseAdaptyCurves({ data: [segment("2026-10-01"), segment("2026-10-01")] }, monthCurves, { asOfDay: AS_OF, timeZone: TZ })).toThrow();
    expect(() => parseAdaptyCurves({ data: [{ ...segment("2026-10-01"), values: [value(7, 1), value(7, 2)] }] }, monthCurves, { asOfDay: AS_OF, timeZone: TZ })).toThrow();
    expect(() => parseAdaptyCurves({ rows: [] }, monthCurves, { asOfDay: AS_OF, timeZone: TZ })).toThrow();
  });
});

describe("Adapty retention of one cohort month (doc §8.8.8)", () => {
  const read: Extract<BusinessInsightRead, { read: "retention" }> = {
    read: "retention", segment: { kind: "duration", value: "weekly" }, withTrial: false, from: "2026-08-01", to: "2026-08-31",
  };
  const answer = (steps: Array<[string, number]>) => ({
    data: [{ type: "total", title: "Total", first_value: steps[0]?.[1] ?? 0, values: steps.map(([title, v], period) => ({ period, title, value: v, value_relative: 0 })) }],
    title: "Subscription retention", metric_name: "Subscription retention", description: "", value_type: null,
  });

  it("keeps each period up to the last one anybody reached", () => {
    const rows = parseAdaptyRetention(answer([["Paid", 293], ["2 Period", 171], ["3 Period", 124], ["4 Period", 0], ["5 Period", 0]]), read);
    expect(rows.map((row) => [row.step, row.subscribers])).toEqual([[1, 293], [2, 171], [3, 124]]);
    expect(rows[0]).toMatchObject({ segment: { kind: "duration", value: "weekly" }, cohortMonth: "2026-08-01", withTrial: false });
    // Nobody yet: the first payment row stays as the read's marker.
    expect(parseAdaptyRetention(answer([["Paid", 0], ["2 Period", 0]]), read).map((row) => [row.step, row.subscribers])).toEqual([[1, 0]]);
    // No series at all: the first payment's zero is still written (the week's marker).
    expect(parseAdaptyRetention({ data: [] }, read).map((row) => [row.step, row.subscribers])).toEqual([[1, 0]]);
  });

  it("reads the trial step only with trials, and refuses a step it does not know", () => {
    expect(parseAdaptyRetention(answer([["Trial", 8200], ["Paid", 1509], ["2 Period", 903]]), { ...read, withTrial: true }).map((row) => row.step))
      .toEqual([0, 1, 2]);
    expect(() => parseAdaptyRetention(answer([["Trial", 8200], ["Paid", 1509]]), read)).toThrow();
    expect(() => parseAdaptyRetention(answer([["Paid", 10], ["Renewed", 4]]), read)).toThrow();
    expect(() => parseAdaptyRetention(answer([["Paid", 10], ["Paid", 4]]), read)).toThrow();
  });
});

describe("Adapty grace-period and billing-issue entries (doc §8.8.8)", () => {
  const stamp = (day: string) => `${day}T00:00:00.000000+0300`;
  const series = (title: string, type: string, counts: number[]) => ({
    title, type, value: 0, values: counts.map((y, index) => ({ x: stamp(`2026-12-0${index + 1}`), y })),
  });
  const answer = (list: unknown[]) => ({ data: { common: { data: list, value: 0, title: "Billing issue", type: "count" } } });
  const read: Extract<BusinessInsightRead, { read: "events" }> = { read: "events", event: "billing_issue", dimension: "campaign", from: "2026-12-01", to: "2026-12-03" };

  it("writes each day's total (zero kept), each campaign with entries, and the entries without a campaign as 'none'", () => {
    const rows = parseAdaptyEvents(answer([
      series("2144134982", "2144134982", [3, 0, 1]),
      series("SAUDI ARABIA AUTO", "SAUDI ARABIA AUTO", [0, 1, 0]),
      series("No Data", "No Data", [1, 0, 0]),
      series("Total", "total", [4, 1, 0]),
    ]), read, { timeZone: TZ });
    expect(rows.map((row) => [row.day, row.value, row.count])).toEqual([
      ["2026-12-01", "2144134982", 3], ["2026-12-01", "none", 1], ["2026-12-01", "total", 4],
      ["2026-12-02", "SAUDI ARABIA AUTO", 1], ["2026-12-02", "total", 1],
      ["2026-12-03", "2144134982", 1], ["2026-12-03", "total", 0],
    ]);
    expect(rows.every((row) => row.event === "billing_issue" && row.dimension === "campaign")).toBe(true);
  });

  it("names countries by their code and plan types by their label, and sums the series when the total is missing", () => {
    const countries = parseAdaptyEvents(answer([series("United Arab Emirates", "AE", [2, 0, 0]), series("Somewhere", "Somewhere", [5, 0, 0])]),
      { ...read, dimension: "country" }, { timeZone: TZ });
    expect(countries.filter((row) => row.day === "2026-12-01").map((row) => [row.value, row.count])).toEqual([["AE", 2], ["total", 2]]);
    const plans = parseAdaptyEvents(answer([series("Weekly", "Weekly", [7, 0, 0]), series("6 months", "6 months", [1, 0, 0])]),
      { ...read, event: "grace_period", dimension: "duration" }, { timeZone: TZ });
    expect(plans.filter((row) => row.day === "2026-12-01").map((row) => [row.value, row.count])).toEqual([["weekly", 7], ["six_months", 1], ["total", 8]]);
    expect(() => parseAdaptyEvents(answer([series("Weekly", "Weekly", [1.5, 0, 0])]), { ...read, dimension: "duration" }, { timeZone: TZ })).toThrow();
  });
});

describe("Adapty keyword funnel and trial exits (doc §8.8.8)", () => {
  const steps = (installs: number, trials: number, paid: number, billing?: number) => [
    { title: "Install", value: installs },
    { title: "Paywall displayed", value: Math.floor(installs / 2) },
    {
      title: "Trial", value: trials,
      ...(billing === undefined ? {} : { churn_reasons: [{ title: "Trial Expired", value: 1 }, { title: "Billing Issue Detected", value: billing }, { title: "Entered Grace Period", value: 1 }] }),
    },
    { title: "Paid", value: paid },
  ];
  const answer = {
    data: [
      { title: "Total", type: "total", values: steps(500, 60, 10, 6) },
      { title: "No Data", type: "single", values: steps(300, 30, 5, 3) },
      { title: "2226357048", type: "single", values: steps(150, 20, 4, 2) },
      { title: "2226357506", type: "single", values: steps(50, 10, 1, 1) },
    ],
  };

  it("reads the week's total, each keyword id, and the installs without a keyword", () => {
    const rows = parseAdaptyKeywordFunnel(answer, { read: "keywordFunnel", weekStart: "2026-11-23", to: "2026-11-29" });
    expect(rows.map((row) => [row.keyword, row.installs, row.trials, row.paid, row.trialBillingExits, row.trialGraceExits])).toEqual([
      ["total", 500, 60, 10, 6, 1], ["2226357048", 150, 20, 4, 2, 1], ["2226357506", 50, 10, 1, 1, 1], ["none", 300, 30, 5, 3, 0],
    ]);
    expect(rows.every((row) => row.weekStart === "2026-11-23")).toBe(true);
  });

  it("adds the trial step's billing and grace exits to the campaign funnel only when Adapty lists exit reasons", () => {
    const parsed = parseAdaptyFunnelResponse({
      data: [
        { title: "Total", type: "total", values: steps(200, 20, 4, 5) },
        { title: "1500000001", type: "1500000001", values: steps(120, 12, 3, 4) },
        { title: "1500000002", type: "1500000002", values: steps(80, 8, 1) },
      ],
    });
    expect(parsed.campaigns).toEqual([
      { campaignKey: "1500000001", installs: 120, trials: 12, paid: 3, trialBillingExits: 4, trialGraceExits: 1 },
      { campaignKey: "1500000002", installs: 80, trials: 8, paid: 1 },
    ]);
    const measures = adaptyFunnelMeasures("2026-11-27", parsed);
    expect(measures.filter((row) => row.metric.startsWith("trial_")).map((row) => [row.metric, row.campaignExternalId, row.value])).toEqual([
      ["trial_billing_exits_by_install", "1500000001", "4"], ["trial_grace_exits_by_install", "1500000001", "1"],
    ]);
  });
});

describe("one insight read (doc §8.8.8)", () => {
  const input = { apiKey: "synthetic-key", timeZone: TZ, asOfDay: AS_OF, spacer: createAdaptyRequestSpacer(0) };

  it("never sends a read it could not answer", async () => {
    const fetcher = async () => {
      throw new Error("no request expected");
    };
    const refused = async (read: BusinessInsightRead) => pullAdaptyInsight({ ...input, fetcher, read }).catch((error) => error.failure?.code);
    expect(await refused({ ...monthCurves, from: "2024-01-01" })).toBe("bad_request");
    expect(await refused({ ...monthCurves, segment: { kind: "country", value: "ae" } })).toBe("bad_request");
    expect(await refused({ ...monthCurves, segment: { kind: "duration", value: "fortnightly" } })).toBe("bad_request");
    expect(await refused({ read: "retention", segment: { kind: "duration", value: "weekly" }, withTrial: false, from: "2026-10-02", to: "2026-10-31" })).toBe("bad_request");
    expect(await refused({ read: "events", event: "billing_issue", dimension: "campaign", from: "2026-10-01", to: AS_OF })).toBe("bad_request");
    expect(await refused({ read: "keywordFunnel", weekStart: "2026-11-16", to: AS_OF })).toBe("bad_request");
  });

  it("sends one request and returns only the rows of its kind", async () => {
    const bodies: unknown[] = [];
    const fetcher = async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({
        data: [{ type: "total", title: "Total", values: [{ title: "Paid", value: 5 }, { title: "2 Period", value: 2 }] }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const rows = await pullAdaptyInsight({
      ...input, fetcher, read: { read: "retention", segment: { kind: "duration", value: "weekly" }, withTrial: false, from: "2026-12-01", to: AS_OF },
    });
    expect(bodies).toHaveLength(1);
    expect(rows).toEqual({
      curves: [], predictions: [], events: [], keywordFunnel: [],
      retention: [
        { segment: { kind: "duration", value: "weekly" }, cohortMonth: "2026-12-01", withTrial: false, step: 1, subscribers: 5 },
        { segment: { kind: "duration", value: "weekly" }, cohortMonth: "2026-12-01", withTrial: false, step: 2, subscribers: 2 },
      ],
    });
  });
});
