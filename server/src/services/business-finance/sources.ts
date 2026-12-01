/**
 * Fork (finance): data sources (doc/business-finance.md §6.2.4, §7.1–§7.2).
 *
 * - `computeSourceDisplayStatus`: the six statuses, computed at read time (no timer).
 * - `loadBusinessSource`: one source of the company (404 for a missing, another company's or an archived row).
 * - The `BusinessSourceView` cards are built in `source-views.ts` (split out to keep both files under 1,000 lines).
 * - `createBusinessSource`, `updateBusinessSource`: the owner's `POST /sources` and `PATCH /sources/:id`, each with
 *   its activity row (ids and field names only: no amounts, names or secrets, doc H11).
 * - `cleanBusinessSourceName`: every stored source name, the default and the owner's, is cleaned and capped (the name
 *   reaches the device agent's fixed task texts, phase 1a review finding #1).
 * - `ensureDefaultSources`: the three sources `POST /enable` creates.
 *
 * Writes that move a server-pull deadline notify the pull queue before the write, in the same transaction (§8.6).
 */
import { and, eq, inArray, isNull, like, or } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { businessDataSources, projects } from "@paperclipai/db";
import {
  BUSINESS_DEVICE_CHECK_CODES,
  BUSINESS_DIGITALOCEAN_DEFAULT_REPLACED_KEY,
  BUSINESS_EXPIRY_WARNING_DAYS,
  BUSINESS_FINANCE_DEFAULT_TIME_ZONE,
  BUSINESS_SOURCE_CONNECTION_STATES,
  BUSINESS_SOURCE_SERVICES,
  businessSlug,
  businessSourceNeedsAppId,
  businessSourceNeedsProjectNames,
  cleanDigitaloceanProjectNames,
  isBusinessServersRecurringKey,
  isBusinessSourceAppId,
  isBusinessSourceServiceCreatable,
  type BusinessSourceConnectionState,
  type BusinessSourceCreateBody,
  type BusinessSourceDisplayStatus,
  type BusinessSourceService,
  type BusinessSourceUpdateBody,
} from "@paperclipai/shared";
import { isUniqueViolation } from "../../db-errors.js";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { financeError, type BusinessFinanceSettingsRow } from "./access.js";
import { notifyBusinessPullSchedule } from "./pull-notifications.js";
import { nextDailyPullAt } from "./pull-schedule.js";
import { loadBusinessManualOverlap } from "./source-coverage.js";

export type BusinessDataSourceRow = typeof businessDataSources.$inferSelect;
export type FinanceTx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** The database or an open transaction: every helper here takes either. */
export type FinanceDbExecutor = Db | FinanceTx;

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** The sources `POST /enable` creates when missing (§6.2.3), all stored `connected`. */
export const BUSINESS_FINANCE_DEFAULT_SOURCES = [
  { key: "manual-expenses", service: "manual_expenses" },
  { key: "manual-income", service: "manual_income" },
  { key: "paperclip-costs", service: "paperclip_costs" },
] as const satisfies ReadonlyArray<{ key: string; service: BusinessSourceService }>;

/** The finance time zone of a company (settings row or the default). */
export function financeTimeZone(settings: Pick<BusinessFinanceSettingsRow, "timeZone"> | null | undefined): string {
  return settings?.timeZone ?? BUSINESS_FINANCE_DEFAULT_TIME_ZONE;
}

