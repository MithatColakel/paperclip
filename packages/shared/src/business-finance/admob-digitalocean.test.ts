import { describe, expect, it } from "vitest";
import {
  BUSINESS_CASH_SETTINGS_DEFAULTS,
  BUSINESS_FINANCE_ERROR_CODES,
  BUSINESS_GOOGLE_OAUTH_RESULTS,
  BUSINESS_SOURCE_REPORT_TIME_ZONES,
  BUSINESS_SOURCE_SERVICE_KEYS,
  BUSINESS_SOURCE_ERROR_CODES,
  admobPublisherId,
  businessGoogleOauthStartSchema,
  businessSourceCreateSchema,
  businessSourceFeedsReturns,
  businessSourceNeedsOwnerInput,
  businessSourceNeedsProjectNames,
  businessSourceProvision,
  businessSourceReportTimeZone,
  businessSourceUpdateSchema,
  cleanDigitaloceanProjectNames,
  isAdmobAppId,
  isBusinessServersRecurringKey,
  isBusinessSourceAppId,
  isBusinessSourceServiceCreatable,
} from "../business-finance.js";
import { ID_1 } from "./test-fixtures.js";

/**
 * Fork (finance) AdMob and DigitalOcean (2026-12-01, doc §8.10, §8.11): the shared contract of the two sources. The app
 * ids and project names are made up.
 */

const APP = "ca-app-pub-1234567890123456~1111111111";

describe("AdMob and DigitalOcean as sources", () => {
  it("are creatable server-pull sources that write one ledger category each and stay off Getiri", () => {
    for (const service of ["admob", "digitalocean"] as const) expect(isBusinessSourceServiceCreatable(service), service).toBe(true);
    expect(businessSourceProvision("admob")).toEqual({ ledger: ["in_app_ads"], measures: [], campaigns: false, cohorts: false, storeReport: false });
    expect(businessSourceProvision("digitalocean")).toEqual({ ledger: ["servers"], measures: [], campaigns: false, cohorts: false, storeReport: false });
    // Getiri lists the sources whose data feeds campaign returns; the in-app income and the server bill are not among them.
    expect(BUSINESS_SOURCE_SERVICE_KEYS.filter((service) => businessSourceFeedsReturns(service))).toEqual(["adapty", "apple_ads", "app_store_payouts"]);
    expect(BUSINESS_SOURCE_ERROR_CODES).toContain("project_not_found");
    expect([BUSINESS_FINANCE_ERROR_CODES.oauth_public_url_missing, BUSINESS_FINANCE_ERROR_CODES.source_covers_entry, BUSINESS_FINANCE_ERROR_CODES.manual_overlap])
      .toEqual([409, 409, 409]);
    expect(BUSINESS_GOOGLE_OAUTH_RESULTS).toContain("connected");
  });

  it("read their days in their providers' zones, one map for the pull and activation", () => {
    expect(BUSINESS_SOURCE_REPORT_TIME_ZONES).toEqual({ appsflyer: "UTC", admob: "America/Los_Angeles", digitalocean: "UTC" });
    expect(businessSourceReportTimeZone("adapty")).toBeNull();
    expect(businessSourceReportTimeZone("admob")).toBe("America/Los_Angeles");
  });

  it("need what only the owner types, so an approved connection request adds neither", () => {
    expect(BUSINESS_SOURCE_SERVICE_KEYS.filter((service) => businessSourceNeedsOwnerInput(service))).toEqual(["appsflyer", "admob", "digitalocean"]);
    expect(BUSINESS_SOURCE_SERVICE_KEYS.filter((service) => businessSourceNeedsProjectNames(service))).toEqual(["digitalocean"]);
  });

  it("pays in-app ad income one month later by default (owner decision of 2026-12-01)", () => {
    expect(BUSINESS_CASH_SETTINGS_DEFAULTS.inAppAdsPayoutMonthsLater).toBe(1);
  });
});

