/**
 * Fork (finance) AdMob and DigitalOcean (doc/business-finance.md §8.10, §8.11; design note 2026-11-30 with the owner
 * decisions of 2026-12-01): the rules of their screens, pure so they are tested without a page. AdMob: the app id field,
 * Google's sign-in (the result the callback sends back, the sign-in page's address) and the shape of pasted credentials.
 * DigitalOcean: the project names typed one per line, the manual recurring invoice a source replaces and the card's month
 * lines. Both: the manual rows an activation found on the days the source will own (409 `manual_overlap`).
 */
import {
  BUSINESS_ADMOB_APP_ID_MAX_LENGTH,
  BUSINESS_APPSFLYER_APP_ID_MAX_LENGTH,
  BUSINESS_DIGITALOCEAN_DEFAULT_REPLACED_KEY,
  BUSINESS_DIGITALOCEAN_MAX_PROJECTS,
  BUSINESS_DIGITALOCEAN_PROJECT_NAME_MAX_LENGTH,
  BUSINESS_DIGITALOCEAN_REPORT_TIME_ZONE,
  BUSINESS_GOOGLE_CLIENT_ID_PATTERN,
  BUSINESS_GOOGLE_OAUTH_RESULTS,
  BUSINESS_LEDGER_CATEGORIES,
  businessSourceReportTimeZone,
  cleanDigitaloceanProjectName,
  isBusinessServersRecurringKey,
  type BusinessGoogleOauthResult,
  type BusinessLedgerCategory,
  type BusinessManualOverlapDetails,
  type BusinessSourceService,
  type BusinessSourceView,
} from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { financeErrorCode } from "./finance-errors";
import type { FinanceFormat } from "./finance-format";

type Translate = (key: string, options?: Record<string, unknown>) => string;

// ---------------------------------------------------------------------------
// Day boundaries
// ---------------------------------------------------------------------------

/** A report zone as the screens name it: "UTC", or the city of an IANA zone ("America/Los_Angeles" → "Los Angeles"). */
export function reportZoneLabel(timeZone: string): string {
  if (timeZone === "UTC") return "UTC";
  return (timeZone.split("/").pop() ?? timeZone).replace(/_/g, " ");
}

/** The city or "UTC" of a service's report days (`BUSINESS_SOURCE_REPORT_TIME_ZONES`), null for the finance time zone. */
export function serviceReportZone(service: BusinessSourceService): string | null {
  const zone = businessSourceReportTimeZone(service);
  return zone ? reportZoneLabel(zone) : null;
}

// ---------------------------------------------------------------------------
// "Kaynak ekle": the app id (AppsFlyer, AdMob)
// ---------------------------------------------------------------------------

export interface AppIdFieldTexts {
  label: string;
  placeholder: string;
  help: string;
  invalid: string;
  /** The text for 409 `source_app_taken` at the field; null keeps the code's own text (it names AppsFlyer). */
  taken: string | null;
  maxLength: number;
}

/** The i18n keys and the length limit of the app id field of a service that takes one. */
export function appIdFieldTexts(service: BusinessSourceService): AppIdFieldTexts {
  if (service === "admob") {
    return {
      label: "financeAdmob.add.appId",
      placeholder: "financeAdmob.add.appIdPlaceholder",
      help: "financeAdmob.add.appIdHelp",
      invalid: "financeAdmob.add.appIdInvalid",
      taken: "financeAdmob.add.appIdTaken",
      maxLength: BUSINESS_ADMOB_APP_ID_MAX_LENGTH,
    };
  }
  return {
    label: "financeAttribution.add.appId",
    placeholder: "financeAttribution.add.appIdPlaceholder",
    help: "financeAttribution.add.appIdHelp",
    invalid: "financeAttribution.add.appIdInvalid",
    taken: null,
    maxLength: BUSINESS_APPSFLYER_APP_ID_MAX_LENGTH,
  };
}

// ---------------------------------------------------------------------------
// DigitalOcean project names and the replaced recurring invoice
// ---------------------------------------------------------------------------

export type ProjectNamesProblem = "empty" | "tooMany" | "tooLong" | "invalid";
export type ProjectNamesParse = { ok: true; names: string[] } | { ok: false; problem: ProjectNamesProblem };

/**
 * The names typed one per line, as the server cleans them (`cleanDigitaloceanProjectName`: NFC, trimmed, case kept):
 * blank lines are skipped and a repeated name counts once; 1 to 10 names of at most 175 characters, none with a tab or
 * another invisible character.
 */