/** The IANA name `Intl` resolves a zone to ("europe/istanbul" → "Europe/Istanbul"); null for an unknown zone. */
export function canonicalTimeZone(timeZone: string): string | null {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

function connectionState(value: string): BusinessSourceConnectionState {
  return (BUSINESS_SOURCE_CONNECTION_STATES as readonly string[]).includes(value)
    ? (value as BusinessSourceConnectionState)
    : "error";
}

// ---------------------------------------------------------------------------
// Source names (phase 1a review finding #1)
// ---------------------------------------------------------------------------

/** The longest source name: the owner's (`businessSourceCreateSchema`, `businessSourceUpdateSchema`) and the default. */
export const BUSINESS_SOURCE_NAME_MAX_LENGTH = 80;
/** Quotes are dropped without a trace, so a Turkish suffix stays one word ("Ali'nin" → "Alinin"). */
const SOURCE_NAME_QUOTES = /["'´ʼ‘’‚‛“”„‟«»‹›]/gu;
/** Shell characters, line breaks and the control, bidi and other invisible format characters become a space. */
const SOURCE_NAME_SEPARATORS = /[`$;|&<>~\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/**
 * A source name as it is stored. The name reaches the fixed task texts of the device agent, which has a shell on the
 * owner's Mac (§7.4.2), and a product name can be renamed by any agent that reads the product: so backticks, `$`, `;`,
 * `|`, `&`, `<`, `>`, `~`, `\`, quotes, line breaks and control or format characters never stay, runs of spaces become
 * one, and the name is cut to 80 characters (an ellipsis marks a cut). Can return "" when nothing else was given.
 */
export function cleanBusinessSourceName(raw: string): string {
  const cleaned = raw
    .normalize("NFC")
    .replace(SOURCE_NAME_QUOTES, "")
    .replace(SOURCE_NAME_SEPARATORS, " ")
    .replace(/\s+/gu, " ")
    .trim();
  const characters = Array.from(cleaned);
  if (characters.length <= BUSINESS_SOURCE_NAME_MAX_LENGTH) return cleaned;
  return `${characters.slice(0, BUSINESS_SOURCE_NAME_MAX_LENGTH - 1).join("").trimEnd()}…`;
}

/** The name `POST /sources` gives when the owner typed none: "<service> · <product>", cleaned and capped. */
export function defaultBusinessSourceName(serviceLabel: string, projectName: string): string {
  const product = cleanBusinessSourceName(projectName);
  return product ? cleanBusinessSourceName(`${serviceLabel} · ${product}`) : cleanBusinessSourceName(serviceLabel);
}

/**
 * An owner-typed name, cleaned like the default one; 422 `source_name_invalid` (`details.field: "name"`) when only
 * characters that are removed were typed (phase 1a review decision 8: a coded refusal the screen can name).
 */
function ownerSourceName(raw: string): string {
  const name = cleanBusinessSourceName(raw);
  if (!name) {
    throw financeError("source_name_invalid", "Kaynak adı yalnız kaldırılan karakterlerden oluşamaz", { field: "name" });
  }
  return name;
}

// ---------------------------------------------------------------------------
// §7.2 Statuses
// ---------------------------------------------------------------------------

export type SourceStatusInput = Pick<
  BusinessDataSourceRow,
  "mode" | "connectionStatus" | "expiresAt" | "lastSuccessAt" | "connectedAt" | "lateAfterHours" | "statusCode"
>;

/** A device check code (§9.5) on a device source that is being set up: stored only when a failed re-check stopped it. */
function isDeviceStopCode(code: string | null): boolean {
  return code !== null && (BUSINESS_DEVICE_CHECK_CODES as readonly string[]).includes(code);
}

/**
 * The status a source card shows (§7.2), computed at read time: manual and internal sources are always
 * "Bağlı"; a device source a failed re-check stopped is "Hata" with the check's code (decision D2: its active key went
 * back to pending with `scope_too_broad` or `account_count`, the stored state is `setting_up` with that code, or the
 * latest code of a later failed check); any other stored state than `connected` is shown as is; a connected source is
 * "Hata" with `credential_expired` once its credential expired, "Gecikti" after `late_after_hours` without accepted
 * data, "Süresi doluyor" within 14 days of expiry, else "Bağlı" (a connected device source keeps a `read_failed`
 * warning as its code).
 */
export function computeSourceDisplayStatus(
  source: SourceStatusInput,
  now: Date,
): { displayStatus: BusinessSourceDisplayStatus; statusCode: string | null } {
  const statusCode = source.statusCode ?? null;
  if (source.mode === "manual" || source.mode === "internal") return { displayStatus: "connected", statusCode };
  const stored = connectionState(source.connectionStatus);
  // A device source's first setup never stores a check code on the source (its setup holds it), so a code here means
  // the device was sending and a re-check stopped it: not "Kuruluyor".
  if (stored === "setting_up" && source.mode === "device_push" && isDeviceStopCode(statusCode)) {
    return { displayStatus: "error", statusCode };
  }
  if (stored !== "connected") return { displayStatus: stored, statusCode };
  const nowMs = now.getTime();
  if (source.expiresAt && source.expiresAt.getTime() <= nowMs) return { displayStatus: "error", statusCode: "credential_expired" };
  // A connected source always has connected_at (activation and a passing device check set it).
  const lastData = source.lastSuccessAt ?? source.connectedAt ?? null;
  if (lastData && lastData.getTime() + source.lateAfterHours * HOUR_MS < nowMs) return { displayStatus: "late", statusCode };
  if (source.expiresAt && source.expiresAt.getTime() - nowMs <= BUSINESS_EXPIRY_WARNING_DAYS * DAY_MS) {
    return { displayStatus: "expiring", statusCode };
  }
  return { displayStatus: "connected", statusCode };
}

/**
 * Statuses the attention list counts (§4.1.4): Hata (a device source a failed re-check stopped included, decision D2),
 * Süresi doluyor, and Gecikti while the late warning is on. A `read_failed` warning on a connected source is not counted.
 */
export function sourceNeedsAttention(displayStatus: BusinessSourceDisplayStatus, lateWarningEnabled: boolean): boolean {
  return displayStatus === "error" || displayStatus === "expiring" || (displayStatus === "late" && lateWarningEnabled);
}

/** Owner counts for `GET /access`: non-archived sources that need attention now. */
export async function countSourcesNeedingAttention(
  executor: FinanceDbExecutor,
  companyId: string,
  settings: Pick<BusinessFinanceSettingsRow, "lateSourceWarningEnabled"> | null,
  now: Date,
): Promise<number> {
  const rows = await executor
    .select({
      mode: businessDataSources.mode,
      connectionStatus: businessDataSources.connectionStatus,
      expiresAt: businessDataSources.expiresAt,
      lastSuccessAt: businessDataSources.lastSuccessAt,
      connectedAt: businessDataSources.connectedAt,
      lateAfterHours: businessDataSources.lateAfterHours,
      statusCode: businessDataSources.statusCode,
    })
    .from(businessDataSources)
    .where(and(eq(businessDataSources.companyId, companyId), isNull(businessDataSources.archivedAt)));
  const lateWarning = settings?.lateSourceWarningEnabled ?? true;
  return rows.filter((row) => sourceNeedsAttention(computeSourceDisplayStatus(row, now).displayStatus, lateWarning)).length;
}

/**
 * The new daily deadline of a server-pull source after its pull time or the finance time zone changed (§8.6), or
 * null to leave `next_pull_at` alone. Only a waiting daily slot moves (connected, no failures, a future deadline):
 * a due or overdue pull, a backfill in progress (deadline = now) and a retry after a failure keep their deadline,
 * and the next success computes the daily slot from the new values.
 */
export function rescheduledDailyPull(
  source: Pick<BusinessDataSourceRow, "mode" | "connectionStatus" | "archivedAt" | "nextPullAt" | "failureCount">,
  timeZone: string,
  localTime: string,
  now: Date,
): Date | null {
  if (source.mode !== "server_pull" || source.archivedAt || source.connectionStatus !== "connected") return null;
  if (!source.nextPullAt || source.failureCount > 0 || source.nextPullAt.getTime() <= now.getTime()) return null;
  return nextDailyPullAt(timeZone, localTime, now);
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

/**
 * One source of the company. A missing source, another company's source and an archived source (hidden and
 * accepting nothing) all answer 404 `not_found`, so ids of other companies cannot be probed.
 * `forUpdate` locks the row (call it inside a transaction).
 */
export async function loadBusinessSource(
  executor: FinanceDbExecutor,
  companyId: string,
  sourceId: string,
  options: { forUpdate?: boolean; includeArchived?: boolean } = {},
): Promise<BusinessDataSourceRow> {
  const condition = and(eq(businessDataSources.companyId, companyId), eq(businessDataSources.id, sourceId));
  const row = options.forUpdate
    ? await executor.select().from(businessDataSources).where(condition).for("update").then((rows) => rows[0] ?? null)
    : await executor.select().from(businessDataSources).where(condition).then((rows) => rows[0] ?? null);
  if (!row || (row.archivedAt && !options.includeArchived)) throw financeError("not_found", "Kaynak bulunamadı");
  return row;
}

/** Non-archived sources of the company (unordered; `buildSourceViews` sorts the cards). */
export async function listBusinessSources(executor: FinanceDbExecutor, companyId: string): Promise<BusinessDataSourceRow[]> {
  return executor
    .select()
    .from(businessDataSources)
    .where(and(eq(businessDataSources.companyId, companyId), isNull(businessDataSources.archivedAt)));
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/** A free source key: the base, else `<base>-2`, `<base>-3`, … (keys stay unique per company, archived ones too). */
async function freeSourceKey(executor: FinanceDbExecutor, companyId: string, base: string): Promise<string> {
  const taken = new Set(
    await executor
      .select({ key: businessDataSources.key })
      .from(businessDataSources)
      .where(
        and(
          eq(businessDataSources.companyId, companyId),
          or(eq(businessDataSources.key, base), like(businessDataSources.key, `${base}-%`)),
        ),
      )
      .then((rows) => rows.map((row) => row.key)),
  );
  if (!taken.has(base)) return base;
  for (let suffix = 2; suffix < 1000; suffix++) {
    const candidate = `${base}-${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw financeError("source_exists", "Bu kaynak için boş bir anahtar bulunamadı");
}

/**
 * The three default sources of `POST /enable` (§6.2.3), created when missing (a non-archived source of that
 * service and no product), stored `connected`. Returns the ids it created. Runs inside the enable transaction.
 * `userId` is null when the system switched Finance on for a new company (`enableBusinessFinanceByDefault`).
 */
export async function ensureDefaultSources(tx: FinanceTx, companyId: string, userId: string | null, now: Date): Promise<string[]> {
  const existing = await tx
    .select({ service: businessDataSources.service })
    .from(businessDataSources)
    .where(
      and(
        eq(businessDataSources.companyId, companyId),
        isNull(businessDataSources.archivedAt),
        isNull(businessDataSources.projectId),
        inArray(
          businessDataSources.service,
          BUSINESS_FINANCE_DEFAULT_SOURCES.map((source) => source.service),
        ),
      ),
    );
  const present = new Set(existing.map((row) => row.service));
  const created: string[] = [];
  for (const source of BUSINESS_FINANCE_DEFAULT_SOURCES) {
    if (present.has(source.service)) continue;
    const meta = BUSINESS_SOURCE_SERVICES[source.service];
    const [row] = await tx
      .insert(businessDataSources)
      .values({
        companyId,
        key: await freeSourceKey(tx, companyId, source.key),
        name: meta.tr,
        mode: meta.mode,
        service: source.service,
        projectId: null,
        connectionStatus: "connected",
        connectedAt: now,
        createdByUserId: userId,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: businessDataSources.id });
    if (row) created.push(row.id);
  }
  return created;
}

/**
 * `POST /sources` (§6.2.4): one source per service and product. The name is the owner's, else "<service> ·
 * <product>", both cleaned and capped by `cleanBusinessSourceName` (422 `source_name_invalid` for a typed name that
 * cleans to nothing, before any row is read). 422 `service_not_available` for a service not shipped yet, 404 for an
 * unknown product, 422 `link_not_in_company` for another company's product, 409 `source_exists` when the product
 * already has a source of that service. Fork (finance) AppsFlyer (doc §8.9): an AppsFlyer source names its app
 * (`appId`, `id` + digits; the route's schema refuses it missing or malformed, and so does this function for a caller
 * without the schema); it is stored in `provider_app_id` and never changes; 409 `source_app_taken` when another live
 * source of the company reads that app. Fork (finance) AdMob (doc §8.10): an AdMob source names its AdMob app
 * (`ca-app-pub-…~…`) the same way. Fork (finance) DigitalOcean (doc §8.11): a DigitalOcean source names the
 * DigitalOcean projects it books (`projectNames`, 1–10, `provider_project_names`) and the manual recurring invoice it
 * replaces (`replacesRecurringKey`, default `servers:digitalocean`, or null); its product is optional (none = the
 * company's shared cost) and a company has one live DigitalOcean source (409 `source_exists`).
 */
export async function createBusinessSource(
  db: Db,
  input: { companyId: string; userId: string; body: BusinessSourceCreateBody; now: Date },
): Promise<BusinessDataSourceRow> {
  const { companyId, userId, body, now } = input;
  // The typed name is part of the body (§5.3 step 4: checked before any row).
  const typedName = body.name === undefined ? null : ownerSourceName(body.name);
  if (!isBusinessSourceServiceCreatable(body.service)) {
    throw financeError("service_not_available", "Bu servis bu aşamada kaynak olarak eklenemez");
  }
  const appId = businessSourceNeedsAppId(body.service) ? body.appId ?? null : null;
  if (businessSourceNeedsAppId(body.service) !== (appId !== null) || (appId !== null && !isBusinessSourceAppId(body.service, appId))) {
    throw financeError(
      "invalid_body",
      body.service === "admob"
        ? "AdMob kaynağı AdMob uygulama kimliğiyle (ca-app-pub-…~…) eklenir"
        : "AppsFlyer kaynağı uygulama kimliğiyle (id ve App Store numarası) eklenir",
      { field: "appId" },
    );
  }
  const { projectNames, replacesRecurringKey } = digitaloceanFieldsOf(body);
  const meta = BUSINESS_SOURCE_SERVICES[body.service];
  // Fork (finance) DigitalOcean: a company-wide cost may have no product; every other source names one.
  if (!body.projectId && meta.perProduct) throw financeError("invalid_body", "Bu kaynak bir ürünle eklenir", { field: "projectId" });
  const project = body.projectId
    ? await db
      .select({ id: projects.id, companyId: projects.companyId, name: projects.name })
      .from(projects)
      .where(eq(projects.id, body.projectId))
      .then((rows) => rows[0] ?? null)
    : null;
  if (body.projectId && !project) throw financeError("not_found", "Ürün bulunamadı");
  if (project && project.companyId !== companyId) throw financeError("link_not_in_company", "Ürün bu şirkete ait değil");
  const publications: ActivityPublication[] = [];
  const row = await db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: businessDataSources.id })
      .from(businessDataSources)
      .where(
        and(
          eq(businessDataSources.companyId, companyId),
          eq(businessDataSources.service, body.service),
          // One per service and product; DigitalOcean: one per company, whatever its product.
          ...(meta.perProduct && project ? [eq(businessDataSources.projectId, project.id)] : []),
          isNull(businessDataSources.archivedAt),
        ),
      )
      .then((rows) => rows[0] ?? null);
    if (existing) throw sourceExists(body.service);
    if (appId !== null && (await appIdTaken(tx, companyId, appId))) throw appTaken(body.service);
    const base = businessSlug(`${body.service} ${project?.name ?? ""}`) || businessSlug(body.service);
    let inserted: BusinessDataSourceRow | undefined;
    try {
      [inserted] = await tx
        .insert(businessDataSources)
        .values({
          companyId,
          key: await freeSourceKey(tx, companyId, base),
          name: typedName ?? (project ? defaultBusinessSourceName(meta.tr, project.name) : cleanBusinessSourceName(meta.tr)),
          mode: meta.mode,
          service: body.service,
          projectId: project?.id ?? null,
          providerAppId: appId,
          providerProjectNames: projectNames,
          replacesRecurringKey,
          connectionStatus: "not_connected",
          createdByUserId: userId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error, "business_data_sources_company_app_uq")) throw appTaken(body.service);
      if (isUniqueViolation(error)) throw sourceExists(body.service);
      throw error;
    }
    if (!inserted) throw new Error("Source insert returned no row");
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "business_finance.source_created",
        entityType: "business_data_source",
        entityId: inserted.id,
        details: { sourceId: inserted.id, service: body.service, projectId: project?.id ?? null },
      },
      publications,
    );
    return inserted;
  });
  for (const publication of publications) publishActivity(publication);
  return row;
}

