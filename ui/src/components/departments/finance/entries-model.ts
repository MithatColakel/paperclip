/**
 * Fork (finance): the rules of Kayıtlar, the entry dialog and the exchange-rate editor (doc/business-finance.md
 * §6.3.2–§6.3.3, §11.1), kept free of React so the filters, the paging query, how a row reads, the amount and rate
 * parsing and the request bodies can be tested. Every figure comes from the server or a shared helper; nothing here
 * sums the ledger (the totals are the server's, for the whole filter).
 */
import {
  BUSINESS_LEDGER_CATEGORY_KEYS,
  BUSINESS_MANUAL_CATEGORIES,
  BUSINESS_PNL_EXPENSE_GROUPS,
  BUSINESS_PNL_INCOME_GROUPS,
  BUSINESS_REPORTING_CURRENCY,
  MONEY_SCALE,
  businessCategoryAllowsChannel,
  businessCategoryMeta,
  businessEntryCreateSchema,
  businessEntryVoidSchema,
  businessFxRatesSetSchema,
  centsToUnits,
  compareDecimal,
  isBusinessDay,
  isBusinessMonth,
  majorToCents,
  multiplyCentsByRate,
  normalizeCents,
  roundDiv,
  subtractCents,
  type BusinessArea,
  type BusinessCertainty,
  type BusinessDay,
  type BusinessEntriesQueryInput,
  type BusinessEntryCreateBody,
  type BusinessEntryVoidBody,
  type BusinessFinanceLocale,
  type BusinessFxRatesResponse,
  type BusinessFxRatesSetBody,
  type BusinessLedgerCategory,
  type BusinessLedgerDirection,
  type BusinessLedgerEntryDetail,
  type BusinessLedgerEntryView,
  type BusinessMonth,
  type BusinessPnlGroup,
  type BusinessSourceView,
} from "@paperclipai/shared";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isEntryUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** The id of a virtual AI-cost row (`agent-cost:<day>`, H8): never stored, so it has no detail and cannot be voided. */
export function isVirtualEntryId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith("agent-cost:");
}

// ---------------------------------------------------------------------------
// Filters (draft FinansKayitlar "Süzgeçler") and the GET /entries query
// ---------------------------------------------------------------------------

export const ENTRIES_KIND_FILTERS = ["all", "income", "expense", "corrections"] as const;
export type EntriesKindFilter = (typeof ENTRIES_KIND_FILTERS)[number];

/**
 * The ledger lines of the "Alan ya da kalem" filter: every P&L group that has categories. "Yapay zekâ ve ajanlar" has
 * none (its virtual rows are read from `cost_events`, H8): it is reached through the source filter ("Paperclip
 * (otomatik)").
 */
export const ENTRIES_LINE_GROUPS: readonly BusinessPnlGroup[] = [...BUSINESS_PNL_INCOME_GROUPS, ...BUSINESS_PNL_EXPENSE_GROUPS].filter(
  (group) => group !== "ai_agents",
);

export function categoriesOfGroup(group: BusinessPnlGroup): BusinessLedgerCategory[] {
  return BUSINESS_LEDGER_CATEGORY_KEYS.filter((category) => businessCategoryMeta(category).pnlGroup === group);
}

export interface EntriesFilters {
  /** Null: the current month of the finance time zone (the server's default). */
  month: BusinessMonth | null;
  kind: EntriesKindFilter;
  /** `area:<id>` (a marketing area) or `line:<P&L group>` (a ledger line); null for every line. */
  line: string | null;
  /** A project id, or `shared` for rows without a product ("Ortak"); null for every product. */
  product: string | null;
  /** A source id; null for every source. */
  source: string | null;
  estimatedOnly: boolean;
  /**
   * Only rows priced with a last-known exchange rate (`fxEstimated=1`, sent as `fxEstimatedOnly`): the "son bilinen
   * kurla çevrildi" attention item opens exactly the rows it counts (review 1b #16).
   */
  fxEstimatedOnly: boolean;
  includeVoided: boolean;
}

export const NO_ENTRIES_FILTERS: EntriesFilters = {
  month: null,
  kind: "all",
  line: null,
  product: null,
  source: null,
  estimatedOnly: false,
  fxEstimatedOnly: false,
  includeVoided: false,
};

