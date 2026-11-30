import type {
  BusinessAdChannel,
  BusinessAttributionCost,
  BusinessAttributionCounts,
  BusinessAttributionView,
  BusinessDay,
  BusinessSourceDisplayStatus,
} from "@paperclipai/shared";

/**
 * Fork (finance) AppsFlyer (doc §8.9): the rules of `AttributionTable` (what AppsFlyer counted per product and channel,
 * from `GET /attribution`). Pure: no React, no translation. The table never mixes these figures with P&L numbers; a cost
 * is shown in the app's currency, with its USD only where the owner's exchange rates converted every day of it.
 */

/** How a cost cell reads. */
export type AttributionCostCell =
  /** AppsFlyer sent no cost (`N/A`, or no ROI360 for Apple Ads). */
  | { kind: "none" }
  /** The app's currency is USD. */
  | { kind: "usd"; usdCents: string }
  /** Another currency, converted at the owner's rates. */
  | { kind: "converted"; amountCents: string; currency: string; usdCents: string }
  /** Another currency, with a day the owner typed no rate for: it stays in that currency. */
  | { kind: "unconverted"; amountCents: string; currency: string };

export function attributionCostCell(cost: BusinessAttributionCost): AttributionCostCell {
  if (cost.amountCents === null || cost.currency === null) return { kind: "none" };
  if (cost.currency === "USD") return { kind: "usd", usdCents: cost.usdCents ?? cost.amountCents };
  if (cost.unconverted || cost.usdCents === null) return { kind: "unconverted", amountCents: cost.amountCents, currency: cost.currency };
  return { kind: "converted", amountCents: cost.amountCents, currency: cost.currency, usdCents: cost.usdCents };
}

export interface AttributionCounts {
  installs: number;
  clicks: number;
  impressions: number;
  cost: AttributionCostCell;
}

function countsOf(counts: BusinessAttributionCounts): AttributionCounts {
  return { installs: counts.installs, clicks: counts.clicks, impressions: counts.impressions, cost: attributionCostCell(counts.cost) };
}

export interface AttributionChannelRow extends AttributionCounts {
  /** `apple_ads`, `meta`, … or `organic` (a row without a channel). */
  key: string;
  channel: BusinessAdChannel | null;
  campaigns: Array<AttributionCounts & { key: string; campaign: string | null; mediaSource: string }>;
}

export interface AttributionProduct {
  key: string;
  projectId: string | null;
  /** Null for a product the viewer may not read. */
  projectName: string | null;
  source: { name: string; appId: string; displayStatus: BusinessSourceDisplayStatus; lastDataDay: BusinessDay | null } | null;
  totals: AttributionCounts;
  channels: AttributionChannelRow[];
  /** Any count or cost this month. */
  hasData: boolean;
}

export interface AttributionModel {
  /** `no_source`: no AppsFlyer source (for the product asked); `no_data`: sources, no figure this month. */
  state: "no_source" | "no_data" | "ready";
  month: string;
  asOfDay: BusinessDay;
  products: AttributionProduct[];
  /** A cost somewhere stayed in its app currency (a day without a rate): the table says why. */
  unconverted: boolean;
}

function hasFigures(counts: AttributionCounts): boolean {
  return counts.installs > 0 || counts.clicks > 0 || counts.impressions > 0 || counts.cost.kind !== "none";
}

/** The table's model; `projectId` keeps one product (the marketing room of one app), null or absent keeps every one. */
export function attributionModel(view: BusinessAttributionView, options: { projectId?: string | null } = {}): AttributionModel {
  const keep = (projectId: string | null) => !options.projectId || projectId === options.projectId;
  const sources = view.sources.filter((source) => keep(source.projectId));
  const products: AttributionProduct[] = view.products.filter((product) => keep(product.projectId)).map((product) => {
    const source = view.sources.find((entry) => entry.sourceId === product.sourceId) ?? null;
    const totals = countsOf(product.totals);
    const channels = product.channels.map((channel): AttributionChannelRow => ({
      key: channel.channel ?? "organic",
      channel: channel.channel,
      ...countsOf(channel),
      campaigns: channel.topCampaigns.map((campaign, index) => ({
        key: `${index}:${campaign.mediaSource}:${campaign.campaign ?? ""}`,
        campaign: campaign.campaign,
        mediaSource: campaign.mediaSource,
        ...countsOf(campaign),
      })),
    }));
    return {
      key: product.sourceId,
      projectId: product.projectId,
      projectName: product.projectName,
      source: source ? { name: source.name, appId: source.appId, displayStatus: source.displayStatus, lastDataDay: source.lastDataDay } : null,
      totals,
      channels,
      hasData: hasFigures(totals),
    };
  });
  const cells = products.flatMap((product) => [product.totals, ...product.channels, ...product.channels.flatMap((row) => row.campaigns)]);
  return {
    state: sources.length === 0 ? "no_source" : products.some((product) => product.hasData) ? "ready" : "no_data",
    month: view.month,
    asOfDay: view.asOfDay,
    products,
    unconverted: cells.some((cell) => cell.cost.kind === "unconverted"),
  };
}