describe("the AdMob app id", () => {
  it("is ca-app-pub-<digits>~<digits>, and its publisher is the pub- part", () => {
    for (const ok of [APP, "ca-app-pub-1~2"]) expect(isAdmobAppId(ok), ok).toBe(true);
    for (const bad of ["ca-app-pub-123", "ca-app-pub-12/34", "ca-app-pub-1~2~3", "pub-123~4", " ca-app-pub-1~2", `ca-app-pub-${"1".repeat(21)}~1`, 12, null]) {
      expect(isAdmobAppId(bad), String(bad)).toBe(false);
    }
    expect(admobPublisherId(APP)).toBe("pub-1234567890123456");
    expect(admobPublisherId("id123")).toBeNull();
    expect(isBusinessSourceAppId("admob", APP)).toBe(true);
    expect(isBusinessSourceAppId("appsflyer", APP)).toBe(false);
    expect(isBusinessSourceAppId("admob", "id123")).toBe(false);
  });
});

describe("the DigitalOcean project names and the replaced invoice", () => {
  it("are kept as DigitalOcean spells them, once each, 1 to 10 names on one line each", () => {
    expect(cleanDigitaloceanProjectNames([" ornek-sunucular ", "Ornek Web", "ornek-sunucular"])).toEqual(["ornek-sunucular", "Ornek Web"]);
    expect(cleanDigitaloceanProjectNames([])).toBeNull();
    expect(cleanDigitaloceanProjectNames(["   "])).toBeNull();
    expect(cleanDigitaloceanProjectNames(["iki\nsatır"])).toBeNull();
    expect(cleanDigitaloceanProjectNames(["x".repeat(176)])).toBeNull();
    expect(cleanDigitaloceanProjectNames(Array.from({ length: 11 }, (_, index) => `p${index}`))).toBeNull();
    expect(isBusinessServersRecurringKey("servers:digitalocean")).toBe(true);
    for (const bad of ["tools:digitalocean", "servers:", "servers:Digital Ocean", "servers"]) expect(isBusinessServersRecurringKey(bad), bad).toBe(false);
  });
});

describe("the AdMob and DigitalOcean bodies", () => {
  it("add an AdMob source with its app id, and a DigitalOcean source with its projects and an optional product", () => {
    expect(businessSourceCreateSchema.parse({ service: "admob", projectId: ID_1, appId: ` ${APP} ` }).appId).toBe(APP);
    for (const body of [
      { service: "admob", projectId: ID_1 },
      { service: "admob", projectId: ID_1, appId: "id1234567890" },
      { service: "appsflyer", projectId: ID_1, appId: APP },
      { service: "admob", appId: APP },
    ]) {
      expect(businessSourceCreateSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
    expect(businessSourceCreateSchema.parse({ service: "digitalocean", projectNames: ["ornek-sunucular", " ornek-sunucular"] }))
      .toEqual({ service: "digitalocean", projectNames: ["ornek-sunucular"] });
    expect(businessSourceCreateSchema.parse({ service: "digitalocean", projectId: ID_1, projectNames: ["a"], replacesRecurringKey: null }).replacesRecurringKey).toBeNull();
    for (const body of [
      { service: "digitalocean" },
      { service: "digitalocean", projectNames: [] },
      { service: "digitalocean", projectNames: ["a"], replacesRecurringKey: "tools:x" },
      { service: "adapty", projectId: ID_1, projectNames: ["a"] },
      { service: "adapty", projectId: ID_1, replacesRecurringKey: "servers:x" },
      { service: "adapty" },
    ]) {
      expect(businessSourceCreateSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
    expect(businessSourceUpdateSchema.parse({ projectNames: ["b"], replacesRecurringKey: "servers:hetzner" })).toEqual({ projectNames: ["b"], replacesRecurringKey: "servers:hetzner" });
    expect(businessSourceUpdateSchema.safeParse({ projectNames: [] }).success).toBe(false);
  });

  it("start a Google sign-in with the owner's own web client, never echoing the secret", () => {
    const body = { clientId: "123-abc.apps.googleusercontent.com", clientSecret: "SECRET-NOT-ECHOED-1" };
    expect(businessGoogleOauthStartSchema.parse(body)).toEqual(body);
    for (const bad of [{ ...body, clientId: "123-abc" }, { ...body, clientSecret: "with space" }, { ...body, extra: 1 }, { clientId: body.clientId }]) {
      const parsed = businessGoogleOauthStartSchema.safeParse(bad);
      expect(parsed.success, JSON.stringify(Object.keys(bad))).toBe(false);
      expect(JSON.stringify(parsed.error?.issues)).not.toContain("SECRET-NOT-ECHOED-1");
    }
  });
});