export type EntriesLine = { kind: "area"; id: string } | { kind: "group"; group: BusinessPnlGroup };

export function parseEntriesLine(value: string | null | undefined): EntriesLine | null {
  if (!value) return null;
  if (value.startsWith("area:")) {
    const id = value.slice(5);
    return isEntryUuid(id) ? { kind: "area", id } : null;
  }
  if (value.startsWith("line:")) {
    const group = value.slice(5) as BusinessPnlGroup;
    return ENTRIES_LINE_GROUPS.includes(group) ? { kind: "group", group } : null;
  }
  return null;
}

export function entriesLineValue(line: EntriesLine): string {
  return line.kind === "area" ? `area:${line.id}` : `line:${line.group}`;
}

/** The page's filters from its address; a value that is not valid reads as "all". */
export function parseEntriesFilters(params: URLSearchParams): EntriesFilters {
  const month = params.get("month");
  const kind = params.get("kind");
  const line = params.get("line");
  const product = params.get("product");
  const source = params.get("source");
  return {
    month: isBusinessMonth(month) ? month : null,
    kind: (ENTRIES_KIND_FILTERS as readonly string[]).includes(kind ?? "") ? (kind as EntriesKindFilter) : "all",
    line: parseEntriesLine(line) ? line : null,
    product: product === "shared" || isEntryUuid(product) ? product : null,
    source: isEntryUuid(source) ? source : null,
    estimatedOnly: params.get("estimated") === "1",
    fxEstimatedOnly: params.get("fxEstimated") === "1",
    includeVoided: params.get("voided") === "1",
  };
}

/** The address with these filters; other parameters (`entry`, `new`) stay. */
export function entriesFiltersToParams(current: URLSearchParams, filters: EntriesFilters): URLSearchParams {
  const next = new URLSearchParams(current);
  const set = (key: string, value: string | null) => (value ? next.set(key, value) : next.delete(key));
  set("month", filters.month);
  set("kind", filters.kind === "all" ? null : filters.kind);
  set("line", filters.line);
  set("product", filters.product);
  set("source", filters.source);
  set("estimated", filters.estimatedOnly ? "1" : null);
  set("fxEstimated", filters.fxEstimatedOnly ? "1" : null);
  set("voided", filters.includeVoided ? "1" : null);
  return next;
}

/**
 * A link into Kayıtlar with these filters, written the way the page reads them (`parseEntriesFilters`), so another
 * screen's link always lands on the rows it names (Bütçe's "Kayıtlarda gör" of an area: `line=area:<id>`).
 */
export function entriesFilterHref(entriesPath: string, filters: Partial<EntriesFilters>): string {
  const query = entriesFiltersToParams(new URLSearchParams(), { ...NO_ENTRIES_FILTERS, ...filters }).toString();
  return query ? `${entriesPath}?${query}` : entriesPath;
}

/** Any filter other than the month ("Süzgeçleri temizle" clears these and keeps the month). */
export function entriesFiltersActive(filters: EntriesFilters): boolean {
  return (
    filters.kind !== "all" ||
    filters.line !== null ||
    filters.product !== null ||
    filters.source !== null ||
    filters.estimatedOnly ||
    filters.fxEstimatedOnly ||
    filters.includeVoided
  );
}

type SourceLike = Pick<BusinessSourceView, "id" | "mode">;

/**
 * Whether the filter leaves the virtual AI-cost rows out: they are expenses without a category, an area or a product,
 * always final, and read from Paperclip's own record. Sent as `includeAgentCost=false` so the server never has to guess.
 */
export function entriesExcludeAgentCost(filters: EntriesFilters, sources: readonly SourceLike[] = []): boolean {
  if (filters.kind === "income" || filters.kind === "corrections") return true;
  // AI cost is in USD and always final, so no estimated or last-known-rate filter ever lists it.
  if (filters.line !== null || filters.estimatedOnly || filters.fxEstimatedOnly) return true;
  if (filters.product !== null && filters.product !== "shared") return true;
  if (filters.source !== null) return sources.find((source) => source.id === filters.source)?.mode !== "internal";
  return false;
}