/** Fork (finance) AppsFlyer: whether a live source of the company already reads this app. */
async function appIdTaken(executor: FinanceDbExecutor, companyId: string, appId: string): Promise<boolean> {
  const rows = await executor
    .select({ id: businessDataSources.id })
    .from(businessDataSources)
    .where(and(eq(businessDataSources.companyId, companyId), eq(businessDataSources.providerAppId, appId), isNull(businessDataSources.archivedAt)))
    .limit(1);
  return rows.length > 0;
}

function appTaken(service: BusinessSourceService) {
  const label = BUSINESS_SOURCE_SERVICES[service].tr;
  return financeError("source_app_taken", `Bu ${label} uygulaması bu şirkette başka bir kaynakta kullanılıyor`, { field: "appId" });
}

function sourceExists(service: BusinessSourceService) {
  return financeError(
    "source_exists",
    BUSINESS_SOURCE_SERVICES[service].perProduct ? "Bu ürün için bu servisin kaynağı zaten var" : "Bu şirketin bu servisten bir kaynağı zaten var",
  );
}

/**
 * Fork (finance) DigitalOcean (doc §8.11): the project names and the replaced recurring invoice of a new source, checked
 * for a caller without the route's schema too (400 `invalid_body` with the field); null for every other service.
 */
function digitaloceanFieldsOf(body: BusinessSourceCreateBody): { projectNames: string[] | null; replacesRecurringKey: string | null } {
  const needed = businessSourceNeedsProjectNames(body.service);
  if (!needed) {
    if (body.projectNames !== undefined) throw financeError("invalid_body", "Bu kaynak proje adı almaz", { field: "projectNames" });
    if (body.replacesRecurringKey !== undefined) throw financeError("invalid_body", "Bu kaynak bir düzenli faturanın yerini almaz", { field: "replacesRecurringKey" });
    return { projectNames: null, replacesRecurringKey: null };
  }
  const projectNames = cleanDigitaloceanProjectNames(body.projectNames ?? []);
  if (!projectNames) throw financeError("invalid_body", "DigitalOcean kaynağı 1–10 proje adıyla eklenir", { field: "projectNames" });
  const replacesRecurringKey = body.replacesRecurringKey === undefined ? BUSINESS_DIGITALOCEAN_DEFAULT_REPLACED_KEY : body.replacesRecurringKey;
  if (replacesRecurringKey !== null && !isBusinessServersRecurringKey(replacesRecurringKey)) {
    throw financeError("invalid_body", "Yerine geçilen fatura bir sunucu faturası anahtarı olmalı (servers:…)", { field: "replacesRecurringKey" });
  }
  return { projectNames, replacesRecurringKey };
}

