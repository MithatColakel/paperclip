/**
 * Fork (finance, phase 3): sample data for the Nakit tests (doc §12.5 "Cash (December)"). The amounts are the drafts'
 * sample values (FinansKasa), never real figures: an 18.400 $ balance typed on 1 December, October's income paid on
 * 4 and 21 December, a month end of 25.040 $ with the approved budgets and 21.840 $ if the December proposal is
 * approved. The shape is the server's (`computeBusinessCashView`), every optional field filled.
 */
import type { BusinessCashScenario, BusinessCashView, BusinessFinanceSettings } from "@paperclipai/shared";
import { financeAccess } from "./finance-test-fixtures";
import { settingsView } from "./settings-test-fixtures";

export const CASH_MONTH = "2026-12";
/** 09:00 UTC on 1 December: 12:00 in Istanbul, so today is the balance's day (the server's yesterday is 30 November). */
export const CASH_NOW = "2026-12-01T09:00:00.000Z";

/** Whole dollars as a canonical cents string ("18400" → "1840000.0000000"). */
export function dollars(amount: number): string {
  return `${Math.round(amount * 100)}.0000000`;
}

function payoutTable(): BusinessCashView["payoutTable"] {
  return [
    {
      month: "2026-10",
      subscriptionNetCents: dollars(22480),
      inAppAdsCents: dollars(1020),
      storePayoutDay: "2026-12-04",
      inAppAdsPayoutDay: "2026-12-21",
      certainty: "final",
      projected: false,
    },
    {
      month: "2026-11",
      subscriptionNetCents: dollars(24980),
      inAppAdsCents: dollars(1130),
      storePayoutDay: "2027-01-03",
      inAppAdsPayoutDay: "2027-01-21",
      certainty: "estimated",
      projected: false,
    },
    {
      // The month has not ended: the server counts November's figures for it.
      month: "2026-12",
      subscriptionNetCents: dollars(24980),
      inAppAdsCents: dollars(1130),
      storePayoutDay: "2027-02-03",
      inAppAdsPayoutDay: "2027-02-21",
      certainty: "estimated",
      projected: true,
    },
  ];
}

/** `GET /cash?month=2026-12&scenario=…` for the sample month. */
export function cashView(scenario: BusinessCashScenario = "approved", overrides: Partial<BusinessCashView> = {}): BusinessCashView {
  const proposal = scenario === "proposal";
  return {
    month: CASH_MONTH,
    scenario,
    asOfDay: "2026-11-30",
    enteredBalance: { cents: dollars(18400), day: "2026-12-01" },
    openingBalance: { cents: dollars(18400), day: "2026-12-01" },
    inflows: [
      // Out of day order on purpose: the screen sorts them.
      { label: "in_app_ads", kind: "in_app_ads", sourceMonth: "2026-10", cents: dollars(1020), day: "2026-12-21", certainty: "final", projected: false },
      { label: "subscription", kind: "subscription", sourceMonth: "2026-10", cents: dollars(22480), day: "2026-12-04", certainty: "final", projected: false },
    ],
    outflows: [
      { group: "servers", cents: dollars(4960), schedule: "day_1_and_15", basisMonth: "2026-11" },
      { group: "marketing", cents: dollars(proposal ? 12300 : 9100), schedule: "daily", basisMonth: null },
      { group: "ai_agents", cents: dollars(1640), schedule: "month_end", basisMonth: "2026-11" },
      { group: "tools", cents: dollars(1160), schedule: "daily", basisMonth: "2026-11" },
    ],
    inflowTotalCents: dollars(23500),
    outflowTotalCents: dollars(proposal ? 20060 : 16860),
    monthEndBalanceCents: dollars(proposal ? 21840 : 25040),
    otherScenarioMonthEndCents: dollars(proposal ? 25040 : 21840),
    otherScenarioOutflowTotalCents: dollars(proposal ? 16860 : 20060),
    otherScenarioMarketingCents: dollars(proposal ? 9100 : 12300),
    weeks: (proposal ? [35330, 32260, 27730, 21840] : [36060, 33720, 29920, 25040]).map((amount, index) => ({
      endDay: ["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-31"][index]!,
      balanceCents: dollars(amount),
    })),
    lowPoint: { day: "2026-12-03", balanceCents: dollars(proposal ? 14610 : 14920) },
    payoutTable: payoutTable(),
    projectionBasisMonth: "2026-11",
    ...overrides,
  };
}

/**
 * The settings the page reads (`GET /settings`): the typed balance of the sample and its payout days. The sample's ad
 * network pays two months later (October's in-app ads on 21 December, as in the payout table above); since the owner
 * decision of 2026-12-01 the default is one month (`BUSINESS_CASH_SETTINGS_DEFAULTS`), so the sample states its own.
 */
export function cashSettings(overrides: Partial<BusinessFinanceSettings> = {}): BusinessFinanceSettings {
  return settingsView({
    cashSettings: { inAppAdsPayoutMonthsLater: 2 },
    cashBalanceCents: dollars(18400),
    cashBalanceDay: "2026-12-01",
    cashBalanceEnteredByUserId: "user-owner",
    ...overrides,
  });
}

/**
 * An owner's access with the cash feature on and the other phase-3 features off: the tests state every flag they rely
 * on, whatever the build's `BUSINESS_FINANCE_FEATURES` says.
 */
export function cashAccess(overrides: Parameters<typeof financeAccess>[0] = {}) {
  return financeAccess({
    tabs: ["overview", "budget", "returns", "cash", "entries", "sources", "settings"],
    features: { returns: true, campaignMoney: true, monthClose: false, cash: true, longTerm: false, insights: false },
    ...overrides,
  });
}