/**
 * `GET /entries` for the filters and a page (doc §6.3.2). The source filter sends the source's id: for an automatic
 * source its rows, for the two manual sources the rows a person typed of that direction, for Paperclip's own source its
 * virtual AI-cost rows (the reading the Kaynaklar cards already use for their month totals).
 */
export function entriesQuery(
  filters: EntriesFilters,
  options: { cursor?: string | null; sources?: readonly SourceLike[] } = {},
): BusinessEntriesQueryInput {
  const query: BusinessEntriesQueryInput = {};
  if (filters.month) query.month = filters.month;
  if (filters.kind === "income" || filters.kind === "expense") query.direction = filters.kind;
  if (filters.kind === "corrections") query.corrections = "true";
  const line = parseEntriesLine(filters.line);
  if (line?.kind === "area") query.areaId = line.id;
  if (line?.kind === "group") query.category = categoriesOfGroup(line.group).join(",");
  if (filters.product) query.projectId = filters.product;
  if (filters.source) query.sourceId = filters.source;
  if (filters.estimatedOnly) query.estimatedOnly = "true";
  if (filters.fxEstimatedOnly) query.fxEstimatedOnly = "true";
  if (filters.includeVoided) query.includeVoided = "true";
  if (entriesExcludeAgentCost(filters, options.sources)) query.includeAgentCost = "false";
  if (options.cursor) query.cursor = options.cursor;
  return query;
}

// ---------------------------------------------------------------------------
// How a row reads
// ---------------------------------------------------------------------------

const CORRECTION_KINDS: readonly string[] = ["replacement", "close_adjustment", "prior_period_adjustment"];

export type EntryTypeKey = "income" | "expense" | "correction";

/** "Düzeltme" for replacement and adjustment rows (the `corrections` filter), else the direction. */
export function entryTypeKey(entry: Pick<BusinessLedgerEntryView, "direction" | "entryKind">): EntryTypeKey {
  if (entry.entryKind && CORRECTION_KINDS.includes(entry.entryKind)) return "correction";
  return entry.direction;
}

function negate(cents: string): string {
  return subtractCents("0", cents);
}

/** The size of an amount without its sign ("Fark 1,30 $"). */
export function absCents(cents: string): string {
  return centsToUnits(cents) < 0n ? negate(cents) : normalizeCents(cents);
}

/** The row's USD as it moves the books: income as stored (deductions are negative), expenses with a minus sign. */
export function entrySignedUsdCents(entry: Pick<BusinessLedgerEntryView, "direction" | "usdCents">): string {
  return entry.direction === "income" ? normalizeCents(entry.usdCents) : negate(entry.usdCents);
}

/** The same in the row's own currency. */
export function entrySignedAmountCents(entry: Pick<BusinessLedgerEntryView, "direction" | "amountCents">): string {
  return entry.direction === "income" ? normalizeCents(entry.amountCents) : negate(entry.amountCents);
}

export type EntryAmountTone = "in" | "out" | "deduction";

/** Money in (green), money out (plain), or an income deduction such as a refund (red). */
export function entryAmountTone(entry: Pick<BusinessLedgerEntryView, "direction" | "usdCents">): EntryAmountTone {
  const sign = centsToUnits(entrySignedUsdCents(entry));
  if (entry.direction === "income") return sign < 0n ? "deduction" : "in";
  return sign > 0n ? "in" : "out";
}

export function entryIsManual(entry: Pick<BusinessLedgerEntryView, "writerKind" | "entryKind">): boolean {
  return entry.writerKind === "user" || entry.entryKind === "manual" || entry.entryKind === "replacement";
}

/** "Düzeltme kaydı ekle": stored rows that are not voided yet. */
export function entryCanCorrect(entry: Pick<BusinessLedgerEntryView, "id" | "virtual" | "voidedAt">): boolean {
  return entry.virtual !== true && !isVirtualEntryId(entry.id) && entry.voidedAt === null;
}

export type EntryNoteKey = "revised" | "fxEstimated" | "awaitingInvoice" | "monthEnd" | "replacement";

