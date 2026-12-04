/**
 * Fork (finance, phase 1b): sample data for the Ayarlar and Kurulum tests. Names are made up ("Örnek uygulama A");
 * amounts are sample values, never real figures.
 */
import {
  BUSINESS_FINANCE_SETTINGS_DEFAULTS,
  type BusinessArea,
  type BusinessFinanceSettings,
  type Project,
} from "@paperclipai/shared";

/** A settings view with the defaults (`GET /settings`), switched on in November 2026. */
export function settingsView(overrides: Partial<BusinessFinanceSettings> = {}): BusinessFinanceSettings {
  const d = BUSINESS_FINANCE_SETTINGS_DEFAULTS;
  return {
    companyId: "company-1",
    enabledAt: "2026-11-01T08:00:00.000Z",
    enabledByUserId: "user-owner",
    reportingCurrency: "USD",
    timeZone: d.timeZone,
    incomeBasis: d.incomeBasis,
    includeSalaries: d.includeSalaries,
    includeFixedCosts: d.includeFixedCosts,
    verdictDays: d.verdictDays,
    verdictProfitableMin: d.verdictProfitableMin,
    verdictBorderlineMin: d.verdictBorderlineMin,
    earlyAgeDays: d.earlyAgeDays,
    earlySpendMinCents: d.earlySpendMinCents,
    budgetWarnPercent: d.budgetWarnPercent,
    budgetWarnEnabled: d.budgetWarnEnabled,
    overrunCardsEnabled: d.overrunCardsEnabled,
    lateSourceWarningEnabled: d.lateSourceWarningEnabled,
    stopCardSuggestionsEnabled: d.stopCardSuggestionsEnabled,
    // Fork (finance) plan 2026-12-04 Faz 2/3: the 1-year forecast's target and thresholds.
    forecastTargetRatio: d.forecastTargetRatio,
    forecastKeepPercent: d.forecastKeepPercent,
    forecastStopPercent: d.forecastStopPercent,
    agentReaderIds: [],
    campaignAgentId: null,
    targetConfirmedAt: null,
    cashSettings: {},
    cashBalanceCents: null,
    cashBalanceDay: null,
    cashBalanceEnteredByUserId: null,
    deviceKitVersion: null,
    deviceKitSha256: null,
    createdAt: "2026-11-01T08:00:00.000Z",
    updatedAt: "2026-11-01T08:00:00.000Z",
    setup: { areas: false, sourcesConnected: 0, sourcesTotal: 0, sourcesWaiting: 0, budget: false, target: false },
    agentReaders: [],
    campaignAgent: null,
    ...overrides,
  };
}

/** An area view (`GET /areas`): a draft Apple Ads area of "Örnek uygulama A" unless overridden. */
export function areaView(overrides: Partial<BusinessArea> & Pick<BusinessArea, "id" | "key" | "name">): BusinessArea {
  return {
    channel: "apple_ads",
    projectId: "project-a",
    projectName: "Örnek uygulama A",
    departmentId: null,
    returnMeasure: "campaign",
    returnTargetRatio: null,
    status: "draft",
    sortOrder: 0,
    archivedAt: null,
    currentPlan: null,
    ...overrides,
  };
}

/** A project as `GET /projects` lists it (only the fields the finance screens read). */
export function projectView(id: string, name: string, overrides: Partial<Project> = {}): Project {
  return { id, name, archivedAt: null, visibility: "open", personalOwnerUserId: null, ...overrides } as Project;
}
