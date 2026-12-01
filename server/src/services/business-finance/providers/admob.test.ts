import { describe, expect, it } from "vitest";
import { BUSINESS_ADMOB_OAUTH_SCOPE } from "@paperclipai/shared";
import { BusinessPullError } from "../pull-schedule.js";
import {
  ADMOB_CLAIM_REPORT_CALLS,
  admobMicrosToCents,
  admobPullProvider,
  admobReportBody,
  parseAdmobReport,
  pullAdmobWindow,
  readAdmobTest,
} from "./admob.js";
import {
  GOOGLE_TOKEN_URL,
  admobCredentialsValue,
  exchangeGoogleCode,
  googleAuthorizationUrl,
  parseAdmobCredentials,
} from "./google-oauth.js";
import { ProviderShapeError } from "./provider-http.js";

/**
 * Fork (finance) AdMob (doc/business-finance.md §8.10): the provider and Finance's own Google OAuth helpers on a fake
 * Google, through an injected fetcher (no network). The app, the account and every figure are made up; the secrets are
 * synthetic strings that must never appear in an error, a result or a request to AdMob's host.
 */

const APP_ID = "ca-app-pub-1234567890123456~1111111111";
const PUBLISHER = "pub-1234567890123456";
const CLIENT_ID = "123456789012-synthetic.apps.googleusercontent.com";
const CLIENT_SECRET = "synthetic-client-secret-not-real";
const REFRESH_TOKEN = "synthetic-refresh-token-not-real";
const ACCESS_TOKEN = "synthetic-access-token-not-real";
const CREDENTIALS = admobCredentialsValue({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, refreshToken: REFRESH_TOKEN });
const NOW = new Date("2026-11-28T10:00:00.000Z");

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function report(rows: Array<[string, string]>, extra: { currency?: string; label?: string } = {}): unknown[] {
  return [
    { header: { dateRange: {}, localizationSettings: { currencyCode: extra.currency ?? "USD", languageCode: "en-US" }, reportingTimeZone: "America/Los_Angeles" } },
    ...rows.map(([date, micros]) => ({
      row: {
        dimensionValues: { DATE: { value: date }, APP: { value: APP_ID, displayLabel: extra.label ?? "Örnek reklam uygulaması" } },
        metricValues: { ESTIMATED_EARNINGS: { microsValue: micros } },
      },
    })),
    { footer: { matchingRowCount: String(rows.length) } },
  ];
}

function fakeGoogle(answers: { token?: () => Response; account?: () => Response; report?: (body: unknown) => Response } = {}) {
  const calls: Call[] = [];
  const fetcher = async (url: string, init: RequestInit) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ url, method: String(init.method), headers, body: typeof init.body === "string" ? init.body : null });
    if (url === GOOGLE_TOKEN_URL) {
      return answers.token?.() ?? json({ access_token: ACCESS_TOKEN, expires_in: 3599, scope: BUSINESS_ADMOB_OAUTH_SCOPE, token_type: "Bearer" });
    }
    if (url === `https://admob.googleapis.com/v1/accounts/${PUBLISHER}`) {
      return answers.account?.() ?? json({ name: `accounts/${PUBLISHER}`, publisherId: PUBLISHER, reportingTimeZone: "America/Los_Angeles", currencyCode: "USD" });
    }
    if (url === `https://admob.googleapis.com/v1/accounts/${PUBLISHER}/networkReport:generate`) {
      return answers.report?.(JSON.parse(String(init.body))) ?? json(report([["20261101", "1234567"]]));
    }
    throw new Error(`unexpected request to ${url}`);
  };
  return { calls, fetcher };
}

