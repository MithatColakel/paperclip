/**
 * Fork (finance): the campaign "Para" tab's money settings, `PUT /roadmap-items/:roadmapItemId/money-settings`
 * (doc/business-finance.md §4.9, §6.4). Split out of `campaign-money.ts`, which reads (both stay under the 1,000-line cap
 * of rules/pull-request-review.mdc, like `budgets.ts` and `budget-writes.ts`).
 *
 * - `screens` replaces the campaign's Adapty screens (≤ 10, each an Adapty source of this company): `business_campaigns`
 *   rows of kind `adapty_screen` (`screen_filter` = `placement_id`, `paywall_id` or `flow_id`, the label as the name,
 *   the source's product). A removed screen is unlinked (`roadmap_item_id` null), never deleted, so its revenue rows
 *   stay with it and mapping it again relinks them. One Adapty screen row belongs to one campaign (the unique index on
 *   company, source and external id): a screen another campaign holds is refused, because moving it would take that
 *   campaign's revenue history. Review 2, decision D: any change of a screen row (a corrected filter above all) sets its
 *   `mapped_at`, and the server pull reads the screen's days written before it again (`pull-returns.ts`).
 * - `targetRatio` sets (or with null clears) the campaign's own target on every live budget row (approved, requested,
 *   draft), so a later approval keeps it. Review 2, decision E: a campaign without a budget row keeps the target on a
 *   target-only row (a draft of 0 $ nobody drafted, `isBusinessCampaignTargetRow`): the money view shows it as the
 *   target with `budget: null`, and the campaign's first budget row takes it.
 *
 * Refusals: 404 `not_found` (an unknown source), 422 `link_not_in_company` (another company's source, a source that is
 * not Adapty, an archived one: `details.reason`), 422 `source_name_invalid` (a label that cleans to nothing), and 400s
 * without a code, the phase-1b precedent for refusals that would need new screen texts: a screen another campaign holds
 * (`details.reason: "screen_in_other_campaign"`, with that campaign's id) and an id that is an ad campaign of that source
 * (`not_a_screen`). One activity row per change with ids, a count and field names only (H11). Every query filters by
 * `company_id` (H5).
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { businessBudgets, businessCampaigns, businessDataSources } from "@paperclipai/db";
import { compareDecimal, normalizeCents, type BusinessCampaignMoneySettingsBody, type BusinessScreenFilter } from "@paperclipai/shared";
import { HttpError } from "../../errors.js";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { financeError } from "./access.js";
import { BUSINESS_CAMPAIGN_LIVE_BUDGET_STATUSES, loadBusinessCampaignItem } from "./campaign-money.js";
import { businessCampaignBudgetLockKey } from "./decision-hook.js";
import { cleanBusinessSourceName, type FinanceTx } from "./sources.js";

/** The advisory lock of one campaign's money settings (screens and target). */
export function businessCampaignMoneyLockKey(roadmapItemId: string): string {
  return `paperclip:business-finance:campaign-money:${roadmapItemId}`;
}
/**
 * The campaign budget subject lock every writer of a campaign's budget rows takes (drafts, the owner's approval, a
 * campaign budget request and its answer); the target write takes it too. One key, `decision-hook.ts` (phase-2
 * integration).
 */
const campaignBudgetLockKey = businessCampaignBudgetLockKey;

/** What `updateBusinessCampaignMoneySettings` changed: field names (`screens`, `targetRatio`) and the screens after it. */
export interface BusinessCampaignMoneySettingsResult {
  changed: Array<"screens" | "targetRatio">;
  screenCount: number;
}

/** A refused screen or target without a code (the phase-1b precedent: a code would need new screen texts). */
function settingsRefusal(message: string, details: Record<string, unknown>): HttpError {
  return new HttpError(400, message, details);
}

async function lockKey(tx: FinanceTx, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
}

/**
 * Checks every named source in order: 404 `not_found` for an unknown source, then 422 `link_not_in_company` for another
 * company's, a source that is not Adapty or an archived one (`details.reason`), each with `details.field: "screens"` and
 * the entry's `index`; then the labels, cleaned like source names (422 `source_name_invalid` when nothing remains).
 */
