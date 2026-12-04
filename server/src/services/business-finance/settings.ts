/**
 * Fork (finance): the module switch and its settings (doc/business-finance.md §6.2.1–§6.2.3, §2.3.1).
 *
 * - `buildFinanceSettingsView`: `GET /settings` (a company without a row reads as the defaults).
 * - `updateFinanceSettings`: `PUT /settings` with its 422 codes; a time-zone change moves the waiting daily
 *   deadlines of the company's connected server-pull sources and notifies the pull queue first (§8.6).
 * - `enableBusinessFinance` / `disableBusinessFinance`: `POST /enable` (idempotent; creates the default
 *   sources) and `POST /disable`, both notifying the pull queue (eligibility changes, §8.2).
 * - `enableBusinessFinanceByDefault`: the same switch made by the system for every new company (owner 2026-11-30).
 * - `computeFinanceAccessCounts`: the `GET /access` counts for owners and marketing deciders.
 *
 * Activity rows carry field names only (`{ changed }`), never values, amounts or names (H11).
 */
import { and, eq, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agents,
  businessAreas,
  businessBudgets,
  businessDataSources,
  businessDecisionLinks,
  businessFinanceSettings,
} from "@paperclipai/db";
import {
  BUSINESS_FINANCE_SETTINGS_DEFAULTS,
  BUSINESS_REPORTING_CURRENCY,
  businessCashSettingsSchema,
  businessMonthOfDay,
  businessVerdictThresholdsValid,
  compareDecimal,
  isBusinessTimeZone,
  localDay,
  normalizeCents,
  type BusinessCashSettings,
  type BusinessFinanceSettings,
  type BusinessFinanceSettingsUpdate,
  type BusinessIncomeBasis,
  type BusinessVerdictDays,
} from "@paperclipai/shared";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { safeErrorCodes } from "../../db-errors.js";
import { logger } from "../../middleware/logger.js";
import {
  financeEnabled,
  financeError,
  type BusinessFinanceAccessCounts,
  type BusinessFinanceSettingsRow,
  type FinanceViewer,
} from "./access.js";
// Fork (finance, phase 1b): the Bütçe loader gives the `areasOver` count of `GET /access`.
import { loadBusinessBudgetMonth } from "./budgets.js";
import { resolveBusinessCampaignAgent } from "./campaign-agent.js";
import { notifyBusinessPullSchedule } from "./pull-notifications.js";
import {
  canonicalTimeZone,
  countSourcesNeedingAttention,
  ensureDefaultSources,
  financeTimeZone,
  rescheduledDailyPull,
  type FinanceDbExecutor,
} from "./sources.js";

type FinanceTx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type SettingsInsert = typeof businessFinanceSettings.$inferInsert;

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

/** The current month of the finance time zone (the month of today, not of yesterday). */
export function currentFinanceMonth(settings: Pick<BusinessFinanceSettingsRow, "timeZone"> | null, now: Date): string {
  return businessMonthOfDay(localDay(now, financeTimeZone(settings)));
}

