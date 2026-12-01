/**
 * Fork (finance) DigitalOcean (doc/business-finance.md §8.11): the server cost of the DigitalOcean projects a source
 * names, one `servers` ledger row per UTC month, dated its 1st (key `src:<id>:l:<YYYY-MM-01>:servers:-:-:-`), in USD.
 *
 * Owner decision of 2026-12-01: the bill is split by DigitalOcean project. A month's value is the sum of the invoice items
 * whose `project_name` is one of the source's names, over every invoice of that `invoice_period` once it is invoiced;
 * before that, for the current month only, the same sum over the daily invoice preview's items, when DigitalOcean lets
 * them be read. The account-wide `month_to_date_usage` of the balance is never read: it holds every project's money.
 * Items without a project are booked by no source ("Dene" counts them).
 *
 * Facts (DigitalOcean API reference, read 2026-12-01; doc §8.11.1): `GET /v2/customers/my/invoices` answers `invoices`
 * and `invoice_preview` (`invoice_uuid`, `amount`, `invoice_period` `YYYY-MM`), `per_page` up to 200;
 * `GET /v2/customers/my/invoices/{uuid}` answers `invoice_items` with `project_name` and `amount` (USD strings);
 * the billing reference says the daily preview "can be accessed with the `preview` keyword in place of `$INVOICE_UUID`"
 * (the OpenAPI source does not repeat it, and nothing says the preview's own uuid works), so the preview's items are read
 * as `/v2/customers/my/invoices/preview`, at most once a UTC day per source, and a 404 or 400 there means "no estimate
 * yet" (the month's row then comes with its invoice). All three need `billing:read`; listing Droplets needs
 * `droplet:read`, which a billing-only token lacks (the "Dene" scope probe). 401 and 403 are a permanent
 * `auth_rejected`; 429 `rate_limited` (`Retry-After`, else `ratelimit-reset`); 400 `bad_request`; 5xx, network and
 * timeouts `provider_unavailable`; anything else `response_shape`.
 *
 * A month window without an invoice and without a readable preview (the previous month on the 1st, before its invoice)
 * returns no row and replaces nothing (`replaces: { ledger: false, measures: [] }`), so the estimate stays until the
 * invoice updates it in place. Hygiene (H3): the token stays in a header to DigitalOcean's API host; nothing here logs.
 */
import {
  BUSINESS_DIGITALOCEAN_REPORT_TIME_ZONE,
  addCents,
  businessMonthFirstDay,
  businessMonthOfDay,
  compareCents,
  isBusinessDay,
  localDay,
  normalizeCents,
  usdToCents,
  type BusinessCents,
  type BusinessDay,
  type BusinessMonth,
} from "@paperclipai/shared";
import {
  BUSINESS_PULL_MAX_WINDOW_DAYS,
  type BusinessPulledBatch,
  type BusinessPullFetcher,
  type BusinessPullProvider,
  type BusinessPullWindowInput,
} from "../pull-schedule.js";
import {
  ProviderShapeError,
  discardBody,
  isRecord,
  jsonFieldNames,
  providerFailure,
  providerRequest,
  providerRetryAfterMs,
  readJsonBody,
  type ProviderCallContext,
} from "./provider-http.js";

export const DIGITALOCEAN_API_ORIGIN = "https://api.digitalocean.com";
/** The card's `scope_proof` kind of a DigitalOcean source (the last invoiced month, whether the preview could be read). */
export const DIGITALOCEAN_PROOF_KIND = "digitalocean_projects";
const PER_PAGE = 200;
const LIST_MAX_PAGES = 5;
const ITEMS_MAX_PAGES = 20;
const REQUEST_TIMEOUT_MS = 60_000;
const LIST_MAX_BYTES = 2_000_000;
const ITEMS_MAX_BYTES = 5_000_000;
/** Requests one month window costs at most in a normal account (its invoice's items; the list is read once a claim). */
export const DIGITALOCEAN_REQUESTS_PER_WINDOW = 3;
/** Requests a claim may spend on windows: a 13-month history fits in one claim (250 a minute per token, fact D2). */
export const DIGITALOCEAN_CLAIM_REQUEST_BUDGET = 45;
/** Project names "Dene" may show (names only, never another project's amount). */
export const DIGITALOCEAN_SEEN_NAMES_MAX = 50;
const AMOUNT_PATTERN = /^-?\d{1,12}(?:\.\d{1,9})?$/;
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

interface DigitaloceanInvoiceRef {
  uuid: string;
  period: BusinessMonth;
}
interface DigitaloceanInvoiceList {
  invoices: DigitaloceanInvoiceRef[];
  preview: DigitaloceanInvoiceRef | null;
}
interface DigitaloceanClaimState {
  list: DigitaloceanInvoiceList | null;
}

