/**
 * Fork (finance): what "Anahtar girişi" (`SourceKeyFlowPage`) says for each server-pull service (doc §7.3, §8.9.8,
 * §8.10, §8.11): step 1's lines, the key step's day boundary and expiry, the intro of "Dene" and the side panel. Adapty is
 * the default (its first line names the product); AppsFlyer, AdMob and DigitalOcean have their own texts. Every value is
 * an i18n key of the fork namespace, so the connection guides (`connection-guides.ts`) can name the same lines.
 */
import type { BusinessSourceService } from "@paperclipai/shared";

/** The token's expiry date: optional (Adapty, AppsFlyer), required (DigitalOcean) or not asked (AdMob's Google sign-in). */
export type KeyFlowExpiry = "optional" | "required" | "none";

export interface KeyFlowProfile {
  /** Step 1's lines, read with `{ projects }`; null = Adapty's own lines, whose first names the product. */
  steps: readonly string[] | null;
  stepsSummary: string;
  /** The key step's day boundary, read with `{ zone }`; null = the finance time zone. */
  timeZoneValue: string | null;
  expiry: KeyFlowExpiry;
  testIntro: string;
  /** A line under "Dene" (AppsFlyer's one test a minute). */
  testNote: string | null;
  brings: readonly string[];
  schedule: string;
  /** A last line of "Bu kaynak ne getirir" (AppsFlyer's ROI360 condition). */
  sideNote: string | null;
  whereText: string;
  /** The fourth rule (revoking at the provider). */
  lastRule: string;
}

const ADAPTY: KeyFlowProfile = {
  steps: null,
  stepsSummary: "finance.key.s1.summary",
  timeZoneValue: null,
  expiry: "optional",
  testIntro: "finance.key.s3.intro",
  testNote: null,
  brings: ["finance.key.side.b1", "finance.key.side.b2", "finance.key.side.b3", "finance.key.side.b4"],
  schedule: "finance.key.side.schedule",
  sideNote: null,
  whereText: "finance.key.side.whereText",
  lastRule: "finance.key.side.r4",
};

/** Fork (finance) AppsFlyer (doc §8.9.8): an admin's token for Finance, UTC days, counts that are not P&L. */
const APPSFLYER: KeyFlowProfile = {
  steps: ["a1", "a2", "a3", "a4", "a5"].map((step) => `financeAttribution.key.s1.${step}`),
  stepsSummary: "financeAttribution.key.s1.summary",
  timeZoneValue: "financeAttribution.key.s2.timeZoneValue",
  expiry: "optional",
  testIntro: "financeAttribution.key.s3.intro",
  testNote: "financeAttribution.key.s3.once",
  brings: ["b1", "b2", "b3"].map((key) => `financeAttribution.key.side.${key}`),
  schedule: "financeAttribution.key.side.schedule",
  sideNote: "financeAttribution.key.side.roi",
  whereText: "financeAttribution.key.side.whereText",
  lastRule: "financeAttribution.key.side.r4",
};

/** Fork (finance) AdMob (doc §8.10): the owner's own Google Cloud client, Google's sign-in, Los Angeles days. */
const ADMOB: KeyFlowProfile = {
  steps: ["a1", "a2", "a3", "a4", "a5", "a6"].map((step) => `financeAdmob.key.s1.${step}`),
  stepsSummary: "financeAdmob.key.s1.summary",
  timeZoneValue: "financeAdmob.key.s2.timeZoneValue",
  expiry: "none",
  testIntro: "financeAdmob.key.s3.intro",
  testNote: null,
  brings: ["b1", "b2", "b3"].map((key) => `financeAdmob.key.side.${key}`),
  schedule: "financeAdmob.key.side.schedule",
  sideNote: null,
  whereText: "financeAdmob.key.side.whereText",
  lastRule: "financeAdmob.key.side.r4",
};

/** Fork (finance) DigitalOcean (doc §8.11): a billing:read token with an expiry, the chosen projects, UTC months. */
const DIGITALOCEAN: KeyFlowProfile = {
  steps: ["a1", "a2", "a3", "a4", "a5"].map((step) => `financeDigitalocean.key.s1.${step}`),
  stepsSummary: "financeDigitalocean.key.s1.summary",
  timeZoneValue: "financeDigitalocean.key.s2.timeZoneValue",
  expiry: "required",
  testIntro: "financeDigitalocean.key.s3.intro",
  testNote: null,
  brings: ["b1", "b2", "b3"].map((key) => `financeDigitalocean.key.side.${key}`),
  schedule: "financeDigitalocean.key.side.schedule",
  sideNote: null,
  whereText: "financeDigitalocean.key.side.whereText",
  lastRule: "financeDigitalocean.key.side.r4",
};

/** The texts of a service's key flow; a service without its own reads Adapty's. */
export function keyFlowProfile(service: BusinessSourceService): KeyFlowProfile {
  switch (service) {
    case "appsflyer":
      return APPSFLYER;
    case "admob":
      return ADMOB;
    case "digitalocean":
      return DIGITALOCEAN;
    default:
      return ADAPTY;
  }
}
