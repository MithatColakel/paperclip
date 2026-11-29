/**
 * Fork (finance): marketing areas (doc/business-finance.md §2.3.2, §6.3.1, §12.1). An area is a channel × product pair
 * whose monthly budget and spend Finans follows.
 *
 * - `listBusinessAreaRows` / `buildBusinessAreaViews`: `GET /areas` (the `BusinessArea` view with the product name and the
 *   plan in effect this month, carry-over included, from the shared `effectiveBudget`).
 * - `createBusinessArea`: `POST /areas`, always a draft (a draft becomes `active` when its first budget is approved, in
 *   the budget code). One live area per channel and product (409 `area_channel_product_taken`, decision 5 of the
 *   phase-1b integration, 2026-11-29).
 * - `updateBusinessArea`: `PATCH /areas/:areaId`; the key never changes, an archived area never changes, a new channel
 *   or product keeps the one-live-area rule.
 * - `archiveBusinessArea`: `POST /areas/:areaId/archive`, refused while a budget request or overrun card of the area is
 *   open; idempotent.
 * - `deleteBusinessArea`: `DELETE /areas/:areaId`, only a draft nothing else points at; its budget drafts go with it.
 * - `applyBusinessAreaTemplate`: `POST /areas/apply-template`, the shared `businessAreaTemplateItems` rule, skipping what
 *   exists, so applying it again creates nothing.
 * - `loadBusinessArea`, `assertBusinessAreaOpen`: for the budget and ledger code (company-scoped 404, 409 `area_archived`);
 *   every budget writer locks the row with `{ forUpdate: true }` before the check (decision 2), as the archive does.
 * - `hideUnreadableProjectNames`: `GET /areas` and `GET /budgets` for viewers who are not owners (decision 6).
 * - Ad spend that arrived before its area joins it when the area is created (also by the template) or moves to another
 *   channel or product (`attachUnassignedAdSpend`, decision B of the phase-1b review, 2026-11-29).
 *
 * Every query filters by `company_id` (H5). Links: a missing project or room answers 404, another company's 422
 * `link_not_in_company` (§2.2); an archived room counts as missing, because decision routing never picks one. Each
 * mutation writes one activity row unless nothing changed; details carry ids, keys, channels and field names only, never
 * amounts or names (H11). Order of checks inside a write (§5.3): the typed name (400), the rows (404), state conflicts
 * (409), then semantic problems (422).
 */