/** The small notes under a row's status pill. */
export function entryNoteKeys(entry: BusinessLedgerEntryView): EntryNoteKey[] {
  const notes: EntryNoteKey[] = [];
  if (entry.voidedAt !== null) return notes;
  if (entry.entryKind === "replacement") notes.push("replacement");
  if (entry.revision > 1) notes.push("revised");
  if (entry.fxEstimated) notes.push("fxEstimated");
  if (entry.certainty === "estimated" && entryIsManual(entry)) {
    notes.push(entry.direction === "income" ? "monthEnd" : "awaitingInvoice");
  }
  return notes;
}

export interface EntryHistoryPoint {
  /** When this value arrived; null for the oldest kept value when older ones were dropped (at most 20 are kept). */
  at: string | null;
  usdCents: string;
  amountCents: string;
  first: boolean;
}

/**
 * The values a row has had, oldest first (doc §6.6.6): `history` keeps each previous value with the time it was
 * replaced, so value k + 1 arrived when value k was replaced, and the first one with the row (`firstReceivedAt`).
 */
export function entryHistoryPoints(
  detail: Pick<BusinessLedgerEntryDetail, "history" | "firstReceivedAt" | "usdCents" | "amountCents" | "revision">,
): { points: EntryHistoryPoint[]; olderLost: number } {
  const history = Array.isArray(detail.history) ? detail.history : [];
  const olderLost = Math.max(0, detail.revision - 1 - history.length);
  const valueAt = (index: number) =>
    index < history.length
      ? { usdCents: history[index]!.usdCents, amountCents: history[index]!.amountCents }
      : { usdCents: detail.usdCents, amountCents: detail.amountCents };
  const points: EntryHistoryPoint[] = [{ at: olderLost > 0 ? null : detail.firstReceivedAt, ...valueAt(0), first: true }];
  history.forEach((revision, index) => points.push({ at: revision.at, ...valueAt(index + 1), first: false }));
  return { points, olderLost };
}

/** "İlk gelen değer → Düzeltilmiş değer" with the difference, for a row a source corrected later. */
export function entryValueChange(
  detail: Pick<BusinessLedgerEntryDetail, "history" | "firstReceivedAt" | "usdCents" | "amountCents" | "revision">,
): { firstUsdCents: string; currentUsdCents: string; diffUsdCents: string } | null {
  const { points } = entryHistoryPoints(detail);
  if (points.length < 2) return null;
  const first = points[0]!.usdCents;
  return { firstUsdCents: first, currentUsdCents: normalizeCents(detail.usdCents), diffUsdCents: subtractCents(detail.usdCents, first) };
}

// ---------------------------------------------------------------------------
// Amounts and rates typed in the UI language
// ---------------------------------------------------------------------------

export type AmountProblem = "empty" | "format" | "decimals" | "zero" | "tooLarge";

function splitDecimal(raw: string, locale: BusinessFinanceLocale): string | null {
  const lastComma = raw.lastIndexOf(",");
  const lastDot = raw.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    const decimal = lastComma > lastDot ? "," : ".";
    const group = decimal === "," ? "." : ",";
    const parts = raw.split(decimal);
    if (parts.length !== 2 || parts[1]!.includes(group)) return null;
    const groups = parts[0]!.split(group);
    if (groups.some((part, index) => (index === 0 ? part.length < 1 || part.length > 3 : part.length !== 3))) return null;
    return `${groups.join("")}.${parts[1]}`;
  }
  if (lastComma < 0 && lastDot < 0) return raw;
  const separator = lastComma >= 0 ? "," : ".";
  const parts = raw.split(separator);
  if (parts.length > 2) {
    // Only grouping can repeat ("1.234.567").
    return parts.every((part, index) => (index === 0 ? part.length >= 1 && part.length <= 3 : part.length === 3)) ? parts.join("") : null;
  }
  const [whole, fraction] = parts as [string, string];
  // Turkish writes the decimal with a comma and groups with a dot; English the other way round. A lone separator
  // followed by exactly three digits is grouping in the language's own style ("1.234" tr, "1,234" en), else a decimal.
  const grouping = fraction.length === 3 && separator === (locale === "tr" ? "." : ",");
  return grouping ? `${whole}${fraction}` : `${whole}.${fraction}`;
}