async function checkScreenEntries(
  tx: FinanceTx,
  companyId: string,
  screens: NonNullable<BusinessCampaignMoneySettingsBody["screens"]>,
): Promise<Array<{ sourceId: string; projectId: string | null; filter: BusinessScreenFilter; externalId: string; label: string }>> {
  const ids = [...new Set(screens.map((screen) => screen.sourceId.toLowerCase()))];
  const sources = ids.length === 0
    ? []
    : await tx
      .select({
        id: businessDataSources.id,
        companyId: businessDataSources.companyId,
        service: businessDataSources.service,
        projectId: businessDataSources.projectId,
        archivedAt: businessDataSources.archivedAt,
      })
      .from(businessDataSources)
      .where(inArray(businessDataSources.id, ids));
  const byId = new Map(sources.map((source) => [source.id, source] as const));
  screens.forEach((screen, index) => {
    if (!byId.has(screen.sourceId.toLowerCase())) throw financeError("not_found", "Kaynak bulunamadı", { field: "screens", index });
  });
  return screens.map((screen, index) => {
    const source = byId.get(screen.sourceId.toLowerCase())!;
    if (source.companyId !== companyId) {
      throw financeError("link_not_in_company", "Kaynak bu şirkete ait değil", { field: "screens", index, reason: "other_company" });
    }
    if (source.service !== "adapty") {
      throw financeError("link_not_in_company", "Ekran yalnız bu şirketin bir Adapty kaynağından seçilir", { field: "screens", index, reason: "not_adapty" });
    }
    if (source.archivedAt) {
      throw financeError("link_not_in_company", "Arşivlenmiş kaynağın ekranı seçilemez", { field: "screens", index, reason: "archived" });
    }
    const label = cleanBusinessSourceName(screen.label);
    if (!label) throw financeError("source_name_invalid", "Ekran adı yalnız kaldırılan karakterlerden oluşamaz", { field: "screens", index });
    return { sourceId: source.id, projectId: source.projectId, filter: screen.filter, externalId: screen.externalId, label };
  });
}

/** Replaces the campaign's screens (§6.4); true when a screen row was added, changed, relinked or unlinked. */
async function replaceScreens(
  tx: FinanceTx,
  input: {
    companyId: string;
    itemId: string;
    userId: string;
    now: Date;
    entries: Awaited<ReturnType<typeof checkScreenEntries>>;
  },
): Promise<boolean> {
  const { companyId, itemId, userId, now, entries } = input;
  const current = await tx
    .select()
    .from(businessCampaigns)
    .where(
      and(
        eq(businessCampaigns.companyId, companyId),
        eq(businessCampaigns.roadmapItemId, itemId),
        eq(businessCampaigns.kind, "adapty_screen"),
      ),
    )
    .for("update");
  let changed = false;
  const kept = new Set<string>();
  const mapped = { mappedByUserId: userId, mappedAt: now, updatedAt: now };
  for (const [index, entry] of entries.entries()) {
    const find = () =>
      tx
        .select()
        .from(businessCampaigns)
        .where(
          and(
            eq(businessCampaigns.companyId, companyId),
            eq(businessCampaigns.sourceId, entry.sourceId),
            eq(businessCampaigns.externalId, entry.externalId),
          ),
        )
        .for("update")
        .then((rows) => rows[0] ?? null);
    let row = await find();
    if (!row) {
      const [created] = await tx
        .insert(businessCampaigns)
        .values({
          companyId,
          sourceId: entry.sourceId,
          kind: "adapty_screen",
          externalId: entry.externalId,
          screenFilter: entry.filter,
          name: entry.label,
          channel: "adapty",
          projectId: entry.projectId,
          roadmapItemId: itemId,
          ...mapped,
          createdAt: now,
        })
        .onConflictDoNothing({ target: [businessCampaigns.companyId, businessCampaigns.sourceId, businessCampaigns.externalId] })
        .returning({ id: businessCampaigns.id });
      if (created) {
        kept.add(created.id);
        changed = true;
        continue;
      }
      // Another write created the row meanwhile: read it under its lock and decide as for an existing row.
      row = await find();
      if (!row) throw new Error("Screen row vanished after a conflicting insert");
    }
    if (row.kind !== "adapty_screen") {
      throw settingsRefusal("Bu kimlik bu kaynakta bir ekran değil", { field: "screens", index, reason: "not_a_screen" });
    }
    if (row.roadmapItemId !== null && row.roadmapItemId !== itemId) {
      throw settingsRefusal("Bu ekran başka bir kampanyaya bağlı; önce oradan çıkar", {
        field: "screens",
        index,
        reason: "screen_in_other_campaign",
        roadmapItemId: row.roadmapItemId,
      });
    }
    kept.add(row.id);
    if (row.roadmapItemId === itemId && row.screenFilter === entry.filter && row.name === entry.label) continue;
    await tx
      .update(businessCampaigns)
      .set({ screenFilter: entry.filter, name: entry.label, roadmapItemId: itemId, projectId: row.projectId ?? entry.projectId, ...mapped })
      .where(and(eq(businessCampaigns.companyId, companyId), eq(businessCampaigns.id, row.id)));
    changed = true;
  }
  // A removed screen is unlinked, never deleted: its revenue rows stay with it, and mapping it again relinks them.
  const removed = current.filter((row) => !kept.has(row.id)).map((row) => row.id);
  if (removed.length > 0) {
    await tx
      .update(businessCampaigns)
      .set({ roadmapItemId: null, ...mapped })
      .where(and(eq(businessCampaigns.companyId, companyId), inArray(businessCampaigns.id, removed)));
    changed = true;
  }
  return changed;
}