/**
 * The UTC day the preview was last refused per source (a 404 or 400: "no estimate yet"), so it is tried at most once a
 * day; per process (a restart tries again). Exported for tests.
 */
export const digitaloceanPreviewMisses = new Map<string, BusinessDay>();

function context(input: { signal?: AbortSignal; fetcher?: BusinessPullFetcher; now?: () => Date }): ProviderCallContext {
  return { signal: input.signal ?? new AbortController().signal, fetcher: input.fetcher ?? fetch, now: input.now ?? (() => new Date()) };
}

function headers(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, Accept: "application/json" };
}

/** A refused DigitalOcean answer → its classified failure. */
async function refusal(ctx: ProviderCallContext, response: Response): Promise<never> {
  const status = response.status;
  const retryAfterMs = status === 429 ? providerRetryAfterMs(response, ctx.now()) : undefined;
  await discardBody(response);
  if (status >= 500) throw providerFailure("provider_unavailable");
  if (status === 429) throw providerFailure("rate_limited", retryAfterMs === undefined ? {} : { retryAfterMs });
  if (status === 401 || status === 403) throw providerFailure("auth_rejected");
  if (status === 400) throw providerFailure("bad_request");
  throw providerFailure("response_shape");
}

async function getJson(ctx: ProviderCallContext, token: string, path: string, maxBytes: number): Promise<{ status: number; body: unknown; response: Response }> {
  const response = await providerRequest(ctx, `${DIGITALOCEAN_API_ORIGIN}${path}`, { method: "GET", headers: headers(token) }, REQUEST_TIMEOUT_MS);
  if (response.status !== 200) return { status: response.status, body: undefined, response };
  return { status: 200, body: await readJsonBody(response, maxBytes, ctx.signal), response };
}

function hasNextPage(body: Record<string, unknown>): boolean {
  const links = body.links;
  const pages = isRecord(links) ? links.pages : undefined;
  return isRecord(pages) && typeof pages.next === "string" && pages.next.length > 0;
}

function invoiceRef(value: unknown): DigitaloceanInvoiceRef | null {
  if (!isRecord(value)) return null;
  const uuid = value.invoice_uuid;
  const period = value.invoice_period;
  if (typeof uuid !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(uuid) || typeof period !== "string" || !MONTH_PATTERN.test(period)) return null;
  return { uuid, period };
}

/**
 * Every invoice (at most 5 pages of 200, following `links.pages.next`; older invoices beyond them are not read, so their
 * months book nothing) and the preview, uuids and periods only. An invoice entry of another shape fails the read (a
 * month's money is never summed from part of its invoices); an unreadable preview is no preview.
 */
export async function readDigitaloceanInvoiceList(ctx: ProviderCallContext, token: string): Promise<DigitaloceanInvoiceList> {
  const invoices: DigitaloceanInvoiceRef[] = [];
  let preview: DigitaloceanInvoiceRef | null = null;
  for (let page = 1; page <= LIST_MAX_PAGES; page++) {
    const { status, body, response } = await getJson(ctx, token, `/v2/customers/my/invoices?per_page=${PER_PAGE}&page=${page}`, LIST_MAX_BYTES);
    if (status !== 200) return refusal(ctx, response);
    if (!isRecord(body) || !Array.isArray(body.invoices)) throw new ProviderShapeError("invoices", jsonFieldNames(body));
    for (const entry of body.invoices) {
      const ref = invoiceRef(entry);
      if (!ref) throw new ProviderShapeError("invoices", jsonFieldNames(entry));
      invoices.push(ref);
    }
    // The preview only gives this month's estimate: one that cannot be read means "no estimate yet", never a failure.
    if (page === 1) preview = invoiceRef(body.invoice_preview);
    // DigitalOcean names the next page (`links.pages.next`); a short page is not taken for the last one.
    if (!hasNextPage(body)) break;
  }
  return { invoices, preview };
}

/** What the items of one invoice (or the preview) hold for a source: its projects' sum, every name seen, the unassigned. */
export interface DigitaloceanItemsSummary {
  chosenCents: BusinessCents;
  namesSeen: Set<string>;
  unassignedItems: number;
}

/**
 * The items of an invoice (`uuid`, or `preview`): the sum of the items whose project is one of `projectNames`, the
 * project names seen and the count of items without one. `missing: true` when the preview answered 404 or 400 (no
 * estimate yet); any other refusal throws its failure.
 */
