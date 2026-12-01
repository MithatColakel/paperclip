/**
 * Fork (finance): the ledger writes of Kayıtlar (doc/business-finance.md §6.3.2): the owner's manual expense or income
 * entry (`POST /entries`) and the void with an optional replacement (`POST /entries/:entryId/void`). Rows are never
 * deleted: a wrong row is voided (it stays visible and counts nowhere) and its replacement is a new row that names it.
 *
 * Rules, in this order, after the strict body (400): the four subscription categories come from sources only (422
 * `category_not_manual`, except a replacement that keeps the voided row's category); marketing categories need an
 * area (422 `area_required`) of a channel the category allows (422 `area_channel_mismatch`), other categories refuse
 * one (422 `area_not_allowed`); "Her ay tekrarlansın" needs "Kimden" (422 `vendor_required`); every link is checked in
 * the company (404 when missing, 422 `link_not_in_company` for another company's), an archived area takes no new money
 * (409 `area_archived`, except a replacement on the voided row's own area) and the invoice is a PDF, JPEG or PNG asset
 * of the company (400 otherwise); a day in a closed month needs `adjustsMonth` and is then booked on the first day of
 * the first open month as a prior-period adjustment (409 `month_closed` otherwise; phase 3's month close closes months,
 * and both writes hold the company's month lock shared, `month-locks.ts`, so a month never closes under them);
 * a non-USD amount keeps its currency and is converted with the day's rate, else the last known one (estimated), else
 * 422 `fx_rate_missing` (§3.5). "Kesin" (`final`) is the owner's statement that the invoice or store report is in
 * hand (H7): only these person-typed rows may carry it; source rows stay estimated until the month close.
 *
 * Activity (H11: no amounts, vendor names or notes): `business_finance.entry_created { entryId, direction, category,
 * day, recurring }` and `business_finance.entry_voided { entryId, replacementId }`.
 *
 * Fork (finance) AdMob and DigitalOcean (2026-12-01, design note §2.4): a new entry on a day a connected AdMob source owns
 * (`in_app_ads` of its product) or a DigitalOcean source owns (`servers` of its replaced recurring key) answers 409
 * `source_covers_entry` (`source-coverage.ts`); replacements stay the way to correct a source's row, and a replacement
 * that is new money for a covered day (it does not correct the covering source's own row) is refused the same way.
 */
import { randomUUID } from "node:crypto";
import { and, eq, gte } from "drizzle-orm";
import {
  assets,
  businessAreas,
  businessLedgerEntries,
  businessMonthCloses,
  projects,
  roadmapItems,
  type Db,
} from "@paperclipai/db";
import {
  BUSINESS_REPORTING_CURRENCY,
  businessCategoryAllowsChannel,
  businessCategoryMeta,
  businessMonthOfDay,
  businessRecurringKey,
  centsToUnits,
  majorToCents,
  multiplyCentsByRate,
  unitsToCents,
  type BusinessAreaChannel,
  type BusinessDay,
  type BusinessEntryCreateBody,
  type BusinessEntryVoidBody,
  type BusinessEntryVoidResult,
  type BusinessLedgerEntryView,
  type BusinessMonth,
} from "@paperclipai/shared";
import { isUniqueViolation } from "../../db-errors.js";
import { HttpError } from "../../errors.js";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { financeError } from "./access.js";
import { lockBusinessFxRates, rateFor } from "./fx.js";
import { loadBusinessEntryView } from "./ledger.js";
import { lockBusinessMonths, priorPeriodBookingDay } from "./month-locks.js";
import { assertEntryNotCovered } from "./source-coverage.js";
import type { FinanceDbExecutor, FinanceTx } from "./sources.js";

/** Invoice files a manual entry may name (§6.3.2): uploaded through the company asset route. */
export const BUSINESS_ENTRY_ATTACHMENT_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;

type LedgerRow = typeof businessLedgerEntries.$inferSelect;
type LedgerInsert = typeof businessLedgerEntries.$inferInsert;
type LinkTable = typeof projects | typeof roadmapItems;

/** Closed months of the company from `month` on (phase 3 closes them; `business_month_closes.state = 'closed'`). */
async function closedMonthsFrom(executor: FinanceDbExecutor, companyId: string, month: BusinessMonth): Promise<Set<BusinessMonth>> {
  const rows = await executor
    .select({ month: businessMonthCloses.month })
    .from(businessMonthCloses)
    .where(and(eq(businessMonthCloses.companyId, companyId), eq(businessMonthCloses.state, "closed"), gte(businessMonthCloses.month, month)));
  return new Set(rows.map((row) => row.month));
}

/**
 * Where a row of `day` is booked (§6.3.2): its own day while the month is open (`adjustsMonth` is then refused,
 * 400); in a closed month only with `adjustsMonth` naming that month, on the first day of the first open month after
 * it, as a prior-period adjustment (13.3 item 27); otherwise 409 `month_closed`.
 */