/**
 * Writes the campaign's own target on every live budget row (approved, requested, draft), under the campaign budget
 * lock, so a later approval keeps it; `updated_at` is left alone, because the screens compare a draft with an approval
 * by it. Review 2, decision E: a campaign without a live budget row gets a target-only row (a draft of 0 $ with no
 * drafter, requester or reason: `isBusinessCampaignTargetRow`), which keeps the target until the campaign's first budget
 * row takes it (a draft saved later reuses that row; a request or an approval copies its target). Clearing a target the
 * campaign never had writes nothing. True when a row changed or was added.
 */
async function writeTarget(
  tx: FinanceTx,
  input: { companyId: string; itemId: string; targetRatio: string | null; now: Date },
): Promise<boolean> {
  const { companyId, itemId, targetRatio, now } = input;
  await lockKey(tx, campaignBudgetLockKey(itemId));
  const rows = await tx
    .select({ id: businessBudgets.id, targetRatio: businessBudgets.targetRatio })
    .from(businessBudgets)
    .where(
      and(
        eq(businessBudgets.companyId, companyId),
        eq(businessBudgets.roadmapItemId, itemId),
        inArray(businessBudgets.status, BUSINESS_CAMPAIGN_LIVE_BUDGET_STATUSES),
      ),
    )
    .for("update");
  if (rows.length === 0) {
    if (targetRatio === null) return false;
    await tx.insert(businessBudgets).values({
      companyId,
      roadmapItemId: itemId,
      amountCents: normalizeCents("0"),
      status: "draft",
      targetRatio,
      createdAt: now,
      updatedAt: now,
    });
    return true;
  }
  const stale = rows.filter((row) =>
    targetRatio === null ? row.targetRatio !== null : row.targetRatio === null || compareDecimal(row.targetRatio, targetRatio) !== 0,
  );
  if (stale.length === 0) return false;
  await tx
    .update(businessBudgets)
    .set({ targetRatio })
    .where(and(eq(businessBudgets.companyId, companyId), inArray(businessBudgets.id, stale.map((row) => row.id))));
  return true;
}

/**
 * `PUT /roadmap-items/:roadmapItemId/money-settings` (§6.4), for an owner or a marketing decider (the route checks):
 * `screens` replaces the campaign's screens when sent, `targetRatio` sets (or with null clears) its own target when
 * sent. Order: the campaign's lock, the item (404), the sources and labels (404, 422), the screen rows (400 for a screen
 * another campaign holds), then the target (kept on a target-only row while the campaign has no budget row, decision E
 * of review 2). One activity row when something changed:
 * `business_finance.campaign_money_settings_updated` `{ roadmapItemId, screenCount, changed }`, never a label, an id of
 * Adapty or a ratio (H11).
 */
export async function updateBusinessCampaignMoneySettings(
  db: Db,
  input: { companyId: string; roadmapItemId: string; userId: string; body: BusinessCampaignMoneySettingsBody; now: Date },
): Promise<BusinessCampaignMoneySettingsResult> {
  const { companyId, roadmapItemId, userId, body, now } = input;
  const publications: ActivityPublication[] = [];
  const result = await db.transaction(async (tx) => {
    await lockKey(tx, businessCampaignMoneyLockKey(roadmapItemId));
    const item = await loadBusinessCampaignItem(tx, companyId, roadmapItemId);
    const changed: BusinessCampaignMoneySettingsResult["changed"] = [];
    if (body.screens !== undefined) {
      const entries = await checkScreenEntries(tx, companyId, body.screens);
      if (await replaceScreens(tx, { companyId, itemId: item.id, userId, now, entries })) changed.push("screens");
    }
    if (body.targetRatio !== undefined) {
      if (await writeTarget(tx, { companyId, itemId: item.id, targetRatio: body.targetRatio, now })) changed.push("targetRatio");
    }
    const screenCount = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(businessCampaigns)
      .where(
        and(
          eq(businessCampaigns.companyId, companyId),
          eq(businessCampaigns.roadmapItemId, item.id),
          eq(businessCampaigns.kind, "adapty_screen"),
        ),
      )
      .then((rows) => Number(rows[0]?.count ?? 0));
    if (changed.length > 0) {
      await logActivity(
        tx as unknown as Db,
        {
          companyId,
          actorType: "user",
          actorId: userId,
          action: "business_finance.campaign_money_settings_updated",
          entityType: "roadmap_item",
          entityId: item.id,
          details: { roadmapItemId: item.id, screenCount, changed },
        },
        publications,
      );
    }
    return { changed, screenCount };
  });
  for (const publication of publications) publishActivity(publication);
  return result;
}