export function parseProjectNames(text: string): ProjectNamesParse {
  const lines = text.split(/\r\n|\r|\n/).map((line) => line.trim()).filter((line) => line !== "");
  if (lines.length === 0) return { ok: false, problem: "empty" };
  const names: string[] = [];
  for (const line of lines) {
    if (line.normalize("NFC").length > BUSINESS_DIGITALOCEAN_PROJECT_NAME_MAX_LENGTH) return { ok: false, problem: "tooLong" };
    const name = cleanDigitaloceanProjectName(line);
    if (name === null) return { ok: false, problem: "invalid" };
    if (!names.includes(name)) names.push(name);
  }
  if (names.length > BUSINESS_DIGITALOCEAN_MAX_PROJECTS) return { ok: false, problem: "tooMany" };
  return { ok: true, names };
}

/** The values a problem's text reads (the limit it names). */
export function projectNamesProblemValues(problem: ProjectNamesProblem): Record<string, number> {
  if (problem === "tooMany") return { max: BUSINESS_DIGITALOCEAN_MAX_PROJECTS };
  if (problem === "tooLong") return { max: BUSINESS_DIGITALOCEAN_PROJECT_NAME_MAX_LENGTH };
  return {};
}

/** The names as the field shows them, one per line. */
export function projectNamesText(names: readonly string[] | null | undefined): string {
  return (names ?? []).join("\n");
}

/** The same set of names (the order a source keeps them in does not matter for what it books). */
export function sameProjectNames(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((name) => b.includes(name));
}

/** One `servers:` recurring key a DigitalOcean source may replace, with its vendor when a reminder names it. */
export interface ReplacedKeyOption {
  key: string;
  vendor: string | null;
}

/**
 * The manual recurring invoices a DigitalOcean source may replace: the default `servers:digitalocean`, the `servers:`
 * keys of the manual-expenses card's reminders, and the key the source replaces now. Vendors come from the reminders.
 */
export function replacedKeyOptions(sources: readonly BusinessSourceView[], current: string | null = null): ReplacedKeyOption[] {
  const vendors = new Map<string, string>();
  const keys: string[] = [BUSINESS_DIGITALOCEAN_DEFAULT_REPLACED_KEY];
  for (const source of sources) {
    if (source.service !== "manual_expenses") continue;
    for (const reminder of source.reminders ?? []) {
      if (!isBusinessServersRecurringKey(reminder.recurringKey)) continue;
      if (!vendors.has(reminder.recurringKey) && reminder.vendor.trim()) vendors.set(reminder.recurringKey, reminder.vendor.trim());
      keys.push(reminder.recurringKey);
    }
  }
  if (current) keys.push(current);
  return [...new Set(keys)]
    .filter((key) => isBusinessServersRecurringKey(key))
    .map((key) => ({ key, vendor: vendors.get(key) ?? null }));
}

/** "Sunucular · digitalocean": the category, then the reminder's vendor, else the key's vendor part. */
export function replacedKeyLabel(key: string, options: readonly ReplacedKeyOption[], t: Translate): string {
  const vendor = options.find((option) => option.key === key)?.vendor ?? key.slice(key.indexOf(":") + 1);
  return `${t("financeEntries.categories.servers")} · ${vendor}`;
}

export interface DigitaloceanCardLine {
  key: "projects" | "replaces" | "boundary" | "current" | "previous" | "lastInvoice";
  text: string;
}

/**
 * The DigitalOcean block of a source card: the projects it books, the invoice it replaces, its UTC months, this month
 * (the estimate, or that this month's amount comes only with the invoice when there is no preview or no row yet), the
 * previous month (the invoice once read, else the estimate) and an older last invoice.
 */
export function digitaloceanCardLines(
  view: NonNullable<BusinessSourceView["digitalocean"]>,
  replaced: string | null,
  t: Translate,
  fmt: Pick<FinanceFormat, "money" | "month">,
): DigitaloceanCardLine[] {
  const lines: DigitaloceanCardLine[] = [
    { key: "projects", text: t("financeDigitalocean.card.projects", { names: view.projectNames.join(", ") }) },
    {
      key: "replaces",
      text: replaced ? t("financeDigitalocean.card.replaces", { invoice: replaced }) : t("financeDigitalocean.card.replacesNone"),
    },
    { key: "boundary", text: t("financeDigitalocean.card.dayBoundary", { zone: reportZoneLabel(BUSINESS_DIGITALOCEAN_REPORT_TIME_ZONE) }) },
  ];
  const current = view.currentMonth;
  lines.push({
    key: "current",
    text: view.estimateAvailable === false || current.usdCents === null
      ? t("financeDigitalocean.card.currentNone", { month: fmt.month(current.month) })
      : t("financeDigitalocean.card.current", { month: fmt.month(current.month), amount: fmt.money(current.usdCents, 2) }),
  });
  const previous = view.previousMonth;
  const invoiced = view.invoicedMonth !== null && view.invoicedMonth >= previous.month;
  lines.push({
    key: "previous",
    text: previous.usdCents === null
      ? t("financeDigitalocean.card.previousEmpty", { month: fmt.month(previous.month) })
      : t(invoiced ? "financeDigitalocean.card.previousInvoiced" : "financeDigitalocean.card.previousEstimate", {
          month: fmt.month(previous.month),
          amount: fmt.money(previous.usdCents, 2),
        }),
  });
  if (view.invoicedMonth !== null && view.invoicedMonth < previous.month) {
    lines.push({ key: "lastInvoice", text: t("financeDigitalocean.card.lastInvoice", { month: fmt.month(view.invoicedMonth) }) });
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Google's sign-in (AdMob)
// ---------------------------------------------------------------------------

/** The query parameter the OAuth callback sends the owner back with (`?google=<result>`). */
export const GOOGLE_RESULT_PARAM = "google";

/** A result the callback may send (`BUSINESS_GOOGLE_OAUTH_RESULTS`); anything else is null. */
export function googleOauthResultParam(value: string | null | undefined): BusinessGoogleOauthResult | null {
  return value && (BUSINESS_GOOGLE_OAUTH_RESULTS as readonly string[]).includes(value) ? (value as BusinessGoogleOauthResult) : null;
}

/** The sign-in page "Google'a bağlan" opens: Google's own https address only, never another host. */
export function isGoogleAuthorizationUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "accounts.google.com";
  } catch {
    return false;
  }
}