import { and, asc, eq, inArray, isNull, lte, max, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import {
  businessAreas,
  businessBudgets,
  businessCampaigns,
  businessDecisionLinks,
  businessLedgerEntries,
  departments,
  projects,
} from "@paperclipai/db";
import {
  BUSINESS_AREA_DEFAULT_RETURN_MEASURE,
  businessAreaDefaultKey,
  businessAreaNeedsProduct,
  businessAreaTemplateItems,
  businessCategoryAllowsChannel,
  cleanBusinessAreaName,
  compareDecimal,
  effectiveBudget,
  firstFreeBusinessAreaKey,
  type BusinessArea,
  type BusinessAreaChannel,
  type BusinessAreaCreateBody,
  type BusinessAreaReturnMeasure,
  type BusinessAreaStatus,
  type BusinessAreaTemplate,
  type BusinessAreaUpdateBody,
  type BusinessBudgetRowLite,
  type BusinessBudgetStatus,
  type BusinessLedgerCategory,
} from "@paperclipai/shared";
import { isUniqueViolation } from "../../db-errors.js";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { authorizationService, type AuthorizationActor } from "../authorization.js";
import { financeError, type BusinessFinanceSettingsRow, type FinanceViewer } from "./access.js";
import { attachUnassignedAdSpend, lockBusinessChannelSources, type BusinessAttachableArea } from "./ledger-default-area.js";
import { currentFinanceMonth } from "./settings.js";
import type { FinanceDbExecutor, FinanceTx } from "./sources.js";

export type BusinessAreaRow = typeof businessAreas.$inferSelect;

const AREA_KEY_UNIQUE_INDEX = "business_areas_company_key_uq";

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

/**
 * Areas of one company are created one at a time (free keys, sort order, the template's skip list). Phase 2's campaign
 * mapping (`campaigns.ts`) takes it too before it locks a target area, so it never crosses an area write.
 */
export async function lockCompanyAreas(tx: FinanceTx, companyId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`paperclip:business-finance:areas:${companyId}`}, 0))`);
}

/** A typed name, cleaned like a template name; one that cleans to nothing is a 400 Validation error on `name`. */
const typedAreaNameSchema = z.object({ name: z.string().min(1, "Alan adı görünür bir karakter içermeli") });
function typedAreaName(raw: string): string {
  return typedAreaNameSchema.parse({ name: cleanBusinessAreaName(raw) }).name;
}

function areaKeyTaken(): never {
  throw financeError(
    "area_key_taken",
    "Bu alan anahtarı kullanılıyor; arşivlenmiş alanların anahtarı da yeniden kullanılmaz",
    { field: "key" },
  );
}

/**
 * One live (draft or active) area per channel and product (decision 5 of the phase-1b integration, 2026-11-29), so the
 * ledger's default area of a channel and product (§6.6.6) and Bütçe's line for it are never ambiguous. Another live
 * area of the same pair answers 409 `area_channel_product_taken` with its id; an archived area frees the pair. A null
 * product ("İki ürün", shared) is a pair of its own. Callers hold `lockCompanyAreas`, so two writes cannot both pass.
 */
async function assertChannelProductFree(
  executor: FinanceDbExecutor,
  companyId: string,
  pair: { channel: string; projectId: string | null },
  exceptAreaId: string | null,
): Promise<void> {
  const taken = await executor
    .select({ id: businessAreas.id })
    .from(businessAreas)
    .where(
      and(
        eq(businessAreas.companyId, companyId),
        eq(businessAreas.channel, pair.channel),
        pair.projectId === null ? isNull(businessAreas.projectId) : eq(businessAreas.projectId, pair.projectId),
        ne(businessAreas.status, "archived"),
        exceptAreaId === null ? undefined : ne(businessAreas.id, exceptAreaId),
      ),
    )
    .limit(1)
    .then((rows) => rows[0] ?? null);
  if (taken) {
    throw financeError(
      "area_channel_product_taken",
      "Bu kanal ve ürün için açık bir alan var; aynı kanal ve ürüne ikinci alan açılmaz",
      { areaId: taken.id },
    );
  }
}

// ---------------------------------------------------------------------------
// Loading and views
// ---------------------------------------------------------------------------

/**
 * One area of the company; a missing area and another company's area both answer 404 `not_found`, so ids of other
 * companies cannot be probed. Archived areas are returned (callers decide). `forUpdate` locks the row (inside a
 * transaction); budget writers lock it the same way before they check `assertBusinessAreaOpen`.
 */
export async function loadBusinessArea(
  executor: FinanceDbExecutor,
  companyId: string,
  areaId: string,
  options: { forUpdate?: boolean } = {},
): Promise<BusinessAreaRow> {
  const condition = and(eq(businessAreas.companyId, companyId), eq(businessAreas.id, areaId));
  const row = options.forUpdate
    ? await executor.select().from(businessAreas).where(condition).for("update").then((rows) => rows[0] ?? null)
    : await executor.select().from(businessAreas).where(condition).then((rows) => rows[0] ?? null);
  if (!row) throw financeError("not_found", "Alan bulunamadı");
  return row;
}

/** 409 `area_archived` for an archived area (§6.3.1, §6.3.5: an archived area takes no change and no budget). */
export function assertBusinessAreaOpen(area: Pick<BusinessAreaRow, "status">): void {
  if (area.status === "archived") throw financeError("area_archived", "Arşivlenmiş alan değiştirilemez");
}

/** The company's areas, live ones by sort order (then creation); archived ones last and only when asked for. */
export async function listBusinessAreaRows(
  executor: FinanceDbExecutor,
  companyId: string,
  options: { includeArchived?: boolean } = {},
): Promise<BusinessAreaRow[]> {
  const condition = options.includeArchived
    ? eq(businessAreas.companyId, companyId)
    : and(eq(businessAreas.companyId, companyId), ne(businessAreas.status, "archived"));
  return executor
    .select()
    .from(businessAreas)
    .where(condition)
    .orderBy(
      sql`${businessAreas.status} = 'archived'`,
      asc(businessAreas.sortOrder),
      asc(businessAreas.createdAt),
      asc(businessAreas.id),
    );
}

/**
 * `BusinessArea` views (§6.3.1). `projectName` is read company-scoped; `currentPlan` is the plan in effect in the
 * current month of the finance time zone (the area's approved budget of the month, else its latest earlier one,
 * `carriedOverFrom`; §4.3 item 1). An archived area has no current plan: it is out of Bütçe.
 */
export async function buildBusinessAreaViews(
  executor: FinanceDbExecutor,
  companyId: string,
  rows: readonly BusinessAreaRow[],
  options: { settings: Pick<BusinessFinanceSettingsRow, "timeZone"> | null; now: Date },
): Promise<BusinessArea[]> {
  if (rows.length === 0) return [];
  const projectIds = [...new Set(rows.map((row) => row.projectId).filter((id): id is string => id !== null))];
  const projectNames = new Map(
    projectIds.length === 0
      ? []
      : (
          await executor
            .select({ id: projects.id, name: projects.name })
            .from(projects)
            .where(and(eq(projects.companyId, companyId), inArray(projects.id, projectIds)))
        ).map((project) => [project.id, project.name] as const),
  );
  const month = currentFinanceMonth(options.settings, options.now);
  const liveIds = rows.filter((row) => row.status !== "archived").map((row) => row.id);
  const budgets: BusinessBudgetRowLite[] = liveIds.length === 0
    ? []
    : (
        await executor
          .select({
            id: businessBudgets.id,
            areaId: businessBudgets.areaId,
            month: businessBudgets.month,
            amountCents: businessBudgets.amountCents,
            status: businessBudgets.status,
            decidedAt: businessBudgets.decidedAt,
          })
          .from(businessBudgets)
          .where(
            and(
              eq(businessBudgets.companyId, companyId),
              eq(businessBudgets.status, "approved"),
              inArray(businessBudgets.areaId, liveIds),
              lte(businessBudgets.month, month),
            ),
          )
      ).map((budget) => ({
        id: budget.id,
        areaId: budget.areaId,
        month: budget.month,
        amountCents: budget.amountCents,
        status: budget.status as BusinessBudgetStatus,
        decidedAt: iso(budget.decidedAt),
      }));
  return rows.map((row) => {
    const plan = row.status === "archived" ? null : effectiveBudget(row.id, month, budgets);
    return {
      id: row.id,
      key: row.key,
      name: row.name,
      channel: row.channel as BusinessAreaChannel,
      projectId: row.projectId,
      projectName: row.projectId ? projectNames.get(row.projectId) ?? null : null,
      departmentId: row.departmentId,
      returnMeasure: row.returnMeasure as BusinessAreaReturnMeasure,
      returnTargetRatio: row.returnTargetRatio,
      status: row.status as BusinessAreaStatus,
      sortOrder: row.sortOrder,
      archivedAt: iso(row.archivedAt),
      currentPlan: plan ? { amountCents: plan.amountCents, carriedOverFrom: plan.carriedOverFrom } : null,
    };
  });
}

/** `GET /areas` (§6.3.1). */
export async function listBusinessAreaViews(
  executor: FinanceDbExecutor,
  companyId: string,
  options: { includeArchived?: boolean; settings: Pick<BusinessFinanceSettingsRow, "timeZone"> | null; now: Date },
): Promise<BusinessArea[]> {
  const rows = await listBusinessAreaRows(executor, companyId, { includeArchived: options.includeArchived });
  return buildBusinessAreaViews(executor, companyId, rows, options);
}

/**
 * A viewer who is not an owner never sees the name of a product they could not read in the company (decision 6 of the
 * phase-1b integration, 2026-11-29): `GET /areas` and `GET /budgets` pass their rows through here. Each named product
 * is checked once with the fork's own project read rule (`authorizationService(db).decide` with `project:read`, the
 * check of `GET /companies/:companyId/projects`: same-company visibility, low-trust agent boundaries, and private
 * projects, which only their access members read); a refused product keeps its id and loses its name. Owners see every
 * name.
 */
export async function hideUnreadableProjectNames<T extends { projectId: string | null; projectName: string | null }>(
  db: Db,
  input: { actor: AuthorizationActor; viewer: FinanceViewer; companyId: string },
  items: T[],
): Promise<T[]> {
  if (input.viewer.role === "owner") return items;
  const named = [...new Set(items.filter((item) => item.projectId !== null && item.projectName !== null).map((item) => item.projectId as string))];
  if (named.length === 0) return items;
  const authorization = authorizationService(db);
  const readable = new Set<string>();
  for (const projectId of named) {
    const decision = await authorization.decide({
      actor: input.actor,
      action: "project:read",
      resource: { type: "project", companyId: input.companyId, projectId },
    });
    if (decision.allowed) readable.add(projectId);
  }
  return items.map((item) => (item.projectId !== null && !readable.has(item.projectId) ? { ...item, projectName: null } : item));
}

// ---------------------------------------------------------------------------
// Links (§2.2)
// ---------------------------------------------------------------------------

interface LinkedRow {
  id: string;
  companyId: string;
}

/** A product by id; missing → 404. Its company is checked later with `assertLinkInCompany` (422 after the 409s). */
async function findProject(executor: FinanceDbExecutor, projectId: string): Promise<LinkedRow> {
  const row = await executor
    .select({ id: projects.id, companyId: projects.companyId })
    .from(projects)
    .where(eq(projects.id, projectId))
    .then((rows) => rows[0] ?? null);
  if (!row) throw financeError("not_found", "Ürün bulunamadı");
  return row;
}

/** A room by id; missing, or archived in this company (decision routing never picks one) → 404. */
async function findDepartment(executor: FinanceDbExecutor, companyId: string, departmentId: string): Promise<LinkedRow> {
  const row = await executor
    .select({ id: departments.id, companyId: departments.companyId, archivedAt: departments.archivedAt })
    .from(departments)
    .where(eq(departments.id, departmentId))
    .then((rows) => rows[0] ?? null);
  if (!row || (row.companyId === companyId && row.archivedAt)) throw financeError("not_found", "Oda bulunamadı");
  return row;
}

/**
 * Phase 2 (2026-11-29, a phase-1b follow-up): an area of a channel whose spend a per-product source reports (Apple Ads,
 * Meta, Google Ads, TikTok; `businessAreaNeedsProduct`) names one product. That spend joins an area of its exact channel
 * and product only (§6.6.6, decision B), so a shared ("İki ürün") area of such a channel would never receive any. 422
 * `area_product_required` (`details.field: "projectId"`), checked after every other refusal of the write. Areas made
 * before the rule keep working; only a write that sets such a pair is refused.
 */
function assertAreaProduct(channel: BusinessAreaChannel, projectId: string | null): void {
  if (projectId !== null || !businessAreaNeedsProduct(channel)) return;
  throw financeError(
    "area_product_required",
    "Bu kanalın alanı tek bir ürüne ait olur; ortak alan yalnız kreatif, mağaza sayfası, içerik ve diğer harcamalar için açılır",
    { field: "projectId" },
  );
}

function assertLinkInCompany(link: LinkedRow | null, companyId: string, kind: "project" | "department"): void {
  if (!link || link.companyId === companyId) return;
  throw financeError(
    "link_not_in_company",
    kind === "project" ? "Ürün bu şirkete ait değil" : "Oda bu şirkete ait değil",
    { field: kind === "project" ? "projectId" : "departmentId" },
  );
}

/**
 * What stops an area from moving to `channel` (422 `area_channel_mismatch`, the rules of §2.4.2 and §6.4): a live
 * ledger row whose category the channel does not take (`BUSINESS_CATEGORY_AREA_CHANNELS`: ad spend on the ad channels,
 * each other marketing category on its own channel), or a campaign mapped to the area from another channel. Voided rows
 * count nowhere, so they never block. Null when nothing does.
 */
async function channelConflict(
  executor: FinanceDbExecutor,
  companyId: string,
  areaId: string,
  channel: BusinessAreaChannel,
): Promise<{ reason: "ledger_rows"; categories: string[] } | { reason: "campaigns"; channels: string[] } | null> {
  const categories = await executor
    .selectDistinct({ category: businessLedgerEntries.category })
    .from(businessLedgerEntries)
    .where(
      and(
        eq(businessLedgerEntries.companyId, companyId),
        eq(businessLedgerEntries.areaId, areaId),
        isNull(businessLedgerEntries.voidedAt),
      ),
    );
  const refused = categories
    .map((row) => row.category)
    .filter((category) => !businessCategoryAllowsChannel(category as BusinessLedgerCategory, channel))
    .sort();
  if (refused.length > 0) return { reason: "ledger_rows", categories: refused };
  const campaignChannels = await executor
    .selectDistinct({ channel: businessCampaigns.channel })
    .from(businessCampaigns)
    .where(and(eq(businessCampaigns.companyId, companyId), eq(businessCampaigns.areaId, areaId)));
  const others = campaignChannels.map((row) => row.channel).filter((value) => value !== channel).sort();
  if (others.length > 0) return { reason: "campaigns", channels: others };
  return null;
}

/** The largest sort order the API takes (`businessAreaCreateSchema`); computed orders stay within it. */
const AREA_SORT_ORDER_MAX = 100_000;

/** The next sort order: after every area of the company (archived ones too), or 0 for the first. */
async function nextSortOrder(executor: FinanceDbExecutor, companyId: string): Promise<number> {
  const row = await executor
    .select({ value: max(businessAreas.sortOrder) })
    .from(businessAreas)
    .where(eq(businessAreas.companyId, companyId))
    .then((rows) => rows[0] ?? null);
  return row?.value === null || row?.value === undefined ? 0 : Math.min(Number(row.value) + 1, AREA_SORT_ORDER_MAX);
}

/**
 * Decision B of the phase-1b review: the areas' unassigned ad spend joins them (`attachUnassignedAdSpend`, under the
 * company's area lock the caller holds). The activity detail: `{ attachedEntries }` (a count) when rows joined, else
 * nothing.
 */
async function attachedEntries(
  tx: FinanceTx,
  companyId: string,
  areas: readonly BusinessAttachableArea[],
  now: Date,
): Promise<{ attachedEntries?: number }> {
  const counts = await attachUnassignedAdSpend(tx, { companyId, areas, now });
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  return total > 0 ? { attachedEntries: total } : {};
}

async function companyAreaKeys(executor: FinanceDbExecutor, companyId: string): Promise<Set<string>> {
  const rows = await executor
    .select({ key: businessAreas.key })
    .from(businessAreas)
    .where(eq(businessAreas.companyId, companyId));
  return new Set(rows.map((row) => row.key));
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/**
 * `POST /areas` (§6.3.1): a draft. The name is cleaned (`cleanBusinessAreaName`; 400 when nothing visible is left, before
 * any row). A typed key that any area of the company holds, archived ones included (keys are never reused), answers 409
 * `area_key_taken`; without a typed key the area gets the first free key of its name's slug (`<slug>`, `<slug>-2`, …;
 * decided in the build, 2026-11-29, so an owner who re-adds an archived area's name is not refused). A live area of the
 * same channel and product answers 409 `area_channel_product_taken` (decision 5). The return measure defaults from the
 * channel, the sort order to after every other area. 404 for an unknown product or room, 422 `link_not_in_company` for
 * another company's, 422 `area_product_required` for a source-backed ad channel without a product (phase 2,
 * `assertAreaProduct`). The ad spend of its channel and product that has no area yet joins it in the same transaction
 * (decision B). Activity `business_finance.area_created` `{ areaId, key, channel, projectId }`, plus `attachedEntries`
 * (a count) when rows joined.
 */
export async function createBusinessArea(
  db: Db,
  input: { companyId: string; userId: string; body: BusinessAreaCreateBody; now: Date },
): Promise<BusinessAreaRow> {
  const { companyId, userId, body, now } = input;
  const name = typedAreaName(body.name);
  const publications: ActivityPublication[] = [];
  const row = await db.transaction(async (tx) => {
    await lockCompanyAreas(tx, companyId);
    const project = body.projectId === null ? null : await findProject(tx, body.projectId);
    const department = body.departmentId ? await findDepartment(tx, companyId, body.departmentId) : null;
    const keys = await companyAreaKeys(tx, companyId);
    let key: string;
    if (body.key !== undefined) {
      if (keys.has(body.key)) areaKeyTaken();
      key = body.key;
    } else {
      const free = firstFreeBusinessAreaKey(businessAreaDefaultKey(name, body.channel), keys);
      if (free === null) areaKeyTaken();
      key = free;
    }
    await assertChannelProductFree(tx, companyId, { channel: body.channel, projectId: project?.id ?? null }, null);
    assertLinkInCompany(project, companyId, "project");
    assertLinkInCompany(department, companyId, "department");
    assertAreaProduct(body.channel, project?.id ?? null);
    const sortOrder = body.sortOrder ?? (await nextSortOrder(tx, companyId));
    let inserted: BusinessAreaRow | undefined;
    try {
      [inserted] = await tx
        .insert(businessAreas)
        .values({
          companyId,
          key,
          name,
          channel: body.channel,
          projectId: project?.id ?? null,
          departmentId: department?.id ?? null,
          returnMeasure: body.returnMeasure ?? BUSINESS_AREA_DEFAULT_RETURN_MEASURE[body.channel],
          returnTargetRatio: body.returnTargetRatio ?? null,
          status: "draft",
          sortOrder,
          createdByUserId: userId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
    } catch (error) {
      if (isUniqueViolation(error, AREA_KEY_UNIQUE_INDEX)) areaKeyTaken();
      throw error;
    }
    if (!inserted) throw new Error("Area insert returned no row");
    const attached = await attachedEntries(tx, companyId, [inserted], now);
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "business_finance.area_created",
        entityType: "business_area",
        entityId: inserted.id,
        details: { areaId: inserted.id, key: inserted.key, channel: inserted.channel, projectId: inserted.projectId, ...attached },
      },
      publications,
    );
    return inserted;
  });
  for (const publication of publications) publishActivity(publication);
  return row;
}

/**
 * `PATCH /areas/:areaId` (§6.3.1). The key is not in the body schema (immutable). 404 for an unknown or another
 * company's area, product or room; 409 `area_archived`; 409 `area_channel_product_taken` when a new channel or product
 * meets another live area's pair (decision 5); 422 `link_not_in_company`; 422 `area_channel_mismatch` when the
 * new channel does not fit the area's live ledger rows or mapped campaigns (`channelConflict`); then 422
 * `area_product_required` when a new channel or product leaves a source-backed ad channel without a product (phase 2,
 * `assertAreaProduct`; an older shared area of such a channel keeps working for its other fields). A channel change without
 * a `returnMeasure` moves a measure that was the old channel's default to the new channel's default (a measure the owner
 * chose stays; decided in the build, 2026-11-29). A request that changes nothing writes nothing. When the channel or the
 * product changes, the ad spend of the new pair that has no area yet joins the area in the same transaction (decision
 * B; rows the area already holds stay). Activity `business_finance.area_updated` `{ areaId, changed }`, plus
 * `attachedEntries` (a count) when rows joined.
 */
export async function updateBusinessArea(
  db: Db,
  input: { companyId: string; areaId: string; userId: string; body: BusinessAreaUpdateBody; now: Date },
): Promise<{ row: BusinessAreaRow; changed: string[] }> {
  const { companyId, areaId, userId, body, now } = input;
  const name = body.name === undefined ? undefined : typedAreaName(body.name);
  const publications: ActivityPublication[] = [];
  const result = await db.transaction(async (tx) => {
    // The company's area writes one at a time (decision 5's one live area per channel and product), then the row.
    await lockCompanyAreas(tx, companyId);
    // Fork (finance, phase 3 lock-order fix): a new channel or product makes the attach below take the batch writer's
    // source locks. They come before the area row lock, the batch writers' order (a batch holds its source's lock while its
    // inserts check this row, FOR KEY SHARE, which the row lock blocks): the old and the new channel's sources. The area
    // lock above keeps the channel and product as read here (only these writes change them).
    const current = await loadBusinessArea(tx, companyId, areaId);
    const nextChannel = body.channel ?? current.channel;
    const nextProject = body.projectId === undefined ? current.projectId : body.projectId?.toLowerCase() ?? null;
    if (nextChannel !== current.channel || nextProject !== current.projectId) {
      await lockBusinessChannelSources(tx, companyId, [current.channel, nextChannel]);
    }
    const row = await loadBusinessArea(tx, companyId, areaId, { forUpdate: true });
    // Ids compare case-insensitively (the database stores them lower-case); a link is stored as the database returns it.
    const nextProjectId = body.projectId === undefined ? undefined : body.projectId?.toLowerCase() ?? null;
    const nextDepartmentId = body.departmentId === undefined ? undefined : body.departmentId?.toLowerCase() ?? null;
    const projectChanges = nextProjectId !== undefined && nextProjectId !== row.projectId;
    const departmentChanges = nextDepartmentId !== undefined && nextDepartmentId !== row.departmentId;
    const project = projectChanges && nextProjectId ? await findProject(tx, nextProjectId) : null;
    const department = departmentChanges && nextDepartmentId ? await findDepartment(tx, companyId, nextDepartmentId) : null;
    assertBusinessAreaOpen(row);
    const channelChanges = body.channel !== undefined && body.channel !== row.channel;
    if (channelChanges || projectChanges) {
      await assertChannelProductFree(
        tx,
        companyId,
        { channel: body.channel ?? row.channel, projectId: projectChanges ? project?.id ?? null : row.projectId },
        areaId,
      );
    }
    assertLinkInCompany(project, companyId, "project");
    assertLinkInCompany(department, companyId, "department");

    const patch: Partial<typeof businessAreas.$inferInsert> = {};
    const changed: string[] = [];
    if (name !== undefined && name !== row.name) {
      patch.name = name;
      changed.push("name");
    }
    const oldChannel = row.channel as BusinessAreaChannel;
    if (body.channel !== undefined && body.channel !== oldChannel) {
      const conflict = await channelConflict(tx, companyId, areaId, body.channel);
      if (conflict) {
        throw financeError("area_channel_mismatch", "Alanın kayıtları ya da kampanyaları yeni kanala uymuyor", conflict);
      }
      patch.channel = body.channel;
      changed.push("channel");
    }
    if (projectChanges) {
      patch.projectId = project?.id ?? null;
      changed.push("projectId");
    }
    if (departmentChanges) {
      patch.departmentId = department?.id ?? null;
      changed.push("departmentId");
    }
    const nextMeasure: string | undefined = body.returnMeasure
      ?? (patch.channel !== undefined && row.returnMeasure === BUSINESS_AREA_DEFAULT_RETURN_MEASURE[oldChannel]
        ? BUSINESS_AREA_DEFAULT_RETURN_MEASURE[patch.channel as BusinessAreaChannel]
        : undefined);
    if (nextMeasure !== undefined && nextMeasure !== row.returnMeasure) {
      patch.returnMeasure = nextMeasure;
      changed.push("returnMeasure");
    }
    if (body.returnTargetRatio !== undefined) {
      const next = body.returnTargetRatio;
      const same = next === null || row.returnTargetRatio === null
        ? next === row.returnTargetRatio
        : compareDecimal(next, row.returnTargetRatio) === 0;
      if (!same) {
        patch.returnTargetRatio = next;
        changed.push("returnTargetRatio");
      }
    }
    if (body.sortOrder !== undefined && body.sortOrder !== row.sortOrder) {
      patch.sortOrder = body.sortOrder;
      changed.push("sortOrder");
    }
    // Phase 2: a new channel or product may not leave a source-backed ad channel without a product (the last 422).
    if (patch.channel !== undefined || patch.projectId !== undefined) {
      assertAreaProduct(
        (patch.channel ?? row.channel) as BusinessAreaChannel,
        patch.projectId !== undefined ? patch.projectId ?? null : row.projectId,
      );
    }
    if (changed.length === 0) return { row, changed };
    const [updated] = await tx
      .update(businessAreas)
      .set({ ...patch, updatedAt: now })
      .where(and(eq(businessAreas.companyId, companyId), eq(businessAreas.id, areaId)))
      .returning();
    if (!updated) throw financeError("not_found", "Alan bulunamadı");
    const attached = patch.channel !== undefined || patch.projectId !== undefined
      ? await attachedEntries(tx, companyId, [updated], now)
      : {};
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "business_finance.area_updated",
        entityType: "business_area",
        entityId: areaId,
        details: { areaId, changed, ...attached },
      },
      publications,
    );
    return { row: updated, changed };
  });
  for (const publication of publications) publishActivity(publication);
  return result;
}

/**
 * Whether a budget request or overrun card of the area is open: an open decision link of the area (or of one of its
 * budgets); a card that ended without being settled yet still has its open link (§10.6). A budget left `requested`
 * with no open link is stale (decision A of the phase-1b review, 2026-11-29): it does not block, and the next finance
 * read sends it back to a draft (`settleStaleBudgetRequests` in decision-hook.ts).
 */
async function hasOpenRequest(executor: FinanceDbExecutor, companyId: string, areaId: string): Promise<boolean> {
  const areaBudgets = executor
    .select({ id: businessBudgets.id })
    .from(businessBudgets)
    .where(and(eq(businessBudgets.companyId, companyId), eq(businessBudgets.areaId, areaId)));
  const link = await executor
    .select({ id: businessDecisionLinks.id })
    .from(businessDecisionLinks)
    .where(
      and(
        eq(businessDecisionLinks.companyId, companyId),
        eq(businessDecisionLinks.state, "open"),
        or(eq(businessDecisionLinks.areaId, areaId), inArray(businessDecisionLinks.budgetId, areaBudgets)),
      ),
    )
    .limit(1)
    .then((rows) => rows[0] ?? null);
  return Boolean(link);
}

/**
 * `POST /areas/:areaId/archive` (§6.3.1): `archived` with `archived_at`; its rows, budgets and key stay (the key is never
 * reused). 409 `area_has_open_request` while a budget request or overrun card of the area is open (answer it first).
 * Archiving an archived area changes nothing and writes nothing. Activity `business_finance.area_archived` `{ areaId }`.
 */
export async function archiveBusinessArea(
  db: Db,
  input: { companyId: string; areaId: string; userId: string; now: Date },
): Promise<{ row: BusinessAreaRow; changed: boolean }> {
  const { companyId, areaId, userId, now } = input;
  const publications: ActivityPublication[] = [];
  const result = await db.transaction(async (tx) => {
    const row = await loadBusinessArea(tx, companyId, areaId, { forUpdate: true });
    if (row.status === "archived") return { row, changed: false };
    if (await hasOpenRequest(tx, companyId, areaId)) {
      throw financeError("area_has_open_request", "Bu alanın açık bir bütçe kartı var; önce kartı cevaplayın");
    }
    const [updated] = await tx
      .update(businessAreas)
      .set({ status: "archived", archivedAt: now, updatedAt: now })
      .where(and(eq(businessAreas.companyId, companyId), eq(businessAreas.id, areaId)))
      .returning();
    if (!updated) throw financeError("not_found", "Alan bulunamadı");
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "business_finance.area_archived",
        entityType: "business_area",
        entityId: areaId,
        details: { areaId },
      },
      publications,
    );
    return { row: updated, changed: true };
  });
  for (const publication of publications) publishActivity(publication);
  return result;
}

/** Why an area cannot be deleted (`details.reason` of 409 `area_in_use`). */
export type BusinessAreaInUseReason = "not_draft" | "ledger_rows" | "budgets" | "decision_links" | "campaigns";

async function anyRow(query: PromiseLike<readonly unknown[]>): Promise<boolean> {
  return (await query).length > 0;
}

async function areaInUseReason(executor: FinanceDbExecutor, companyId: string, area: BusinessAreaRow): Promise<BusinessAreaInUseReason | null> {
  if (area.status !== "draft") return "not_draft";
  // Voided rows count too: they stay visible in Kayıtlar with their area.
  const ledgerRows = executor
    .select({ id: businessLedgerEntries.id })
    .from(businessLedgerEntries)
    .where(and(eq(businessLedgerEntries.companyId, companyId), eq(businessLedgerEntries.areaId, area.id)))
    .limit(1);
  if (await anyRow(ledgerRows)) return "ledger_rows";
  const otherBudgets = executor
    .select({ id: businessBudgets.id })
    .from(businessBudgets)
    .where(and(eq(businessBudgets.companyId, companyId), eq(businessBudgets.areaId, area.id), ne(businessBudgets.status, "draft")))
    .limit(1);
  if (await anyRow(otherBudgets)) return "budgets";
  const areaBudgets = executor
    .select({ id: businessBudgets.id })
    .from(businessBudgets)
    .where(and(eq(businessBudgets.companyId, companyId), eq(businessBudgets.areaId, area.id)));
  const links = executor
    .select({ id: businessDecisionLinks.id })
    .from(businessDecisionLinks)
    .where(
      and(
        eq(businessDecisionLinks.companyId, companyId),
        or(eq(businessDecisionLinks.areaId, area.id), inArray(businessDecisionLinks.budgetId, areaBudgets)),
      ),
    )
    .limit(1);
  if (await anyRow(links)) return "decision_links";
  const campaigns = executor
    .select({ id: businessCampaigns.id })
    .from(businessCampaigns)
    .where(and(eq(businessCampaigns.companyId, companyId), eq(businessCampaigns.areaId, area.id)))
    .limit(1);
  if (await anyRow(campaigns)) return "campaigns";
  return null;
}

/**
 * `DELETE /areas/:areaId` (§6.3.1): only a `draft` with no ledger row (voided ones included), no budget other than
 * drafts, no decision card and no mapped campaign (the last two decided in the build, 2026-11-29: deleting would cut a
 * card or a phase-2 mapping from its area; archiving stays possible). Its budget drafts are deleted with it, and its key
 * is free again. 409 `area_in_use` with `details.reason` (`BusinessAreaInUseReason`). Activity
 * `business_finance.area_deleted` `{ areaId, key }`.
 */
export async function deleteBusinessArea(
  db: Db,
  input: { companyId: string; areaId: string; userId: string },
): Promise<void> {
  const { companyId, areaId, userId } = input;
  const publications: ActivityPublication[] = [];
  await db.transaction(async (tx) => {
    const row = await loadBusinessArea(tx, companyId, areaId, { forUpdate: true });
    const reason = await areaInUseReason(tx, companyId, row);
    if (reason) {
      throw financeError("area_in_use", "Bu alan kullanılıyor; silinemez, arşivlenebilir", { reason });
    }
    await tx
      .delete(businessBudgets)
      .where(
        and(eq(businessBudgets.companyId, companyId), eq(businessBudgets.areaId, areaId), eq(businessBudgets.status, "draft")),
      );
    await tx.delete(businessAreas).where(and(eq(businessAreas.companyId, companyId), eq(businessAreas.id, areaId)));
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "business_finance.area_deleted",
        entityType: "business_area",
        entityId: areaId,
        details: { areaId, key: row.key },
      },
      publications,
    );
  });
  for (const publication of publications) publishActivity(publication);
}

/**
 * The products a template creates areas for: the company's projects that are not archived and not private (a personal
 * "My private tasks" project or a confidential one is no product, and an area's product name is shown to marketing
 * deciders and authorized agents), sorted by name in Turkish order, then id.
 */
async function templateProducts(executor: FinanceDbExecutor, companyId: string): Promise<Array<{ id: string; name: string }>> {
  const rows = await executor
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(
      and(
        eq(projects.companyId, companyId),
        isNull(projects.archivedAt),
        eq(projects.visibility, "open"),
        isNull(projects.personalOwnerUserId),
      ),
    );
  return rows.sort((a, b) => a.name.localeCompare(b.name, "tr") || a.id.localeCompare(b.id));
}

/**
 * `POST /areas/apply-template` (§6.3.1): the areas of `businessAreaTemplateItems` for the company's products
 * (`templateProducts`), each a draft, in the template's order after every existing area. An item is skipped (its key goes
 * to `skipped`) when any area of the company holds its key, archived ones included (the doc's rule; an archived area is
 * not brought back), or when a live area of the same channel and product exists (decided in the build, 2026-11-29: after a
 * product was renamed, or next to an area the owner made by hand, applying again adds no second area, and the ledger's
 * default area of a channel and product, §6.6.6, stays single). Applying it again therefore creates nothing. The ad spend
 * that has no area yet joins the new area of its channel and product in the same transaction (decision B). Activity
 * `business_finance.areas_template_applied` `{ created }` on the company, plus `attachedEntries` (a count) when rows
 * joined, only when something was created.
 */
export async function applyBusinessAreaTemplate(
  db: Db,
  input: { companyId: string; userId: string; template: BusinessAreaTemplate; now: Date },
): Promise<{ created: BusinessAreaRow[]; skipped: string[] }> {
  const { companyId, userId, template, now } = input;
  const publications: ActivityPublication[] = [];
  const result = await db.transaction(async (tx) => {
    await lockCompanyAreas(tx, companyId);
    const items = businessAreaTemplateItems(template, await templateProducts(tx, companyId));
    const existing = await tx
      .select({ key: businessAreas.key, channel: businessAreas.channel, projectId: businessAreas.projectId, status: businessAreas.status })
      .from(businessAreas)
      .where(eq(businessAreas.companyId, companyId));
    const keys = new Set(existing.map((area) => area.key));
    const pair = (channel: string, projectId: string | null) => `${channel}|${projectId ?? ""}`;
    const livePairs = new Set(existing.filter((area) => area.status !== "archived").map((area) => pair(area.channel, area.projectId)));
    const toCreate = items.filter((item) => !keys.has(item.key) && !livePairs.has(pair(item.channel, item.projectId)));
    const skipped = items.filter((item) => !toCreate.includes(item)).map((item) => item.key);
    if (toCreate.length === 0) return { created: [] as BusinessAreaRow[], skipped };
    const base = await nextSortOrder(tx, companyId);
    let created: BusinessAreaRow[];
    try {
      created = await tx
        .insert(businessAreas)
        .values(
          toCreate.map((item, index) => ({
            companyId,
            key: item.key,
            name: item.name,
            channel: item.channel,
            projectId: item.projectId,
            departmentId: null,
            returnMeasure: BUSINESS_AREA_DEFAULT_RETURN_MEASURE[item.channel],
            returnTargetRatio: null,
            status: "draft",
            sortOrder: Math.min(base + index, AREA_SORT_ORDER_MAX),
            createdByUserId: userId,
            createdAt: now,
            updatedAt: now,
          })),
        )
        .returning();
    } catch (error) {
      if (isUniqueViolation(error, AREA_KEY_UNIQUE_INDEX)) areaKeyTaken();
      throw error;
    }
    const order = new Map(toCreate.map((item, index) => [item.key, index]));
    created.sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0));
    const attached = await attachedEntries(tx, companyId, created, now);
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "business_finance.areas_template_applied",
        entityType: "business_area",
        entityId: companyId,
        details: { created: created.length, ...attached },
      },
      publications,
    );
    return { created, skipped };
  });
  for (const publication of publications) publishActivity(publication);
  return result;
}
