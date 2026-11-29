/**
 * Fork (finance): the device history floor (doc/business-finance.md §9.8, §6.6.8), the oldest report day a device can
 * still send. Apple keeps 88 days of reports (`BUSINESS_DEVICE_BACKFILL_DAYS`), so the floor is yesterday − 87 in the
 * zone of the report days. This is the one place the formula lives: the status route's `resumeFromDay` clamp and the
 * ingest-time cursor clamp (`device-channel.ts`) and the batch writer's device cursor rule (`ingest.ts`) all use it.
 */
import { BUSINESS_DEVICE_BACKFILL_DAYS, addDays, asOfDay, isBusinessTimeZone, type BusinessDay } from "@paperclipai/shared";

/**
 * The zone of a device's report days: the locked provider zone, else the batch's zone, else "UTC". The first zone that
 * is set decides; a zone that is set but not valid reads as "UTC".
 */
export function businessDeviceReportTimeZone(lockedZone: string | null | undefined, batchZone?: string | null): string {
  const zone = lockedZone ?? batchZone ?? null;
  return zone && isBusinessTimeZone(zone) ? zone : "UTC";
}

/** The device's yesterday in the report days' zone (`businessDeviceReportTimeZone` of the given zone). */
export function businessDeviceYesterday(reportTimeZone: string | null | undefined, now: Date): BusinessDay {
  return asOfDay(now, businessDeviceReportTimeZone(reportTimeZone));
}

/** The floor from the device's yesterday: `yesterday − 87`, so the window `[floor, yesterday]` holds 88 days. */
export function businessDeviceHistoryFloorFrom(yesterday: BusinessDay): BusinessDay {
  return addDays(yesterday, 1 - BUSINESS_DEVICE_BACKFILL_DAYS);
}

/** The floor at `now` with days in `reportTimeZone` (missing or not valid: "UTC"). */
export function businessDeviceHistoryFloor(reportTimeZone: string | null | undefined, now: Date): BusinessDay {
  return businessDeviceHistoryFloorFrom(businessDeviceYesterday(reportTimeZone, now));
}
