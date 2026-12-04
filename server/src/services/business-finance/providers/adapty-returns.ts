/**
 * Fork (finance) phase 2: the Adapty returns reader of the server pull (doc/business-finance.md §8.8.1–§8.8.2 phase-2
 * rows, §4.4, §4.7). It wraps the two phase-2 reads of `adapty.ts` for the pull service (`BusinessPullReturnsReader`):
 * - one cohort request per campaign and install range (`filters.attribution_campaign: [<key>]`, the Apple Ads campaign
 *   id that `business_campaigns.attribution_key` names, else the campaign's external id): its final ages become cohort
 *   rows with `revenue_usd`, `proceeds_usd` and `net_revenue_usd`, which Adapty sends whatever `accounting_type` says.
 *   All three are kept: the company's income basis picks net or gross when the return is computed (`returnCurve`);
 * - one funnel request per install day (`segmentation: "attribution_campaign"`): its `Trial` and `Paid` steps per
 *   campaign become `trials_started_by_install` and `new_paid_by_install` (a zero kept for a campaign Adapty lists, so
 *   "0 paid" never reads as "no data"), and its total `Install` step the app's `installs` of that day (written even when
 *   0: the row records that the day was read). The tap → install step of the funnel comes from the Apple device's
 *   measures, never from here (§4.7);
 * - (phase-2 integration, decision 2) one analytics request per Adapty screen and day range (`chart_id: "revenue"`,
 *   `filters.<placement_id | paywall_id | flow_id>: [<id>]`): its daily gross and net revenue become `screen_revenue_gross`
 *   and `screen_revenue_net` rows named by the screen's id, every day of the range (0 kept), for the campaign money view.
 * - (phase 3, `longTerm`) the long-term reads of `pull-long-term.ts`: the same cohort request with `renewal_days` 60, 120,
 *   180, 270 and 365, per campaign (`attribution_campaign`) and once more without a campaign filter (`appCohorts`: every
 *   install of the app, scope `all` rows, the product's multiplier), so ages up to 365 days reach the batch writer.
 * Apple's test campaign id and labels that are not campaign ids are never read or written. Every request goes through
 * the process-wide spacer of `adapty-http.ts` (§8.8.6) unless a test passes its own. Kept apart from `adapty.ts`, the
 * protocol file, so the reader composes with `adaptyPullProvider` in the pull service without an import cycle.
 */
import type { BusinessDay, NormalizedBusinessBatch } from "@paperclipai/shared";
import type { BusinessPullReturnsCallInput, BusinessPullReturnsReader } from "../pull-schedule.js";
import {
  ADAPTY_APPLE_TEST_CAMPAIGN_ID,
  ADAPTY_COHORT_REQUESTS_PER_CAMPAIGN,
  ADAPTY_FUNNEL_REQUESTS_PER_RANGE,
  ADAPTY_SCREEN_REQUESTS_PER_READ,
  pullAdaptyCampaignCohorts,
  pullAdaptyCampaignFunnel,
  pullAdaptyScreenRevenue,
  type AdaptyFunnelCounts,
  type AdaptyFunnelRow,
  type AdaptyRequestSpacer,
  type AdaptyScreenRevenueDay,
} from "./adapty.js";
import { pullAdaptyInsight } from "./adapty-insights.js";

/** The batch writer's campaign id pattern (doc §6.6.5), which the cohort read also requires. */
const CAMPAIGN_KEY = /^[A-Za-z0-9._:-]{1,64}$/;

/** One cohort request: a campaign's (its key) or, phase 3, the app's every install (`campaignKey` null, scope `all`). */
type CohortRead = BusinessPullReturnsCallInput & {
  campaignKey: string | null;
  installFrom: BusinessDay;
  installTo: BusinessDay;
  asOfDay: BusinessDay;
  ages?: readonly number[];
};

/** A key the cohort read accepts: the writer's id pattern, and never Apple's test id (installs only, never a campaign). */
export function adaptyReadableCampaignKey(key: string): boolean {
  return CAMPAIGN_KEY.test(key) && key !== ADAPTY_APPLE_TEST_CAMPAIGN_ID;
}

/**
 * One install day's funnel answer → the measure rows of that day: per campaign key its trials and paid (zeros kept), and
 * the app's installs from the total series. Nothing else: the funnel batch replaces exactly these metrics.
 */