async function bookingFor(
  executor: FinanceDbExecutor,
  companyId: string,
  day: BusinessDay,
  adjustsMonth: BusinessMonth | undefined,
): Promise<{ day: BusinessDay; adjustsMonth: BusinessMonth | null; adjustment: boolean }> {
  const month = businessMonthOfDay(day);
  const closed = await closedMonthsFrom(executor, companyId, month);
  if (!closed.has(month)) {
    if (adjustsMonth !== undefined) {
      throw new HttpError(400, "adjustsMonth yalnız kapanmış bir ayın düzeltmesinde gönderilir", { field: "adjustsMonth" });
    }
    return { day, adjustsMonth: null, adjustment: false };
  }
  if (adjustsMonth === undefined) {
    throw financeError("month_closed", "Bu ay kapandı; kapanmış ayın düzeltmesi düzeltilen ay belirtilerek girilir", { month });
  }
  if (adjustsMonth !== month) {
    throw new HttpError(400, "adjustsMonth, kaydın gününün kapanmış ayı olmalı", { field: "adjustsMonth" });
  }
  // Fork (finance, phase 3): the one rule of the batch writer and the rate recompute (`month-locks.ts`).
  return { day: priorPeriodBookingDay(month, closed), adjustsMonth: month, adjustment: true };
}

/** A product or campaign link: 404 when missing, 422 `link_not_in_company` when it belongs to another company (§2.2). */
async function assertLinkInCompany(
  executor: FinanceDbExecutor,
  table: LinkTable,
  id: string,
  companyId: string,
  field: "projectId" | "roadmapItemId",
): Promise<void> {
  const [row] = await executor.select({ companyId: table.companyId }).from(table).where(eq(table.id, id));
  const label = field === "projectId" ? "Ürün" : "Kampanya";
  if (!row) throw financeError("not_found", `${label} bulunamadı`, { field });
  if (row.companyId !== companyId) throw financeError("link_not_in_company", `${label} bu şirkete ait değil`, { field });
}

/** The invoice: a company asset (404 / 422 `link_not_in_company`) that is a PDF, JPEG or PNG (400 otherwise). */
async function assertInvoiceAsset(executor: FinanceDbExecutor, assetId: string, companyId: string): Promise<void> {
  const [asset] = await executor.select({ companyId: assets.companyId, contentType: assets.contentType }).from(assets).where(eq(assets.id, assetId));
  if (!asset) throw financeError("not_found", "Fatura eki bulunamadı", { field: "attachmentAssetId" });
  if (asset.companyId !== companyId) throw financeError("link_not_in_company", "Fatura eki bu şirkete ait değil", { field: "attachmentAssetId" });
  const type = asset.contentType.split(";")[0]!.trim().toLowerCase();
  if (!(BUSINESS_ENTRY_ATTACHMENT_TYPES as readonly string[]).includes(type)) {
    throw new HttpError(400, "Fatura eki PDF, JPG ya da PNG olmalı", { field: "attachmentAssetId", contentType: type });
  }
}

/**
 * The row a person's entry becomes, after every rule of the file comment. A replacement (`replaces`) may keep the
 * voided row's category even when it is not a manual one; the links the body leaves out (area for a marketing
 * category, product, campaign) and, when the category stays, the source-only fields (ad campaign, country,
 * subscription kind, acquisition) are taken from the voided row. A new entry's product defaults to its area's product.
 * Amounts are typed positive; the three deduction categories are stored negative (§2.4.3).
 */
