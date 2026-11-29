/**
 * Fork (finance): marketing area names, keys and the `app_company` template (doc §2.3.2, §6.3.1). The server stores
 * what these rules give (`server/src/services/business-finance/areas.ts`), and the UI previews the template with the
 * same rule ("5 alan açılacak" on Kurulum), so neither side builds a name or a key on its own. Public through
 * `../business-finance.ts`.
 */
import {
  BUSINESS_CHANNEL_SOURCE_SERVICES,
  BUSINESS_LEDGER_CATEGORIES,
  BUSINESS_SOURCE_SERVICES,
  type BusinessAreaChannel,
  type BusinessAreaTemplate,
} from "./constants.js";
import { businessSlug } from "./format.js";

/** The longest area name (`businessAreaCreateSchema`) and key (`businessAreaKeySchema`). */
export const BUSINESS_AREA_NAME_MAX_LENGTH = 80;
export const BUSINESS_AREA_KEY_MAX_LENGTH = 60;

/** Line breaks, control characters and invisible format characters (bidi overrides, zero-width spaces). */
const AREA_NAME_SEPARATORS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/**
 * An area name as it is stored: one line (line breaks, control characters and invisible format characters become a
 * space), runs of spaces one, trimmed, and cut to 80 characters with an ellipsis. The template's names come from product
 * names, which agents that read a product may rename, and area names reach the budget cards. Returns "" when nothing
 * visible is left (the server then refuses a typed name with 400).
 */
export function cleanBusinessAreaName(raw: string): string {
  const cleaned = raw.normalize("NFC").replace(AREA_NAME_SEPARATORS, " ").replace(/\s+/gu, " ").trim();
  const characters = Array.from(cleaned);
  if (characters.length <= BUSINESS_AREA_NAME_MAX_LENGTH) return cleaned;
  return `${characters.slice(0, BUSINESS_AREA_NAME_MAX_LENGTH - 1).join("").trimEnd()}…`;
}

/**
 * Whether an area of `channel` must name one product (phase 2, 2026-11-29; 422 `area_product_required` on the area
 * writes). Ad spend of the channels that a per-product source reports (`BUSINESS_CHANNEL_SOURCE_SERVICES`: Apple Ads,
 * Meta, Google Ads, TikTok) joins an area of its exact channel and product only (doc §6.6.6), so a shared ("İki ürün")
 * area of such a channel would never receive any spend. `other` keeps the shared choice: its spend is typed by hand
 * into the area a person picks. Creative, store page and content areas may be shared.
 */
export function businessAreaNeedsProduct(channel: BusinessAreaChannel): boolean {
  return Object.prototype.hasOwnProperty.call(BUSINESS_CHANNEL_SOURCE_SERVICES, channel);
}

/** The key an area gets when none is typed: a slug of its name, else of its channel ("apple-ads"). */
export function businessAreaDefaultKey(name: string, channel: BusinessAreaChannel): string {
  return businessSlug(name, BUSINESS_AREA_KEY_MAX_LENGTH) || businessSlug(channel, BUSINESS_AREA_KEY_MAX_LENGTH);
}

/**
 * The `n`-th key candidate of a base: the base itself for n = 1, else `<base>-<n>` with the base cut so the key stays
 * within 60 characters (`businessAreaKeySchema`).
 */
export function businessAreaKeyCandidate(base: string, n: number): string {
  if (n <= 1) return base.slice(0, BUSINESS_AREA_KEY_MAX_LENGTH).replace(/-+$/, "");
  const suffix = `-${n}`;
  return `${base.slice(0, BUSINESS_AREA_KEY_MAX_LENGTH - suffix.length).replace(/-+$/, "")}${suffix}`;
}

/** The first candidate of `base` that `taken` does not hold (`base`, `base-2`, `base-3`, …); null after 999 tries. */
export function firstFreeBusinessAreaKey(base: string, taken: ReadonlySet<string>): string | null {
  for (let n = 1; n < 1000; n++) {
    const candidate = businessAreaKeyCandidate(base, n);
    if (!taken.has(candidate)) return candidate;
  }
  return null;
}

/** One area the template creates (as a draft). */
export interface BusinessAreaTemplateItem {
  key: string;
  name: string;
  channel: BusinessAreaChannel;
  /** The product; null = shared by every product ("İki ürün"). */
  projectId: string | null;
}

/** The shared areas of `app_company`, after the per-product ones; their names are the category labels. */
const APP_COMPANY_SHARED_CHANNELS = ["creative", "store_page", "content"] as const satisfies readonly BusinessAreaChannel[];

/**
 * The areas a template creates (§6.3.1), in order. `app_company`: one Apple Ads area per product, in the order given
 * ("Apple Ads · {product}", key "apple-ads-<product slug>"), then the three shared areas "Kreatif üretim", "Mağaza
 * sayfası çalışması" and "İçerik ve influencer". A product whose name gives no slug gets "apple-ads-<first 8 hex of its
 * id>", and a key an earlier item already took gets `-2`, `-3`, …, so the template's keys are unique. The caller passes
 * the products it uses: the server passes the company's live, open projects sorted by name (Turkish order, then id),
 * which is also what a preview should pass. Which items already exist is the server's decision (it skips them).
 */
export function businessAreaTemplateItems(
  template: BusinessAreaTemplate,
  products: ReadonlyArray<{ id: string; name: string }>,
): BusinessAreaTemplateItem[] {
  if (template !== "app_company") return [];
  const items: BusinessAreaTemplateItem[] = [];
  const taken = new Set<string>();
  const add = (item: Omit<BusinessAreaTemplateItem, "key">, base: string) => {
    const key = firstFreeBusinessAreaKey(base, taken);
    if (key === null) return;
    taken.add(key);
    items.push({ key, ...item });
  };
  const adsLabel = BUSINESS_SOURCE_SERVICES.apple_ads.tr;
  for (const product of products) {
    const productName = cleanBusinessAreaName(product.name);
    const name = productName ? cleanBusinessAreaName(`${adsLabel} · ${productName}`) : adsLabel;
    const base = businessSlug(productName, BUSINESS_AREA_KEY_MAX_LENGTH)
      ? businessSlug(`${adsLabel} ${productName}`, BUSINESS_AREA_KEY_MAX_LENGTH)
      : `${businessSlug(adsLabel)}-${product.id.replace(/[^0-9a-f]/gi, "").slice(0, 8).toLowerCase()}`;
    add({ name, channel: "apple_ads", projectId: product.id }, base);
  }
  for (const channel of APP_COMPANY_SHARED_CHANNELS) {
    const name = BUSINESS_LEDGER_CATEGORIES[channel].tr;
    add({ name, channel, projectId: null }, businessAreaDefaultKey(name, channel));
  }
  return items;
}