function wrongMode(field: string, row: BusinessDataSourceRow): never {
  throw financeError("source_wrong_mode", `Bu alan (${field}) bu kaynak türünde değiştirilemez`, { field, mode: row.mode });
}

function sameJson(a: unknown, b: unknown): boolean {
  return stableJson(a) === stableJson(b);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * `PATCH /sources/:sourceId` (§6.2.4). Field rules (409 `source_wrong_mode` otherwise): `pullLocalTime` and
 * `expiresAt` for server-pull sources, `fieldMapping` for Adapty, `expectedAccountCount` for device sources,
 * `lateAfterHours` and `resetProviderLocks` for automatic (pull or device) sources; `name` for any source, cleaned
 * like a new source's (`cleanBusinessSourceName`; 422 `source_name_invalid` before any row when it cleans to
 * nothing). A new pull time moves a waiting daily deadline (`rescheduledDailyPull`) and notifies the pull queue first.
 * A request that changes nothing writes nothing. Fork (finance) DigitalOcean (doc §8.11): `projectNames` and
 * `replacesRecurringKey` for a DigitalOcean source. New names clear the stored "Dene" (it checks them); a working source
 * pauses (`setting_up`, no deadline, the queue notified first) until "Dene" and activation, and its history is read again
 * from `backfill_from` with the new names (`resend_from`). A replaced invoice set on a source that already owns its history
 * answers 409 `manual_overlap` while manual rows of it wait on those days.
 */
