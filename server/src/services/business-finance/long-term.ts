/**
 * Fork (finance, phase 3): beyond 60 days, `GET /returns/long-term` (doc/business-finance.md §6.5 "Beyond 60 days",
 * §13.3 item 27; the screen FinansUzunVade, §11.1).
 *
 * Rows: the ad campaigns with ad spend on the viewed month's complete days (Getiri's ad rows of the month without the
 * stop-card rows, so this read settles nothing and writes nothing), optionally of one product or area. Per campaign:
 *   - its Getiri numbers (`loadBusinessCampaignNumbers`, the one loader every reader shares): the 60-day ratio of the
 *     120-day look-back, the verdict by the company rule (the area's own target as the profitable minimum), the first day
 *     with spend, the month's spend, product, channel, area and "Dikkat" mark;
 *   - its long-term outlook by the shared `longTermCampaignOutlook` (`calc-long-term.ts`): measured points at 120, 180,
 *     270 and 365 days over its own cohorts that reached them, forecasts `r60 × m(A)` with its own multipliers, else its
 *     product's (the product's scope `all` cohorts, `pull-long-term.ts` reads them), only once its oldest cohort is 180
 *     days old, and the expected 12-month verdict (§4.5's thresholds on the 365-day forecast). No annual-renewal model.
 * Phase-3 integration, decision 2: `reads` says per Adapty source whether its long-term reads, not yet verified against the
 * account, succeeded, never did, or failed last (`long-term-reads.ts`); a failure never stops the daily P&L feed.
 * This file only loads rows and maps the shared result to the response; it calculates nothing itself. Everything is read
 * in one repeatable-read, read-only snapshot and every query filters by `company_id` (H5). A viewer who is not an owner
 * gets no name of a product they may not read (decision 6 of phase 1b, as on Getiri); agents read the same numbers and
 * carry none (H2).
 */
