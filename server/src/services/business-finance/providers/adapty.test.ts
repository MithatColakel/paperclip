import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addCents, unitsToCents, usdToUnits, type NormalizedBusinessBatch } from "@paperclipai/shared";
import { BusinessPullError, BUSINESS_PULL_BACKOFF_CAP_MS, businessPullRetryAt } from "../pull-schedule.js";
import {
  ADAPTY_ANALYTICS_URL,
  ADAPTY_APPLE_TEST_CAMPAIGN_ID,
  ADAPTY_COHORT_URL,
  ADAPTY_FUNNEL_URL,
  ADAPTY_MAX_BODY_BYTES,
  ADAPTY_RATE_LIMIT_WAIT_MS,
  ADAPTY_REQUESTS_PER_WINDOW,
  ADAPTY_TEST_READ_REQUESTS,
  ADAPTY_WINDOW_REQUESTS,
  adaptyPullProvider,
  adaptyRequestsForWindow,
  adaptyStoreTaxUnits,
  createAdaptyRequestSpacer,
  deriveAdaptyCountryDeductions,
  parseAdaptyCohortResponse,
  parseAdaptyFunnelResponse,
  parseRetryAfterMs,
  pullAdaptyCampaignCohorts,
  pullAdaptyCampaignFunnel,
  pullAdaptyWindow,
  readAdaptyDayTotals,
  splitAdaptyDay,
  type AdaptyLedgerCell,
} from "./adapty.js";
import { syntheticAdaptyEmptyAnswer, syntheticAdaptyFetcher } from "../../../__tests__/fixtures/business-finance/adapty-synthetic.js";

// Synthetic fixtures only (each says so in its `_fixture` field; made-up numbers); no test reaches Adapty.
const FIXTURES = new URL("../../../__tests__/fixtures/business-finance/", import.meta.url);
function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(name, FIXTURES), "utf8")) as T;
}
type WindowFixture = { timeZone: string; window: { from: string; to: string }; responses: Record<string, unknown> };
type CohortFixture = { request: { installFrom: string; installTo: string; asOfDay: string; attributionCampaign: string }; response: unknown };
type FunnelFixture = { request: { installFrom: string; installTo: string }; response: unknown };
const windowFixture = fixture<WindowFixture>("adapty-window.synthetic.json");
const shapes = fixture<Record<string, unknown> & { window: { from: string; to: string } }>("adapty-shapes.synthetic.json");
const cohortFixture = fixture<CohortFixture>("adapty-cohort.synthetic.json");
const funnelFixture = fixture<FunnelFixture>("adapty-funnel.synthetic.json");

const KEY = "synthetic-adapty-key-0000";
const ZONE = "Europe/Istanbul";

interface Call {
  url: string;
  init: RequestInit;
  body: { chart_id?: string; filters: Record<string, unknown>; period_unit?: string; segmentation?: string; format: string } & Record<string, unknown>;
  key: string;
  at: number;
}

function json(payload: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json", ...headers } });
}

/** A mocked fetcher keyed by `chart|segmentation|ads|all`; `override` may answer a call itself. */
function fakeAdapty(responses: Record<string, unknown>, override?: (call: Call, index: number) => Response | Promise<Response> | undefined) {
  const calls: Call[] = [];
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Call["body"];
    const ads = body.filters.attribution_status !== undefined ? "ads" : "all";
    const call: Call = { url, init, body, key: `${body.chart_id}|${body.segmentation ?? "-"}|${ads}`, at: Date.now() };
    calls.push(call);
    const answer = await override?.(call, calls.length - 1);
    if (answer) return answer;
    const payload = responses[call.key];
    return json(payload === undefined ? syntheticAdaptyEmptyAnswer(String(body.chart_id)) : payload);
  });
  return { fetcher, calls };
}

function pull(fetcher: (url: string, init: RequestInit) => Promise<Response>, extra: Partial<Parameters<typeof pullAdaptyWindow>[0]> = {}) {
  return pullAdaptyWindow({
    apiKey: KEY,
    timeZone: ZONE,
    fieldMapping: {},
    window: windowFixture.window,
    batchKey: "pull:synthetic:2026-11-26:2026-11-27:2026-11-28T04:00:00.000Z",
    signal: new AbortController().signal,
    fetcher,
    spacer: createAdaptyRequestSpacer(0),
    ...extra,
  });
}

async function failureOf(promise: Promise<unknown>) {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(BusinessPullError);
  return (error as BusinessPullError).failure;
}

type LedgerRow = NormalizedBusinessBatch["ledger"][number];
const total = (rows: LedgerRow[]) => addCents("0", ...rows.map((row) => row.amountCents));
const dayLine = (batch: NormalizedBusinessBatch, day: string, category: string) =>
  total(batch.ledger.filter((row) => row.day === day && row.category === category));
const cell = (batch: NormalizedBusinessBatch, day: string, kind: string | undefined, acquisition: string) =>
  Object.fromEntries(
    batch.ledger
      .filter((row) => row.day === day && row.subscriptionKind === kind && row.acquisition === acquisition)
      .map((row) => [row.category, row.amountCents]),
  );
