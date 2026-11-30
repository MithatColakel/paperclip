import { readFileSync } from "node:fs";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BusinessPullError } from "../pull-schedule.js";
import {
  APPSFLYER_APPS_URL,
  APPSFLYER_MAX_BODY_BYTES,
  APPSFLYER_MAX_ROWS,
  AppsflyerShapeError,
  appsflyerChannel,
  appsflyerPullProvider,
  appsflyerQuotaResetMs,
  appsflyerRedirectAllowed,
  appsflyerReportUrl,
  findAppsflyerApp,
  parseAppsflyerAppList,
  parseAppsflyerReport,
  pullAppsflyerWindow,
  readAppsflyerTest,
  type AppsflyerClaimState,
} from "./appsflyer.js";

/**
 * Fork (finance) AppsFlyer (doc/business-finance.md §8.9): the provider on synthetic answers only (invented apps,
 * campaigns and figures in `__tests__/fixtures/business-finance/appsflyer-*.synthetic.*`). No test reaches AppsFlyer or
 * any network: every call goes through an injected fetcher, and the global `fetch` is replaced by a guard that fails the
 * file if anything ever calls it.
 */

const FIXTURES = new URL("../../../__tests__/fixtures/business-finance/", import.meta.url);
const REPORT_CSV = readFileSync(new URL("appsflyer-report.synthetic.csv", FIXTURES), "utf8");
const APPS_JSON = readFileSync(new URL("appsflyer-apps.synthetic.json", FIXTURES), "utf8");
const TOKEN = "synthetic-token-not-secret";
const APP = "id1000000001";
const WINDOW = { from: "2026-11-21", to: "2026-11-27" };
const NOW = new Date("2026-11-28T04:00:00.000Z");
const FILE_URL = "https://ornek-rapor.s3.amazonaws.com/rapor.csv?imza=sentetik";

// The default fetch must never run in these tests: a guard replaces it for the whole file.
const globalFetchGuard = vi.fn(async () => {
  throw new Error("the global fetch was called from an AppsFlyer test");
});
beforeEach(() => {
  vi.stubGlobal("fetch", globalFetchGuard);
});
afterAll(() => {
  vi.unstubAllGlobals();
  expect(globalFetchGuard).not.toHaveBeenCalled();
});

interface Call { url: string; authorization: string | null; redirect: RequestRedirect | undefined }

/** A fake AppsFlyer: the app list, the report redirect and the file host, each answer replaceable per test. */
function fakeAppsflyer(overrides: { apps?: () => Response; report?: () => Response; file?: () => Response } = {}) {
  const calls: Call[] = [];
  const fetcher = async (url: string, init: RequestInit) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ url, authorization: headers.Authorization ?? null, redirect: init.redirect });
    if (url.startsWith(APPSFLYER_APPS_URL)) return overrides.apps?.() ?? new Response(APPS_JSON, { status: 200, headers: { "content-type": "application/json" } });
    if (url.includes("/partners_by_date_report/v5")) return overrides.report?.() ?? new Response(null, { status: 302, headers: { location: FILE_URL } });
    if (url === FILE_URL) return overrides.file?.() ?? new Response(REPORT_CSV, { status: 200, headers: { "content-type": "text/csv" } });
    throw new Error(`unexpected URL in the fake: ${url}`);
  };
  return { calls, fetcher };
}

async function failureOf(run: () => Promise<unknown>) {
  try {
    await run();
    return null;
  } catch (error) {
    if (!(error instanceof BusinessPullError)) throw error;
    return error;
  }
}