/**
 * A positive amount typed in the UI language ("1.234,50" tr, "1,234.50" en, "412" either) as the API's major-unit
 * text ("1234.50"): at most twelve whole digits and two decimals (`businessEntryCreateSchema.amount`).
 */
export function parseMajorAmount(text: string, locale: BusinessFinanceLocale): { value: string } | { problem: AmountProblem } {
  const raw = text.replace(/[\s  ]/g, "");
  if (raw === "") return { problem: "empty" };
  if (!/^[0-9.,]+$/.test(raw)) return { problem: "format" };
  const normalized = splitDecimal(raw, locale);
  if (normalized === null || !/^\d+(?:\.\d*)?$/.test(normalized)) return { problem: "format" };
  const [whole = "", fraction = ""] = normalized.split(".");
  if (fraction.length > 2) return { problem: "decimals" };
  const digits = whole.replace(/^0+(?=\d)/, "");
  if (digits.length > 12) return { problem: "tooLarge" };
  const value = fraction ? `${digits}.${fraction}` : digits;
  if (compareDecimal(value, "0") <= 0) return { problem: "zero" };
  return { value };
}

/** A stored amount's size in major units with two decimals ("41200.0000000" cents → "412.00"); the sign is dropped. */
export function centsToMajorText(cents: string): string {
  const units = centsToUnits(cents);
  const hundredths = roundDiv(units < 0n ? -units : units, MONEY_SCALE);
  return `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, "0")}`;
}

/** Major-unit text ("412.00") as the input shows it in the UI language ("412,00" tr). */
export function majorTextForInput(major: string, locale: BusinessFinanceLocale): string {
  return locale === "tr" ? major.replace(".", ",") : major;
}

export type RateProblem = "empty" | "format" | "zero";

const RATE_INPUT = /^\d{1,12}(?:\.\d{1,12})?$/;

/** A rate typed with a comma or a dot ("0,029", "34.48"): more than 0, at most twelve whole digits and twelve decimals. */
export function parseRateText(text: string): { value: string } | { problem: RateProblem } {
  const raw = text.replace(/[\s  ]/g, "");
  if (raw === "") return { problem: "empty" };
  if (raw.includes(",") && raw.includes(".")) return { problem: "format" };
  const value = raw.replace(",", ".");
  if (!RATE_INPUT.test(value)) return { problem: "format" };
  if (compareDecimal(value, "0") <= 0) return { problem: "zero" };
  return { value };
}

/** A stored rate as the owner would type it again: trailing zeros dropped ("1.084200000000" → "1.0842"), the UI's separator. */
export function rateTextForInput(rate: string, locale: BusinessFinanceLocale): string {
  const plain = rate.includes(".") ? rate.replace(/0+$/, "").replace(/\.$/, "") : rate;
  return locale === "tr" ? plain.replace(".", ",") : plain;
}

/**
 * 1 ÷ rate with `places` decimals, divided from the rate's own digits and rounded once (half away from zero, as the
 * shared money helpers round); null when it is 0 or not a number. The shared `ratio` reads both sides as cents with
 * seven decimals, which rounded a twelve-decimal rate first: a rate typed as "1 $ = 34,48 TRY" (stored 0.029002320186)
 * came back as 34,480024 instead of 34,48 (review 1b #23).
 */
export function invertRate(rate: string, places = 12): string | null {
  const match = /^(\d{1,24})(?:\.(\d{1,24}))?$/.exec(rate.trim());
  if (!match || !Number.isInteger(places) || places < 0 || places > 12) return null;
  const fraction = match[2] ?? "";
  const digits = BigInt(`${match[1]}${fraction}`);
  if (digits === 0n) return null;
  const quotient = roundDiv(10n ** BigInt(fraction.length + places), digits);
  if (quotient <= 0n) return null;
  if (places === 0) return quotient.toString();
  const scale = 10n ** BigInt(places);
  return `${quotient / scale}.${String(quotient % scale).padStart(places, "0")}`;
}

export type FxRateDirection = "usd_per_unit" | "units_per_usd";