export function adaptyFunnelMeasures(
  installDay: BusinessDay,
  funnel: { campaigns: readonly AdaptyFunnelRow[]; total: AdaptyFunnelCounts | null },
): NormalizedBusinessBatch["measures"] {
  const rows: NormalizedBusinessBatch["measures"] = [];
  for (const campaign of funnel.campaigns) {
    rows.push({ day: installDay, metric: "trials_started_by_install", value: String(campaign.trials), campaignExternalId: campaign.campaignKey });
    rows.push({ day: installDay, metric: "new_paid_by_install", value: String(campaign.paid), campaignExternalId: campaign.campaignKey });
    // Fork (finance) plan 2026-12-04 Faz 1: the trials that ended with a billing issue or in the grace period (only when
    // Adapty listed exit reasons; a zero is not written, the funnel batch replaces these metrics on its days).
    if (campaign.trialBillingExits) {
      rows.push({ day: installDay, metric: "trial_billing_exits_by_install", value: String(campaign.trialBillingExits), campaignExternalId: campaign.campaignKey });
    }
    if (campaign.trialGraceExits) {
      rows.push({ day: installDay, metric: "trial_grace_exits_by_install", value: String(campaign.trialGraceExits), campaignExternalId: campaign.campaignKey });
    }
  }
  if (funnel.total) rows.push({ day: installDay, metric: "installs", value: String(funnel.total.installs) });
  return rows;
}

/**
 * Phase-2 integration, decision 2: one screen's revenue days → `screen_revenue_net` and `screen_revenue_gross` rows per
 * day, named by the screen's id (the batch writer links them to the source's `adapty_screen` row), zeros kept.
 */
export function adaptyScreenMeasures(screenKey: string, days: readonly AdaptyScreenRevenueDay[]): NormalizedBusinessBatch["measures"] {
  return days.flatMap((day) => [
    { day: day.day, metric: "screen_revenue_net" as const, value: day.netCents, campaignExternalId: screenKey },
    { day: day.day, metric: "screen_revenue_gross" as const, value: day.grossCents, campaignExternalId: screenKey },
  ]);
}

/**
 * The pull service's returns reader for Adapty sources; tests pass their own spacer. Fork (finance) phase 3: `longTerm`
 * adds the long-term reads (`appCohorts`, and the campaigns' long ages planned by `pull-long-term.ts`); the pull
 * service's default reader passes `BUSINESS_FINANCE_FEATURES.longTerm`, and without the option there are none.
 */
export function adaptyReturnsReader(options: { spacer?: AdaptyRequestSpacer; longTerm?: boolean; insights?: boolean } = {}): BusinessPullReturnsReader {
  const spacer = options.spacer ? { spacer: options.spacer } : {};
  const cohortsOf = async (input: CohortRead) => {
    const { cohorts } = await pullAdaptyCampaignCohorts({
      apiKey: input.apiKey,
      timeZone: input.timeZone,
      signal: input.signal,
      fetcher: input.fetcher,
      claimState: input.claimState,
      ...spacer,
      request: {
        installFrom: input.installFrom,
        installTo: input.installTo,
        attributionCampaign: input.campaignKey,
        ...(input.ages ? { ages: input.ages } : {}),
      },
      asOfDay: input.asOfDay,
    });
    return cohorts;
  };
  return {
    requestsPerRead: Math.max(ADAPTY_COHORT_REQUESTS_PER_CAMPAIGN, ADAPTY_FUNNEL_REQUESTS_PER_RANGE, ADAPTY_SCREEN_REQUESTS_PER_READ),
    readableCampaignKey: adaptyReadableCampaignKey,
    campaignCohorts: (input) => cohortsOf(input),
    // Phase 3: the same cohort request without the campaign filter (scope `all` rows).
    ...(options.longTerm ? { appCohorts: (input: Omit<CohortRead, "campaignKey">) => cohortsOf({ ...input, campaignKey: null }) } : {}),
    // Fork (finance) plan 2026-12-04 Faz 1 (`adapty-insights.ts`): cohort curves and forecasts, retention, billing events
    // and the keyword funnel, one request each; the pull's default reader passes `BUSINESS_FINANCE_FEATURES.insights`.
    ...(options.insights
      ? {
        insight: (input: Parameters<NonNullable<BusinessPullReturnsReader["insight"]>>[0]) => pullAdaptyInsight({
          apiKey: input.apiKey,
          timeZone: input.timeZone,
          signal: input.signal,
          fetcher: input.fetcher,
          claimState: input.claimState,
          ...spacer,
          read: input.read,
          asOfDay: input.asOfDay,
        }),
      }
      : {}),
    async installDayFunnel(input) {
      const funnel = await pullAdaptyCampaignFunnel({
        apiKey: input.apiKey,
        timeZone: input.timeZone,
        signal: input.signal,
        fetcher: input.fetcher,
        claimState: input.claimState,
        ...spacer,
        installFrom: input.installDay,
        installTo: input.installDay,
      });
      return adaptyFunnelMeasures(input.installDay, funnel);
    },
    async screenRevenue(input) {
      const days = await pullAdaptyScreenRevenue({
        apiKey: input.apiKey,
        timeZone: input.timeZone,
        signal: input.signal,
        fetcher: input.fetcher,
        claimState: input.claimState,
        ...spacer,
        filter: input.filter,
        externalId: input.externalId,
        from: input.from,
        to: input.to,
        fieldMapping: input.fieldMapping,
      });
      return adaptyScreenMeasures(input.externalId, days);
    },
  };
}