async function planEntry(
  tx: FinanceTx,
  input: { companyId: string; userId: string; body: BusinessEntryCreateBody; now: Date; replaces: LedgerRow | null },
): Promise<LedgerInsert & { id: string }> {
  const { companyId, userId, body, now, replaces } = input;
  const category = body.category;
  const meta = businessCategoryMeta(category);
  const keepsCategory = replaces !== null && replaces.category === category;
  if (!meta.manual && !keepsCategory) {
    throw financeError("category_not_manual", "Bu kalem elle girilmez; kaynaktan gelir", { category });
  }
  const marketing = meta.marketing === true;
  const areaId = body.areaId !== undefined ? body.areaId : replaces && marketing ? replaces.areaId : null;
  if (marketing && !areaId) throw financeError("area_required", "Pazarlama gideri bir alana yazılır; alan seç", { category });
  if (!marketing && areaId) throw financeError("area_not_allowed", "Bu kalem bir pazarlama alanına yazılmaz", { category });
  const vendor = body.vendor?.trim() ? body.vendor.trim() : null;
  const recurring = body.recurring === true;
  if (recurring && !vendor) throw financeError("vendor_required", "Her ay tekrarlanan gider için Kimden alanı gerekli", { field: "vendor" });

  let areaProjectId: string | null = null;
  if (areaId) {
    const [area] = await tx
      .select({ companyId: businessAreas.companyId, channel: businessAreas.channel, status: businessAreas.status, projectId: businessAreas.projectId })
      .from(businessAreas)
      .where(eq(businessAreas.id, areaId));
    if (!area) throw financeError("not_found", "Alan bulunamadı", { field: "areaId" });
    if (area.companyId !== companyId) throw financeError("link_not_in_company", "Alan bu şirkete ait değil", { field: "areaId" });
    if (!businessCategoryAllowsChannel(category, area.channel as BusinessAreaChannel)) {
      throw financeError("area_channel_mismatch", "Bu kalem bu alanın kanalına yazılmaz", { category, channel: area.channel });
    }
    if (area.status === "archived" && replaces?.areaId !== areaId) throw financeError("area_archived", "Bu alan arşivlendi; yeni gider yazılmaz");
    areaProjectId = area.projectId;
  }
  const projectId = body.projectId !== undefined ? body.projectId : replaces ? replaces.projectId : areaProjectId;
  if (projectId) await assertLinkInCompany(tx, projects, projectId, companyId, "projectId");
  const roadmapItemId = body.roadmapItemId !== undefined ? body.roadmapItemId : replaces?.roadmapItemId ?? null;
  if (roadmapItemId) await assertLinkInCompany(tx, roadmapItems, roadmapItemId, companyId, "roadmapItemId");
  const attachmentAssetId = body.attachmentAssetId ?? null;
  if (attachmentAssetId) await assertInvoiceAsset(tx, attachmentAssetId, companyId);

  const booking = await bookingFor(tx, companyId, body.day, body.adjustsMonth);
  const magnitude = majorToCents(body.amount);
  const amountCents = meta.sign === -1 ? unitsToCents(-centsToUnits(magnitude)) : magnitude;
  const fx = await rateFor(tx, companyId, body.currency, booking.day);
  if (!fx) {
    throw financeError("fx_rate_missing", "Bu para birimi için o gün ya da öncesinde kur yok; önce Ayarlar › Kurlar'dan kur gir", {
      currency: body.currency,
      day: booking.day,
    });
  }
  const id = randomUUID();
  return {
    id,
    companyId,
    day: booking.day,
    direction: meta.direction,
    category,
    entryKind: booking.adjustment ? "prior_period_adjustment" : replaces ? "replacement" : "manual",
    areaId,
    projectId,
    roadmapItemId,
    businessCampaignId: keepsCategory ? replaces.businessCampaignId : null,
    country: keepsCategory ? replaces.country : null,
    subscriptionKind: keepsCategory ? replaces.subscriptionKind : null,
    acquisition: keepsCategory ? replaces.acquisition : null,
    sourceId: null,
    amountCents,
    currency: body.currency,
    fxRate: fx.rate,
    fxRateDay: fx.rateDay,
    fxEstimated: fx.estimated,
    usdCents: multiplyCentsByRate(amountCents, fx.rate),
    certainty: body.certainty,
    // Never a `src:` key, so a source's re-sent window can neither match nor zero it (§6.6.5).
    dedupeKey: replaces ? `replacement:${replaces.id}` : `manual:${id}`,
    writerKind: "user",
    enteredByUserId: userId,
    sourceKeyId: null,
    batchKey: null,
    vendor,
    note: body.note?.trim() ? body.note.trim() : null,
    attachmentAssetId,
    recurring,
    recurringKey: recurring && vendor ? businessRecurringKey(category, vendor) : null,
    revision: 1,
    revisionHistory: [],
    firstReceivedAt: now,
    replacesEntryId: replaces?.id ?? null,
    adjustsMonth: booking.adjustsMonth,
    createdAt: now,
    updatedAt: now,
  };
}

/** The source whose row a void corrects: the voided row's own, or the first row of its replacement chain's; else null. */
async function chainRootSourceId(
  tx: FinanceTx,
  companyId: string,
  row: { sourceId: string | null; replacesEntryId: string | null },
): Promise<string | null> {
  let current: { sourceId: string | null; replacesEntryId: string | null } | undefined = row;
  for (let depth = 0; current && depth < 20; depth++) {
    if (current.sourceId) return current.sourceId;
    if (!current.replacesEntryId) return null;
    [current] = await tx
      .select({ sourceId: businessLedgerEntries.sourceId, replacesEntryId: businessLedgerEntries.replacesEntryId })
      .from(businessLedgerEntries)
      .where(and(eq(businessLedgerEntries.companyId, companyId), eq(businessLedgerEntries.id, current.replacesEntryId)));
  }
  return null;
}