export async function updateBusinessSource(
  db: Db,
  input: {
    companyId: string;
    sourceId: string;
    userId: string;
    body: BusinessSourceUpdateBody;
    settings: Pick<BusinessFinanceSettingsRow, "timeZone"> | null;
    now: Date;
  },
): Promise<{ row: BusinessDataSourceRow; changed: string[] }> {
  const { companyId, sourceId, userId, body, now } = input;
  const name = body.name === undefined ? undefined : ownerSourceName(body.name);
  const publications: ActivityPublication[] = [];
  const result = await db.transaction(async (tx) => {
    const row = await loadBusinessSource(tx, companyId, sourceId, { forUpdate: true });
    const automatic = row.mode === "server_pull" || row.mode === "device_push";
    if (body.pullLocalTime !== undefined && row.mode !== "server_pull") wrongMode("pullLocalTime", row);
    if (body.expiresAt !== undefined && row.mode !== "server_pull") wrongMode("expiresAt", row);
    if (body.fieldMapping !== undefined && row.service !== "adapty") wrongMode("fieldMapping", row);
    if (body.expectedAccountCount !== undefined && row.mode !== "device_push") wrongMode("expectedAccountCount", row);
    if (body.lateAfterHours !== undefined && !automatic) wrongMode("lateAfterHours", row);
    if (body.resetProviderLocks !== undefined && !automatic) wrongMode("resetProviderLocks", row);
    // Fork (finance) DigitalOcean (doc §8.11): its project names and replaced recurring invoice.
    if (body.projectNames !== undefined && !businessSourceNeedsProjectNames(row.service as BusinessSourceService)) wrongMode("projectNames", row);
    if (body.replacesRecurringKey !== undefined && !businessSourceNeedsProjectNames(row.service as BusinessSourceService)) wrongMode("replacesRecurringKey", row);

    const patch: Partial<typeof businessDataSources.$inferInsert> = {};
    const changed: string[] = [];
    if (name !== undefined && name !== row.name) {
      patch.name = name;
      changed.push("name");
    }
    if (body.pullLocalTime !== undefined && body.pullLocalTime !== row.pullLocalTime) {
      patch.pullLocalTime = body.pullLocalTime;
      changed.push("pullLocalTime");
      const next = rescheduledDailyPull(row, financeTimeZone(input.settings), body.pullLocalTime, now);
      if (next) patch.nextPullAt = next;
    }
    if (body.lateAfterHours !== undefined && body.lateAfterHours !== row.lateAfterHours) {
      patch.lateAfterHours = body.lateAfterHours;
      changed.push("lateAfterHours");
    }
    if (body.expectedAccountCount !== undefined && body.expectedAccountCount !== row.expectedAccountCount) {
      patch.expectedAccountCount = body.expectedAccountCount;
      changed.push("expectedAccountCount");
    }
    if (body.fieldMapping !== undefined && !sameJson(body.fieldMapping, row.fieldMapping)) {
      patch.fieldMapping = body.fieldMapping as Record<string, unknown>;
      changed.push("fieldMapping");
    }
    if (body.expiresAt !== undefined) {
      const next = body.expiresAt === null ? null : new Date(body.expiresAt);
      if ((next?.getTime() ?? null) !== (row.expiresAt?.getTime() ?? null)) {
        patch.expiresAt = next;
        changed.push("expiresAt");
      }
    }
    if (body.resetProviderLocks && (row.providerCurrency !== null || row.providerTimeZone !== null)) {
      patch.providerCurrency = null;
      patch.providerTimeZone = null;
      changed.push("providerLocks");
    }
    let paused = false;
    if (body.projectNames !== undefined) {
      const names = cleanDigitaloceanProjectNames(body.projectNames);
      if (!names) throw financeError("invalid_body", "DigitalOcean kaynağı 1–10 proje adıyla çalışır", { field: "projectNames" });
      if (!sameJson(names, row.providerProjectNames ?? [])) {
        patch.providerProjectNames = names;
        // "Dene" checks the names, so activation needs a new passing test of them. Other names change money already
        // booked, so a working source pauses like a new key does (until "Dene" and activation) and its whole history is
        // read again with the new names (`resend_from` = its history start, kept through activation).
        patch.lastTestOkAt = null;
        patch.lastTestSecretVersion = null;
        if (row.connectionStatus === "connected" || row.connectionStatus === "error") {
          Object.assign(patch, { connectionStatus: "setting_up", nextPullAt: null, leaseToken: null, leaseExpiresAt: null, failureCount: 0, statusCode: null, lastError: null });
          paused = true;
        }
        if (row.backfillFrom !== null && (row.resendFrom === null || row.backfillFrom < row.resendFrom)) patch.resendFrom = row.backfillFrom;
        changed.push("projectNames");
      }
    }
    if (body.replacesRecurringKey !== undefined && body.replacesRecurringKey !== row.replacesRecurringKey) {
      if (body.replacesRecurringKey !== null && !isBusinessServersRecurringKey(body.replacesRecurringKey)) {
        throw financeError("invalid_body", "Yerine geçilen fatura bir sunucu faturası anahtarı olmalı (servers:…)", { field: "replacesRecurringKey" });
      }
      // One record per money (design note §2.4): a source that already owns its history takes a replaced invoice only
      // when no manual row of it waits on those days (409 `manual_overlap`, as at activation).
      const owning = row.backfillFrom !== null && (row.connectionStatus !== "not_connected" || row.lastDataDay !== null);
      if (body.replacesRecurringKey !== null && owning) {
        const overlap = await loadBusinessManualOverlap(tx, { ...row, replacesRecurringKey: body.replacesRecurringKey }, row.backfillFrom as string);
        if (overlap) {
          throw financeError("manual_overlap", "Bu faturanın elle girilmiş kayıtları kaynağın günlerinde duruyor; önce onları iptal edin", { ...overlap });
        }
      }
      patch.replacesRecurringKey = body.replacesRecurringKey;
      changed.push("replacesRecurringKey");
    }
    if (changed.length === 0) return { row, changed };
    // §8.6: a new pull time may move the deadline earlier, and a paused source drops its deadline; the queue hears of it
    // before the write.
    if (patch.pullLocalTime !== undefined || paused) await notifyBusinessPullSchedule(tx);
    const [updated] = await tx
      .update(businessDataSources)
      .set({ ...patch, updatedAt: now })
      .where(and(eq(businessDataSources.companyId, companyId), eq(businessDataSources.id, sourceId)))
      .returning();
    if (!updated) throw financeError("not_found", "Kaynak bulunamadı");
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "business_finance.source_updated",
        entityType: "business_data_source",
        entityId: sourceId,
        details: { sourceId, changed },
      },
      publications,
    );
    return { row: updated, changed };
  });
  for (const publication of publications) publishActivity(publication);
  return result;
}
