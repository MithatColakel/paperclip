import { describe, expect, it } from "vitest";
import {
  BUSINESS_AREA_KEY_MAX_LENGTH,
  BUSINESS_AREA_NAME_MAX_LENGTH,
  businessAreaCreateSchema,
  businessAreaDefaultKey,
  businessAreaKeyCandidate,
  businessAreaKeySchema,
  businessAreaNeedsProduct,
  businessAreaTemplateItems,
  BUSINESS_AREA_CHANNELS,
  BUSINESS_FINANCE_ERROR_CODES,
  cleanBusinessAreaName,
  firstFreeBusinessAreaKey,
} from "../business-finance.js";

const PRODUCT_A = { id: "11111111-2222-4333-8444-555555555555", name: "Örnek uygulama A" };
const PRODUCT_B = { id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", name: "Örnek uygulama B" };

describe("business finance area names and keys (§2.3.2, §6.3.1)", () => {
  it("stores a name on one line, without invisible characters, at most 80 characters", () => {
    expect(cleanBusinessAreaName("  Apple Ads  ·  Örnek uygulama A ")).toBe("Apple Ads · Örnek uygulama A");
    expect(cleanBusinessAreaName("Kreatif\nüretim\r\n2026\tyılı")).toBe("Kreatif üretim 2026 yılı");
    // A right-to-left override, a zero-width space, a line separator and a NUL become spaces.
    expect(cleanBusinessAreaName("abc‮evil​x y\u0000z")).toBe("abc evil x y z");
    // Quotes stay: the owner typed them, and area names reach no shell.
    expect(cleanBusinessAreaName("Ali'nin \"kampanyası\"")).toBe("Ali'nin \"kampanyası\"");
    expect(cleanBusinessAreaName("​‮ \n")).toBe("");
    expect(cleanBusinessAreaName("ç".repeat(BUSINESS_AREA_NAME_MAX_LENGTH))).toBe("ç".repeat(80));
    expect(cleanBusinessAreaName("x".repeat(200))).toBe(`${"x".repeat(79)}…`);
  });

  it("derives keys the key schema accepts, with free suffixes within 60 characters", () => {
    expect(businessAreaDefaultKey("Apple Ads · Örnek uygulama A", "apple_ads")).toBe("apple-ads-ornek-uygulama-a");
    expect(businessAreaDefaultKey("İçerik ve influencer", "content")).toBe("icerik-ve-influencer");
    expect(businessAreaDefaultKey("···", "store_page")).toBe("store-page");
    expect(businessAreaKeyCandidate("kreatif-uretim", 1)).toBe("kreatif-uretim");
    expect(businessAreaKeyCandidate("kreatif-uretim", 2)).toBe("kreatif-uretim-2");
    const long = "a".repeat(55) + "-bcdef";
    for (const n of [1, 2, 10, 999]) {
      const candidate = businessAreaKeyCandidate(long, n);
      expect(candidate.length).toBeLessThanOrEqual(BUSINESS_AREA_KEY_MAX_LENGTH);
      expect(businessAreaKeySchema.safeParse(candidate).success, candidate).toBe(true);
    }
    // A cut never leaves a dash before the suffix.
    expect(businessAreaKeyCandidate(`${"a".repeat(57)}-bc`, 2)).toBe(`${"a".repeat(57)}-2`);
    expect(firstFreeBusinessAreaKey("kreatif-uretim", new Set())).toBe("kreatif-uretim");
    expect(firstFreeBusinessAreaKey("kreatif-uretim", new Set(["kreatif-uretim", "kreatif-uretim-2"]))).toBe("kreatif-uretim-3");
  });

  it("expands app_company into one Apple Ads area per product and the three shared areas", () => {
    const items = businessAreaTemplateItems("app_company", [PRODUCT_A, PRODUCT_B]);
    expect(items).toEqual([
      { key: "apple-ads-ornek-uygulama-a", name: "Apple Ads · Örnek uygulama A", channel: "apple_ads", projectId: PRODUCT_A.id },
      { key: "apple-ads-ornek-uygulama-b", name: "Apple Ads · Örnek uygulama B", channel: "apple_ads", projectId: PRODUCT_B.id },
      { key: "kreatif-uretim", name: "Kreatif üretim", channel: "creative", projectId: null },
      { key: "magaza-sayfasi-calismasi", name: "Mağaza sayfası çalışması", channel: "store_page", projectId: null },
      { key: "icerik-ve-influencer", name: "İçerik ve influencer", channel: "content", projectId: null },
    ]);
    for (const item of items) {
      expect(businessAreaCreateSchema.safeParse({ name: item.name, channel: item.channel, projectId: item.projectId, key: item.key }).success).toBe(true);
    }
    expect(businessAreaTemplateItems("app_company", []).map((item) => item.key)).toEqual([
      "kreatif-uretim", "magaza-sayfasi-calismasi", "icerik-ve-influencer",
    ]);
  });

  it("keeps template names safe and keys unique for awkward product names", () => {
    const items = businessAreaTemplateItems("app_company", [
      { id: PRODUCT_A.id, name: "Örnek\nuygulama A" },
      // Another product whose name gives the same slug.
      { id: PRODUCT_B.id, name: "Ornek uygulama A" },
      // A product whose name gives no slug, and one with a very long name.
      { id: "cccccccc-dddd-4eee-8fff-000000000000", name: "···" },
      { id: "dddddddd-eeee-4fff-8000-111111111111", name: "ürün ".repeat(40) },
    ]);
    expect(items.slice(0, 4).map((item) => item.key)).toEqual([
      "apple-ads-ornek-uygulama-a",
      "apple-ads-ornek-uygulama-a-2",
      "apple-ads-cccccccc",
      "apple-ads-urun-urun-urun-urun-urun-urun-urun-urun-urun-urun",
    ]);
    expect(items[0]!.name).toBe("Apple Ads · Örnek uygulama A");
    expect(items[2]!.name).toBe("Apple Ads · ···");
    expect(Array.from(items[3]!.name).length).toBeLessThanOrEqual(BUSINESS_AREA_NAME_MAX_LENGTH);
    expect(items[3]!.name.endsWith("…")).toBe(true);
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
    for (const item of items) expect(businessAreaKeySchema.safeParse(item.key).success, item.key).toBe(true);
  });

  it("needs a product on the ad channels a per-product source reports, and lets the others be shared (phase 2)", () => {
    const needing = BUSINESS_AREA_CHANNELS.filter((channel) => businessAreaNeedsProduct(channel));
    expect(needing).toEqual(["apple_ads", "meta", "google_ads", "tiktok"]);
    expect(BUSINESS_FINANCE_ERROR_CODES.area_product_required).toBe(422);
    // The template never makes a shared area of such a channel.
    const items = businessAreaTemplateItems("app_company", [PRODUCT_A, PRODUCT_B]);
    expect(items.filter((item) => item.projectId === null && businessAreaNeedsProduct(item.channel))).toEqual([]);
  });
});