const usd = (text: string) => usdToUnits(text);
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Renames a series title in every metric of an answer (a label the mapping does not know). */
function renameSeries(answer: unknown, from: string, to: string): unknown {
  const copy = clone(answer) as { data: Record<string, { data: Array<{ title: string }> }> };
  for (const metric of Object.values(copy.data)) for (const series of metric.data) if (series.title === from) series.title = to;
  return copy;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("Adapty provider: a window pull (§8.8.2)", () => {
  it("sends ten requests, one chart each, with the key, the finance zone and no redirects", async () => {
    const { fetcher, calls } = fakeAdapty(windowFixture.responses);
    await pull(fetcher);
    expect(ADAPTY_REQUESTS_PER_WINDOW).toBe(10);
    expect(ADAPTY_WINDOW_REQUESTS).toHaveLength(10);
    expect(adaptyRequestsForWindow({}, windowFixture.window)).toBe(10);
    expect(adaptyRequestsForWindow({}, { from: "2026-10-28", to: "2026-11-27" })).toBe(10);
    expect(adaptyPullProvider.maxWindowDays({})).toBe(31);
    expect(calls.map((call) => call.key)).toEqual([
      "revenue|country|all", "revenue|period|all", "revenue|period|ads",
      "refund_money|period|all", "refund_money|period|ads",
      "subscriptions_new|attribution_status|all",
      "subscriptions_active|-|all", "subscriptions_expired|-|all", "trials_new|-|all", "refund_events|-|all",
    ]);
    for (const call of calls) {
      expect(call.url).toBe(ADAPTY_ANALYTICS_URL);
      expect(call.init.method).toBe("POST");
      expect(call.init.redirect).toBe("error");
      expect(call.init.signal).toBeInstanceOf(AbortSignal);
      const headers = call.init.headers as Record<string, string>;
      expect(headers.Authorization).toBe(`Api-Key ${KEY}`);
      expect(headers["Adapty-Tz"]).toBe(ZONE);
      expect(headers["Content-Type"]).toBe("application/json");
      expect(call.body.period_unit).toBe("day");
      expect(call.body.format).toBe("json");
      expect(call.body.filters.date).toEqual(["2026-11-26", "2026-11-27"]);
      expect(call.body).not.toHaveProperty("date_type");
    }
    expect(calls[0]!.body).toEqual({ chart_id: "revenue", filters: { date: ["2026-11-26", "2026-11-27"] }, period_unit: "day", segmentation: "country", format: "json" });
    expect(calls[2]!.body.filters).toEqual({ date: ["2026-11-26", "2026-11-27"], attribution_status: ["non_organic"] });
    expect(calls[4]!.body.filters.attribution_status).toEqual(["non_organic"]);
    expect(calls[6]!.body).not.toHaveProperty("segmentation");
    expect(() => adaptyRequestsForWindow({ unknownKey: true }, windowFixture.window)).toThrow(BusinessPullError);
  });

  it("derives the four subscription lines from the per-country tax, with refunds already netted", async () => {
    const batch = await pull(fakeAdapty(windowFixture.responses).fetcher);
    expect(batch).toMatchObject({ currency: "USD", providerTimeZone: null, campaigns: [], cohorts: [], window: windowFixture.window });
    expect(batch.ledger).toHaveLength(22);
    // 26 Nov: revenue 800.00, proceeds 680.00, net revenue 633.25, refunds 12.00; tax DE 40.00 + US 0 + JP 15.00.
    expect(dayLine(batch, "2026-11-26", "customers_paid")).toBe("81200.0000000"); // revenue + refund_money
    expect(dayLine(batch, "2026-11-26", "store_tax")).toBe("-5500.0000000");
    expect(dayLine(batch, "2026-11-26", "refunds")).toBe("-1200.0000000");
    expect(dayLine(batch, "2026-11-26", "store_commission")).toBe("-11175.0000000"); // revenue − tax − net revenue
    // 27 Nov: a refund-heavy country (DE −20.00) gives its tax back: −3.20 + 0 + 10.00 (JP 99.99, rounded once).
    expect(dayLine(batch, "2026-11-27", "customers_paid")).toBe("39499.0000000");
    expect(dayLine(batch, "2026-11-27", "store_tax")).toBe("-680.0000000");
    expect(dayLine(batch, "2026-11-27", "refunds")).toBe("-1500.0000000");
    expect(dayLine(batch, "2026-11-27", "store_commission")).toBe("-5598.0000000");
    // The four lines add up to Adapty's net revenue: refunds are inside revenue and never subtracted twice.
    expect(total(batch.ledger.filter((row) => row.day === "2026-11-26"))).toBe("63325.0000000");
    expect(total(batch.ledger.filter((row) => row.day === "2026-11-27"))).toBe("31721.0000000");
    for (const row of batch.ledger) {
      expect(row.country).toBeUndefined();
      expect(row.campaignExternalId).toBeUndefined();
      // The ledger's sign check: customers paid positive, every deduction negative, no zero rows.
      expect(row.amountCents.startsWith("-")).toBe(row.category !== "customers_paid");
      expect(row.amountCents).not.toMatch(/^-?0\.0+$/);
    }
  });

  it("splits new vs renewal by the period labels and ads vs without ads by attribution_status", async () => {
    const batch = await pull(fakeAdapty(windowFixture.responses).fetcher);
    // Activation (trial conversions included) is new; Renewal 1 … Renewals 6+ are renewals; without ads = total − non_organic.
    expect(cell(batch, "2026-11-26", "new", "ad")).toEqual({ customers_paid: "10000.0000000", store_tax: "-706.0000000", store_commission: "-1394.0000000" });
    expect(cell(batch, "2026-11-26", "new", "organic")).toEqual({ customers_paid: "2000.0000000", store_tax: "-176.0000000", store_commission: "-274.0000000" });
    expect(cell(batch, "2026-11-26", "renewal", "ad")).toEqual({
      customers_paid: "32200.0000000", store_tax: "-2177.0000000", refunds: "-200.0000000", store_commission: "-4473.0000000",
    });
    expect(cell(batch, "2026-11-26", "renewal", "organic")).toEqual({
      customers_paid: "37000.0000000", store_tax: "-2441.0000000", refunds: "-1000.0000000", store_commission: "-5034.0000000",
    });
    // Each cell's lines add up to that cell's own net revenue (79.00, 15.50, 253.50, 285.25).
    const net = (kind: string, acquisition: string) =>
      total(batch.ledger.filter((row) => row.day === "2026-11-26" && row.subscriptionKind === kind && row.acquisition === acquisition));
    expect([net("new", "ad"), net("new", "organic"), net("renewal", "ad"), net("renewal", "organic")])
      .toEqual(["7900.0000000", "1550.0000000", "25350.0000000", "28525.0000000"]);
    expect(batch.ledger.every((row) => row.acquisition === "ad" || row.acquisition === "organic")).toBe(true);
  });

  it("keeps every line's sign on a refund-heavy day and the day's refunds equal to Adapty's", async () => {
    const batch = await pull(fakeAdapty(windowFixture.responses).fetcher);
    // 27 Nov, new without ads: revenue −10.00 (a refunded first payment), refunds 10.00, net revenue −7.14. The store
    // returned 2.86 of tax and commission, so the cell carries only a refunds line of 7.14 …
    expect(cell(batch, "2026-11-27", "new", "organic")).toEqual({ refunds: "-714.0000000" });
    expect(cell(batch, "2026-11-27", "new", "ad")).toEqual({});
    // … and the 2.86 moves to the cells with commission room, so the day's refunds stay 15.00 and its tax 6.80.
    expect(cell(batch, "2026-11-27", "renewal", "ad")).toEqual({
      customers_paid: "19499.0000000", store_tax: "-680.0000000", refunds: "-640.0000000", store_commission: "-2744.0000000",
    });
    expect(cell(batch, "2026-11-27", "renewal", "organic")).toEqual({ customers_paid: "20000.0000000", refunds: "-146.0000000", store_commission: "-2854.0000000" });
    const net = (kind: string, acquisition: string) =>
      total(batch.ledger.filter((row) => row.day === "2026-11-27" && row.subscriptionKind === kind && row.acquisition === acquisition));
    expect([net("new", "organic"), net("renewal", "ad"), net("renewal", "organic")]).toEqual(["-714.0000000", "15435.0000000", "17000.0000000"]);
  });

  it("maps the measures: acquisition labels, the last-day snapshot and zeros only for the snapshot", async () => {
    const batch = await pull(fakeAdapty(windowFixture.responses).fetcher);
    expect(batch.measures.map((row) => `${row.day}:${row.metric}:${row.acquisition ?? "-"}=${row.value}`)).toEqual([
      "2026-11-26:new_paid_subscribers:ad=6",
      "2026-11-26:new_paid_subscribers:organic=3", // organic 2 + "No Data" 1 = without ads
      "2026-11-27:new_paid_subscribers:ad=4",
      "2026-11-26:active_paid_subscribers:-=1240",
      "2026-11-27:active_paid_subscribers:-=1236",
      "2026-11-26:expired_subscribers:-=7",
      "2026-11-27:expired_subscribers:-=9",
      "2026-11-26:trials_started:-=31",
      "2026-11-26:refund_count:-=2",
      "2026-11-27:refund_count:-=2",
    ]);
  });

  it("pulls a whole 7-day window from the synthetic answer helper (the pull service's end-to-end case)", async () => {
    const { fetcher, bodies } = syntheticAdaptyFetcher({ perDay: { gross: 10, proceeds: 8.5, net: 7 } });
    const batch = await pull(fetcher, { window: { from: "2026-11-21", to: "2026-11-27" } });
    expect(bodies).toHaveLength(10);
    expect(batch.ledger).toHaveLength(21);
    // Tax 10 × (1 − 7 ÷ 8.5) = 1.76, commission 10 − 1.76 − 7 = 1.24, net 7.00 a day.
    expect(cell(batch, "2026-11-27", "renewal", "organic")).toEqual({ customers_paid: "1000.0000000", store_tax: "-176.0000000", store_commission: "-124.0000000" });
    expect(total(batch.ledger.filter((row) => row.day === "2026-11-27"))).toBe("700.0000000");
    // The active-subscriber snapshot keeps its zeros; zero counts of the other charts are left out.
    expect(batch.measures.map((row) => `${row.metric}=${row.value}`)).toEqual(Array.from({ length: 7 }, () => "active_paid_subscribers=0"));
  });

  it("applies the source's label overrides and refuses an invalid stored mapping", async () => {
    const { fetcher } = fakeAdapty(windowFixture.responses);
    const batch = await pull(fetcher, {
      fieldMapping: {
        period: { newLabels: ["Activation", "Trial", "Renewal 1"], renewalLabels: ["Renewal 2", "Renewal 3", "Renewal 4", "Renewal 5", "Renewals 6+"] },
        acquisition: { organicLabels: ["organic"] },
      },
    });
    const paid = (kind: string) => total(batch.ledger.filter((row) => row.day === "2026-11-26" && row.subscriptionKind === kind && row.category === "customers_paid"));
    expect(paid("new")).toBe("31200.0000000"); // Activation 120 + Renewal 1 180 + its refunds 12
    expect(paid("renewal")).toBe("50000.0000000");
    expect(dayLine(batch, "2026-11-26", "customers_paid")).toBe("81200.0000000"); // day totals never move
    expect(dayLine(batch, "2026-11-26", "store_tax")).toBe("-5500.0000000");
    // "No Data" is not listed any more, so its new subscriber counts as unknown.
    expect(batch.measures.filter((row) => row.metric === "new_paid_subscribers" && row.day === "2026-11-26").map((row) => `${row.acquisition}=${row.value}`))
      .toEqual(["ad=6", "organic=2", "unknown=1"]);
    for (const bad of [{ unknownKey: true }, { refundsIncludedInRevenue: false }, { commissionRate: "0.15" }]) {
      const refused = fakeAdapty(windowFixture.responses);
      expect((await failureOf(pull(refused.fetcher, { fieldMapping: bad }))).code).toBe("response_shape");
      expect(refused.calls).toHaveLength(0);
    }
  });

  it("keeps money under a period label the mapping does not know in rows without a kind", async () => {
    const responses = clone(windowFixture.responses);
    for (const key of ["revenue|period|all", "revenue|period|ads", "refund_money|period|all", "refund_money|period|ads"]) {
      responses[key] = renameSeries(responses[key], "Renewals 6+", "Lifetime");
    }
    const batch = await pull(fakeAdapty(responses).fetcher);
    const kindless = batch.ledger.filter((row) => row.subscriptionKind === undefined);
    expect(total(kindless.filter((row) => row.day === "2026-11-26" && row.category === "customers_paid"))).toBe("50000.0000000");
    expect(total(kindless.filter((row) => row.day === "2026-11-27" && row.category === "customers_paid"))).toBe("30500.0000000");
    expect(dayLine(batch, "2026-11-27", "store_tax")).toBe("-680.0000000");
    expect(total(batch.ledger.filter((row) => row.day === "2026-11-27"))).toBe("31721.0000000");
    const asRenewal = await pull(fakeAdapty(responses).fetcher, { fieldMapping: { period: { otherLabelsAre: "renewal" } } });
    expect(asRenewal.ledger.every((row) => row.subscriptionKind !== undefined)).toBe(true);
  });

  it("books revenue the period split does not carry in its own unknown cell", async () => {
    const responses = clone(windowFixture.responses);
    // A synthetic 25.00 sale outside every period: the country answer has it, the period answers do not.
    const country = responses["revenue|country|all"] as { data: Record<string, { data: Array<{ type: string; values: Array<{ x: string; y: number }> }> }> };
    for (const [key, amount] of [["revenue", 25], ["proceeds", 21.25], ["net_revenue", 21.25]] as const) {
      for (const series of country.data[key]!.data) if (series.type === "US" || series.type === "total") series.values[0]!.y += amount;
    }
    const batch = await pull(fakeAdapty(responses).fetcher);
    expect(cell(batch, "2026-11-26", undefined, "unknown")).toEqual({ customers_paid: "2500.0000000", store_commission: "-375.0000000" });
    expect(dayLine(batch, "2026-11-26", "customers_paid")).toBe("83700.0000000");
    expect(total(batch.ledger.filter((row) => row.day === "2026-11-26"))).toBe("65450.0000000");
  });
});

describe("Adapty provider: store tax and commission per country (Phase 0 formula)", () => {
  it.each([
    // label, revenue, proceeds, net revenue → tax, commission
    ["a 16 % tax share", "250.00", "212.50", "178.50", "40.00", "31.50"],
    ["no tax", "400.00", "340.00", "340.00", "0.00", "60.00"],
    ["a 10 % tax share", "150.00", "127.50", "114.75", "15.00", "20.25"],
    ["a refund-heavy day (the store gives tax back)", "-20.00", "-17.00", "-14.28", "-3.20", "-2.52"],
    ["one rounding to whole cents", "99.99", "84.99", "76.49", "10.00", "13.50"],
    ["a sale and an older refund at another commission rate", "1.00", "-0.65", "-0.62", "0.05", "1.57"],
  ])("tax = revenue × (1 − net ÷ proceeds), commission = revenue − tax − net: %s", (_label, gross, proceeds, net, tax, commission) => {
    const money = { gross: usd(gross), proceeds: usd(proceeds), net: usd(net) };
    const derived = deriveAdaptyCountryDeductions(money);
    expect(derived).toEqual({ tax: usd(tax), commission: usd(commission) });
    expect(adaptyStoreTaxUnits(money)).toBe(usd(tax));
    // The identity per country: tax + commission + net revenue = revenue.
    expect(derived.tax + derived.commission + money.net).toBe(money.gross);
  });

  it("handles proceeds of 0 and keeps an out-of-range tax share within revenue", () => {
    expect(deriveAdaptyCountryDeductions({ gross: usd("0.01"), proceeds: 0n, net: 0n })).toEqual({ tax: 0n, commission: usd("0.01") });
    expect(deriveAdaptyCountryDeductions({ gross: 0n, proceeds: 0n, net: 0n })).toEqual({ tax: 0n, commission: 0n });
    // A share below 0 or above 1 (only a day mixing two tax rates can do that) is clamped; the identity still holds.
    expect(adaptyStoreTaxUnits({ gross: usd("10.00"), proceeds: usd("8.50"), net: usd("8.51") })).toBe(0n);
    expect(adaptyStoreTaxUnits({ gross: usd("10.00"), proceeds: usd("8.50"), net: usd("-1.00") })).toBe(usd("10.00"));
    const odd = { gross: usd("10.00"), proceeds: usd("8.50"), net: usd("9.00") };
    const derived = deriveAdaptyCountryDeductions(odd);
    expect(derived.tax).toBe(0n);
    expect(derived.tax + derived.commission + odd.net).toBe(odd.gross);
  });

  it("spreads the day's exact tax over the cells and keeps every cell's identity", () => {
    const cellOf = (kind: "new" | "renewal", acquisition: "ad" | "organic", gross: string, proceeds: string, net: string, refunds: string): AdaptyLedgerCell =>
      ({ kind, acquisition, gross: usd(gross), proceeds: usd(proceeds), net: usd(net), refunds: usd(refunds) });
    const cells = [
      cellOf("new", "organic", "-10.00", "-8.50", "-7.14", "10.00"),
      cellOf("renewal", "ad", "189.99", "161.49", "154.35", "5.00"),
      cellOf("renewal", "organic", "200.00", "170.00", "170.00", "0"),
    ];
    const lines = splitAdaptyDay(cells, usd("6.80"));
    const sum = (pick: (line: (typeof lines)[number]) => bigint) => lines.reduce((acc, line) => acc + pick(line), 0n);
    expect(sum((line) => line.storeTax)).toBe(usd("6.80"));
    expect(sum((line) => line.refunds)).toBe(usd("15.00"));
    expect(sum((line) => line.storeCommission)).toBe(usd("55.98"));
    lines.forEach((line, index) => {
      expect(line.customersPaid - line.storeTax - line.refunds - line.storeCommission).toBe(cells[index]!.net);
      for (const value of [line.customersPaid, line.storeTax, line.refunds, line.storeCommission]) expect(value >= 0n).toBe(true);
    });
    // A negative day tax (refund-heavy countries) is clamped to 0; more tax than the cells can hold fills them.
    const plain = [cellOf("renewal", "organic", "100.00", "85.00", "80.00", "0")];
    expect(splitAdaptyDay(plain, usd("-5.00"))[0]).toMatchObject({ storeTax: 0n, storeCommission: usd("20.00") });
    expect(splitAdaptyDay(plain, usd("30.00"))[0]).toMatchObject({ storeTax: usd("20.00"), storeCommission: 0n });
    // Refunds a cent short of a negative revenue are rounding: customers paid reads 0.
    expect(splitAdaptyDay([cellOf("new", "ad", "-5.01", "-4.26", "-4.00", "5.00")], 0n)[0]).toMatchObject({ customersPaid: 0n });
    expect(() => splitAdaptyDay([cellOf("new", "ad", "-6.00", "-5.10", "-4.80", "5.00")], 0n)).toThrow(BusinessPullError);
    expect(unitsToCents(sum((line) => line.customersPaid))).toBe("39499.0000000");
  });
});

describe("Adapty provider: parsing (§8.8.4)", () => {
  const oneDay = { from: "2026-11-26", to: "2026-11-26" };

  it.each([
    ["the round-1 guessed shape (segment + data[{date, value}])", "legacySegments"],
    ["a day start in UTC while the finance zone is Istanbul (header ignored)", "utcDayStart"],
    ["a timestamp that is not the local day start", "noonStamp"],
    ["a point without a number", "pointWithoutNumber"],
    ["a point outside the requested window", "pointOutsideWindow"],
    ["two total series", "twoTotals"],
  ])("fails the window with response_shape at the first answer for %s", async (_label, name) => {
    const { fetcher, calls } = fakeAdapty({ "revenue|country|all": shapes[name] });
    const failure = await failureOf(pull(fetcher, { window: oneDay }));
    expect(failure).toMatchObject({ code: "response_shape", permanent: false, capImmediately: true });
    expect(calls).toHaveLength(1);
  });

  it.each([
    ["net revenue above proceeds (not Adapty's three states)", "revenue|country|all", "netAboveProceeds"],
    ["proceeds above revenue over the window (swapped fields)", "revenue|country|all", "proceedsAboveRevenue"],
    ["a negative refund amount", "refund_money|period|all", "negativeRefund"],
    ["counts that are not under data.common", "subscriptions_active|-|all", "countsNotUnderCommon"],
    ["an active-subscriber value that is not the last day", "subscriptions_active|-|all", "activeValueIsNotLastDay"],
    ["a missing money metric", "revenue|period|all", "missingMetric"],
  ])("fails the window with response_shape for %s", async (_label, key, name) => {
    const payload = name === "missingMetric" ? { data: { revenue: { value: 1, data: [] } } } : shapes[name];
    const { fetcher } = fakeAdapty({ "revenue|country|all": shapes.countryRevenue, [key]: payload });
    expect((await failureOf(pull(fetcher, { window: oneDay }))).code).toBe("response_shape");
  });

  it("reads the point's value when y is absent", async () => {
    const { fetcher } = fakeAdapty({ "revenue|country|all": shapes.pointWithValueKey });
    const batch = await pull(fetcher, { window: oneDay });
    expect(dayLine(batch, "2026-11-26", "customers_paid")).toBe("10000.0000000");
    expect(dayLine(batch, "2026-11-26", "store_tax")).toBe("-588.0000000"); // 100 × (1 − 80 ÷ 85)
  });

  it("refuses a body that is not JSON and one over 2 MB", async () => {
    const notJson = fakeAdapty({}, () => new Response("<html>synthetic</html>", { status: 200 }));
    expect((await failureOf(pull(notJson.fetcher))).code).toBe("response_shape");
    const huge = fakeAdapty({}, () => new Response("x".repeat(ADAPTY_MAX_BODY_BYTES + 1), { status: 200 }));
    expect(await failureOf(pull(huge.fetcher))).toMatchObject({ code: "response_too_large", capImmediately: true });
  });
});

describe("Adapty provider: errors and rate limits (§8.8.5–§8.8.6)", () => {
  it("treats 401 and 403 as a permanent auth failure and stops at once", async () => {
    for (const status of [401, 403]) {
      const { fetcher, calls } = fakeAdapty(windowFixture.responses, () => json({ errors: [{ source: "synthetic", errors: ["x"] }], error_code: "x", status_code: status }, status));
      const failure = await failureOf(pull(fetcher));
      expect(failure).toMatchObject({ code: "auth_rejected", permanent: true });
      expect(businessPullRetryAt(failure, 0, new Date())).toBeNull();
      expect(calls).toHaveLength(1);
    }
  });

  it("returns a long Retry-After to the scheduler", async () => {
    const { fetcher, calls } = fakeAdapty(windowFixture.responses, () => json({}, 429, { "Retry-After": "120" }));
    const failure = await failureOf(pull(fetcher));
    expect(failure).toMatchObject({ code: "rate_limited", permanent: false, retryAfterMs: 120_000 });
    expect(calls).toHaveLength(1);
  });

  it("waits out one short Retry-After inside the claim, then gives up on the next one", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const once = fakeAdapty(windowFixture.responses, (_call, index) => (index === 0 ? json({}, 429, { "Retry-After": "2" }) : undefined));
    const pending = pull(once.fetcher);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(once.calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    const batch = await pending;
    expect(once.calls).toHaveLength(11);
    expect(batch.ledger).toHaveLength(22);

    const twice = fakeAdapty(windowFixture.responses, (_call, index) => (index === 0 || index === 2 ? json({}, 429, { "Retry-After": "1" }) : undefined));
    const failing = failureOf(pull(twice.fetcher));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await failing).toMatchObject({ code: "rate_limited", retryAfterMs: 1_000 });
  });

  it("waits 2 s once after a 429 without Retry-After (Adapty never sends one), then backs off", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const once = fakeAdapty(windowFixture.responses, (_call, index) => (index === 3 ? json({}, 429) : undefined));
    const pending = pull(once.fetcher);
    await vi.advanceTimersByTimeAsync(ADAPTY_RATE_LIMIT_WAIT_MS - 1);
    expect(once.calls).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(once.calls).toHaveLength(11);

    const always = fakeAdapty(windowFixture.responses, () => json({}, 429));
    const failing = failureOf(pull(always.fetcher));
    await vi.advanceTimersByTimeAsync(ADAPTY_RATE_LIMIT_WAIT_MS);
    const failure = await failing;
    expect(failure).toMatchObject({ code: "rate_limited", permanent: false });
    expect(failure.retryAfterMs).toBeUndefined();
    expect(always.calls).toHaveLength(2);
  });

  it("maps 5xx and network errors to provider_unavailable and other statuses to bad_request", async () => {
    const unavailable = fakeAdapty({}, () => json({}, 503));
    expect(await failureOf(pull(unavailable.fetcher))).toMatchObject({ code: "provider_unavailable", permanent: false });
    const network = vi.fn(async () => { throw new TypeError("synthetic network failure"); });
    expect((await failureOf(pull(network))).code).toBe("provider_unavailable");
    const refused = fakeAdapty({}, () => json({ errors: [{ source: "synthetic", errors: ["x"] }] }, 400));
    const failure = await failureOf(pull(refused.fetcher));
    expect(failure).toMatchObject({ code: "bad_request", capImmediately: true });
    const now = new Date();
    expect(businessPullRetryAt(failure, 0, now)!.getTime() - now.getTime()).toBe(BUSINESS_PULL_BACKOFF_CAP_MS);
  });

  it("never puts the key or a provider body into the error", async () => {
    const { fetcher } = fakeAdapty({}, () => json({ errors: [`echo ${KEY}`] }, 400));
    const error = await pull(fetcher).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BusinessPullError);
    expect(JSON.stringify({ message: (error as Error).message, failure: (error as BusinessPullError).failure })).not.toContain(KEY);
    expect((error as Error).message).not.toContain("echo");
  });

  it("rethrows an abort instead of classifying it", async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      controller.abort(new Error("shutdown"));
      throw init.signal?.reason ?? new Error("aborted");
    });
    const error = await pull(fetcher, { signal: controller.signal }).catch((caught: unknown) => caught);
    expect(error).not.toBeInstanceOf(BusinessPullError);
    expect((error as Error).message).toBe("shutdown");
  });

  it("keeps concurrent callers at least 550 ms apart and rejects an aborted wait", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const spacer = createAdaptyRequestSpacer();
    const { fetcher, calls } = fakeAdapty({ "revenue|-|all": shapes.dayRevenue, "refund_money|-|all": shapes.dayRefunds });
    const read = () => readAdaptyDayTotals({ apiKey: KEY, timeZone: ZONE, day: "2026-11-27", fetcher, spacer });
    const first = read();
    const second = read();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(549);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1_100);
    await Promise.all([first, second]);
    expect(calls).toHaveLength(4);
    for (let index = 1; index < calls.length; index += 1) expect(calls[index]!.at - calls[index - 1]!.at).toBeGreaterThanOrEqual(550);
    const controller = new AbortController();
    const waiting = readAdaptyDayTotals({ apiKey: KEY, timeZone: ZONE, day: "2026-11-27", fetcher, spacer, signal: controller.signal });
    controller.abort(new Error("stop"));
    await expect(waiting).rejects.toThrow("stop");
    expect(calls).toHaveLength(4);
  });

  it("reads Retry-After as seconds or an HTTP date", () => {
    const now = Date.parse("2026-11-28T04:00:00.000Z");
    expect(parseRetryAfterMs("120", now)).toBe(120_000);
    expect(parseRetryAfterMs("Sat, 28 Nov 2026 04:01:00 GMT", now)).toBe(60_000);
    expect(parseRetryAfterMs("soon", now)).toBeUndefined();
    expect(parseRetryAfterMs(null, now)).toBeUndefined();
  });
});