export async function readDigitaloceanItems(
  ctx: ProviderCallContext,
  token: string,
  invoice: string,
  projectNames: readonly string[],
): Promise<{ missing: true } | ({ missing: false } & DigitaloceanItemsSummary)> {
  const chosen = new Set(projectNames);
  const summary: DigitaloceanItemsSummary = { chosenCents: normalizeCents("0"), namesSeen: new Set(), unassignedItems: 0 };
  for (let page = 1; page <= ITEMS_MAX_PAGES; page++) {
    const { status, body, response } = await getJson(
      ctx,
      token,
      `/v2/customers/my/invoices/${encodeURIComponent(invoice)}?per_page=${PER_PAGE}&page=${page}`,
      ITEMS_MAX_BYTES,
    );
    if (status !== 200) {
      if (invoice === "preview" && (status === 404 || status === 400)) {
        await discardBody(response);
        return { missing: true };
      }
      return refusal(ctx, response);
    }
    if (!isRecord(body) || !Array.isArray(body.invoice_items)) throw new ProviderShapeError("items", jsonFieldNames(body));
    for (const item of body.invoice_items) {
      if (!isRecord(item) || typeof item.amount !== "string" || !AMOUNT_PATTERN.test(item.amount)) {
        throw new ProviderShapeError("items", jsonFieldNames(item));
      }
      const project = typeof item.project_name === "string" ? item.project_name.normalize("NFC").trim() : "";
      if (project.length === 0) {
        summary.unassignedItems++;
        continue;
      }
      summary.namesSeen.add(project);
      if (chosen.has(project)) summary.chosenCents = addCents(summary.chosenCents, usdToCents(item.amount));
    }
    if (!hasNextPage(body)) return { missing: false, ...summary };
  }
  // More items than 20 pages of 200: never a partial sum.
  throw providerFailure("response_too_large");
}

/** A month's chosen total as the ledger books it: a credit larger than the usage books zero (servers are an expense). */
function bookedCents(cents: BusinessCents): BusinessCents {
  return compareCents(cents, "0") < 0 ? normalizeCents("0") : normalizeCents(cents);
}

export interface DigitaloceanWindowInput extends Omit<BusinessPullWindowInput, "claimState"> {
  claimState?: object;
  now?: () => Date;
}

/**
 * One month window (UTC; `monthAlignPullWindows` makes every window start on a month's 1st): the month's invoices'
 * chosen items summed once invoiced, else this month's preview estimate (current month only, the preview read at most
 * once a UTC day), else no row and nothing replaced. The batch's `proof` names the latest invoiced month and, when the
 * preview was tried, whether it could be read (the card's `digitalocean` block).
 */
export async function pullDigitaloceanWindow(input: DigitaloceanWindowInput): Promise<BusinessPulledBatch> {
  const window = input.window;
  const names = input.projectNames ?? null;
  if (!names || names.length === 0 || !isBusinessDay(window.from) || !isBusinessDay(window.to) || window.from > window.to
    || window.from !== businessMonthFirstDay(businessMonthOfDay(window.from)) || businessMonthOfDay(window.to) !== businessMonthOfDay(window.from)) {
    throw providerFailure("bad_request");
  }
  const ctx = context(input);
  const state = (input.claimState as DigitaloceanClaimState | undefined) ?? { list: null };
  state.list ??= await readDigitaloceanInvoiceList(ctx, input.apiKey);
  const month = businessMonthOfDay(window.from);
  const invoicedMonth = state.list.invoices.reduce<BusinessMonth | null>((latest, ref) => (latest === null || ref.period > latest ? ref.period : latest), null);
  const base = {
    batchKey: input.batchKey,
    window: { from: window.from, to: window.to },
    currency: "USD",
    providerTimeZone: BUSINESS_DIGITALOCEAN_REPORT_TIME_ZONE,
    measures: [],
    campaigns: [],
    cohorts: [],
  };
  const row = (cents: BusinessCents) => [{ day: window.from, category: "servers" as const, amountCents: bookedCents(cents) }];
  const invoices = state.list.invoices.filter((ref) => ref.period === month);
  if (invoices.length > 0) {
    let total = normalizeCents("0");
    for (const ref of invoices) {
      const items = await readDigitaloceanItems(ctx, input.apiKey, ref.uuid, names);
      if (items.missing) throw providerFailure("response_shape");
      total = addCents(total, items.chosenCents);
    }
    return { ...base, ledger: row(total), proof: { kind: DIGITALOCEAN_PROOF_KIND, invoicedMonth } };
  }
  const today = localDay(ctx.now(), "UTC");
  const sourceKey = input.sourceId ?? input.batchKey;
  const preview = state.list.preview;
  if (preview && preview.period === month && digitaloceanPreviewMisses.get(sourceKey) !== today) {
    const items = await readDigitaloceanItems(ctx, input.apiKey, "preview", names);
    if (!items.missing) {
      digitaloceanPreviewMisses.delete(sourceKey);
      return { ...base, ledger: row(items.chosenCents), proof: { kind: DIGITALOCEAN_PROOF_KIND, invoicedMonth, estimateAvailable: true } };
    }
    digitaloceanPreviewMisses.set(sourceKey, today);
    return { ...base, ledger: [], replaces: { ledger: false, measures: [] }, proof: { kind: DIGITALOCEAN_PROOF_KIND, invoicedMonth, estimateAvailable: false } };
  }
  return { ...base, ledger: [], replaces: { ledger: false, measures: [] }, proof: { kind: DIGITALOCEAN_PROOF_KIND, invoicedMonth } };
}

