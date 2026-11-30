import { describe, expect, it } from "vitest";
import { attributionCostCell, attributionModel } from "./attribution-model";
import { SAMPLE_ATTRIBUTION, attributionCost as cost } from "./attribution-test-fixtures";

/** Fork (finance) AppsFlyer (doc §8.9): the rules of the attribution table, on an invented month. */

describe("attributionCostCell", () => {
  it("reads a cost in the app's currency, with USD only where every day had a rate", () => {
    expect(attributionCostCell(cost(null, null, null))).toEqual({ kind: "none" });
    expect(attributionCostCell(cost("1250.0000000", "USD", "1250.0000000"))).toEqual({ kind: "usd", usdCents: "1250.0000000" });
    expect(attributionCostCell(cost("5000.0000000", "EUR", "5500.0000000"))).toEqual({
      kind: "converted", amountCents: "5000.0000000", currency: "EUR", usdCents: "5500.0000000",
    });
    expect(attributionCostCell(cost("10000.0000000", "EUR", null, true))).toEqual({ kind: "unconverted", amountCents: "10000.0000000", currency: "EUR" });
  });
});

describe("attributionModel", () => {
  it("keeps the server's channel order, organic last, with each channel's campaigns", () => {
    const model = attributionModel(SAMPLE_ATTRIBUTION);
    expect(model.state).toBe("ready");
    const [first, second] = model.products;
    expect(first!.channels.map((row) => row.key)).toEqual(["apple_ads", "meta", "organic"]);
    expect(first!.channels[0]!.campaigns.map((campaign) => [campaign.campaign, campaign.cost.kind])).toEqual([["Örnek B", "converted"], ["Örnek A", "unconverted"]]);
    expect(first!.source).toEqual({ name: "AppsFlyer · Örnek uygulama A", appId: "id1000000001", displayStatus: "connected", lastDataDay: "2026-11-27" });
    expect([first!.hasData, second!.hasData]).toEqual([true, false]);
    expect(second!.projectName).toBeNull();
    expect(model.unconverted).toBe(true);
  });

  it("keeps one product for a room of one app, and tells no source from no figures", () => {
    expect(attributionModel(SAMPLE_ATTRIBUTION, { projectId: "p-b" })).toMatchObject({ state: "no_data", unconverted: false, products: [{ key: "s-b" }] });
    expect(attributionModel(SAMPLE_ATTRIBUTION, { projectId: "p-other" })).toMatchObject({ state: "no_source", products: [] });
    expect(attributionModel({ ...SAMPLE_ATTRIBUTION, sources: [], products: [] }).state).toBe("no_source");
  });
});