/** A client id of Google's form (`….apps.googleusercontent.com`), as the start route checks it. */
export function isGoogleClientId(value: string): boolean {
  return value.length <= 200 && BUSINESS_GOOGLE_CLIENT_ID_PATTERN.test(value);
}

/**
 * Whether pasted credentials have the form the server stores (`{"v":1,"clientId","clientSecret","refreshToken"}`). Read
 * once and dropped: the parsed value is never kept, shown or logged.
 */
export function admobCredentialsLookValid(text: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const record = parsed as Record<string, unknown>;
  const filled = (key: string) => typeof record[key] === "string" && (record[key] as string).trim() !== "";
  return record.v === 1 && filled("clientId") && filled("clientSecret") && filled("refreshToken")
    && isGoogleClientId((record.clientId as string).trim());
}

/** A refused paste the server names (400 `invalid_body`, `details.reason: "admob_credentials"`). */
export function admobCredentialsRefused(error: unknown): boolean {
  if (!(error instanceof ApiError) || financeErrorCode(error) !== "invalid_body") return false;
  const details = (error.body as { details?: unknown } | null | undefined)?.details;
  return Boolean(details && typeof details === "object" && (details as { reason?: unknown }).reason === "admob_credentials");
}

/** A DigitalOcean token the server refused as not one printable word (400 `invalid_body`, `reason: "digitalocean_token"`). */
export function digitaloceanTokenRefused(error: unknown): boolean {
  if (!(error instanceof ApiError) || financeErrorCode(error) !== "invalid_body") return false;
  const details = (error.body as { details?: unknown } | null | undefined)?.details;
  return Boolean(details && typeof details === "object" && (details as { reason?: unknown }).reason === "digitalocean_token");
}

// ---------------------------------------------------------------------------
// Activation over manual rows (409 `manual_overlap`)
// ---------------------------------------------------------------------------

type OverlapEntry = BusinessManualOverlapDetails["entries"][number];

function isOverlapEntry(value: unknown): value is OverlapEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.entryId === "string" && entry.entryId !== ""
    && typeof entry.day === "string"
    && typeof entry.category === "string"
    && typeof entry.usdCents === "string"
    && (entry.vendor === null || typeof entry.vendor === "string")
    && (entry.projectId === null || typeof entry.projectId === "string");
}

/** The manual rows of a refused activation (409 `manual_overlap`), when its details carry any; null otherwise. */
export function manualOverlapDetails(error: unknown): BusinessManualOverlapDetails | null {
  if (!(error instanceof ApiError) || financeErrorCode(error) !== "manual_overlap") return null;
  const details = (error.body as { details?: unknown } | null | undefined)?.details;
  if (!details || typeof details !== "object") return null;
  const record = details as Record<string, unknown>;
  if (!Array.isArray(record.entries) || record.entries.length === 0 || !record.entries.every(isOverlapEntry)) return null;
  const entries = record.entries as OverlapEntry[];
  return {
    sourceId: typeof record.sourceId === "string" ? record.sourceId : "",
    from: typeof record.from === "string" ? record.from : entries[0]!.day,
    total: typeof record.total === "number" && record.total >= entries.length ? record.total : entries.length,
    entries,
  };
}

/** A ledger category's label, or the server's word for one this build does not know. */
export function overlapCategoryLabel(category: string, t: Translate): string {
  return Object.prototype.hasOwnProperty.call(BUSINESS_LEDGER_CATEGORIES, category)
    ? t(`financeEntries.categories.${category as BusinessLedgerCategory}`)
    : category;
}