export interface DigitaloceanTestRead {
  projects: Array<{ name: string; seen: boolean }>;
  namesSeen: string[];
  unassignedItems: number;
  invoice: { month: BusinessMonth; cents: BusinessCents } | null;
  estimate: { month: BusinessMonth; cents: BusinessCents } | null;
  previewReadable: boolean;
}

/**
 * "Dene" (doc §8.11.3): the scope probe first (`GET /v2/droplets?per_page=1`, body discarded: 200 means the token can
 * read Droplets, more than `billing:read`, so `scope_too_broad`, refused like a device's scope proof), then the invoice
 * list, the latest invoice's items and the preview's items. Every chosen name must appear in those items, else
 * `project_not_found` with the project names they carried (names only). Answers the chosen projects' last invoiced total
 * and month-to-date estimate, never another project's amount.
 */
export async function readDigitaloceanTest(input: {
  apiKey: string;
  projectNames: readonly string[];
  signal?: AbortSignal;
  fetcher?: BusinessPullFetcher;
  now?: () => Date;
}): Promise<DigitaloceanTestRead> {
  if (input.projectNames.length === 0) throw providerFailure("bad_request");
  const ctx = context(input);
  const probe = await providerRequest(ctx, `${DIGITALOCEAN_API_ORIGIN}/v2/droplets?per_page=1`, { method: "GET", headers: headers(input.apiKey) }, REQUEST_TIMEOUT_MS);
  const probeStatus = probe.status;
  if (probeStatus === 200) {
    await discardBody(probe);
    throw providerFailure("scope_too_broad");
  }
  if (probeStatus === 401 || probeStatus === 429 || probeStatus >= 500) await refusal(ctx, probe);
  // Any other answer (403 for a token without `droplet:read`) means the token cannot read the infrastructure.
  await discardBody(probe);
  const list = await readDigitaloceanInvoiceList(ctx, input.apiKey);
  const namesSeen = new Set<string>();
  let unassignedItems = 0;
  let invoice: DigitaloceanTestRead["invoice"] = null;
  const latest = list.invoices.reduce<BusinessMonth | null>((max, ref) => (max === null || ref.period > max ? ref.period : max), null);
  if (latest !== null) {
    let total = normalizeCents("0");
    for (const ref of list.invoices.filter((entry) => entry.period === latest)) {
      const items = await readDigitaloceanItems(ctx, input.apiKey, ref.uuid, input.projectNames);
      if (items.missing) throw providerFailure("response_shape");
      total = addCents(total, items.chosenCents);
      for (const name of items.namesSeen) namesSeen.add(name);
      unassignedItems += items.unassignedItems;
    }
    invoice = { month: latest, cents: bookedCents(total) };
  }
  let estimate: DigitaloceanTestRead["estimate"] = null;
  let previewReadable = false;
  if (list.preview) {
    const items = await readDigitaloceanItems(ctx, input.apiKey, "preview", input.projectNames);
    if (!items.missing) {
      previewReadable = true;
      estimate = { month: list.preview.period, cents: bookedCents(items.chosenCents) };
      for (const name of items.namesSeen) namesSeen.add(name);
      unassignedItems += items.unassignedItems;
    }
  }
  const seen = [...namesSeen].sort((a, b) => a.localeCompare(b, "en")).slice(0, DIGITALOCEAN_SEEN_NAMES_MAX);
  const projects = input.projectNames.map((name) => ({ name, seen: namesSeen.has(name) }));
  if (projects.some((project) => !project.seen)) throw new ProviderShapeError("projects", seen, "project_not_found");
  return { projects, namesSeen: seen, unassignedItems, invoice, estimate, previewReadable };
}

/** The pull-service registry entry (doc §8.11.4): UTC months, whole-month windows, about 3 requests a day. */
export const digitaloceanPullProvider: BusinessPullProvider = {
  maxWindowDays: () => BUSINESS_PULL_MAX_WINDOW_DAYS,
  requestsForWindow: () => DIGITALOCEAN_REQUESTS_PER_WINDOW,
  createClaimState: (): DigitaloceanClaimState => ({ list: null }),
  pullWindow: (input) => pullDigitaloceanWindow(input),
  reportTimeZone: BUSINESS_DIGITALOCEAN_REPORT_TIME_ZONE,
  claimRequestBudget: DIGITALOCEAN_CLAIM_REQUEST_BUDGET,
  monthAlignedWindows: true,
  readsFromHistoryStart: true,
};