describe("Adapty provider: the owner's \"Dene\" (§8.8.7)", () => {
  it("reads yesterday's customers paid (revenue + refunds), after commission and net with two requests", async () => {
    const { fetcher, calls } = fakeAdapty({ "revenue|-|all": shapes.dayRevenue, "refund_money|-|all": shapes.dayRefunds });
    const totals = await readAdaptyDayTotals({ apiKey: KEY, timeZone: ZONE, day: "2026-11-27", fetcher, spacer: createAdaptyRequestSpacer(0) });
    expect(totals).toEqual({ day: "2026-11-27", customersPaidCents: "36500.0000000", proceedsCents: "29750.0000000", netCents: "24500.0000000" });
    expect(calls).toHaveLength(ADAPTY_TEST_READ_REQUESTS);
    expect(calls[0]!.body).toEqual({ chart_id: "revenue", filters: { date: ["2026-11-27", "2026-11-27"] }, period_unit: "day", format: "json" });
    expect(calls[1]!.body).toEqual({ chart_id: "refund_money", filters: { date: ["2026-11-27", "2026-11-27"] }, period_unit: "day", format: "json" });
    expect((calls[0]!.init.headers as Record<string, string>)["Adapty-Tz"]).toBe(ZONE);
  });

  it("maps a refused key to a code the route can show, after one request", async () => {
    const { fetcher, calls } = fakeAdapty({}, () => json({}, 401));
    const failure = await failureOf(readAdaptyDayTotals({ apiKey: KEY, timeZone: ZONE, day: "2026-11-27", fetcher, spacer: createAdaptyRequestSpacer(0) }));
    expect(failure).toMatchObject({ code: "auth_rejected", permanent: true });
    expect(calls).toHaveLength(1);
  });
});