function settingsFields(companyId: string, row: BusinessFinanceSettingsRow | null): Omit<BusinessFinanceSettings, "setup" | "agentReaders" | "campaignAgent"> {
  const d = BUSINESS_FINANCE_SETTINGS_DEFAULTS;
  if (!row) {
    return {
      companyId,
      enabledAt: null,
      enabledByUserId: null,
      reportingCurrency: BUSINESS_REPORTING_CURRENCY,
      timeZone: d.timeZone,
      incomeBasis: d.incomeBasis,
      includeSalaries: d.includeSalaries,
      includeFixedCosts: d.includeFixedCosts,
      verdictDays: d.verdictDays,
      verdictProfitableMin: d.verdictProfitableMin,
      verdictBorderlineMin: d.verdictBorderlineMin,
      earlyAgeDays: d.earlyAgeDays,
      earlySpendMinCents: d.earlySpendMinCents,
      budgetWarnPercent: d.budgetWarnPercent,
      budgetWarnEnabled: d.budgetWarnEnabled,
      overrunCardsEnabled: d.overrunCardsEnabled,
      lateSourceWarningEnabled: d.lateSourceWarningEnabled,
      stopCardSuggestionsEnabled: d.stopCardSuggestionsEnabled,
      forecastTargetRatio: d.forecastTargetRatio,
      forecastKeepPercent: d.forecastKeepPercent,
      forecastStopPercent: d.forecastStopPercent,
      agentReaderIds: [],
      campaignAgentId: null,
      targetConfirmedAt: null,
      cashSettings: {},
      cashBalanceCents: null,
      cashBalanceDay: null,
      cashBalanceEnteredByUserId: null,
      deviceKitVersion: null,
      deviceKitSha256: null,
      createdAt: null,
      updatedAt: null,
    };
  }
  return {
    companyId,
    enabledAt: iso(row.enabledAt),
    enabledByUserId: row.enabledByUserId,
    reportingCurrency: BUSINESS_REPORTING_CURRENCY,
    timeZone: row.timeZone,
    incomeBasis: row.incomeBasis as BusinessIncomeBasis,
    includeSalaries: row.includeSalaries,
    includeFixedCosts: row.includeFixedCosts,
    verdictDays: row.verdictDays as BusinessVerdictDays,
    verdictProfitableMin: row.verdictProfitableMin,
    verdictBorderlineMin: row.verdictBorderlineMin,
    earlyAgeDays: row.earlyAgeDays,
    earlySpendMinCents: normalizeCents(row.earlySpendMinCents),
    budgetWarnPercent: row.budgetWarnPercent,
    budgetWarnEnabled: row.budgetWarnEnabled,
    overrunCardsEnabled: row.overrunCardsEnabled,
    lateSourceWarningEnabled: row.lateSourceWarningEnabled,
    stopCardSuggestionsEnabled: row.stopCardSuggestionsEnabled,
    forecastTargetRatio: row.forecastTargetRatio,
    forecastKeepPercent: row.forecastKeepPercent,
    forecastStopPercent: row.forecastStopPercent,
    agentReaderIds: [...(row.agentReaderIds ?? [])],
    campaignAgentId: row.campaignAgentId ?? null,
    targetConfirmedAt: iso(row.targetConfirmedAt),
    cashSettings: { ...(row.cashSettings ?? {}) },
    cashBalanceCents: row.cashBalanceCents === null ? null : normalizeCents(row.cashBalanceCents),
    cashBalanceDay: row.cashBalanceDay,
    cashBalanceEnteredByUserId: row.cashBalanceEnteredByUserId,
    deviceKitVersion: row.deviceKitVersion,
    deviceKitSha256: row.deviceKitSha256,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

/**
 * Kurulum's progress (§6.2.2 `setup`): any non-archived area; pull and device sources (stored `connected` /
 * all non-archived); an approved area budget in effect this month (this month's or an earlier one that carries
 * over, §4.3 item 1); the return target saved.
 */
async function setupState(
  executor: FinanceDbExecutor,
  companyId: string,
  row: BusinessFinanceSettingsRow | null,
  now: Date,
): Promise<BusinessFinanceSettings["setup"]> {
  const month = currentFinanceMonth(row, now);
  const area = await executor
    .select({ id: businessAreas.id })
    .from(businessAreas)
    .where(and(eq(businessAreas.companyId, companyId), ne(businessAreas.status, "archived")))
    .limit(1)
    .then((rows) => rows[0] ?? null);
  const sources = await executor
    .select({ status: businessDataSources.connectionStatus, count: sql<number>`count(*)::int` })
    .from(businessDataSources)
    .where(
      and(
        eq(businessDataSources.companyId, companyId),
        isNull(businessDataSources.archivedAt),
        inArray(businessDataSources.mode, ["server_pull", "device_push"]),
      ),
    )
    .groupBy(businessDataSources.connectionStatus);
  const budget = await executor
    .select({ id: businessBudgets.id })
    .from(businessBudgets)
    .innerJoin(
      businessAreas,
      and(eq(businessAreas.id, businessBudgets.areaId), eq(businessAreas.companyId, companyId), ne(businessAreas.status, "archived")),
    )
    .where(
      and(
        eq(businessBudgets.companyId, companyId),
        eq(businessBudgets.status, "approved"),
        isNotNull(businessBudgets.areaId),
        lte(businessBudgets.month, month),
      ),
    )
    .limit(1)
    .then((rows) => rows[0] ?? null);
  return {
    areas: Boolean(area),
    sourcesConnected: sources.filter((entry) => entry.status === "connected").reduce((sum, entry) => sum + Number(entry.count), 0),
    sourcesTotal: sources.reduce((sum, entry) => sum + Number(entry.count), 0),
    // Fork (finance, owner request 2026-11-30): connecting is optional; only a started connection that does not work yet
    // keeps the sources step open (a source never connected does not).
    sourcesWaiting: sources
      .filter((entry) => entry.status === "setting_up" || entry.status === "error")
      .reduce((sum, entry) => sum + Number(entry.count), 0),
    budget: Boolean(budget),
    target: Boolean(row?.targetConfirmedAt),
  };
}

/** `GET /settings` (and the response of `PUT /settings`, `POST /enable`, `POST /disable`). */
export async function buildFinanceSettingsView(
  executor: FinanceDbExecutor,
  companyId: string,
  row: BusinessFinanceSettingsRow | null,
  now: Date,
): Promise<BusinessFinanceSettings> {
  const ids = row?.agentReaderIds ?? [];
  const found = ids.length === 0
    ? []
    : await executor
      .select({ id: agents.id, name: agents.name, status: agents.status })
      .from(agents)
      .where(and(eq(agents.companyId, companyId), inArray(agents.id, ids)));
  const byId = new Map(found.map((agent) => [agent.id, agent]));
  return {
    ...settingsFields(companyId, row),
    setup: await setupState(executor, companyId, row, now),
    agentReaders: ids.flatMap((id) => {
      const agent = byId.get(id);
      return agent ? [{ id: agent.id, name: agent.name, status: agent.status }] : [];
    }),
    campaignAgent: await resolveBusinessCampaignAgent(executor, companyId, row),
  };
}

/** The settings row, created with the defaults when missing, locked for this transaction. */
async function lockOrCreateSettings(tx: FinanceTx, companyId: string, now: Date): Promise<BusinessFinanceSettingsRow> {
  await tx.insert(businessFinanceSettings).values({ companyId, createdAt: now, updatedAt: now }).onConflictDoNothing();
  const row = await tx
    .select()
    .from(businessFinanceSettings)
    .where(eq(businessFinanceSettings.companyId, companyId))
    .for("update")
    .then((rows) => rows[0] ?? null);
  if (!row) throw new Error("Finance settings row is missing after insert");
  return row;
}

/**
 * Moves the waiting daily deadline of every connected server-pull source of the company to the new time zone
 * (§8.6, `rescheduledDailyPull`). The caller notified the pull queue before. Returns the number of sources moved.
 */
async function rescheduleCompanyPulls(tx: FinanceTx, companyId: string, timeZone: string, now: Date): Promise<number> {
  const rows = await tx
    .select()
    .from(businessDataSources)
    .where(
      and(
        eq(businessDataSources.companyId, companyId),
        eq(businessDataSources.mode, "server_pull"),
        eq(businessDataSources.connectionStatus, "connected"),
        isNull(businessDataSources.archivedAt),
        isNotNull(businessDataSources.nextPullAt),
      ),
    )
    .for("update");
  let moved = 0;
  for (const row of rows) {
    const next = rescheduledDailyPull(row, timeZone, row.pullLocalTime, now);
    if (!next) continue;
    await tx
      .update(businessDataSources)
      .set({ nextPullAt: next, updatedAt: now })
      .where(and(eq(businessDataSources.companyId, companyId), eq(businessDataSources.id, row.id)));
    moved += 1;
  }
  return moved;
}

function sameIdSet(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((id) => right.has(id));
}

function sameCashSettings(a: BusinessCashSettings, b: BusinessCashSettings): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof BusinessCashSettings>;
  return [...keys].every((key) => a[key] === b[key]);
}

/**
 * Fork (finance, phase-3 integration, decision 5): `PUT /settings` merges a partial `cashSettings` into the stored one, like
 * the top-level partial update: a key the body names takes its value, a key it leaves out keeps the stored value (the
 * cash view fills the defaults for keys never set). Only the schema's keys are kept.
 */
export function mergeBusinessCashSettings(stored: BusinessCashSettings, body: BusinessCashSettings): BusinessCashSettings {
  const merged: BusinessCashSettings = {};
  for (const key of Object.keys(businessCashSettingsSchema.shape) as Array<keyof BusinessCashSettings>) {
    const value = body[key] !== undefined ? body[key] : stored[key];
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

/**
 * `PUT /settings` (§6.2.2). Every field is optional; the body was parsed with
 * `businessFinanceSettingsUpdateSchema`. 422 `reporting_currency_fixed` (only USD), `invalid_time_zone`,
 * `thresholds_invalid` (0 < borderline < profitable after the merge), `agent_not_in_company` (every id a
 * non-terminated agent of this company). The first `PUT` creates the row. A request that changes nothing
 * writes no activity.
 */
export async function updateFinanceSettings(
  db: Db,
  input: { companyId: string; userId: string; body: BusinessFinanceSettingsUpdate; now: Date },
): Promise<{ row: BusinessFinanceSettingsRow; changed: string[] }> {
  const { companyId, userId, body, now } = input;
  if (body.reportingCurrency !== undefined && body.reportingCurrency.trim().toUpperCase() !== BUSINESS_REPORTING_CURRENCY) {
    throw financeError("reporting_currency_fixed", "Raporlama para birimi USD olarak sabittir");
  }
  let timeZone: string | undefined;
  if (body.timeZone !== undefined) {
    const canonical = isBusinessTimeZone(body.timeZone) ? canonicalTimeZone(body.timeZone.trim()) : null;
    if (!canonical) throw financeError("invalid_time_zone", "Geçersiz saat dilimi");
    timeZone = canonical;
  }
  const agentReaderIds = body.agentReaderIds === undefined ? undefined : [...new Set(body.agentReaderIds.map((id) => id.toLowerCase()))];
  const campaignAgentId = body.campaignAgentId === undefined ? undefined : (body.campaignAgentId?.toLowerCase() ?? null);

  const publications: ActivityPublication[] = [];
  const result = await db.transaction(async (tx) => {
    const row = await lockOrCreateSettings(tx, companyId, now);
    if (body.verdictProfitableMin !== undefined || body.verdictBorderlineMin !== undefined) {
      const profitable = body.verdictProfitableMin ?? row.verdictProfitableMin;
      const borderline = body.verdictBorderlineMin ?? row.verdictBorderlineMin;
      if (!businessVerdictThresholdsValid(borderline, profitable)) {
        throw financeError("thresholds_invalid", "Sınırda eşiği sıfırdan büyük ve kârlı eşiğinden küçük olmalı");
      }
    }
    if (body.forecastTargetRatio !== undefined || body.forecastKeepPercent !== undefined || body.forecastStopPercent !== undefined) {
      const target = body.forecastTargetRatio ?? row.forecastTargetRatio;
      const keep = body.forecastKeepPercent ?? row.forecastKeepPercent;
      const stop = body.forecastStopPercent ?? row.forecastStopPercent;
      if (compareDecimal(target, "1.0000") < 0 || compareDecimal(target, "10.0000") > 0 || stop >= keep) {
        throw financeError("forecast_thresholds_invalid", "Hedef 1,00 ile 10,00 arasında, kapatma eşiği sürdürme eşiğinden küçük olmalı");
      }
    }
    if (agentReaderIds && agentReaderIds.length > 0) {
      const found = await tx
        .select({ id: agents.id })
        .from(agents)
        .where(and(eq(agents.companyId, companyId), inArray(agents.id, agentReaderIds), ne(agents.status, "terminated")));
      if (found.length !== agentReaderIds.length) {
        throw financeError("agent_not_in_company", "Yetkili ajanlar bu şirketin etkin ajanları olmalı");
      }
    }
    if (campaignAgentId) {
      const [found] = await tx
        .select({ id: agents.id })
        .from(agents)
        .where(and(eq(agents.companyId, companyId), eq(agents.id, campaignAgentId), ne(agents.status, "terminated")));
      if (!found) throw financeError("agent_not_in_company", "Kampanya sorumlusu bu şirketin etkin bir ajanı olmalı");
    }

    const patch: Partial<SettingsInsert> = {};
    const changed: string[] = [];
    const set = <K extends keyof SettingsInsert>(field: K, value: SettingsInsert[K]) => {
      patch[field] = value;
      changed.push(field);
    };
    if (timeZone !== undefined && timeZone !== row.timeZone) set("timeZone", timeZone);
    if (body.incomeBasis !== undefined && body.incomeBasis !== row.incomeBasis) set("incomeBasis", body.incomeBasis);
    if (body.includeSalaries !== undefined && body.includeSalaries !== row.includeSalaries) set("includeSalaries", body.includeSalaries);
    if (body.includeFixedCosts !== undefined && body.includeFixedCosts !== row.includeFixedCosts) set("includeFixedCosts", body.includeFixedCosts);
    if (body.verdictDays !== undefined && body.verdictDays !== row.verdictDays) set("verdictDays", body.verdictDays);
    if (body.verdictProfitableMin !== undefined && compareDecimal(body.verdictProfitableMin, row.verdictProfitableMin) !== 0) {
      set("verdictProfitableMin", body.verdictProfitableMin);
    }
    if (body.verdictBorderlineMin !== undefined && compareDecimal(body.verdictBorderlineMin, row.verdictBorderlineMin) !== 0) {
      set("verdictBorderlineMin", body.verdictBorderlineMin);
    }
    if (body.earlyAgeDays !== undefined && body.earlyAgeDays !== row.earlyAgeDays) set("earlyAgeDays", body.earlyAgeDays);
    if (body.earlySpendMinCents !== undefined && normalizeCents(body.earlySpendMinCents) !== normalizeCents(row.earlySpendMinCents)) {
      set("earlySpendMinCents", normalizeCents(body.earlySpendMinCents));
    }
    if (body.budgetWarnPercent !== undefined && body.budgetWarnPercent !== row.budgetWarnPercent) set("budgetWarnPercent", body.budgetWarnPercent);
    if (body.budgetWarnEnabled !== undefined && body.budgetWarnEnabled !== row.budgetWarnEnabled) set("budgetWarnEnabled", body.budgetWarnEnabled);
    if (body.overrunCardsEnabled !== undefined && body.overrunCardsEnabled !== row.overrunCardsEnabled) {
      set("overrunCardsEnabled", body.overrunCardsEnabled);
    }
    if (body.lateSourceWarningEnabled !== undefined && body.lateSourceWarningEnabled !== row.lateSourceWarningEnabled) {
      set("lateSourceWarningEnabled", body.lateSourceWarningEnabled);
    }
    if (body.stopCardSuggestionsEnabled !== undefined && body.stopCardSuggestionsEnabled !== row.stopCardSuggestionsEnabled) {
      set("stopCardSuggestionsEnabled", body.stopCardSuggestionsEnabled);
    }
    if (body.forecastTargetRatio !== undefined && compareDecimal(body.forecastTargetRatio, row.forecastTargetRatio) !== 0) {
      set("forecastTargetRatio", body.forecastTargetRatio);
    }
    if (body.forecastKeepPercent !== undefined && body.forecastKeepPercent !== row.forecastKeepPercent) set("forecastKeepPercent", body.forecastKeepPercent);
    if (body.forecastStopPercent !== undefined && body.forecastStopPercent !== row.forecastStopPercent) set("forecastStopPercent", body.forecastStopPercent);
    if (agentReaderIds !== undefined && !sameIdSet(agentReaderIds, row.agentReaderIds ?? [])) set("agentReaderIds", agentReaderIds);
    if (campaignAgentId !== undefined && campaignAgentId !== (row.campaignAgentId ?? null)) set("campaignAgentId", campaignAgentId);
    if (body.targetConfirmed === true && !row.targetConfirmedAt) set("targetConfirmedAt", now);
    if (body.cashSettings !== undefined) {
      // Decision 5 of the phase-3 integration: a partial `cashSettings` merges into the stored one.
      const cashSettings = mergeBusinessCashSettings(row.cashSettings ?? {}, body.cashSettings);
      if (!sameCashSettings(cashSettings, row.cashSettings ?? {})) set("cashSettings", cashSettings);
    }
    // Fork (finance): the expected device kit (phase0-facts); the hash is stored lower-case.
    if (body.deviceKitVersion !== undefined && body.deviceKitVersion !== row.deviceKitVersion) set("deviceKitVersion", body.deviceKitVersion);
    if (body.deviceKitSha256 !== undefined) {
      const sha = body.deviceKitSha256 === null ? null : body.deviceKitSha256.toLowerCase();
      if (sha !== row.deviceKitSha256) set("deviceKitSha256", sha);
    }
    if (changed.length === 0) return { row, changed };

    // §8.6: a new time zone moves the daily deadlines; the pull queue hears of it before the writes.
    if (patch.timeZone !== undefined) await notifyBusinessPullSchedule(tx);
    const [updated] = await tx
      .update(businessFinanceSettings)
      .set({ ...patch, updatedAt: now })
      .where(eq(businessFinanceSettings.companyId, companyId))
      .returning();
    if (!updated) throw new Error("Finance settings update returned no row");
    if (patch.timeZone !== undefined) await rescheduleCompanyPulls(tx, companyId, updated.timeZone, now);
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "business_finance.settings_updated",
        entityType: "business_finance_settings",
        entityId: companyId,
        details: { changed },
      },
      publications,
    );
    return { row: updated, changed };
  });
  for (const publication of publications) publishActivity(publication);
  return result;
}

/**
 * `POST /enable` (§6.2.3): creates the row when missing, sets `enabled_at`/`enabled_by_user_id` and the default
 * sources, and notifies the pull queue (connected server-pull sources become eligible). An enabled module answers
 * with no write and no activity.
 */
export async function enableBusinessFinance(
  db: Db,
  input: { companyId: string; userId: string; now: Date },
): Promise<{ row: BusinessFinanceSettingsRow; changed: boolean; createdSourceIds: string[] }> {
  const { companyId, userId, now } = input;
  const publications: ActivityPublication[] = [];
  const result = await db.transaction(async (tx) => {
    const row = await lockOrCreateSettings(tx, companyId, now);
    if (row.enabledAt) return { row, changed: false, createdSourceIds: [] as string[] };
    await notifyBusinessPullSchedule(tx);
    const [updated] = await tx
      .update(businessFinanceSettings)
      .set({ enabledAt: now, enabledByUserId: userId, updatedAt: now })
      .where(eq(businessFinanceSettings.companyId, companyId))
      .returning();
    if (!updated) throw new Error("Finance settings update returned no row");
    const createdSourceIds = await ensureDefaultSources(tx, companyId, userId, now);
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "business_finance.enabled",
        entityType: "business_finance_settings",
        entityId: companyId,
        details: {},
      },
      publications,
    );
    return { row: updated, changed: true, createdSourceIds };
  });
  for (const publication of publications) publishActivity(publication);
  return result;
}

