/**
 * Fork (finance): the field mapping of an Adapty source (doc §8.8.3): defaults, the strict overrides schema and the
 * resolver the Adapty provider reads. Public through `../business-finance.ts`.
 */
import { z } from "zod";

// §8.8.3 Adapty field mapping. Meanings confirmed by Phase 0 part A (VPN-1295, 2026-11-28): `revenue` is the
// customer price with tax, `proceeds` is after the store commission, `net_revenue` is after commission and tax,
// all three in USD and already net of refunds on the refund day. Store tax and commission are derived per country
// (§8.8.2). A per-source override fixes a field name or a label, never a rate: there is no commission override
// (every app is in Apple's Small Business Program; the rate is fixed in Adapty, then re-pulled).
export interface AdaptyFieldMapping {
  /** Metric keys of the money charts (`revenue`, `refund_money`): customer price with tax, after commission, after commission and tax. */
  moneyFields: { gross: string; afterCommission: string; afterCommissionAndTax: string };
  /**
   * Adapty deducts refunds inside all three money fields on the refund day (a day can be negative), so customers
   * paid = gross + the `refund_money` gross and refunds are never subtracted again. Only `true` is accepted.
   */
  refundsIncludedInRevenue: true;
  /** Series labels (`title`, else `type`) of segmentation "period": first payments (trial conversions included) and renewals. */
  period: { newLabels: readonly string[]; renewalLabels: readonly string[]; otherLabelsAre: "renewal" | "unknown" };
  /**
   * `dimension` is both the revenue filter key (ads) and the segmentation of new subscribers. Ads = `adLabels`;
   * without ads = `organicLabels` (organic plus "No Data"); revenue without ads is total − ads.
   */
  acquisition: { dimension: string; adLabels: readonly string[]; organicLabels: readonly string[] };
  /** Phase 2: extra cohort requests per campaign × country (country codes upper case). Unused in phase 1a. */
  cohortCountrySplit: boolean;
}
export const ADAPTY_FIELD_MAPPING_DEFAULTS = {
  moneyFields: { gross: "revenue", afterCommission: "proceeds", afterCommissionAndTax: "net_revenue" },
  refundsIncludedInRevenue: true,
  period: {
    newLabels: ["Activation", "Trial"],
    renewalLabels: ["Renewal 1", "Renewal 2", "Renewal 3", "Renewal 4", "Renewal 5", "Renewals 6+"],
    otherLabelsAre: "unknown",
  },
  acquisition: { dimension: "attribution_status", adLabels: ["non_organic"], organicLabels: ["organic", "No Data"] },
  cohortCountrySplit: false,
} as const satisfies AdaptyFieldMapping;
const adaptyFieldNameSchema = z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/, "Use an Adapty field name such as net_revenue");
const adaptyLabelSchema = z.string().trim().min(1).max(64);
const adaptyLabelListSchema = z.array(adaptyLabelSchema).max(20);
const adaptyFieldMappingObjectSchema = z
  .object({
    moneyFields: z
      .object({
        gross: adaptyFieldNameSchema.optional(),
        afterCommission: adaptyFieldNameSchema.optional(),
        afterCommissionAndTax: adaptyFieldNameSchema.optional(),
      })
      .strict()
      .optional(),
    refundsIncludedInRevenue: z.literal(true).optional(),
    period: z
      .object({
        newLabels: adaptyLabelListSchema.min(1).optional(),
        renewalLabels: adaptyLabelListSchema.min(1).optional(),
        otherLabelsAre: z.enum(["renewal", "unknown"]).optional(),
      })
      .strict()
      .optional(),
    acquisition: z
      .object({
        dimension: adaptyFieldNameSchema.optional(),
        adLabels: adaptyLabelListSchema.min(1).optional(),
        organicLabels: adaptyLabelListSchema.optional(),
      })
      .strict()
      .optional(),
    cohortCountrySplit: z.boolean().optional(),
  })
  .strict();
export type AdaptyFieldMappingOverrides = z.infer<typeof adaptyFieldMappingObjectSchema>;
function adaptyLabelOverlap(a: readonly string[], b: readonly string[]): string | null {
  const left = new Set(a.map((label) => label.trim().toLowerCase()));
  return b.find((label) => left.has(label.trim().toLowerCase())) ?? null;
}
/** `business_data_sources.field_mapping` overrides (strict). With the defaults applied, no label may sit in two lists. */
export const adaptyFieldMappingSchema = adaptyFieldMappingObjectSchema.superRefine((overrides, ctx) => {
  const mapping = resolveAdaptyFieldMapping(overrides);
  const period = adaptyLabelOverlap(mapping.period.newLabels, mapping.period.renewalLabels);
  if (period !== null) ctx.addIssue({ code: "custom", path: ["period"], message: `"${period}" is both a new and a renewal label` });
  const acquisition = adaptyLabelOverlap(mapping.acquisition.adLabels, mapping.acquisition.organicLabels);
  if (acquisition !== null) ctx.addIssue({ code: "custom", path: ["acquisition"], message: `"${acquisition}" is both an ad and a without-ads label` });
});
/** Defaults with a source's overrides applied. */
export function resolveAdaptyFieldMapping(overrides: AdaptyFieldMappingOverrides | null | undefined): AdaptyFieldMapping {
  const o: AdaptyFieldMappingOverrides = overrides ?? {};
  const d = ADAPTY_FIELD_MAPPING_DEFAULTS;
  return {
    moneyFields: {
      gross: o.moneyFields?.gross ?? d.moneyFields.gross,
      afterCommission: o.moneyFields?.afterCommission ?? d.moneyFields.afterCommission,
      afterCommissionAndTax: o.moneyFields?.afterCommissionAndTax ?? d.moneyFields.afterCommissionAndTax,
    },
    refundsIncludedInRevenue: true,
    period: {
      newLabels: o.period?.newLabels ?? d.period.newLabels,
      renewalLabels: o.period?.renewalLabels ?? d.period.renewalLabels,
      otherLabelsAre: o.period?.otherLabelsAre ?? d.period.otherLabelsAre,
    },
    acquisition: {
      dimension: o.acquisition?.dimension ?? d.acquisition.dimension,
      adLabels: o.acquisition?.adLabels ?? d.acquisition.adLabels,
      organicLabels: o.acquisition?.organicLabels ?? d.acquisition.organicLabels,
    },
    cohortCountrySplit: o.cohortCountrySplit ?? d.cohortCountrySplit,
  };
}
