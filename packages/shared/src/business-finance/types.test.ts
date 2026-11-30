import { describe, expect, it } from "vitest";
import type {
  BusinessCashView, BusinessDeviceSetupView, BusinessLongTermView, BusinessMonthClose, BusinessSourceView,
} from "../business-finance.js";

/**
 * Fork (finance, phase 1a review decision 9): the server always sends `recheckTask`, `secret.testedVersionMatches` and
 * `device.lastCheck`, so the shared types require them (null where the value can be absent). These are compile-time
 * checks: the shared type check fails when a field turns optional again or stops allowing null.
 */

/** The keys of `T` a value may not leave out (`{}` does not satisfy `Pick<T, K>` for a required `K`). */
type RequiredKeys<T> = { [K in keyof T]-?: {} extends Pick<T, K> ? never : K }[keyof T];
type IsRequired<T, K extends keyof T> = K extends RequiredKeys<T> ? true : false;
type AllowsNull<T> = null extends T ? true : false;

type SourceSecret = NonNullable<BusinessSourceView["secret"]>;
type SourceDevice = NonNullable<BusinessSourceView["device"]>;

const required: [
  IsRequired<BusinessDeviceSetupView, "recheckTask">,
  IsRequired<SourceSecret, "testedVersionMatches">,
  IsRequired<SourceDevice, "lastCheck">,
] = [true, true, true];
const nullable: [
  AllowsNull<BusinessDeviceSetupView["recheckTask"]>,
  AllowsNull<SourceSecret["testedVersionMatches"]>,
  AllowsNull<SourceDevice["lastCheck"]>,
] = [true, true, true];

// Fork (finance) AppsFlyer (doc §8.9): every source card says whether it names a provider app (null when it does not).
const providerApp: [IsRequired<BusinessSourceView, "providerApp">, AllowsNull<BusinessSourceView["providerApp"]>] = [true, true];

describe("business finance view types (review 1a decision 9)", () => {
  it("require the fields the server always sends and keep null for an absent value", () => {
    expect(required).toEqual([true, true, true]);
    expect(nullable).toEqual([true, true, true]);
    // A view without a re-check task, a stored test or a check says so with null.
    const device: SourceDevice = { agentId: null, agentName: null, deviceName: null, keyState: null, keyFingerprint: null, lastCheck: null };
    const secret: SourceSecret = { configured: false, origin: null, latestVersion: null, lastRotatedAt: null, testedVersionMatches: null };
    expect([device.lastCheck, secret.testedVersionMatches]).toEqual([null, null]);
    expect(providerApp).toEqual([true, true]);
  });
});

/**
 * Phase-3 integration, decision 7 (2026-11-29): the phase-3 fields the server always sends are required (they were
 * optional so earlier fixtures compiled). Compile-time checks: the shared type check fails when one turns optional again.
 */
/** Every key of `K` is required (not distributive: one optional key makes it false). */
type AllRequired<T, K extends keyof T> = [K] extends [RequiredKeys<T>] ? true : false;
type CashInflow = BusinessCashView["inflows"][number];
type CashOutflow = BusinessCashView["outflows"][number];
type CashPayout = BusinessCashView["payoutTable"][number];
type LongTermRow = BusinessLongTermView["rows"][number];
type LongTermPoint = LongTermRow["points"][number];
type LongTermExpected = NonNullable<LongTermRow["expected12"]>;

const phase3Required: [
  AllRequired<BusinessMonthClose, "closeBlocker">,
  AllRequired<BusinessMonthClose, "reopenBlocker">,
  AllRequired<CashInflow, "kind">,
  AllRequired<CashInflow, "sourceMonth">,
  AllRequired<CashInflow, "projected">,
  AllRequired<CashOutflow, "basisMonth">,
  AllRequired<CashPayout, "projected">,
  AllRequired<BusinessCashView, "asOfDay" | "enteredBalance" | "inflowTotalCents" | "outflowTotalCents">,
  AllRequired<BusinessCashView, "otherScenarioOutflowTotalCents" | "otherScenarioMarketingCents" | "projectionBasisMonth">,
  AllRequired<BusinessLongTermView, "month" | "asOfDay" | "basis" | "products" | "reads">,
  AllRequired<BusinessLongTermView["rules"], "verdictDays" | "profitableMin" | "borderlineMin">,
  AllRequired<LongTermRow, "projectId" | "channel" | "areaId" | "brandSearch" | "monthSpendCents" | "historyDays">,
  AllRequired<LongTermPoint, "multiplier">,
  AllRequired<LongTermExpected, "multiplier">,
] = [true, true, true, true, true, true, true, true, true, true, true, true, true, true];
const phase3Nullable: [
  AllowsNull<BusinessMonthClose["closeBlocker"]>,
  AllowsNull<BusinessMonthClose["reopenBlocker"]>,
  AllowsNull<CashOutflow["basisMonth"]>,
  AllowsNull<LongTermPoint["multiplier"]>,
  AllowsNull<LongTermRow["historyDays"]>,
] = [true, true, true, true, true];

describe("business finance phase-3 view types (integration decision 7)", () => {
  it("require the phase-3 fields the server always sends and keep null where a value can be absent", () => {
    expect(phase3Required.every(Boolean)).toBe(true);
    expect(phase3Nullable.every(Boolean)).toBe(true);
    // An open month that would close now, and a cost line without a repeated month (marketing), say so with null.
    const blockers: Pick<BusinessMonthClose, "closeBlocker" | "reopenBlocker"> = { closeBlocker: null, reopenBlocker: null };
    const marketing: CashOutflow = { group: "marketing", cents: "0.0000000", schedule: "daily", basisMonth: null };
    expect([blockers.closeBlocker, blockers.reopenBlocker, marketing.basisMonth]).toEqual([null, null, null]);
  });
});
