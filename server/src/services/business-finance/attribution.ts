/**
 * Fork (finance) AppsFlyer (2026-11-30, doc/business-finance.md §8.9): `GET /attribution?month=`, what AppsFlyer counted
 * for each product and channel in a month: installs, clicks, impressions, cost and the top campaigns, with each AppsFlyer
 * source's status and newest day.
 *
 * Not money. The rows live in `business_attribution_days`, never in the ledger, so the P&L, Bütçe and Getiri are unchanged
 * and nothing counts twice (Apple Ads spend stays the device source's). The cost is AppsFlyer's figure in the app's
 * currency, and in USD only at the owner's typed exchange rates (§3.5: the currency's rate on or before each day); a day
 * with cost and no rate leaves the figure in the app's currency, marked unconverted. Days are UTC days (AppsFlyer's
 * report days), so the month's complete days end at yesterday in UTC.
 *
 * One repeatable-read, read-only snapshot over company-scoped rows; it writes nothing and no activity row. A caller who is
 * not an owner gets no name of a product they may not read (decision 6 of phase 1b, `hideUnreadableProjectNames`).
 */
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { businessAttributionDays, projects, type Db } from "@paperclipai/db";
import {
  BUSINESS_APPSFLYER_REPORT_TIME_ZONE,
  BUSINESS_ATTRIBUTION_CHANNELS,
  BUSINESS_ATTRIBUTION_TOP_CAMPAIGNS,
  asOfDay,
  businessMonthDays,
  compareCents,
  multiplyCentsByRate,
  normalizeCents,
  sumCents,
  type BusinessAdChannel,
  type BusinessAttributionCounts,
  type BusinessAttributionView,
  type BusinessDay,
  type BusinessMonth,
  type BusinessSourceDisplayStatus,
} from "@paperclipai/shared";
import type { AuthorizationActor } from "../authorization.js";
import type { FinanceViewer } from "./access.js";
import { hideUnreadableProjectNames } from "./areas.js";
import { ratesForDays, type BusinessFxRate } from "./fx.js";
import { computeSourceDisplayStatus, listBusinessSources, type FinanceTx } from "./sources.js";
import { inFinanceReadSnapshot } from "./summary.js";

export interface BusinessAttributionContext {
  companyId: string;
  month: BusinessMonth;
  now: Date;
}

export interface BusinessAttributionReader {
  actor: AuthorizationActor;
  viewer: FinanceViewer;
}

/** One grouped row: a source's day, channel, media source and campaign (agencies merged), in its currency. */
interface DayRow {
  sourceId: string;
  day: BusinessDay;
  channel: BusinessAdChannel | null;
  mediaSource: string;
  campaign: string | null;
  currency: string;
  installs: number;
  clicks: number;
  impressions: number;
  costCents: string | null;
}

/** Running counts with the cost per currency kept apart from its USD (null once a day had no rate). */
interface Tally {
  installs: number;
  clicks: number;
  impressions: number;
  costs: string[];
  currency: string | null;
  usd: string[];
  unconverted: boolean;
}
const tally = (): Tally => ({ installs: 0, clicks: 0, impressions: 0, costs: [], currency: null, usd: [], unconverted: false });

function add(target: Tally, row: DayRow, usd: string | null | undefined): void {
  target.installs += row.installs;
  target.clicks += row.clicks;
  target.impressions += row.impressions;
  if (row.costCents === null) return;
  target.costs.push(row.costCents);
  target.currency ??= row.currency;
  if (usd === null || usd === undefined) target.unconverted = true;
  else target.usd.push(usd);
}

function countsOf(value: Tally): BusinessAttributionCounts {
  const amountCents = value.costs.length === 0 ? null : sumCents(value.costs);
  return {
    installs: value.installs,
    clicks: value.clicks,
    impressions: value.impressions,
    cost: {
      amountCents,
      currency: amountCents === null ? null : value.currency,
      usdCents: amountCents === null || value.unconverted ? null : sumCents(value.usd),
      unconverted: amountCents !== null && value.unconverted,
    },
  };
}