const windowInput = (fetcher: (url: string, init: RequestInit) => Promise<Response>, window = { from: "2026-11-01", to: "2026-11-03" }, claimState: object = admobPullProvider.createClaimState()) => ({
  apiKey: CREDENTIALS,
  appId: APP_ID,
  timeZone: "Europe/Istanbul",
  fieldMapping: {},
  window,
  batchKey: `pull:source:${window.from}:${window.to}:${NOW.toISOString()}`,
  signal: new AbortController().signal,
  fetcher,
  claimState,
  now: () => NOW,
});

async function failureOf(promise: Promise<unknown>): Promise<BusinessPullError> {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(BusinessPullError);
  return error as BusinessPullError;
}

function expectNoSecret(text: string) {
  for (const secret of [CLIENT_SECRET, REFRESH_TOKEN, ACCESS_TOKEN]) expect(text).not.toContain(secret);
}

describe("the AdMob credentials and Finance's own Google sign-in (pure)", () => {
  it("reads only Finance's credentials JSON v1", () => {
    expect(parseAdmobCredentials(CREDENTIALS)).toEqual({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, refreshToken: REFRESH_TOKEN });
    for (const value of [
      "not json",
      JSON.stringify({ v: 2, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, refreshToken: REFRESH_TOKEN }),
      JSON.stringify({ v: 1, clientId: "not-a-client", clientSecret: CLIENT_SECRET, refreshToken: REFRESH_TOKEN }),
      JSON.stringify({ v: 1, clientId: CLIENT_ID, clientSecret: "has space", refreshToken: REFRESH_TOKEN }),
      JSON.stringify({ v: 1, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET }),
      JSON.stringify({ v: 1, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, refreshToken: REFRESH_TOKEN, accessToken: ACCESS_TOKEN }),
    ]) {
      expect(parseAdmobCredentials(value), value.slice(0, 40)).toBeNull();
    }
  });

  it("asks Google for the AdMob report scope only, offline, with consent and PKCE S256", () => {
    const url = new URL(googleAuthorizationUrl({ clientId: CLIENT_ID, redirectUri: "https://paperclip.test/api/business-finance/oauth/google/callback", state: "st", codeChallenge: "ch" }));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: CLIENT_ID,
      redirect_uri: "https://paperclip.test/api/business-finance/oauth/google/callback",
      response_type: "code",
      scope: BUSINESS_ADMOB_OAUTH_SCOPE,
      access_type: "offline",
      prompt: "consent",
      state: "st",
      code_challenge: "ch",
      code_challenge_method: "S256",
    });
  });

  it("exchanges the code with the verifier and keeps only the refresh token and the granted scopes", async () => {
    const { calls, fetcher } = fakeGoogle({
      token: () => json({ access_token: ACCESS_TOKEN, refresh_token: REFRESH_TOKEN, scope: `openid ${BUSINESS_ADMOB_OAUTH_SCOPE}`, expires_in: 3599 }),
    });
    const result = await exchangeGoogleCode({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, code: "c0de", codeVerifier: "v3rifier", redirectUri: "https://paperclip.test/cb", fetcher });
    expect(result).toEqual({ ok: true, refreshToken: REFRESH_TOKEN, scopes: ["openid", BUSINESS_ADMOB_OAUTH_SCOPE] });
    expect(JSON.stringify(result)).not.toContain(ACCESS_TOKEN);
    expect(Object.fromEntries(new URLSearchParams(calls[0]!.body!))).toEqual({
      grant_type: "authorization_code", code: "c0de", client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: "https://paperclip.test/cb", code_verifier: "v3rifier",
    });
    const noRefresh = fakeGoogle({ token: () => json({ access_token: ACCESS_TOKEN, scope: BUSINESS_ADMOB_OAUTH_SCOPE }) });
    expect(await exchangeGoogleCode({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, code: "c", codeVerifier: "v", redirectUri: "https://p.test/cb", fetcher: noRefresh.fetcher }))
      .toEqual({ ok: true, refreshToken: null, scopes: [BUSINESS_ADMOB_OAUTH_SCOPE] });
    const refused = fakeGoogle({ token: () => json({ error: "invalid_grant" }, 400) });
    expect(await exchangeGoogleCode({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, code: "c", codeVerifier: "v", redirectUri: "https://p.test/cb", fetcher: refused.fetcher }))
      .toEqual({ ok: false, reason: "exchange_failed" });
  });
});

