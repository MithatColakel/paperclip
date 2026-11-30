import type { BusinessAttributionView } from "@paperclipai/shared";

/** Fork (finance) AppsFlyer (doc §8.9): an invented attribution month for the table's tests (apps, campaigns, figures). */

export const attributionCost = (amountCents: string | null, currency: string | null, usdCents: string | null, unconverted = false) => ({
  amountCents, currency, usdCents, unconverted,
});
const counts = (installs: number, clicks: number, impressions: number, value: ReturnType<typeof attributionCost>) => ({ installs, clicks, impressions, cost: value });
const cost = attributionCost;

/** Two apps: A with every channel kind and cost form, B late and empty with a name its viewer may not read. */
export const SAMPLE_ATTRIBUTION: BusinessAttributionView = {
  month: "2026-11",
  asOfDay: "2026-11-27",
  dayBoundary: "UTC",
  sources: [
    { sourceId: "s-a", name: "AppsFlyer · Örnek uygulama A", projectId: "p-a", appId: "id1000000001", displayStatus: "connected", statusCode: null, lastDataDay: "2026-11-27" },
    { sourceId: "s-b", name: "AppsFlyer · Örnek uygulama B", projectId: "p-b", appId: "id1000000002", displayStatus: "late", statusCode: null, lastDataDay: "2026-11-20" },
  ],
  products: [
    {
      projectId: "p-a",
      projectName: "Örnek uygulama A",
      sourceId: "s-a",
      currency: "EUR",
      totals: counts(110, 79, 2100, cost("15000.0000000", "EUR", null, true)),
      channels: [
        {
          channel: "apple_ads",
          ...counts(35, 70, 1700, cost("15000.0000000", "EUR", null, true)),
          topCampaigns: [
            { campaign: "Örnek B", mediaSource: "Apple Search Ads", ...counts(25, 40, 800, cost("5000.0000000", "EUR", "5500.0000000")) },
            { campaign: "Örnek A", mediaSource: "Apple Search Ads", ...counts(10, 30, 900, cost("10000.0000000", "EUR", null, true)) },
          ],
        },
        { channel: "meta", ...counts(5, 9, 400, cost(null, null, null)), topCampaigns: [] },
        { channel: null, ...counts(70, 0, 0, cost(null, null, null)), topCampaigns: [] },
      ],
    },
    {
      projectId: "p-b",
      projectName: null,
      sourceId: "s-b",
      currency: "USD",
      totals: counts(0, 0, 0, cost(null, null, null)),
      channels: [],
    },
  ],
};