const CHANNEL_ORDER = new Map<string, number>(BUSINESS_ATTRIBUTION_CHANNELS.map((channel, index) => [channel, index]));
const channelRank = (channel: BusinessAdChannel | null) => (channel === null ? CHANNEL_ORDER.size : CHANNEL_ORDER.get(channel) ?? CHANNEL_ORDER.size - 1);

/** Campaign order: installs, then cost (app currency), then name. */
function byInstallsThenCost(a: { campaign: string | null; tally: Tally }, b: { campaign: string | null; tally: Tally }): number {
  if (a.tally.installs !== b.tally.installs) return b.tally.installs - a.tally.installs;
  const costA = a.tally.costs.length === 0 ? "0" : sumCents(a.tally.costs);
  const costB = b.tally.costs.length === 0 ? "0" : sumCents(b.tally.costs);
  const byCost = compareCents(costB, costA);
  return byCost !== 0 ? byCost : (a.campaign ?? "").localeCompare(b.campaign ?? "", "tr");
}

async function loadAttributionView(tx: FinanceTx, context: BusinessAttributionContext): Promise<BusinessAttributionView> {
  const { companyId, now } = context;
  const asOf = asOfDay(now, BUSINESS_APPSFLYER_REPORT_TIME_ZONE);
  const days = businessMonthDays(context.month, asOf);
  const sourceRows = (await listBusinessSources(tx, companyId)).filter((row) => row.service === "appsflyer" && row.providerAppId);
  const sources = sourceRows
    .map((row) => {
      const status = computeSourceDisplayStatus(row, now);
      return {
        sourceId: row.id,
        name: row.name,
        projectId: row.projectId,
        appId: row.providerAppId as string,
        displayStatus: status.displayStatus as BusinessSourceDisplayStatus,
        statusCode: status.statusCode,
        lastDataDay: row.lastDataDay,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "tr") || (a.sourceId < b.sourceId ? -1 : 1));
  const base = { month: context.month, asOfDay: asOf, dayBoundary: "UTC" as const, sources };
  if (sourceRows.length === 0) return { ...base, products: [] };

  const t = businessAttributionDays;
  const grouped: DayRow[] = days.throughDay === null ? [] : (await tx
    .select({
      sourceId: t.sourceId,
      day: t.day,
      channel: t.channel,
      mediaSource: t.mediaSource,
      campaign: t.campaign,
      currency: t.currency,
      installs: sql<number>`coalesce(sum(${t.installs}), 0)::bigint`,
      clicks: sql<number>`coalesce(sum(${t.clicks}), 0)::bigint`,
      impressions: sql<number>`coalesce(sum(${t.impressions}), 0)::bigint`,
      costCents: sql<string | null>`sum(${t.costCents})::text`,
    })
    .from(t)
    .where(and(
      eq(t.companyId, companyId),
      inArray(t.sourceId, sourceRows.map((row) => row.id)),
      gte(t.day, days.firstDay),
      lte(t.day, days.throughDay),
    ))
    .groupBy(t.sourceId, t.day, t.channel, t.mediaSource, t.campaign, t.currency))
    .map((row) => ({
      sourceId: row.sourceId as string,
      day: row.day,
      channel: (row.channel as BusinessAdChannel | null) ?? null,
      mediaSource: row.mediaSource,
      campaign: row.campaign,
      currency: row.currency,
      installs: Number(row.installs),
      clicks: Number(row.clicks),
      impressions: Number(row.impressions),
      costCents: row.costCents === null ? null : normalizeCents(row.costCents),
    }));

  // USD at the owner's rates: one lookup per currency over the days that carry cost.
  const rates = new Map<string, Map<BusinessDay, BusinessFxRate | null>>();
  const costDays = new Map<string, Set<BusinessDay>>();
  for (const row of grouped) {
    if (row.costCents === null) continue;
    const set = costDays.get(row.currency) ?? new Set<BusinessDay>();
    set.add(row.day);
    costDays.set(row.currency, set);
  }
  for (const [currency, set] of costDays) rates.set(currency, await ratesForDays(tx, companyId, currency, set));
  const usdOf = (row: DayRow): string | null => {
    if (row.costCents === null) return null;
    const rate = rates.get(row.currency)?.get(row.day) ?? null;
    return rate ? multiplyCentsByRate(row.costCents, rate.rate) : null;
  };

  const projectIds = [...new Set(sourceRows.map((row) => row.projectId).filter((id): id is string => Boolean(id)))];
  const names = new Map<string, string>();
  if (projectIds.length > 0) {
    const found = await tx.select({ id: projects.id, name: projects.name }).from(projects).where(and(eq(projects.companyId, companyId), inArray(projects.id, projectIds)));
    for (const project of found) names.set(project.id, project.name);
  }

  const products = sourceRows.map((source) => {
    const rows = grouped.filter((row) => row.sourceId === source.id);
    const totals = tally();
    const channels = new Map<string, { channel: BusinessAdChannel | null; tally: Tally; campaigns: Map<string, { campaign: string | null; mediaSource: string; tally: Tally }> }>();
    for (const row of rows) {
      const usd = usdOf(row);
      add(totals, row, usd);
      const channelKey = row.channel ?? "";
      const entry = channels.get(channelKey) ?? { channel: row.channel, tally: tally(), campaigns: new Map() };
      add(entry.tally, row, usd);
      const campaignKey = `${row.mediaSource}\u0000${row.campaign ?? ""}`;
      const campaign = entry.campaigns.get(campaignKey) ?? { campaign: row.campaign, mediaSource: row.mediaSource, tally: tally() };
      add(campaign.tally, row, usd);
      entry.campaigns.set(campaignKey, campaign);
      channels.set(channelKey, entry);
    }
    return {
      projectId: source.projectId,
      projectName: source.projectId ? names.get(source.projectId) ?? null : null,
      sourceId: source.id,
      currency: rows.find((row) => row.costCents !== null)?.currency ?? source.providerCurrency ?? null,
      totals: countsOf(totals),
      channels: [...channels.values()]
        .sort((a, b) => channelRank(a.channel) - channelRank(b.channel))
        .map((entry) => ({
          channel: entry.channel,
          ...countsOf(entry.tally),
          topCampaigns: [...entry.campaigns.values()]
            .sort(byInstallsThenCost)
            .slice(0, BUSINESS_ATTRIBUTION_TOP_CAMPAIGNS)
            .map((campaign) => ({ campaign: campaign.campaign, mediaSource: campaign.mediaSource, ...countsOf(campaign.tally) })),
        })),
    };
  });
  products.sort((a, b) => (a.projectName ?? "").localeCompare(b.projectName ?? "", "tr") || (a.sourceId < b.sourceId ? -1 : 1));
  return { ...base, products };
}

/**
 * `GET /attribution?month=` (doc §8.9), read in one snapshot. `reader` names the caller, so a caller who is not an owner
 * gets no name of a product they may not read; owners see every name.
 */
export async function buildBusinessAttributionView(
  db: Db,
  input: BusinessAttributionContext & { reader?: BusinessAttributionReader },
): Promise<BusinessAttributionView> {
  const { reader, ...context } = input;
  const view = await inFinanceReadSnapshot(db, (tx) => loadAttributionView(tx, context));
  if (!reader || reader.viewer.role === "owner" || view.products.length === 0) return view;
  const checked = await hideUnreadableProjectNames(
    db,
    { actor: reader.actor, viewer: reader.viewer, companyId: context.companyId },
    view.products.map((product) => ({ projectId: product.projectId, projectName: product.projectName })),
  );
  return { ...view, products: view.products.map((product, index) => ({ ...product, projectName: checked[index]!.projectName })) };
}