/** The API's USD per unit from a typed rate in either direction ("1 EUR = 1,08 $" or "1 $ = 34,48 TRY"). */
export function usdPerUnitFromInput(text: string, direction: FxRateDirection): { value: string } | { problem: RateProblem } {
  const parsed = parseRateText(text);
  if ("problem" in parsed) return parsed;
  if (direction === "usd_per_unit") return parsed;
  const inverted = invertRate(parsed.value, 12);
  return inverted ? { value: inverted } : { problem: "format" };
}

type FxRateRow = BusinessFxRatesResponse["rates"][number];

/** The rate a row of that currency and day would use (§3.5): the day's own, else the latest earlier one (estimated). */
export function rateOnOrBefore(
  rates: readonly FxRateRow[] | null | undefined,
  currency: string,
  day: BusinessDay,
): { usdPerUnit: string; day: BusinessDay; estimated: boolean } | null {
  let best: FxRateRow | null = null;
  for (const rate of rates ?? []) {
    if (rate.currency !== currency || rate.day > day) continue;
    if (!best || rate.day > best.day) best = rate;
  }
  return best ? { usdPerUnit: best.usdPerUnit, day: best.day, estimated: best.day !== day } : null;
}

/** What the amount comes to in USD at that rate (shared `majorToCents` × `multiplyCentsByRate`), for the preview. */
export function previewUsdCents(major: string, usdPerUnit: string): string | null {
  try {
    return multiplyCentsByRate(majorToCents(major), usdPerUnit);
  } catch {
    return null;
  }
}

export function isCurrencyCode(value: string): boolean {
  return /^[A-Z]{3}$/.test(value);
}

// ---------------------------------------------------------------------------
// The entry dialog (draft FinansGiderGir): form, problems and the request bodies
// ---------------------------------------------------------------------------

export interface EntryAttachment {
  assetId: string;
  filename: string;
  contentType: string;
}

export interface EntryFormState {
  direction: BusinessLedgerDirection;
  day: string;
  amountText: string;
  currency: string;
  category: BusinessLedgerCategory | null;
  areaId: string | null;
  /** Null: shared by every product ("Ortak"). */
  projectId: string | null;
  roadmapItemId: string | null;
  vendor: string;
  note: string;
  certainty: BusinessCertainty;
  recurring: boolean;
  attachment: EntryAttachment | null;
}

/** The currencies offered as buttons; any other ISO code can be typed ("Başka"). */
export const ENTRY_CURRENCY_CHOICES = [BUSINESS_REPORTING_CURRENCY, "EUR", "TRY"] as const;

export const ENTRY_ATTACHMENT_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;

export function isEntryAttachmentType(type: string): boolean {
  return (ENTRY_ATTACHMENT_TYPES as readonly string[]).includes(type.toLowerCase());
}

export function emptyEntryForm(direction: BusinessLedgerDirection, today: BusinessDay): EntryFormState {
  return {
    direction,
    day: today,
    amountText: "",
    currency: BUSINESS_REPORTING_CURRENCY,
    category: null,
    areaId: null,
    projectId: null,
    roadmapItemId: null,
    vendor: "",
    note: "",
    certainty: "estimated",
    recurring: false,
    attachment: null,
  };
}

/** The correction of a row starts from its values; the replacement keeps the row's category even when it is not manual. */
export function entryFormFromEntry(entry: BusinessLedgerEntryView, locale: BusinessFinanceLocale): EntryFormState {
  return {
    direction: entry.direction,
    day: entry.day,
    amountText: majorTextForInput(centsToMajorText(entry.amountCents), locale),
    currency: entry.currency,
    category: entry.category,
    areaId: entry.area?.id ?? null,
    projectId: entry.project?.id ?? null,
    roadmapItemId: entry.roadmapItem?.id ?? null,
    vendor: entry.vendor ?? "",
    note: entry.note ?? "",
    certainty: entry.certainty,
    recurring: entry.recurring,
    attachment: entry.attachment ? { ...entry.attachment } : null,
  };
}