describe("the AdMob report (pure)", () => {
  it("asks for DATE × APP of the app, earnings only, in Los Angeles days and the account currency", () => {
    expect(admobReportBody(APP_ID, { from: "2026-10-30", to: "2026-11-02" })).toEqual({
      reportSpec: {
        dateRange: { startDate: { year: 2026, month: 10, day: 30 }, endDate: { year: 2026, month: 11, day: 2 } },
        dimensions: ["DATE", "APP"],
        metrics: ["ESTIMATED_EARNINGS"],
        dimensionFilters: [{ dimension: "APP", matchesAny: { values: [APP_ID] } }],
        sortConditions: [{ dimension: "DATE", order: "ASCENDING" }],
        timeZone: "America/Los_Angeles",
      },
    });
  });

  it("turns micros into exact cents (micros ÷ 10,000)", () => {
    expect(admobMicrosToCents(1_234_567n)).toBe("123.4567000");
    expect(admobMicrosToCents(0n)).toBe("0.0000000");
    expect(admobMicrosToCents(98_765_432_100n)).toBe("9876543.2100000");
    expect(admobMicrosToCents(1n)).toBe("0.0001000");
  });

  it("reads the header's currency, the app's name and each day, and names only fields on an odd answer", () => {
    const window = { from: "2026-11-01", to: "2026-11-03" };
    const parsed = parseAdmobReport(report([["20261101", "10"], ["20261103", "20"]], { currency: "EUR" }), { appId: APP_ID, window });
    expect(parsed.currency).toBe("EUR");
    expect(parsed.appName).toBe("Örnek reklam uygulaması");
    expect([...parsed.days.entries()]).toEqual([["2026-11-01", 10n], ["2026-11-03", 20n]]);
    const odd = (body: unknown) => {
      try {
        parseAdmobReport(body, { appId: APP_ID, window });
      } catch (error) {
        expect(error).toBeInstanceOf(ProviderShapeError);
        return (error as ProviderShapeError).seen;
      }
      throw new Error("no shape error");
    };
    expect(odd({ rows: [] })).toEqual({ part: "report", names: ["rows"] });
    expect(odd([{ row: { dimensionValues: { DATE: { value: "20261101" } }, metricValues: { ESTIMATED_EARNINGS: { microsValue: "5" } } } }]).part).toBe("report");
    // A day outside the window, another app, a negative or fractional amount, or no header are refused, naming fields only.
    const secretLabel = report([["20261105", "999"]], { label: "Gizli başka uygulama" });
    expect(JSON.stringify(odd(secretLabel))).not.toMatch(/Gizli|999/);
    expect(odd(report([["20261101", "-5"]])).names).toEqual(["DATE", "APP", "ESTIMATED_EARNINGS"]);
    expect(odd(report([["20261101", "1.5"]])).part).toBe("report");
    expect(odd([{ footer: {} }]).part).toBe("report");
  });
});