/**
 * Fork (finance), owner 2026-11-30 ("Finansı her şirkette otomatik açık yap"): Finance starts switched on in every
 * new company. `companyService.create` calls this once the company row exists. It acts only on a company without a
 * settings row: a row is the owner's choice (on or off) and stays as it is. The switch is the system's: the row is
 * born with `enabled_at` and a null `enabled_by_user_id`, the three default sources of `POST /enable` are created
 * with a null `created_by_user_id`, the pull queue is notified first (§8.6), and one system activity row
 * `business_finance.enabled` carries `{ defaultOn: true }`. It never fails the company creation: an error is logged
 * with its safe codes only and the company keeps Finance off until the owner switches it on in Ayarlar.
 */
export async function enableBusinessFinanceByDefault(
  db: Db,
  input: { companyId: string; now: Date },
): Promise<"switched_on" | "left_as_is" | "failed"> {
  const { companyId, now } = input;
  const publications: ActivityPublication[] = [];
  try {
    const switched = await db.transaction(async (tx) => {
      await notifyBusinessPullSchedule(tx);
      const created = await tx
        .insert(businessFinanceSettings)
        .values({ companyId, enabledAt: now, enabledByUserId: null, createdAt: now, updatedAt: now })
        .onConflictDoNothing()
        .returning({ companyId: businessFinanceSettings.companyId });
      if (created.length === 0) return false;
      await ensureDefaultSources(tx, companyId, null, now);
      await logActivity(
        tx as unknown as Db,
        {
          companyId,
          actorType: "system",
          actorId: "system",
          action: "business_finance.enabled",
          entityType: "business_finance_settings",
          entityId: companyId,
          details: { defaultOn: true },
        },
        publications,
      );
      return true;
    });
    for (const publication of publications) publishActivity(publication);
    return switched ? "switched_on" : "left_as_is";
  } catch (error) {
    logger.warn(
      { companyId, ...safeErrorCodes(error) },
      "Finance could not be switched on for a new company; it stays off until the owner switches it on",
    );
    return "failed";
  }
}