/** The "Kalem" choices: the manual categories of the direction, and a corrected row's own category first. */
export function entryCategoryOptions(
  direction: BusinessLedgerDirection,
  original: BusinessLedgerCategory | null = null,
): BusinessLedgerCategory[] {
  const manual = BUSINESS_MANUAL_CATEGORIES.filter((category) => businessCategoryMeta(category).direction === direction);
  if (original && businessCategoryMeta(original).direction === direction && !manual.includes(original)) return [original, ...manual];
  return [...manual];
}

export function categoryNeedsArea(category: BusinessLedgerCategory | null): boolean {
  return category !== null && businessCategoryMeta(category).marketing === true;
}

/** Areas a marketing row of the category may be booked on: not archived, with a channel the category allows. */
export function areasForCategory(category: BusinessLedgerCategory | null, areas: readonly BusinessArea[]): BusinessArea[] {
  if (!categoryNeedsArea(category) || category === null) return [];
  return areas.filter((area) => area.status !== "archived" && businessCategoryAllowsChannel(category, area.channel));
}

export type EntryFormField = "amount" | "currency" | "day" | "category" | "area" | "vendor" | "reason";
export type EntryFormProblem = AmountProblem | "invalid" | "required" | "usd";

/** What keeps the form from being sent, by field (shown after the first try to save). */
export function entryFormProblems(
  form: EntryFormState,
  locale: BusinessFinanceLocale,
): Partial<Record<EntryFormField, EntryFormProblem>> {
  const problems: Partial<Record<EntryFormField, EntryFormProblem>> = {};
  const amount = parseMajorAmount(form.amountText, locale);
  if ("problem" in amount) problems.amount = amount.problem;
  if (!isCurrencyCode(form.currency)) problems.currency = "invalid";
  if (!isBusinessDay(form.day)) problems.day = "invalid";
  if (form.category === null) problems.category = "required";
  else if (categoryNeedsArea(form.category) && !form.areaId) problems.area = "required";
  if (form.direction === "expense" && form.recurring && form.vendor.trim() === "") problems.vendor = "required";
  return problems;
}

/** The `POST /entries` body of the form, checked with the shared schema; null while a field is wrong. */
export function entryBodyFromForm(form: EntryFormState, locale: BusinessFinanceLocale): BusinessEntryCreateBody | null {
  if (Object.keys(entryFormProblems(form, locale)).length > 0 || form.category === null) return null;
  const amount = parseMajorAmount(form.amountText, locale);
  if ("problem" in amount) return null;
  const parsed = businessEntryCreateSchema.safeParse({
    day: form.day,
    direction: form.direction,
    category: form.category,
    amount: amount.value,
    currency: form.currency,
    areaId: categoryNeedsArea(form.category) ? form.areaId : null,
    projectId: form.projectId,
    roadmapItemId: form.roadmapItemId,
    vendor: form.vendor.trim() || null,
    note: form.note.trim() || null,
    certainty: form.certainty,
    ...(form.direction === "expense" ? { recurring: form.recurring } : {}),
    attachmentAssetId: form.attachment?.assetId ?? null,
  });
  return parsed.success ? parsed.data : null;
}

/** The `POST /entries/:id/void` body: the reason and, unless the row is only voided, its replacement. */
export function voidBodyFrom(reason: string, replacement: BusinessEntryCreateBody | null): BusinessEntryVoidBody | null {
  const parsed = businessEntryVoidSchema.safeParse(replacement ? { reason, replacement } : { reason });
  return parsed.success ? parsed.data : null;
}

/** A refusal that belongs to one field of the form (said there instead of at its foot). */
export function entryErrorField(code: string | null): EntryFormField | null {
  if (code === "area_required" || code === "area_channel_mismatch" || code === "area_not_allowed") return "area";
  if (code === "vendor_required") return "vendor";
  if (code === "fx_rate_missing") return "currency";
  if (code === "category_not_manual") return "category";
  return null;
}

// ---------------------------------------------------------------------------
// The exchange-rate editor (FinansAyarlar "Kurlar")
// ---------------------------------------------------------------------------

export interface FxDraftRow {
  key: string;
  day: string;
  currency: string;
  rateText: string;
  /**
   * A row "Değiştir" filled from a stored rate: the rate as stored and the text written for it in `direction`. While
   * the text is unchanged the stored rate is sent as it is, so a round trip through the other reading ("1 $ = ?
   * birim", rounded to six decimals for the field) never saves a different rate or recomputes rows (review 1b #23).
   */
  stored?: { usdPerUnit: string; direction: FxRateDirection; text: string };
}

