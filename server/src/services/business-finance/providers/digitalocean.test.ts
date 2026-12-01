import { beforeEach, describe, expect, it } from "vitest";
import { BusinessPullError } from "../pull-schedule.js";
import {
  DIGITALOCEAN_CLAIM_REQUEST_BUDGET,
  DIGITALOCEAN_PROOF_KIND,
  digitaloceanPreviewMisses,
  digitaloceanPullProvider,
  pullDigitaloceanWindow,
  readDigitaloceanTest,
} from "./digitalocean.js";
import { ProviderShapeError } from "./provider-http.js";

/**
 * Fork (finance) DigitalOcean (doc/business-finance.md §8.11; owner decision 2026-12-01: split by DigitalOcean project):
 * the provider on a fake DigitalOcean API through an injected fetcher (no network). Project names, invoices and amounts
 * are made up; the token is a synthetic string that must never appear in an error or a result.
 */

const TOKEN = "dop_v1_synthetic_token_not_real";
const API = "https://api.digitalocean.com";
const OURS = ["ornek-sunucular"];
const NOW = new Date("2026-12-10T08:00:00.000Z");

interface Item {
  project_name?: string | null;
  amount: string;
}
interface FakeAccount {
  invoices: Array<{ invoice_uuid: string; invoice_period: string; amount: string }>;
  preview: { invoice_uuid: string; invoice_period: string; amount: string } | null;
  items: Record<string, Item[]>;
  previewStatus?: number;
  dropletsStatus?: number;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function fakeDigitalocean(account: FakeAccount, override?: (url: string) => Response | null) {
  const calls: Array<{ url: string; authorization: string | null }> = [];
  const fetcher = async (url: string, init: RequestInit) => {
    calls.push({ url, authorization: ((init.headers ?? {}) as Record<string, string>).Authorization ?? null });
    const custom = override?.(url);
    if (custom) return custom;
    const parsed = new URL(url);
    const page = Number(parsed.searchParams.get("page") ?? "1");
    const perPage = Number(parsed.searchParams.get("per_page") ?? "20");
    if (parsed.pathname === "/v2/droplets") return json({ droplets: [] }, account.dropletsStatus ?? 403);
    if (parsed.pathname === "/v2/customers/my/invoices") {
      return json({ invoices: account.invoices, invoice_preview: account.preview, links: {}, meta: { total: account.invoices.length } });
    }
    const match = /^\/v2\/customers\/my\/invoices\/([^/]+)$/.exec(parsed.pathname);
    if (match) {
      const id = decodeURIComponent(match[1]!);
      if (id === "preview" && account.previewStatus && account.previewStatus !== 200) return json({ id: "not_found", message: "x" }, account.previewStatus);
      const all = account.items[id];
      if (!all) return json({ id: "not_found", message: "no invoice" }, 404);
      const slice = all.slice((page - 1) * perPage, page * perPage);
      const next = page * perPage < all.length ? { pages: { next: `${API}${parsed.pathname}?page=${page + 1}` } } : {};
      return json({ invoice_items: slice, links: next, meta: { total: all.length } });
    }
    throw new Error(`unexpected request to ${url}`);
  };
  return { calls, fetcher };
}

const ACCOUNT: FakeAccount = {
  invoices: [
    { invoice_uuid: "inv-oct", invoice_period: "2026-10", amount: "70.00" },
    { invoice_uuid: "inv-nov", invoice_period: "2026-11", amount: "95.00" },
    // A top-up of the same period has its own invoice (DigitalOcean billing, 18 Nov 2026): summed with it.
    { invoice_uuid: "inv-nov-topup", invoice_period: "2026-11", amount: "20.00" },
  ],
  preview: { invoice_uuid: "inv-preview", invoice_period: "2026-12", amount: "41.00" },
  items: {
    "inv-oct": [{ project_name: "ornek-sunucular", amount: "30.00" }, { project_name: "baska-sirket", amount: "40.00" }],
    "inv-nov": [
      { project_name: "ornek-sunucular", amount: "45.50" },
      { project_name: "baska-sirket", amount: "44.50" },
      { project_name: "", amount: "5.00" },
    ],
    "inv-nov-topup": [{ project_name: "ornek-sunucular", amount: "2.25" }, { project_name: null, amount: "17.75" }],
    preview: [{ project_name: "ornek-sunucular", amount: "12.34" }, { project_name: "baska-sirket", amount: "28.66" }],
  },
};

const input = (fetcher: (url: string, init: RequestInit) => Promise<Response>, window: { from: string; to: string }, extra: Record<string, unknown> = {}) => ({
  apiKey: TOKEN,
  sourceId: "source-1",
  projectNames: OURS,
  timeZone: "Europe/Istanbul",
  fieldMapping: {},
  window,
  batchKey: `pull:source-1:${window.from}:${window.to}:${NOW.toISOString()}`,
  signal: new AbortController().signal,
  fetcher,
  claimState: digitaloceanPullProvider.createClaimState(),
  now: () => NOW,
  ...extra,
});

async function failureOf(promise: Promise<unknown>): Promise<BusinessPullError> {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(BusinessPullError);
  return error as BusinessPullError;
}

beforeEach(() => {
  digitaloceanPreviewMisses.clear();
});

describe("the DigitalOcean pull window (fake DigitalOcean, split by project)", () => {
  it("books an invoiced month as the chosen projects' items of every invoice of the period, dated the 1st, in USD", async () => {
    const { calls, fetcher } = fakeDigitalocean(ACCOUNT);
    const batch = await pullDigitaloceanWindow(input(fetcher, { from: "2026-11-01", to: "2026-11-30" }));
    // 45.50 + 2.25 of the chosen project; another company's project and the items without one are never booked.
    expect(batch.ledger).toEqual([{ day: "2026-11-01", category: "servers", amountCents: "4775.0000000" }]);
    expect(batch).toMatchObject({ currency: "USD", providerTimeZone: "UTC", measures: [], campaigns: [], cohorts: [] });
    expect(batch.replaces).toBeUndefined();
    expect(batch.proof).toEqual({ kind: DIGITALOCEAN_PROOF_KIND, invoicedMonth: "2026-11" });
    expect(calls.map((call) => new URL(call.url).pathname)).toEqual([
      "/v2/customers/my/invoices",
      "/v2/customers/my/invoices/inv-nov",
      "/v2/customers/my/invoices/inv-nov-topup",
    ]);
    // Never the account-wide month-to-date balance: it holds every project's money.
    expect(calls.some((call) => call.url.includes("/balance"))).toBe(false);
    expect(calls.every((call) => call.authorization === `Bearer ${TOKEN}`)).toBe(true);
  });

  it("estimates the current month from the daily preview's items, and treats a refused preview as no estimate yet, once a day", async () => {
    const { calls, fetcher } = fakeDigitalocean(ACCOUNT);
    const estimate = await pullDigitaloceanWindow(input(fetcher, { from: "2026-12-01", to: "2026-12-09" }));
    expect(estimate.ledger).toEqual([{ day: "2026-12-01", category: "servers", amountCents: "1234.0000000" }]);
    expect(estimate.proof).toEqual({ kind: DIGITALOCEAN_PROOF_KIND, invoicedMonth: "2026-11", estimateAvailable: true });
    expect(calls.map((call) => new URL(call.url).pathname)).toContain("/v2/customers/my/invoices/preview");

    for (const status of [404, 400]) {
      digitaloceanPreviewMisses.clear();
      const refused = fakeDigitalocean({ ...ACCOUNT, previewStatus: status });
      const first = await pullDigitaloceanWindow(input(refused.fetcher, { from: "2026-12-01", to: "2026-12-09" }));
      // Nothing written and nothing zeroed: the month's row comes with the invoice.
      expect(first.ledger).toEqual([]);
      expect(first.replaces).toEqual({ ledger: false, measures: [] });
      expect(first.proof).toMatchObject({ estimateAvailable: false });
      // The same UTC day, another claim does not ask again.
      refused.calls.length = 0;
      const again = await pullDigitaloceanWindow(input(refused.fetcher, { from: "2026-12-01", to: "2026-12-09" }));
      expect(again.ledger).toEqual([]);
      expect(again.replaces).toEqual({ ledger: false, measures: [] });
      expect(refused.calls.map((call) => new URL(call.url).pathname)).toEqual(["/v2/customers/my/invoices"]);
      // The next day it tries once more.
      refused.calls.length = 0;
      await pullDigitaloceanWindow(input(refused.fetcher, { from: "2026-12-01", to: "2026-12-10" }, { now: () => new Date("2026-12-11T08:00:00.000Z") }));
      expect(refused.calls.map((call) => new URL(call.url).pathname)).toContain("/v2/customers/my/invoices/preview");
    }
  });

  it("returns no row and replaces nothing for a month with neither an invoice nor its preview (the 1st, before the invoice)", async () => {
    // On 1 December the preview already reads December and November's invoice is not issued yet.
    const { fetcher } = fakeDigitalocean({ ...ACCOUNT, invoices: ACCOUNT.invoices.filter((invoice) => invoice.invoice_period !== "2026-11") });
    const batch = await pullDigitaloceanWindow(input(fetcher, { from: "2026-11-01", to: "2026-11-30" }));
    expect(batch.ledger).toEqual([]);
    expect(batch.replaces).toEqual({ ledger: false, measures: [] });
  });

  it("reads every page of an invoice's items, books a credit larger than the usage as zero, and refuses odd windows", async () => {
    const many = Array.from({ length: 450 }, (_, index) => ({ project_name: index % 2 === 0 ? "ornek-sunucular" : "baska-sirket", amount: "0.10" }));
    const { calls, fetcher } = fakeDigitalocean({ ...ACCOUNT, items: { ...ACCOUNT.items, "inv-oct": many } });
    const october = await pullDigitaloceanWindow(input(fetcher, { from: "2026-10-01", to: "2026-10-31" }));
    expect(october.ledger).toEqual([{ day: "2026-10-01", category: "servers", amountCents: "2250.0000000" }]);
    expect(calls.filter((call) => call.url.includes("/inv-oct")).map((call) => new URL(call.url).searchParams.get("page"))).toEqual(["1", "2", "3"]);
    const credit = fakeDigitalocean({ ...ACCOUNT, items: { ...ACCOUNT.items, "inv-oct": [{ project_name: "ornek-sunucular", amount: "-3.00" }] } });
    expect((await pullDigitaloceanWindow(input(credit.fetcher, { from: "2026-10-01", to: "2026-10-31" }))).ledger)
      .toEqual([{ day: "2026-10-01", category: "servers", amountCents: "0.0000000" }]);
    for (const window of [{ from: "2026-10-02", to: "2026-10-31" }, { from: "2026-10-01", to: "2026-11-01" }]) {
      expect((await failureOf(pullDigitaloceanWindow(input(fetcher, window)))).failure.code).toBe("bad_request");
    }
    expect((await failureOf(pullDigitaloceanWindow(input(fetcher, { from: "2026-10-01", to: "2026-10-31" }, { projectNames: [] })))).failure.code).toBe("bad_request");
    expect(digitaloceanPullProvider).toMatchObject({ reportTimeZone: "UTC", monthAlignedWindows: true, claimRequestBudget: DIGITALOCEAN_CLAIM_REQUEST_BUDGET });
  });

  it("follows the next page even after a short page, and reads an unreadable preview as no estimate", async () => {
    // DigitalOcean may answer fewer items than asked and still name a next page: the sum waits for every page.
    const pages: Record<string, Item[]> = { "1": [{ project_name: "ornek-sunucular", amount: "1.00" }], "2": [{ project_name: "ornek-sunucular", amount: "2.00" }] };
    const short = fakeDigitalocean(ACCOUNT, (url) => {
      const parsed = new URL(url);
      if (parsed.pathname !== "/v2/customers/my/invoices/inv-oct") return null;
      const page = parsed.searchParams.get("page") ?? "1";
      return json({ invoice_items: pages[page], links: page === "1" ? { pages: { next: `${API}${parsed.pathname}?page=2` } } : {} });
    });
    expect((await pullDigitaloceanWindow(input(short.fetcher, { from: "2026-10-01", to: "2026-10-31" }))).ledger)
      .toEqual([{ day: "2026-10-01", category: "servers", amountCents: "300.0000000" }]);
    const odd = fakeDigitalocean({ ...ACCOUNT, preview: { invoice_period: "2026-12" } as never });
    const batch = await pullDigitaloceanWindow(input(odd.fetcher, { from: "2026-12-01", to: "2026-12-09" }));
    expect([batch.ledger, batch.replaces]).toEqual([[], { ledger: false, measures: [] }]);
  });

  it("maps DigitalOcean's refusals and odd answers, never with the token", async () => {
    const cases: Array<[number, Record<string, string>, string, boolean]> = [
      [401, {}, "auth_rejected", true],
      [403, {}, "auth_rejected", true],
      [429, { "retry-after": "30" }, "rate_limited", false],
      [400, {}, "bad_request", false],
      [503, {}, "provider_unavailable", false],
    ];
    for (const [status, headers, code, permanent] of cases) {
      const { fetcher } = fakeDigitalocean(ACCOUNT, (url) => (url.includes("/invoices?") ? json({ id: "x", message: `token ${TOKEN}` }, status, headers) : null));
      const error = await failureOf(pullDigitaloceanWindow(input(fetcher, { from: "2026-11-01", to: "2026-11-30" })));
      expect([error.failure.code, error.failure.permanent], String(status)).toEqual([code, permanent]);
      expect(`${error.message}${JSON.stringify(error.failure)}`).not.toContain(TOKEN);
      if (status === 429) expect(error.failure.retryAfterMs).toBe(30_000);
    }
    // `ratelimit-reset` (Unix seconds) stands in for a missing Retry-After.
    const reset = String(Math.floor(NOW.getTime() / 1000) + 90);
    const limited = fakeDigitalocean(ACCOUNT, (url) => (url.includes("/invoices?") ? json({ id: "too_many_requests" }, 429, { "ratelimit-reset": reset }) : null));
    expect((await failureOf(pullDigitaloceanWindow(input(limited.fetcher, { from: "2026-11-01", to: "2026-11-30" })))).failure.retryAfterMs).toBe(90_000);
    const odd = fakeDigitalocean(ACCOUNT, (url) => (url.includes("/invoices?") ? json({ bills: [{ secret: "x" }] }) : null));
    const error = await pullDigitaloceanWindow(input(odd.fetcher, { from: "2026-11-01", to: "2026-11-30" })).then(() => null, (caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderShapeError);
    expect((error as ProviderShapeError).seen).toEqual({ part: "invoices", names: ["bills"] });
  });
});

describe("DigitalOcean's Dene (fake DigitalOcean)", () => {
  it("refuses a token that can read Droplets before reading any bill", async () => {
    const { calls, fetcher } = fakeDigitalocean({ ...ACCOUNT, dropletsStatus: 200 });
    const error = await failureOf(readDigitaloceanTest({ apiKey: TOKEN, projectNames: OURS, fetcher, now: () => NOW }));
    expect([error.failure.code, error.failure.permanent]).toEqual(["scope_too_broad", true]);
    expect(calls.map((call) => new URL(call.url).pathname)).toEqual(["/v2/droplets"]);
    expect(new URL(calls[0]!.url).searchParams.get("per_page")).toBe("1");
  });

  it("answers the chosen projects' figures and the project names seen, never another project's amount", async () => {
    const { calls, fetcher } = fakeDigitalocean(ACCOUNT);
    const read = await readDigitaloceanTest({ apiKey: TOKEN, projectNames: OURS, fetcher, now: () => NOW });
    expect(read).toEqual({
      projects: [{ name: "ornek-sunucular", seen: true }],
      namesSeen: ["baska-sirket", "ornek-sunucular"],
      unassignedItems: 2,
      invoice: { month: "2026-11", cents: "4775.0000000" },
      estimate: { month: "2026-12", cents: "1234.0000000" },
      previewReadable: true,
    });
    // The other project's 44.50, 40.00 and 28.66 never leave.
    expect(JSON.stringify(read)).not.toMatch(/4450|4000\.|2866/);
    expect(calls.map((call) => new URL(call.url).pathname)).toEqual([
      "/v2/droplets",
      "/v2/customers/my/invoices",
      "/v2/customers/my/invoices/inv-nov",
      "/v2/customers/my/invoices/inv-nov-topup",
      "/v2/customers/my/invoices/preview",
    ]);
    // Without a readable preview the estimate is null and says so.
    const noPreview = fakeDigitalocean({ ...ACCOUNT, previewStatus: 404 });
    expect(await readDigitaloceanTest({ apiKey: TOKEN, projectNames: OURS, fetcher: noPreview.fetcher, now: () => NOW }))
      .toMatchObject({ estimate: null, previewReadable: false, invoice: { month: "2026-11", cents: "4775.0000000" } });
  });

  it("answers project_not_found with the project names seen when a chosen name is not in the items", async () => {
    const { fetcher } = fakeDigitalocean(ACCOUNT);
    const error = await readDigitaloceanTest({ apiKey: TOKEN, projectNames: ["Ornek-Sunucular"], fetcher, now: () => NOW }).then(() => null, (caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderShapeError);
    const shape = error as ProviderShapeError;
    expect([shape.failure.code, shape.failure.permanent]).toEqual(["project_not_found", true]);
    expect(shape.seen).toEqual({ part: "projects", names: ["baska-sirket", "ornek-sunucular"] });
    expect(JSON.stringify(shape.seen)).not.toMatch(/\d/);
  });
});
