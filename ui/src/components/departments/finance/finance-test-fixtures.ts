/**
 * Fork (finance): sample data for the Finans UI tests. Names are made up ("Örnek uygulama A"); the month is the
 * drafts' sample month (November 2026, data through the 27th).
 */
import {
  BUSINESS_DEVICE_KIT_COMMAND,
  BUSINESS_FINANCE_FEATURES,
  BUSINESS_SOURCE_LATE_AFTER_HOURS,
  type BusinessDeviceSetupView,
  type BusinessFinanceAccess,
  type BusinessSourceView,
} from "@paperclipai/shared";

export const SAMPLE_MONTH = "2026-11";
export const SAMPLE_AS_OF = "2026-11-27";
export const SAMPLE_TIME_ZONE = "Europe/Istanbul";

export function financeAccess(overrides: Partial<BusinessFinanceAccess> = {}): BusinessFinanceAccess {
  return {
    enabled: true,
    role: "owner",
    tabs: ["overview", "budget", "entries", "sources", "settings"],
    can: {
      setBudget: true,
      requestBudget: true,
      draftBudget: true,
      mapCampaigns: true,
      openOverrunCard: true,
      openStopCard: true,
    },
    counts: { areasOver: 0, sourcesNeedingAttention: 0, openStopCards: 0 },
    // Phase 2 has shipped (decision 8 of the phase-2 integration): tests assume returns and campaign money on, whatever
    // the build's flag says; the phase-3 flags (month close, cash, beyond 60 days) follow the build.
    features: { ...BUSINESS_FINANCE_FEATURES, returns: true, campaignMoney: true },
    ...overrides,
  };
}

type SourceBase = Pick<BusinessSourceView, "id" | "name" | "service" | "mode">;

export function sourceView(base: SourceBase, overrides: Partial<BusinessSourceView> = {}): BusinessSourceView {
  return {
    key: base.id,
    projectId: "project-a",
    projectName: "Örnek uygulama A",
    displayStatus: "connected",
    statusCode: null,
    message: null,
    secret: null,
    expiresAt: null,
    expiresInDays: null,
    schedule:
      base.mode === "server_pull"
        ? { kind: "server_daily", localTime: "07:00", timeZone: SAMPLE_TIME_ZONE }
        : base.mode === "device_push"
          ? { kind: "device_daily", utcTime: "05:00" }
          : base.mode === "manual"
            ? { kind: "manual_monthly" }
            : { kind: "continuous" },
    lastSuccessAt: null,
    lastDataDay: null,
    nextPullAt: null,
    failureCount: 0,
    coverage: null,
    backfill: null,
    lateAfterHours: BUSINESS_SOURCE_LATE_AFTER_HOURS,
    lastTestOkAt: null,
    resend: null,
    device: null,
    providerLocks: { currency: null, timeZone: null, timeZoneDiffersFromFinance: false },
    monthTotals: null,
    reminders: [],
    openSetupId: null,
    openConnectionRequest: null,
    // Fork (finance) AppsFlyer (§8.9): only an AppsFlyer source names its app (AdMob too, since 2026-12-01).
    providerApp: null,
    // Fork (finance) AdMob/DigitalOcean (§8.11): only a DigitalOcean source carries its projects and months.
    digitalocean: null,
    ...base,
    ...overrides,
  };
}

/**
 * The device block of a device source card ("Örnek Mac A"; its key active unless overridden). `lastCheck` is always
 * sent by the server (decision 9): null until the key's setup was checked.
 */
export function deviceView(overrides: Partial<NonNullable<BusinessSourceView["device"]>> = {}): NonNullable<BusinessSourceView["device"]> {
  return {
    agentId: "agent-a",
    agentName: "Örnek ajan A",
    deviceName: "Örnek Mac A",
    keyState: "active",
    keyFingerprint: null,
    lastCheck: null,
    ...overrides,
  };
}

/** Days of the sample month from `from` to `to`, as "2026-11-DD". */
export function sampleDays(from: number, to: number): string[] {
  return Array.from({ length: to - from + 1 }, (_, index) => `2026-11-${String(from + index).padStart(2, "0")}`);
}

const DEVICE_STEP_KEYS = ["choose_device", "device_setup", "public_key", "provider_user", "device_ids", "check", "schedule"] as const;

/** The setup view's configure command for the sample source (the server builds it from the kit's invocation). */
export const SAMPLE_CONFIGURE_COMMAND = `${BUSINESS_DEVICE_KIT_COMMAND} configure --source apple-ads-ornek-uygulama-a`;

/** A device check result: the scope proof of §9.5 (no exit address: the owner chose no IP lock, 2026-11-15). */
export function checkView(
  overrides: Partial<NonNullable<BusinessDeviceSetupView["check"]>> = {},
): NonNullable<BusinessDeviceSetupView["check"]> {
  return {
    at: "2026-11-27T09:00:00.000Z",
    passed: true,
    code: null,
    roles: ["API Account Read Only"],
    accountCount: 1,
    readOk: true,
    campaignsSeen: 2,
    currency: "USD",
    timeZone: "UTC",
    credentialExpiresAt: null,
    ...overrides,
  };
}

/**
 * A setup view whose seven steps take `states` in order (missing ones wait). `reusedSteps` marks done steps with
 * `note: "reused"` (§9.12). `recheckTask` is always sent by the server (decision 9): null before the first re-check.
 */
export function setupView(
  status: BusinessDeviceSetupView["status"],
  states: ReadonlyArray<BusinessDeviceSetupView["steps"][number]["state"]>,
  overrides: Partial<BusinessDeviceSetupView> = {},
  reusedSteps: ReadonlyArray<BusinessDeviceSetupView["steps"][number]["key"]> = [],
): BusinessDeviceSetupView {
  return {
    id: "setup-1",
    status,
    startedAt: "2026-11-27T08:00:00.000Z",
    startedByName: "Sahip",
    expiresAt: "2026-12-04T08:00:00.000Z",
    agent: { id: "agent-a", name: "Örnek ajan A" },
    environment: { id: "env-a", name: "Örnek ortam A" },
    device: { id: "device-a", name: "Örnek Mac A" },
    task: { issueId: "issue-12", identifier: "TES-12", status: "todo" },
    recheckTask: null,
    run: { state: null, waitReason: null },
    providerKey: null,
    deviceKey: null,
    check: null,
    failureCode: null,
    configureCommand: SAMPLE_CONFIGURE_COMMAND,
    schedule: { utcTime: "05:00" },
    backfillDays: 88,
    kitDrift: null,
    steps: DEVICE_STEP_KEYS.map((key, index) => ({
      key,
      state: states[index] ?? "waiting",
      at: null,
      detail: null,
      note: reusedSteps.includes(key) ? "reused" : null,
    })),
    ...overrides,
  };
}