/** The text "Değiştir" writes for a stored rate in a reading: USD per unit as stored, or its inverse to six decimals. */
export function fxRateTextFor(usdPerUnit: string, direction: FxRateDirection, locale: BusinessFinanceLocale): string {
  const value = direction === "usd_per_unit" ? usdPerUnit : invertRate(usdPerUnit, 6);
  return value ? rateTextForInput(value, locale) : "";
}

/** The row "Değiştir" adds for a stored rate (the editor gives it its key). */
export function fxEditRow(
  rate: { day: BusinessDay; currency: string; usdPerUnit: string },
  direction: FxRateDirection,
  locale: BusinessFinanceLocale,
): Omit<FxDraftRow, "key"> {
  const text = fxRateTextFor(rate.usdPerUnit, direction, locale);
  return { day: rate.day, currency: rate.currency, rateText: text, ...(text ? { stored: { usdPerUnit: rate.usdPerUnit, direction, text } } : {}) };
}

/**
 * The rows after the reading changes: a row still showing the text "Değiştir" wrote is written again in the new reading
 * from its stored rate, so it keeps meaning that rate; a row the owner typed keeps its text (the hint under it shows
 * the other reading).
 */
export function fxRowsForDirection(rows: readonly FxDraftRow[], direction: FxRateDirection, locale: BusinessFinanceLocale): FxDraftRow[] {
  return rows.map((row) => {
    if (!row.stored || row.rateText !== row.stored.text || row.stored.direction === direction) return row;
    const text = fxRateTextFor(row.stored.usdPerUnit, direction, locale);
    return { ...row, rateText: text, stored: { ...row.stored, direction, text } };
  });
}

/** The USD per unit a row sends: its stored rate while the text "Değiştir" wrote is unchanged, else the typed rate. */
export function fxRowRate(row: FxDraftRow, direction: FxRateDirection): { value: string } | { problem: RateProblem } {
  if (row.stored && row.stored.direction === direction && row.rateText === row.stored.text) return { value: row.stored.usdPerUnit };
  return usdPerUnitFromInput(row.rateText, direction);
}

export type FxRowProblem = "dayInvalid" | "currencyInvalid" | "usd" | RateProblem | "duplicate";

/** The problems of each row (by field), and duplicates of one currency and day. */
export function fxRowsProblems(
  rows: readonly FxDraftRow[],
  direction: FxRateDirection,
): Array<Partial<Record<"day" | "currency" | "rate", FxRowProblem>>> {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const problems: Partial<Record<"day" | "currency" | "rate", FxRowProblem>> = {};
    const currency = row.currency.trim().toUpperCase();
    if (!isBusinessDay(row.day)) problems.day = "dayInvalid";
    if (currency === BUSINESS_REPORTING_CURRENCY) problems.currency = "usd";
    else if (!isCurrencyCode(currency)) problems.currency = "currencyInvalid";
    const rate = fxRowRate(row, direction);
    if ("problem" in rate) problems.rate = rate.problem;
    if (!problems.day && !problems.currency) {
      const key = `${currency}:${row.day}`;
      const count = (seen.get(key) ?? 0) + 1;
      seen.set(key, count);
      if (count > 1) problems.day = "duplicate";
    }
    return problems;
  });
}

/** The `PUT /fx-rates` body of the rows, checked with the shared schema (1–400 rates); null while a row is wrong. */
export function fxRowsBody(rows: readonly FxDraftRow[], direction: FxRateDirection): BusinessFxRatesSetBody | null {
  if (rows.length === 0) return null;
  if (fxRowsProblems(rows, direction).some((problems) => Object.keys(problems).length > 0)) return null;
  const rates = rows.map((row) => {
    const rate = fxRowRate(row, direction);
    return { day: row.day, currency: row.currency.trim().toUpperCase(), usdPerUnit: "value" in rate ? rate.value : "" };
  });
  const parsed = businessFxRatesSetSchema.safeParse({ rates });
  return parsed.success ? parsed.data : null;
}