describe("the AppsFlyer report (CSV → attribution rows)", () => {
  it("reads the synthetic report: BOM, quoted commas and quotes, N/A cost, organic and event columns", () => {
    const rows = parseAppsflyerReport(REPORT_CSV, WINDOW);
    expect(rows).toHaveLength(7);
    const apple = rows.filter((row) => row.channel === "apple_ads");
    expect(apple.map((row) => [row.day, row.installs, row.clicks, row.impressions, row.costCents])).toEqual([
      ["2026-11-26", 95, 340, 12000, "21025.0000000"],
      ["2026-11-27", 80, 300, 11000, "19000.0000000"],
    ]);
    expect(rows.find((row) => row.mediaSource === "Facebook Ads")).toMatchObject({
      channel: "meta", campaign: "Örnek, virgüllü kampanya", agency: null, costCents: null, installs: 40,
    });
    expect(rows.find((row) => row.mediaSource === "Organic")).toMatchObject({ channel: null, campaign: null, installs: 130, costCents: "0.0000000" });
    expect(rows.find((row) => row.mediaSource === "googleadwords_int")).toMatchObject({
      channel: "google_ads", agency: "Örnek Ajans", campaign: 'Örnek "tırnaklı" kampanya', costCents: "4410.0000000",
    });
    expect(rows.find((row) => row.mediaSource === "tiktokglobal_int")?.channel).toBe("tiktok");
    expect(rows.find((row) => row.mediaSource === "Örnek Ağ")?.channel).toBe("other");
  });

  it("sums rows of the same day, agency, media source and campaign", () => {
    const csv = [
      "Date,Agency/PMD (af_prt),Media Source (pid),Campaign (c),Impressions,Clicks,Installs,Total Cost",
      "2026-11-26,None,Apple Search Ads,Örnek,10,2,1,1.5",
      "2026-11-26,,Apple Search Ads,Örnek,5,1,2,N/A",
    ].join("\r\n");
    expect(parseAppsflyerReport(csv, WINDOW)).toEqual([
      { day: "2026-11-26", mediaSource: "Apple Search Ads", agency: null, campaign: "Örnek", channel: "apple_ads", installs: 3, clicks: 3, impressions: 15, costCents: "150.0000000" },
    ]);
  });

  it("refuses an unexpected header with the header names it saw, never a value", () => {
    const csv = "Date,Media Source,Campaign,Installs\r\n2026-11-26,Gizli Ağ,Gizli kampanya,7\r\n";
    let error: unknown = null;
    try {
      parseAppsflyerReport(csv, WINDOW);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(AppsflyerShapeError);
    const shape = error as AppsflyerShapeError;
    expect(shape.failure.code).toBe("response_shape");
    expect(shape.seen).toEqual({ part: "report", names: ["Date", "Media Source", "Campaign", "Installs"] });
    expect(JSON.stringify(shape.seen) + shape.message).not.toMatch(/Gizli|7/);
  });

  it("refuses a day outside the window, a short row and a cell that is not a count or an amount", () => {
    const header = "Date,Agency/PMD (af_prt),Media Source (pid),Campaign (c),Impressions,Clicks,Installs,Total Cost";
    for (const row of [
      "2026-11-28,None,Organic,None,0,0,1,0",
      "2026-11-26,None,Organic,None,0,0,1",
      "2026-11-26,None,Organic,None,0,0,bir,0",
      "2026-11-26,None,Organic,None,0,0,1,-5",
    ]) {
      let error: unknown = null;
      try {
        parseAppsflyerReport(`${header}\r\n${row}\r\n`, WINDOW);
      } catch (caught) {
        error = caught;
      }
      expect(error, row).toBeInstanceOf(AppsflyerShapeError);
      expect((error as AppsflyerShapeError).seen.names, row).toEqual(header.split(","));
    }
    // Event columns may be anything; a not-a-CSV body names nothing.
    expect(() => parseAppsflyerReport('Date,"open', WINDOW)).toThrow(AppsflyerShapeError);
  });

  it("calls a report of 200,000 rows or more too large: AppsFlyer cut it", () => {
    const header = "Date,Agency/PMD (af_prt),Media Source (pid),Campaign (c),Impressions,Clicks,Installs,Total Cost";
    const body = `${header}\n${"2026-11-26,,a,,0,0,0,\n".repeat(APPSFLYER_MAX_ROWS)}`;
    expect(() => parseAppsflyerReport(body, WINDOW)).toThrow(BusinessPullError);
    try {
      parseAppsflyerReport(body, WINDOW);
    } catch (error) {
      expect((error as BusinessPullError).failure.code).toBe("response_too_large");
    }
  });

  it("maps media sources to channels, organic to none", () => {
    expect(appsflyerChannel("Apple Search Ads")).toBe("apple_ads");
    expect(appsflyerChannel("Facebook Ads")).toBe("meta");
    expect(appsflyerChannel("instagram")).toBe("meta");
    expect(appsflyerChannel("googleadwords_int")).toBe("google_ads");
    expect(appsflyerChannel("bytedanceglobal_int")).toBe("tiktok");
    expect(appsflyerChannel(" organic ")).toBeNull();
    expect(appsflyerChannel("Örnek Ağ")).toBe("other");
  });
});

describe("the AppsFlyer app list", () => {
  it("reads the JSON:API shape and the flat shape", () => {
    expect(parseAppsflyerAppList(JSON.parse(APPS_JSON)).apps).toEqual([
      { id: "id1000000001", name: "Örnek uygulama A", currency: "EUR", timeZone: "UTC" },
      { id: "id1000000002", name: "Örnek uygulama B", currency: "USD", timeZone: "Europe/Istanbul" },
    ]);
    expect(parseAppsflyerAppList([{ id: "id5", app_name: "Örnek", currency: "try" }]).apps).toEqual([
      { id: "id5", name: "Örnek", currency: "TRY", timeZone: null },
    ]);
  });

  it("names the fields of an unexpected list, never a value", () => {
    let error: unknown = null;
    try {
      parseAppsflyerAppList({ apps: [{ id: "id9", gizli: "değer" }], meta: { total: 1 } });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(AppsflyerShapeError);
    expect((error as AppsflyerShapeError).seen).toEqual({ part: "app_list", names: ["apps", "meta"] });
    expect(() => parseAppsflyerAppList({ data: [{ attributes: { name: "Örnek" } }] })).toThrow(AppsflyerShapeError);
  });

  it("pages through the list on AppsFlyer's host only, and answers app_not_found when the id is missing", async () => {
    const pages: string[] = [];
    const fetcher = async (url: string) => {
      pages.push(url);
      if (url === APPSFLYER_APPS_URL) return new Response(JSON.stringify({ data: [{ id: "id7", attributes: { currency: "USD" } }], links: { next: "/api/mng/apps?page=2" } }), { status: 200 });
      return new Response(JSON.stringify({ data: [{ id: APP, attributes: { name: "Örnek", currency: "EUR" } }], links: { next: "https://elsewhere.example/apps?page=3" } }), { status: 200 });
    };
    const ctx = { apiToken: TOKEN, signal: new AbortController().signal, fetcher, now: () => NOW };
    expect(await findAppsflyerApp(ctx, APP)).toEqual({ id: APP, name: "Örnek", currency: "EUR", timeZone: null });
    expect(pages).toEqual([APPSFLYER_APPS_URL, `${APPSFLYER_APPS_URL}?page=2`]);
    pages.length = 0;
    const missing = await failureOf(() => findAppsflyerApp(ctx, "id404"));
    expect(missing?.failure.code).toBe("app_not_found");
    // The next page on another host is never read.
    expect(pages).toEqual([APPSFLYER_APPS_URL, `${APPSFLYER_APPS_URL}?page=2`]);
  });
});

describe("the AppsFlyer pull window", () => {
  const input = (fetcher: (url: string, init: RequestInit) => Promise<Response>, claimState: object = appsflyerPullProvider.createClaimState()) => ({
    apiKey: TOKEN,
    appId: APP,
    timeZone: "Europe/Istanbul",
    fieldMapping: {},
    window: WINDOW,
    batchKey: "pull:ornek:2026-11-21:2026-11-27",
    signal: new AbortController().signal,
    fetcher,
    claimState,
    now: () => NOW,
  });

  it("reads the app once a claim, follows the report redirect without the token and returns attribution rows only", async () => {
    const fake = fakeAppsflyer();
    const state = appsflyerPullProvider.createClaimState() as AppsflyerClaimState;
    const batch = await pullAppsflyerWindow(input(fake.fetcher, state));
    expect(batch).toMatchObject({ currency: "EUR", providerTimeZone: "UTC", ledger: [], measures: [], campaigns: [], cohorts: [] });
    expect(batch.attribution).toHaveLength(7);
    expect(fake.calls.map((call) => [call.url, call.authorization, call.redirect])).toEqual([
      [APPSFLYER_APPS_URL, `Bearer ${TOKEN}`, "manual"],
      [appsflyerReportUrl(APP, WINDOW.from, WINDOW.to), `Bearer ${TOKEN}`, "manual"],
      // The file host never gets the token.
      [FILE_URL, null, "manual"],
    ]);
    // A second window of the same claim reads no app list again.
    await pullAppsflyerWindow(input(fake.fetcher, state));
    expect(fake.calls.filter((call) => call.url === APPSFLYER_APPS_URL)).toHaveLength(1);
  });

  it("reads a report answered directly with 200 too", async () => {
    const fake = fakeAppsflyer({ report: () => new Response(REPORT_CSV, { status: 200, headers: { "content-type": "text/csv" } }) });
    expect((await pullAppsflyerWindow(input(fake.fetcher))).attribution).toHaveLength(7);
  });

  it("refuses a redirect that is not https or leaves the allowlisted hosts, without fetching it", async () => {
    for (const location of ["http://ornek-rapor.s3.amazonaws.com/rapor.csv", "https://ornek.example/rapor.csv", "https://user:pw@ornek-rapor.s3.amazonaws.com/x"]) {
      const fake = fakeAppsflyer({ report: () => new Response(null, { status: 302, headers: { location } }) });
      const error = await failureOf(() => pullAppsflyerWindow(input(fake.fetcher)));
      expect(error?.failure.code, location).toBe("response_shape");
      expect(fake.calls.map((call) => call.url), location).not.toContain(location);
    }
    expect(appsflyerRedirectAllowed(new URL("https://reports.appsflyer.com/x"))).toBe(true);
    expect(appsflyerRedirectAllowed(new URL("https://evilappsflyer.com/x"))).toBe(false);
  });

  it("classifies refusals and keeps the token out of every error", async () => {
    const cases: Array<[Response, string, boolean]> = [
      [new Response("Supplied API token is invalid", { status: 401 }), "auth_rejected", true],
      [new Response("Your API call limit has been reached for the given report type", { status: 403 }), "rate_limited", false],
      [new Response("Forbidden", { status: 403 }), "auth_rejected", true],
      [new Response("App ID wasn't found", { status: 404 }), "app_not_found", true],
      [new Response("Your API call limit has been reached for the given report type", { status: 400 }), "rate_limited", false],
      [new Response("Bad parameter", { status: 400 }), "bad_request", false],
      [new Response(null, { status: 429 }), "rate_limited", false],
      [new Response(null, { status: 503 }), "provider_unavailable", false],
      [new Response("<html><body>Giriş</body></html>", { status: 200, headers: { "content-type": "text/html" } }), "response_shape", false],
    ];
    for (const [response, code, permanent] of cases) {
      const fake = fakeAppsflyer({ report: () => response });
      const error = await failureOf(() => pullAppsflyerWindow(input(fake.fetcher)));
      expect(error?.failure.code, code).toBe(code);
      expect(error?.failure.permanent, code).toBe(permanent);
      expect(`${error?.message} ${JSON.stringify(error?.failure)}`).not.toContain(TOKEN);
      if (code === "rate_limited") expect(error?.failure.retryAfterMs).toBe(appsflyerQuotaResetMs(NOW));
    }
    const network = await failureOf(() => pullAppsflyerWindow(input(async () => { throw new TypeError("network down"); })));
    expect(network?.failure.code).toBe("provider_unavailable");
    // The quota resets at the next 00:00 UTC.
    expect(appsflyerQuotaResetMs(new Date("2026-11-28T22:30:00.000Z"))).toBe(90 * 60_000);
  });

  it("caps the report body at 5 MB", async () => {
    const big = "x".repeat(APPSFLYER_MAX_BODY_BYTES + 1);
    const fake = fakeAppsflyer({ file: () => new Response(big, { status: 200, headers: { "content-type": "text/csv" } }) });
    expect((await failureOf(() => pullAppsflyerWindow(input(fake.fetcher))))?.failure.code).toBe("response_too_large");
  });

  it("refuses a source without a valid app id before any request", async () => {
    const fake = fakeAppsflyer();
    expect((await failureOf(() => pullAppsflyerWindow({ ...input(fake.fetcher), appId: null })))?.failure.code).toBe("bad_request");
    expect((await failureOf(() => pullAppsflyerWindow({ ...input(fake.fetcher), appId: "1000000001" })))?.failure.code).toBe("bad_request");
    expect(fake.calls).toEqual([]);
  });

  it("declares UTC days, six report calls a claim and windows of at least three days", () => {
    expect(appsflyerPullProvider).toMatchObject({ reportTimeZone: "UTC", claimRequestBudget: 6, minWindowDays: 3 });
    expect(appsflyerPullProvider.requestsForWindow({}, WINDOW)).toBe(1);
    expect(appsflyerPullProvider.maxWindowDays({})).toBe(31);
  });
});

describe("the AppsFlyer test read (\"Dene\")", () => {
  it("answers the app and yesterday's totals from one day's report", async () => {
    const fake = fakeAppsflyer({ report: () => new Response(REPORT_CSV.split("\r\n").filter((line) => !line.startsWith("2026-11-26")).join("\r\n"), { status: 200 }) });
    const read = await readAppsflyerTest({ apiKey: TOKEN, appId: APP, day: "2026-11-27", fetcher: fake.fetcher, now: () => NOW });
    expect(read).toEqual({
      app: { id: APP, name: "Örnek uygulama A", currency: "EUR", timeZone: "UTC" },
      day: "2026-11-27",
      installs: 120,
      clicks: 470,
      impressions: 20000,
      costCents: "25760.0000000",
    });
    expect(fake.calls[1]?.url).toBe(appsflyerReportUrl(APP, "2026-11-27", "2026-11-27"));
  });

  it("answers app_not_found when the token's account has no such app, before any report call", async () => {
    const fake = fakeAppsflyer();
    const error = await failureOf(() => readAppsflyerTest({ apiKey: TOKEN, appId: "id1000000009", day: "2026-11-27", fetcher: fake.fetcher, now: () => NOW }));
    expect(error?.failure.code).toBe("app_not_found");
    expect(fake.calls.map((call) => call.url)).toEqual([APPSFLYER_APPS_URL]);
  });
});