describe("Adapty provider: phase 2 reads (cohorts per campaign, funnel by campaign)", () => {
  const request = cohortFixture.request;

  it("parses only final cohort ages, with the three money fields whatever accounting_type says", () => {
    const rows = parseAdaptyCohortResponse(cohortFixture.response, {
      installFrom: request.installFrom, installTo: request.installTo, asOfDay: request.asOfDay, timeZone: ZONE, campaignKey: request.attributionCampaign,
    });
    expect(rows.map((row) => `${row.installDay}:${row.ageDays}`)).toEqual([
      "2026-09-27:7", "2026-09-27:14", "2026-09-27:21", "2026-09-27:30", "2026-09-27:45", "2026-09-27:60",
      // 28 Sep: day 60 is still open in Adapty (currently_active_period), so it is not final yet.
      "2026-09-28:7", "2026-09-28:14", "2026-09-28:21", "2026-09-28:30", "2026-09-28:45",
    ]);
    expect(rows[5]).toEqual({
      scope: "campaign", campaignKey: "1500000001", installDay: "2026-09-27", ageDays: 60,
      grossCents: "9900.0000000", proceedsCents: "8415.0000000", netCents: "7425.0000000", paidSubscribers: 7, installs: 180,
    });
    // N full days after the install day: one day earlier, day 60 of 27 Sep is not final either.
    const earlier = parseAdaptyCohortResponse(cohortFixture.response, {
      installFrom: request.installFrom, installTo: request.installTo, asOfDay: "2026-11-25", timeZone: ZONE, campaignKey: request.attributionCampaign,
    });
    expect(earlier.some((row) => row.installDay === "2026-09-27" && row.ageDays === 60)).toBe(false);
    const options = { ...request, timeZone: ZONE, campaignKey: request.attributionCampaign };
    expect(() => parseAdaptyCohortResponse({ data: [{ values: [] }] }, options)).toThrow(BusinessPullError);
    expect(() => parseAdaptyCohortResponse({ segments: [] }, options)).toThrow(BusinessPullError);
    // A period numbered 1, 2, … (an index, not the day number) is refused instead of silently matching no age.
    const indexed = { data: [{ segment_start_date: "2026-09-27", type: "single", values: [1, 2].map((period) => ({ period, revenue_usd: 1, proceeds_usd: 1, net_revenue_usd: 1, currently_active_period: false })) }] };
    expect(() => parseAdaptyCohortResponse(indexed, options)).toThrow(BusinessPullError);
    expect(() => parseAdaptyCohortResponse(cohortFixture.response, { ...options, asOfDay: "27.11.2026" })).toThrow(BusinessPullError);
  });

  it("asks one cohort per campaign with the attribution_campaign filter and refuses Apple's test id", async () => {
    const { fetcher, calls } = fakeAdapty({}, () => json(cohortFixture.response));
    const result = await pullAdaptyCampaignCohorts({
      apiKey: KEY, timeZone: ZONE, fetcher, spacer: createAdaptyRequestSpacer(0), asOfDay: request.asOfDay,
      request: { installFrom: request.installFrom, installTo: request.installTo, attributionCampaign: request.attributionCampaign, country: "de" },
    });
    expect(result.cohorts).toHaveLength(11);
    expect(result.cohortWindow).toEqual({ from: "2026-09-27", to: "2026-09-28" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(ADAPTY_COHORT_URL);
    expect(calls[0]!.body).toEqual({
      filters: { date: ["2026-09-27", "2026-09-28"], attribution_campaign: ["1500000001"], country: ["DE"] },
      period_unit: "day", period_type: "days", renewal_days: [7, 14, 21, 30, 45, 60],
      value_type: "absolute", value_field: "revenue", accounting_type: "net_revenue", format: "json",
    });
    const refused = await failureOf(pullAdaptyCampaignCohorts({
      apiKey: KEY, timeZone: ZONE, fetcher, spacer: createAdaptyRequestSpacer(0), asOfDay: request.asOfDay,
      request: { installFrom: request.installFrom, installTo: request.installTo, attributionCampaign: ADAPTY_APPLE_TEST_CAMPAIGN_ID },
    }));
    expect(refused.code).toBe("bad_request");
    expect(calls).toHaveLength(1);
  });

  it("reads installs → trials → paid per campaign from the funnel, leaving out Apple's test id and no-campaign installs", async () => {
    expect(parseAdaptyFunnelResponse(funnelFixture.response)).toEqual({
      campaigns: [
        { campaignKey: "1500000001", installs: 300, trials: 28, paid: 6 },
        { campaignKey: "1500000002", installs: 210, trials: 21, paid: 5 },
      ],
      total: { installs: 640, trials: 60, paid: 12 },
    });
    const { fetcher, calls } = fakeAdapty({}, () => json(funnelFixture.response));
    const result = await pullAdaptyCampaignFunnel({ apiKey: KEY, timeZone: ZONE, fetcher, spacer: createAdaptyRequestSpacer(0), ...funnelFixture.request });
    expect(result.campaigns).toHaveLength(2);
    expect(calls[0]!.url).toBe(ADAPTY_FUNNEL_URL);
    expect(calls[0]!.body).toEqual({ filters: { date: ["2026-11-20", "2026-11-20"] }, show_value_as: "absolute", segmentation: "attribution_campaign", format: "json" });
    const withoutPaid = clone(funnelFixture.response) as { data: Array<{ values: Array<{ title: string }> }> };
    withoutPaid.data[1]!.values = withoutPaid.data[1]!.values.filter((step) => step.title !== "Paid");
    expect(() => parseAdaptyFunnelResponse(withoutPaid)).toThrow(BusinessPullError);
  });

  it("reads the funnel shapes Adapty sent on 2026-12-04: generic titles for untouched steps, no Paid step on the newest day", () => {
    const steps = (titles: string[], values: number[]) => titles.map((title, index) => ({ title, value: values[index] }));
    const series = (title: string, type: string, titles: string[], values: number[]) => ({ title, type, values: steps(titles, values) });
    const fourSteps = ["Install", "Paywall displayed", "Trial", "Paid"];
    // An older install day: every series has the total's steps in order; a step nobody of the series reached is titled
    // "-1 period", "0 period" or "1 period" (value 0). A series titled with a campaign name is not a campaign id.
    const older = { data: [
      series("Total", "total", fourSteps, [40, 30, 6, 2]),
      series("1500000001", "single", fourSteps, [20, 15, 4, 2]),
      series("1500000002", "single", ["Install", "Paywall displayed", "Trial", "1 period"], [12, 9, 2, 0]),
      series("1500000003", "single", ["Install", "Paywall displayed", "0 period", "1 period"], [5, 4, 0, 0]),
      series("1500000004", "single", ["Install", "-1 period", "0 period", "1 period"], [3, 0, 0, 0]),
      series("SAUDI ARABIA AUTO", "single", ["Install", "Paywall displayed", "0 period", "1 period"], [1, 1, 0, 0]),
    ] };
    expect(parseAdaptyFunnelResponse(older)).toEqual({
      campaigns: [
        { campaignKey: "1500000001", installs: 20, trials: 4, paid: 2 },
        { campaignKey: "1500000002", installs: 12, trials: 2, paid: 0 },
        { campaignKey: "1500000003", installs: 5, trials: 0, paid: 0 },
        { campaignKey: "1500000004", installs: 3, trials: 0, paid: 0 },
      ],
      total: { installs: 40, trials: 6, paid: 2 },
    });
    // The newest install day: nobody paid yet, so no series (the total included) has a Paid step.
    const newest = { data: [
      series("Total", "total", ["Install", "Paywall displayed", "Trial"], [30, 20, 3]),
      series("1500000001", "single", ["Install", "Paywall displayed", "Trial"], [18, 12, 3]),
      series("1500000002", "single", ["Install", "Paywall displayed", "0 period"], [9, 6, 0]),
    ] };
    expect(parseAdaptyFunnelResponse(newest)).toEqual({
      campaigns: [
        { campaignKey: "1500000001", installs: 18, trials: 3, paid: 0 },
        { campaignKey: "1500000002", installs: 9, trials: 0, paid: 0 },
      ],
      total: { installs: 30, trials: 3, paid: 0 },
    });
    // Still refused: a step out of place, a series shorter than the total, an unknown title, a generic title without a
    // total series to place it, and two total series.
    const refused = (data: unknown[]) => () => parseAdaptyFunnelResponse({ data });
    expect(refused([older.data[0], series("1500000002", "single", ["Install", "Paywall displayed", "1 period", "Trial"], [12, 9, 0, 2])]))
      .toThrow(BusinessPullError);
    expect(refused([older.data[0], series("1500000002", "single", ["Install", "Paywall displayed", "Trial"], [12, 9, 2])])).toThrow(BusinessPullError);
    expect(refused([older.data[0], series("1500000002", "single", ["Install", "Paywall displayed", "Trial", "Purchased"], [12, 9, 2, 1])]))
      .toThrow(BusinessPullError);
    expect(refused([series("1500000002", "single", ["Install", "Paywall displayed", "Trial", "1 period"], [12, 9, 2, 0])])).toThrow(BusinessPullError);
    expect(refused([older.data[0], older.data[0]])).toThrow(BusinessPullError);
  });

  it("reads a day whose unread series carries an impossible count, and refuses one in a series it reads (2026-12-04)", () => {
    // Seen on Securefield's install day 2026-09-14: the "No Data" series' Paid step was 18446744073709552000 (2⁶⁴, an
    // Adapty counter wrapped below zero). The parser never reads that series, so the day reads; in a campaign series or
    // the total the same count is refused.
    const steps = (values: number[]) => ["Install", "Paywall displayed", "Trial", "Paid"].map((title, index) => ({ title, value: values[index] }));
    const wrapped = 18446744073709552000;
    const day = { data: [
      { title: "Total", type: "total", values: steps([40, 30, 6, 2]) },
      { title: "1500000001", type: "single", values: steps([20, 15, 4, 2]) },
      { title: "No Data", type: "single", values: steps([20, 15, 2, wrapped]) },
    ] };
    expect(parseAdaptyFunnelResponse(day)).toEqual({
      campaigns: [{ campaignKey: "1500000001", installs: 20, trials: 4, paid: 2 }],
      total: { installs: 40, trials: 6, paid: 2 },
    });
    expect(() => parseAdaptyFunnelResponse({ data: [day.data[0], { title: "1500000001", type: "single", values: steps([20, 15, 4, wrapped]) }] }))
      .toThrow(BusinessPullError);
    expect(() => parseAdaptyFunnelResponse({ data: [{ title: "Total", type: "total", values: steps([40, 30, -1, 2]) }] })).toThrow(BusinessPullError);
    expect(() => parseAdaptyFunnelResponse({ data: [{ title: "Total", type: "total", values: steps([40, 30, 6.5, 2]) }] })).toThrow(BusinessPullError);
  });
});