/**
 * `POST /disable` (§6.2.3): clears `enabled_at`. Data stays; pulls stop (eligibility, §8.2), device batches get
 * 409 `business_finance_disabled`, non-owners lose access. Notifies the pull queue. A module that is off (or has
 * no row) answers with no write and no activity.
 */
export async function disableBusinessFinance(
  db: Db,
  input: { companyId: string; userId: string; now: Date },
): Promise<{ row: BusinessFinanceSettingsRow | null; changed: boolean }> {
  const { companyId, userId, now } = input;
  const publications: ActivityPublication[] = [];
  const result = await db.transaction(async (tx) => {
    const row = await tx
      .select()
      .from(businessFinanceSettings)
      .where(eq(businessFinanceSettings.companyId, companyId))
      .for("update")
      .then((rows) => rows[0] ?? null);
    if (!row || !row.enabledAt) return { row, changed: false };
    await notifyBusinessPullSchedule(tx);
    const [updated] = await tx
      .update(businessFinanceSettings)
      .set({ enabledAt: null, updatedAt: now })
      .where(eq(businessFinanceSettings.companyId, companyId))
      .returning();
    if (!updated) throw new Error("Finance settings update returned no row");
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: userId,
        action: "business_finance.disabled",
        entityType: "business_finance_settings",
        entityId: companyId,
        details: {},
      },
      publications,
    );
    return { row: updated, changed: true };
  });
  for (const publication of publications) publishActivity(publication);
  return result;
}

