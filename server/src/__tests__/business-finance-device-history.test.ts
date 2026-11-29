import { describe, expect, it } from "vitest";
import { BUSINESS_DEVICE_BACKFILL_DAYS, dayDiff } from "@paperclipai/shared";
import {
  businessDeviceHistoryFloor,
  businessDeviceHistoryFloorFrom,
  businessDeviceReportTimeZone,
  businessDeviceYesterday,
} from "../services/business-finance/device-history.js";

/**
 * Fork (finance): the one 88-day floor of the device channel (doc/business-finance.md §9.8, §6.6.8; review 1a D4),
 * shared by the status route's `resumeFromDay`, the ingest-time cursor clamp and the batch writer's cursor rule.
 * Pure: no database, no clock but the one passed in.
 */

const NOW = new Date("2026-11-28T09:00:00.000Z");

describe("device history floor (§9.8)", () => {
  it("is yesterday − 87 in the report days' zone, so the window up to yesterday holds 88 days", () => {
    expect(businessDeviceYesterday("UTC", NOW)).toBe("2026-11-27");
    expect(businessDeviceHistoryFloorFrom("2026-11-27")).toBe("2026-09-01");
    expect(businessDeviceHistoryFloor("UTC", NOW)).toBe("2026-09-01");
    expect(dayDiff("2026-11-27", businessDeviceHistoryFloor("UTC", NOW)) + 1).toBe(BUSINESS_DEVICE_BACKFILL_DAYS);
    // 09:00 UTC on 11-28 is 23:00 on 11-27 in Honolulu: yesterday there is 11-26.
    expect(businessDeviceYesterday("Pacific/Honolulu", NOW)).toBe("2026-11-26");
    expect(businessDeviceHistoryFloor("Pacific/Honolulu", NOW)).toBe("2026-08-31");
  });

  it("reads a missing or invalid zone as UTC, and takes the locked zone before the batch's", () => {
    expect(businessDeviceHistoryFloor(null, NOW)).toBe("2026-09-01");
    expect(businessDeviceHistoryFloor(undefined, NOW)).toBe("2026-09-01");
    expect(businessDeviceHistoryFloor("Not/AZone", NOW)).toBe("2026-09-01");
    expect(businessDeviceReportTimeZone("Pacific/Honolulu", "UTC")).toBe("Pacific/Honolulu");
    expect(businessDeviceReportTimeZone(null, "Pacific/Honolulu")).toBe("Pacific/Honolulu");
    expect(businessDeviceReportTimeZone(undefined)).toBe("UTC");
    expect(businessDeviceReportTimeZone(null, null)).toBe("UTC");
    // The locked zone decides even when it is not valid (it reads as UTC; a batch zone never overrides a lock).
    expect(businessDeviceReportTimeZone("Not/AZone", "Pacific/Honolulu")).toBe("UTC");
  });
});