describe("the AdMob pull window (fake Google)", () => {
  it("refreshes the token once a claim, reads each window and writes one in_app_ads row per Los Angeles day", async () => {
    const { calls, fetcher } = fakeGoogle({
      report: (body) => {
        const range = (body as { reportSpec: { dateRange: { startDate: { day: number } } } }).reportSpec.dateRange.startDate.day;
        return json(range === 1 ? report([["20261101", "1234567"], ["20261102", "0"], ["20261103", "98765432100"]]) : report([["20261104", "500000"]]));
      },
    });
    const claimState = admobPullProvider.createClaimState();
    const first = await pullAdmobWindow(windowInput(fetcher, { from: "2026-11-01", to: "2026-11-03" }, claimState));
    expect(first).toMatchObject({ currency: "USD", providerTimeZone: "America/Los_Angeles", window: { from: "2026-11-01", to: "2026-11-03" }, measures: [], campaigns: [], cohorts: [] });
    expect(first.ledger).toEqual([
      { day: "2026-11-01", category: "in_app_ads", amountCents: "123.4567000" },
      { day: "2026-11-02", category: "in_app_ads", amountCents: "0.0000000" },
      { day: "2026-11-03", category: "in_app_ads", amountCents: "9876543.2100000" },
    ]);
    const second = await pullAdmobWindow(windowInput(fetcher, { from: "2026-11-04", to: "2026-11-04" }, claimState));
    expect(second.ledger).toEqual([{ day: "2026-11-04", category: "in_app_ads", amountCents: "50.0000000" }]);
    // One token refresh for the claim, then two reports with the access token; the refresh token goes to Google's token
    // endpoint only, and AdMob's host never sees the client secret or the refresh token.
    expect(calls.map((call) => call.url)).toEqual([
      GOOGLE_TOKEN_URL,
      `https://admob.googleapis.com/v1/accounts/${PUBLISHER}/networkReport:generate`,
      `https://admob.googleapis.com/v1/accounts/${PUBLISHER}/networkReport:generate`,
    ]);
    expect(Object.fromEntries(new URLSearchParams(calls[0]!.body!))).toEqual({
      grant_type: "refresh_token", refresh_token: REFRESH_TOKEN, client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
    });
    for (const call of calls.slice(1)) {
      expect(call.method).toBe("POST");
      expect(call.headers.Authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
      expect(`${call.body}${JSON.stringify(call.headers)}`).not.toContain(REFRESH_TOKEN);
      expect(`${call.body}${JSON.stringify(call.headers)}`).not.toContain(CLIENT_SECRET);
    }
    expect(admobPullProvider).toMatchObject({ reportTimeZone: "America/Los_Angeles", claimRequestBudget: ADMOB_CLAIM_REPORT_CALLS });
    expect(admobPullProvider.requestsForWindow({}, { from: "2026-11-01", to: "2026-11-30" })).toBe(1);
    expect(admobPullProvider.maxWindowDays({})).toBe(31);
  });

  it("maps Google's refusals: invalid_grant, 401 and 403 auth_rejected; 429 rate_limited; 400 bad_request; 5xx provider_unavailable", async () => {
    const cases: Array<[string, Partial<Parameters<typeof fakeGoogle>[0]>, string, boolean]> = [
      ["revoked grant", { token: () => json({ error: "invalid_grant", error_description: `Token ${REFRESH_TOKEN} revoked` }, 400) }, "auth_rejected", true],
      ["bad client", { token: () => json({ error: "invalid_client" }, 401) }, "auth_rejected", true],
      ["token endpoint down", { token: () => new Response("x", { status: 503 }) }, "provider_unavailable", false],
      ["no scope any more", { token: () => json({ access_token: ACCESS_TOKEN, scope: "openid", expires_in: 3599 }) }, "auth_rejected", true],
      ["report 401", { report: () => json({ error: { code: 401 } }, 401) }, "auth_rejected", true],
      ["report 403 (API off)", { report: () => json({ error: { code: 403, status: "PERMISSION_DENIED" } }, 403) }, "auth_rejected", true],
      ["report 429", { report: () => json({ error: { code: 429 } }, 429, { "retry-after": "120" }) }, "rate_limited", false],
      ["report 400", { report: () => json({ error: { code: 400 } }, 400) }, "bad_request", false],
      ["report 500", { report: () => new Response("oops", { status: 500 }) }, "provider_unavailable", false],
      ["report 404", { report: () => json({ error: { code: 404 } }, 404) }, "app_not_found", true],
    ];
    for (const [label, answers, code, permanent] of cases) {
      const { fetcher } = fakeGoogle(answers);
      const error = await failureOf(pullAdmobWindow(windowInput(fetcher)));
      expect([error.failure.code, error.failure.permanent], label).toEqual([code, permanent]);
      expectNoSecret(`${error.message}${JSON.stringify(error.failure)}`);
      if (code === "rate_limited") expect(error.failure.retryAfterMs, label).toBe(120_000);
    }
    // A token answer of another shape names only its field names, never the values.
    const oddToken = fakeGoogle({ token: () => json({ token: ACCESS_TOKEN, scope: BUSINESS_ADMOB_OAUTH_SCOPE }) });
    const shaped = await pullAdmobWindow(windowInput(oddToken.fetcher)).then(() => null, (caught: unknown) => caught);
    expect(shaped).toBeInstanceOf(ProviderShapeError);
    expect((shaped as ProviderShapeError).seen).toEqual({ part: "token", names: ["token", "scope"] });
    expect(JSON.stringify((shaped as ProviderShapeError).seen)).not.toContain(ACCESS_TOKEN);
    // A vault value that is not Finance's JSON reads as a refused key: the owner connects again.
    const { calls, fetcher } = fakeGoogle();
    const error = await failureOf(pullAdmobWindow({ ...windowInput(fetcher), apiKey: "a pasted token" }));
    expect(error.failure.code).toBe("auth_rejected");
    expect(calls).toEqual([]);
  });
});

describe("AdMob's Dene (fake Google)", () => {
  it("reads the account and the last 90 Los Angeles days and answers yesterday's earnings", async () => {
    const asked: unknown[] = [];
    const { calls, fetcher } = fakeGoogle({
      report: (body) => {
        asked.push(body);
        return json(report([["20261126", "4000000"], ["20261127", "2500000"]]));
      },
    });
    const read = await readAdmobTest({ apiKey: CREDENTIALS, appId: APP_ID, day: "2026-11-27", fetcher, now: () => NOW });
    expect(read).toEqual({ day: "2026-11-27", appName: "Örnek reklam uygulaması", currency: "USD", earningsCents: "250.0000000", daysWithData: 2 });
    expect(calls.map((call) => call.url)).toEqual([
      GOOGLE_TOKEN_URL,
      `https://admob.googleapis.com/v1/accounts/${PUBLISHER}`,
      `https://admob.googleapis.com/v1/accounts/${PUBLISHER}/networkReport:generate`,
    ]);
    expect((asked[0] as { reportSpec: { dateRange: unknown } }).reportSpec.dateRange).toEqual({
      startDate: { year: 2026, month: 8, day: 30 }, endDate: { year: 2026, month: 11, day: 27 },
    });
  });

  it("answers app_not_found for an app without report rows or an unknown publisher, and field names for an odd account", async () => {
    const empty = fakeGoogle({ report: () => json(report([])) });
    expect((await failureOf(readAdmobTest({ apiKey: CREDENTIALS, appId: APP_ID, day: "2026-11-27", fetcher: empty.fetcher }))).failure.code).toBe("app_not_found");
    const unknown = fakeGoogle({ account: () => json({ error: { code: 404 } }, 404) });
    expect((await failureOf(readAdmobTest({ apiKey: CREDENTIALS, appId: APP_ID, day: "2026-11-27", fetcher: unknown.fetcher }))).failure.code).toBe("app_not_found");
    expect(unknown.calls.some((call) => call.url.endsWith("networkReport:generate"))).toBe(false);
    const odd = fakeGoogle({ account: () => json({ publisherId: "pub-999", currencyCode: "USD" }) });
    const error = await readAdmobTest({ apiKey: CREDENTIALS, appId: APP_ID, day: "2026-11-27", fetcher: odd.fetcher }).then(() => null, (caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderShapeError);
    expect((error as ProviderShapeError).seen).toEqual({ part: "account", names: ["publisherId", "currencyCode"] });
  });
});