/**
 * Areas of the current month that will exceed their budget (§4.3, `areasOver`). Fork (finance, phase 1b): read from
 * the Bütçe loader (`loadBusinessBudgetMonth`, budgets.ts), so `GET /access` and `GET /budgets` always count the same
 * areas with the same shared rules.
 */
export async function countAreasOver(
  executor: FinanceDbExecutor,
  companyId: string,
  settings: BusinessFinanceSettingsRow | null,
  now: Date,
): Promise<number> {
  return (await loadBusinessBudgetMonth(executor, { companyId, settings, now })).totals.areasOver;
}

/** Open stop cards (phase 2; none before it ships). */
async function countOpenStopCards(executor: FinanceDbExecutor, companyId: string): Promise<number> {
  return executor
    .select({ count: sql<number>`count(*)::int` })
    .from(businessDecisionLinks)
    .where(
      and(
        eq(businessDecisionLinks.companyId, companyId),
        eq(businessDecisionLinks.kind, "campaign_stop"),
        eq(businessDecisionLinks.state, "open"),
      ),
    )
    .then((rows) => Number(rows[0]?.count ?? 0));
}

/**
 * Whether `GET /access` carries counts for this viewer: owners always, marketing deciders while the module is on. The
 * route settles ended cards first exactly then (§10.6, decision 1 of the phase-1b integration, 2026-11-29).
 */
export function financeAccessCountsShown(viewer: FinanceViewer, settings: Pick<BusinessFinanceSettingsRow, "enabledAt"> | null): boolean {
  if (viewer.role === "owner") return true;
  return viewer.role === "marketing_decider" && financeEnabled(settings);
}

/**
 * `GET /access` counts (§6.2.1): owners get all three; marketing deciders get areas over and stop cards (sources
 * are owner-only, so 0) while the module is on; everyone else null.
 */
export async function computeFinanceAccessCounts(
  executor: FinanceDbExecutor,
  input: { companyId: string; viewer: FinanceViewer; settings: BusinessFinanceSettingsRow | null; now: Date },
): Promise<BusinessFinanceAccessCounts | null> {
  const { companyId, viewer, settings, now } = input;
  if (!financeAccessCountsShown(viewer, settings)) return null;
  const areasOver = await countAreasOver(executor, companyId, settings, now);
  const openStopCards = await countOpenStopCards(executor, companyId);
  const sourcesNeedingAttention = viewer.role === "owner" ? await countSourcesNeedingAttention(executor, companyId, settings, now) : 0;
  return { areasOver, sourcesNeedingAttention, openStopCards };
}
