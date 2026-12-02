import { describe, expect, it } from "vitest";
import {
  BUSINESS_DEVICE_ALLOWED_ROLES, BUSINESS_DEVICE_KIT_FAILURE_CODES, BUSINESS_DEVICE_READ_ONLY_ROLES, BUSINESS_FINANCE_ERROR_CODES,
  businessDeviceCheckSchema, businessDeviceRolesCanWrite, normalizeBusinessDeviceRole,
} from "../business-finance.js";

/**
 * Fork (finance): the device contract parts of the shared module after the growth-pull 1.1.0 decisions of 2026-11-28
 * (doc/business-finance.md §9.3, §9.5): the check body looks at `readOk` first, and a provider key another source of
 * the company uses has its own 409 code.
 */

const kit = { name: "growth-pull", version: "1.1.0" };
const read = { accountCount: 1, roles: ["API Account Read Only"], readOk: true, campaignsSeen: 2 };

describe("device check body (§9.5)", () => {
  it("accepts a failed read with whatever it read before the failure, or 0, [] and null", () => {
    for (const scope of [
      { readOk: false, accountCount: 0, roles: [], campaignsSeen: 0, currency: null, timeZone: null },
      { readOk: false, accountCount: null, roles: null, campaignsSeen: null },
      { readOk: false },
      { ...read, readOk: false, currency: "usd", timeZone: "America/New_York" },
    ]) {
      const parsed = businessDeviceCheckSchema.safeParse({ kit, scope });
      expect(parsed.success, JSON.stringify(scope)).toBe(true);
    }
  });

  it("needs what a successful read saw, and lets currency, time zone and credential expiry be null or left out", () => {
    for (const field of ["accountCount", "roles", "campaignsSeen"] as const) {
      const missing = businessDeviceCheckSchema.safeParse({ kit, scope: { ...read, [field]: null } });
      expect(missing.success, field).toBe(false);
      expect(missing.error?.issues.map((issue) => issue.path.join("."))).toEqual([`scope.${field}`]);
    }
    const bare = businessDeviceCheckSchema.parse({ kit, scope: { ...read, currency: null, timeZone: null } });
    expect(bare.credentialExpiresAt).toBeNull();
    expect(bare.scope.currency).toBeNull();
    expect(businessDeviceCheckSchema.parse({ kit, scope: read, credentialExpiresAt: null }).credentialExpiresAt).toBeNull();
    expect(businessDeviceCheckSchema.parse({ kit, scope: read, credentialExpiresAt: "2027-05-27T00:00:00.000Z" }).credentialExpiresAt)
      .toBe("2027-05-27T00:00:00.000Z");
    expect(businessDeviceCheckSchema.safeParse({ kit, scope: read, credentialExpiresAt: "next spring" }).success).toBe(false);
    // Still strict: nothing beyond kit, scope and credentialExpiresAt, and no unknown scope field.
    expect(businessDeviceCheckSchema.safeParse({ kit, scope: { ...read, egressMatched: true } }).success).toBe(false);
  });
});

describe("device error codes and kit failure codes (§6.1, §9.3)", () => {
  it("answers a provider key used by another source with 409 and keeps accepting all six kit failure codes", () => {
    expect(BUSINESS_FINANCE_ERROR_CODES.device_provider_key_in_use).toBe(409);
    expect(BUSINESS_FINANCE_ERROR_CODES.device_key_in_use).toBe(409);
    expect(BUSINESS_DEVICE_KIT_FAILURE_CODES).toEqual(["node_missing", "permission", "key_unreadable", "kit_mismatch", "network", "other"]);
  });
});

describe("Apple Ads roles (owner 2026-12-02: read and write roles alike)", () => {
  it("tells the kit at most 20 names, read-only ones included, and the read-only list is part of it", () => {
    const allowed = BUSINESS_DEVICE_ALLOWED_ROLES.apple_ads.map(normalizeBusinessDeviceRole);
    expect(allowed.length).toBeLessThanOrEqual(20);
    expect(new Set(allowed).size).toBe(allowed.length);
    for (const role of BUSINESS_DEVICE_READ_ONLY_ROLES.apple_ads) expect(allowed).toContain(normalizeBusinessDeviceRole(role));
    expect(allowed).toEqual(expect.arrayContaining(["api read only", "api account read only", "api campaign manager", "api account manager"]));
  });

  it("says whether the roles a check saw can also write, comparing names the way the kit does", () => {
    expect(normalizeBusinessDeviceRole("  API   Read\tOnly ")).toBe("api read only");
    expect(businessDeviceRolesCanWrite("apple_ads", ["API Read Only"])).toBe(false);
    expect(businessDeviceRolesCanWrite("apple_ads", ["api account read only", "Limited Access: API Read Only"])).toBe(false);
    expect(businessDeviceRolesCanWrite("apple_ads", ["API Read Only", "API Campaign Manager"])).toBe(true);
    expect(businessDeviceRolesCanWrite("apple_ads", ["Some Future Role"])).toBe(true);
    expect(businessDeviceRolesCanWrite("apple_ads", [])).toBe(false);
  });
});