/** `POST /entries` (owner): one manual expense or income row; 201 with its view. */
export async function createBusinessEntry(
  db: Db,
  input: { companyId: string; userId: string; body: BusinessEntryCreateBody; now: Date },
): Promise<BusinessLedgerEntryView> {
  const { companyId, userId, now } = input;
  const publications: ActivityPublication[] = [];
  const entryId = await db.transaction(async (tx) => {
    // Fork (finance, phase 3): the month lock (shared) before the closed-month check and the rate lock.
    await lockBusinessMonths(tx, companyId, "read");
    const row = await planEntry(tx, { companyId, userId, body: input.body, now, replaces: null });
    // Fork (finance) AdMob and DigitalOcean (design note §2.4): a day a connected source owns is never typed again
    // (409 `source_covers_entry`); a correction is a void with a replacement.
    await assertEntryNotCovered(tx, companyId, { category: input.body.category, day: input.body.day, projectId: row.projectId ?? null, vendor: row.vendor ?? null });
    await tx.insert(businessLedgerEntries).values(row);
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "business_finance.entry_created",
        entityType: "business_ledger_entry",
        entityId: row.id,
        details: { entryId: row.id, direction: row.direction, category: row.category, day: row.day, recurring: row.recurring === true },
      },
      publications,
    );
    return row.id;
  });
  for (const publication of publications) publishActivity(publication);
  return loadBusinessEntryView(db, companyId, entryId);
}

/**
 * `POST /entries/:entryId/void` (owner): voids the row (any kind, source rows included: a wrong provider figure, or
 * rows a leaked device key wrote) and inserts the optional replacement in the same transaction. 404 for a missing or
 * another company's entry, 409 `entry_already_voided`, 409 `month_closed` for a row of a closed month. The voided row
 * keeps its values; a later re-send of the same source day leaves it voided (§6.6.6).
 */
export async function voidBusinessEntry(
  db: Db,
  input: { companyId: string; userId: string; entryId: string; body: BusinessEntryVoidBody; now: Date },
): Promise<BusinessEntryVoidResult> {
  const { companyId, userId, entryId, body, now } = input;
  const publications: ActivityPublication[] = [];
  const replacementId = await db.transaction(async (tx) => {
    // Fork (finance, phase 3): the month lock (shared) first, so the row's month cannot close between the check and the void.
    await lockBusinessMonths(tx, companyId, "read");
    // The currency lock before the row lock: `PUT /fx-rates` holds the first while it updates rows (fx.ts).
    const currency = body.replacement?.currency;
    if (currency && currency !== BUSINESS_REPORTING_CURRENCY) await lockBusinessFxRates(tx, companyId, currency, "read");
    const [row] = await tx
      .select()
      .from(businessLedgerEntries)
      .where(and(eq(businessLedgerEntries.companyId, companyId), eq(businessLedgerEntries.id, entryId)))
      .for("update");
    if (!row) throw financeError("not_found", "Kayıt bulunamadı");
    if (row.voidedAt) throw financeError("entry_already_voided", "Bu kayıt zaten iptal edildi");
    const month = businessMonthOfDay(row.day);
    if ((await closedMonthsFrom(tx, companyId, month)).has(month)) {
      throw financeError("month_closed", "Bu kaydın ayı kapandı; kayıt iptal edilemez", { month });
    }
    const replacement = body.replacement ? await planEntry(tx, { companyId, userId, body: body.replacement, now, replaces: row }) : null;
    // Fork (finance) AdMob and DigitalOcean (design note §2.4): a replacement is new money unless it corrects the covering
    // source's own row (the voided row, or the first row of its replacement chain, is that source's).
    if (replacement && body.replacement) {
      await assertEntryNotCovered(
        tx,
        companyId,
        { category: body.replacement.category, day: body.replacement.day, projectId: replacement.projectId ?? null, vendor: replacement.vendor ?? null },
        { exceptSourceId: await chainRootSourceId(tx, companyId, row) },
      );
    }
    await tx
      .update(businessLedgerEntries)
      .set({ voidedAt: now, voidedByUserId: userId, voidReason: body.reason, updatedAt: now })
      .where(and(eq(businessLedgerEntries.companyId, companyId), eq(businessLedgerEntries.id, row.id)));
    if (replacement) {
      try {
        await tx.insert(businessLedgerEntries).values(replacement);
      } catch (error) {
        if (isUniqueViolation(error)) throw financeError("entry_already_voided", "Bu kayıt zaten iptal edildi");
        throw error;
      }
    }
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "business_finance.entry_voided",
        entityType: "business_ledger_entry",
        entityId: row.id,
        details: { entryId: row.id, replacementId: replacement?.id ?? null },
      },
      publications,
    );
    return replacement?.id ?? null;
  });
  for (const publication of publications) publishActivity(publication);
  const voided = await loadBusinessEntryView(db, companyId, entryId);
  const replacement = replacementId ? await loadBusinessEntryView(db, companyId, replacementId) : null;
  return { voided, replacement };
}