import { and, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { businessCohortReturns, businessLedgerEntries, projects } from "@paperclipai/db";
import {
  BUSINESS_LONG_TERM_AGES,
  BUSINESS_LONG_TERM_BASE_AGE,
  BUSINESS_LONG_TERM_MIN_HISTORY_DAYS,
  addDays,
  asOfDay as financeAsOfDay,
  businessMonthDays,
  compareCents,
  longTermCampaignOutlook,
  type BusinessCohortInput,
  type BusinessDay,
  type BusinessLongTermView,
  type BusinessMonth,
  type BusinessSpendInput,
} from "@paperclipai/shared";
import type { AuthorizationActor } from "../authorization.js";
import type { BusinessFinanceSettingsRow, FinanceViewer } from "./access.js";
import { hideUnreadableProjectNames } from "./areas.js";
import { businessIncomeBasisOf, loadBusinessCampaignNumbers, loadBusinessMonthAdCampaignIds, type BusinessCampaignNumbers } from "./campaign-numbers.js";
import { loadBusinessLongTermReads } from "./long-term-reads.js";
import { businessCompanyVerdictRule } from "./returns.js";
import { financeTimeZone, type FinanceDbExecutor } from "./sources.js";
import { inFinanceReadSnapshot } from "./summary.js";

/** What the read needs: the company, its settings row (null reads as the defaults), the viewed month and the clock. */
export interface BusinessLongTermContext {
  companyId: string;
  settings: BusinessFinanceSettingsRow | null;
  month: BusinessMonth;
  now: Date;
}

/** `?projectId=` and `?areaId=`: the rows of one product or one area, as on Getiri. */
export interface BusinessLongTermFilters {
  projectId?: string;
  areaId?: string;
}

/** Who reads, for the product names a viewer who is not an owner may not read. */
export interface BusinessLongTermReader {
  actor: AuthorizationActor;
  viewer: FinanceViewer;
}

type LongTermRow = BusinessLongTermView["rows"][number];

/** Cohort ages a long-term computation reads: the 60-day value its multipliers divide by and the long ages. */
const COHORT_AGES: readonly number[] = [BUSINESS_LONG_TERM_BASE_AGE, ...BUSINESS_LONG_TERM_AGES];
const ID_CHUNK = 500;

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

/**
 * Each campaign's daily ad spend and cohort rows of the install days that can count at a long age (120 days old or more),
 * over its whole history: non-voided `ad_spend` rows of complete days, and its scope `campaign` cohort rows at 60, 120,
 * 180, 270 and 365 days.
 */
async function loadCampaignHistory(
  executor: FinanceDbExecutor,
  companyId: string,
  campaignIds: readonly string[],
  longTo: BusinessDay,
): Promise<Map<string, { spend: BusinessSpendInput[]; cohorts: BusinessCohortInput[] }>> {
  const history = new Map<string, { spend: BusinessSpendInput[]; cohorts: BusinessCohortInput[] }>(
    campaignIds.map((id) => [id, { spend: [], cohorts: [] }]),
  );
  for (const part of chunks(campaignIds, ID_CHUNK)) {
    const spendRows = await executor
      .select({
        campaignId: businessLedgerEntries.businessCampaignId,
        day: businessLedgerEntries.day,
        usdCents: sql<string>`sum(${businessLedgerEntries.usdCents})::text`,
      })
      .from(businessLedgerEntries)
      .where(and(
        eq(businessLedgerEntries.companyId, companyId),
        inArray(businessLedgerEntries.businessCampaignId, part),
        eq(businessLedgerEntries.category, "ad_spend"),
        isNull(businessLedgerEntries.voidedAt),
        lte(businessLedgerEntries.day, longTo),
      ))
      .groupBy(businessLedgerEntries.businessCampaignId, businessLedgerEntries.day);
    for (const row of spendRows) history.get(row.campaignId as string)?.spend.push({ day: row.day, usdCents: row.usdCents });
    const cohortRows = await executor
      .select({
        campaignId: businessCohortReturns.businessCampaignId,
        installDay: businessCohortReturns.installDay,
        ageDays: businessCohortReturns.ageDays,
        netCents: businessCohortReturns.netCents,
        grossCents: businessCohortReturns.grossCents,
      })
      .from(businessCohortReturns)
      .where(and(
        eq(businessCohortReturns.companyId, companyId),
        eq(businessCohortReturns.scope, "campaign"),
        inArray(businessCohortReturns.businessCampaignId, part),
        inArray(businessCohortReturns.ageDays, [...COHORT_AGES]),
        lte(businessCohortReturns.installDay, longTo),
      ));
    for (const row of cohortRows) {
      history.get(row.campaignId as string)?.cohorts.push({ installDay: row.installDay, ageDays: row.ageDays, netCents: row.netCents, grossCents: row.grossCents });
    }
  }
  return history;
}

/**
 * The products' scope `all` cohort rows (every install of the app, the forecasts' fallback multiplier) of install days 120
 * days old or more, per product; each row is keyed by its source, so two sources of one product never add up as one day.
 */
async function loadProductCohorts(
  executor: FinanceDbExecutor,
  companyId: string,
  projectIds: readonly string[],
  longTo: BusinessDay,
): Promise<Map<string, BusinessCohortInput[]>> {
  const byProduct = new Map<string, BusinessCohortInput[]>();
  if (projectIds.length === 0) return byProduct;
  const rows = await executor
    .select({
      projectId: businessCohortReturns.projectId,
      sourceId: businessCohortReturns.sourceId,
      installDay: businessCohortReturns.installDay,
      ageDays: businessCohortReturns.ageDays,
      netCents: businessCohortReturns.netCents,
      grossCents: businessCohortReturns.grossCents,
    })
    .from(businessCohortReturns)
    .where(and(
      eq(businessCohortReturns.companyId, companyId),
      eq(businessCohortReturns.scope, "all"),
      isNotNull(businessCohortReturns.projectId),
      inArray(businessCohortReturns.projectId, [...projectIds]),
      inArray(businessCohortReturns.ageDays, [...COHORT_AGES]),
      lte(businessCohortReturns.installDay, longTo),
    ));
  for (const row of rows) {
    const list = byProduct.get(row.projectId as string) ?? [];
    list.push({ campaignId: row.sourceId, installDay: row.installDay, ageDays: row.ageDays, netCents: row.netCents, grossCents: row.grossCents });
    byProduct.set(row.projectId as string, list);
  }
  return byProduct;
}

async function loadProductNames(executor: FinanceDbExecutor, companyId: string, ids: readonly string[]): Promise<Array<{ projectId: string; name: string }>> {
  if (ids.length === 0) return [];
  const rows = await executor
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(and(eq(projects.companyId, companyId), inArray(projects.id, [...ids])));
  return rows
    .map((row) => ({ projectId: row.id, name: row.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "tr") || (a.projectId < b.projectId ? -1 : 1));
}

/** The month's spend first (descending), then name (Turkish order), then id: Getiri's order of its ad rows. */
function compareRows(a: LongTermRow, b: LongTermRow): number {
  return compareCents(b.monthSpendCents ?? "0", a.monthSpendCents ?? "0")
    || a.name.localeCompare(b.name, "tr")
    || (a.campaignId < b.campaignId ? -1 : a.campaignId > b.campaignId ? 1 : 0);
}

/** One campaign's row from its Getiri numbers and its long-term history (the shared outlook). */
function longTermRowOf(
  numbers: BusinessCampaignNumbers,
  history: { spend: BusinessSpendInput[]; cohorts: BusinessCohortInput[] },
  productCohorts: readonly BusinessCohortInput[],
  context: { asOfDay: BusinessDay; basis: "net" | "gross" },
): LongTermRow {
  const outlook = longTermCampaignOutlook({
    ratio60: numbers.ratios.d60,
    startDay: numbers.startDay,
    asOfDay: context.asOfDay,
    basis: context.basis,
    cohorts: history.cohorts,
    spend: history.spend,
    productCohorts,
    rule: numbers.rule,
  });
  return {
    campaignId: numbers.campaignId,
    name: numbers.name,
    points: outlook.points.map((point) => ({ ageDays: point.ageDays, ratio: point.ratio, measured: point.measured, multiplier: point.multiplier })),
    verdict60: numbers.verdict.verdict,
    expected12: outlook.expected12,
    reasonNoForecast: outlook.reasonNoForecast,
    projectId: numbers.projectId,
    channel: numbers.channel,
    areaId: numbers.areaId,
    brandSearch: numbers.brandSearch,
    monthSpendCents: numbers.monthSpendCents,
    historyDays: outlook.historyDays,
  };
}

/**
 * The view of one month before the product names are checked (see the file comment), inside the caller's snapshot:
 * rows (filtered), products and rules. Other services may read it.
 */
export async function loadBusinessLongTermView(
  executor: FinanceDbExecutor,
  context: BusinessLongTermContext & { filters?: BusinessLongTermFilters },
): Promise<BusinessLongTermView> {
  const { companyId, settings, month, filters = {} } = context;
  const asOf = financeAsOfDay(context.now, financeTimeZone(settings));
  const basis = businessIncomeBasisOf(settings);
  const rule = businessCompanyVerdictRule(settings);
  const view = businessMonthDays(month, asOf);
  const campaignIds = await loadBusinessMonthAdCampaignIds(executor, companyId, view);
  const numbers = await loadBusinessCampaignNumbers(executor, { companyId, settings, campaignIds, now: context.now, month });
  const shown = [...numbers.campaigns.values()].filter((entry) =>
    entry.kind === "ad_campaign"
    && (filters.projectId === undefined || entry.projectId === filters.projectId)
    && (filters.areaId === undefined || entry.areaId === filters.areaId));
  // A cohort counts at a long age only once it is 120 days old, so younger install days are never read.
  const longTo = addDays(asOf, -BUSINESS_LONG_TERM_AGES[0]);
  const history = await loadCampaignHistory(executor, companyId, shown.map((entry) => entry.campaignId), longTo);
  const projectIds = [...new Set(shown.map((entry) => entry.projectId).filter((id): id is string => id !== null))];
  const productCohorts = await loadProductCohorts(executor, companyId, projectIds, longTo);
  const rows = shown
    .map((entry) => longTermRowOf(
      entry,
      history.get(entry.campaignId) ?? { spend: [], cohorts: [] },
      entry.projectId === null ? [] : productCohorts.get(entry.projectId) ?? [],
      { asOfDay: asOf, basis },
    ))
    .sort(compareRows);
  return {
    month,
    asOfDay: asOf,
    basis,
    rows,
    rules: {
      minHistoryDays: BUSINESS_LONG_TERM_MIN_HISTORY_DAYS,
      verdictDays: rule.verdictDays,
      profitableMin: rule.profitableMin,
      borderlineMin: rule.borderlineMin,
    },
    products: await loadProductNames(executor, companyId, projectIds),
    // Phase-3 integration, decision 2: the long-term reads' state per Adapty source ("doğrulanmadı" / "okunamadı").
    reads: await loadBusinessLongTermReads(executor, companyId, { projectId: filters.projectId }),
  };
}

/**
 * `GET /returns/long-term?month=&projectId=&areaId=` (§6.5), read in one snapshot. `reader` names the caller, so a viewer
 * who is not an owner gets no name of a product they may not read (decision 6); owners see every name.
 */
export async function buildBusinessLongTermView(
  db: Db,
  input: BusinessLongTermContext & { filters?: BusinessLongTermFilters; reader?: BusinessLongTermReader },
): Promise<BusinessLongTermView> {
  const { reader, ...context } = input;
  const body = await inFinanceReadSnapshot(db, (tx) => loadBusinessLongTermView(tx, context));
  if (!reader || reader.viewer.role === "owner" || !body.products) return body;
  const checked = await hideUnreadableProjectNames(
    db,
    { actor: reader.actor, viewer: reader.viewer, companyId: context.companyId },
    body.products.map((product) => ({ projectId: product.projectId, projectName: product.name })),
  );
  return { ...body, products: checked.map((product) => ({ projectId: product.projectId as string, name: product.projectName })) };
}
