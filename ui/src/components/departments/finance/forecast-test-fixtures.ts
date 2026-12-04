/**
 * Fork (finance) plan 2026-12-04 Faz 3: sample data for the 1-year forecast tests, in the server's shapes
 * (`GET /returns/forecast`, each Getiri ad row's `forecast`). Built by hand: the figures are sample values in the
 * sample month of the Getiri tests (November 2026, data through the 27th), never a real company's; products are "Örnek
 * uygulama A/B" and the campaigns the Getiri tests' generic names.
 */
import type { BusinessForecast, BusinessForecastModel, BusinessForecastView, BusinessReturnsView } from "@paperclipai/shared";
import { RETURNS_AS_OF, RETURNS_MONTH, sampleReturnsView } from "./returns-test-fixtures";

const AGES = [7, 14, 30, 60, 90, 180, 270, 365] as const;

/**
 * "Körfez ülkeleri": a 30-day forecast on the UAE model. 7 days at %7 against the %8 needed to break even (the owner's
 * sentence), 30 days at %30 against %25; 1 year %121 (range %95–%150), Adapty %118; chance of breaking even %74, of the
 * target %38; break-even on day 245; decision "Sürdür" with medium confidence.
 */
export function sampleForecast(overrides: Partial<BusinessForecast> = {}): BusinessForecast {
  const curve = ["0.0965", "0.1700", "0.3016", "0.4800", "0.6000", "0.8700", "1.0500", "1.2062"];
  return {
    basis: "d30",
    modelSegment: "AE",
    priorSegment: "AE",
    roas7: "0.0700",
    roas30: "0.3000",
    roas30Adjusted: "0.3016",
    roas365: { expected: "1.2062", low: "0.9512", high: "1.5040" },
    adaptyRoas365: "1.1800",
    required: { d7: { breakEven: "0.0800", target: "0.1040" }, d30: { breakEven: "0.2500", target: "0.3250" } },
    curve: AGES.map((ageDays, index) => ({ ageDays, ratio: curve[index] ?? null })),
    breakEvenDay: 245,
    costPerInstallCents: "135.0000000",
    valuePerInstall365Cents: "162.8370000",
    breakEvenCpiCents: "162.8370000",
    ceilingCpiCents: "125.2590000",
    ceilingCptCents: "70.1450000",
    expectedProfitCents: "33404.4000000",
    probabilityProfit: 74,
    probabilityTarget: 38,
    cpiCutPercent: 0,
    confidence: "medium",
    decision: "keep",
    sample: { installDays: 9, installs: 900, paidSubscribers: 45 },
    accepted: false,
    ...overrides,
  };
}

/** "ABD genel arama": on the app's model, far below break-even: "Kapat" with high confidence and a CPI cut of %39. */
export function losingForecast(): BusinessForecast {
  return sampleForecast({
    modelSegment: "all",
    priorSegment: "all",
    roas7: "0.0500",
    roas30: "0.1500",
    roas30Adjusted: "0.1525",
    roas365: { expected: "0.6100", low: "0.4400", high: "0.8500" },
    adaptyRoas365: null,
    curve: AGES.map((ageDays, index) => ({ ageDays, ratio: ["0.0488", "0.0860", "0.1525", "0.2440", "0.3030", "0.4390", "0.5300", "0.6100"][index] ?? null })),
    breakEvenDay: null,
    costPerInstallCents: "459.0000000",
    valuePerInstall365Cents: "279.9900000",
    breakEvenCpiCents: "279.9900000",
    ceilingCpiCents: "215.3770000",
    ceilingCptCents: "98.5600000",
    expectedProfitCents: "-48360.0000000",
    probabilityProfit: 12,
    probabilityTarget: 3,
    cpiCutPercent: 39,
    confidence: "high",
    decision: "stop",
    sample: { installDays: 30, installs: 270, paidSubscribers: 37 },
    accepted: true,
  });
}

/** "Körfez ülkeleri" of product B: a new ad on its country's behaviour (basis prior), "Erken" with low confidence. */
export function priorForecast(): BusinessForecast {
  return sampleForecast({
    basis: "prior",
    modelSegment: "all",
    priorSegment: "AE",
    roas7: null,
    roas30: null,
    roas30Adjusted: "0.2400",
    roas365: { expected: "0.9600", low: "0.5500", high: "1.6700" },
    adaptyRoas365: null,
    breakEvenDay: null,
    valuePerInstall365Cents: "129.6000000",
    breakEvenCpiCents: "129.6000000",
    ceilingCpiCents: "99.6900000",
    ceilingCptCents: "55.8300000",
    expectedProfitCents: "-3720.0000000",
    probabilityProfit: 45,
    probabilityTarget: 20,
    cpiCutPercent: 4,
    confidence: "low",
    decision: "early",
    sample: { installDays: 0, installs: null, paidSubscribers: null },
  });
}

/** Getiri with forecasts on three ad rows ("Körfez ülkeleri" A and B, "ABD genel arama"); the other rows have none. */
export function forecastReturnsView(): BusinessReturnsView {
  const base = sampleReturnsView();
  const forecasts: Record<string, BusinessForecast> = { "camp-gulf-a": sampleForecast(), "camp-abd": losingForecast(), "camp-gulf-b": priorForecast() };
  return { ...base, rows: base.rows.map((row) => (forecasts[row.id] ? { ...row, forecast: forecasts[row.id] } : row)) };
}

export function forecastModel(overrides: Partial<BusinessForecastModel> = {}): BusinessForecastModel {
  return {
    segment: "all",
    multipliers: { 7: "12.5000", 14: "7.1000", 30: "4.0000", 60: "2.5000", 90: "2.0100", 180: "1.3900", 270: "1.1500" },
    multiplierCohorts: 9,
    value30PerInstallCents: "41.0000000",
    priorCohorts: 3,
    backtest: { cohorts: 8, error30Percent: 18, error7Percent: 27, sigma30: 0.2, sigma7: 0.3, accepted: true },
    adaptyK30: "3.8000",
    adaptyCohorts: 6,
    ...overrides,
  };
}

type Campaign = BusinessForecastView["campaigns"][number];
type Keyword = BusinessForecastView["keywords"][number];

function campaign(overrides: Partial<Campaign> & Pick<Campaign, "campaignId" | "name">): Campaign {
  return {
    projectId: "project-a",
    countries: [],
    spend30Cents: "100000.0000000",
    installs30: null,
    taps30: null,
    forecast: null,
    billing: { trials: null, trialBillingExits: null, trialGraceExits: null, graceEntries: null, billingIssueEntries: null },
    history: [],
    ...overrides,
  };
}

function keyword(overrides: Partial<Keyword> & Pick<Keyword, "keywordId">): Keyword {
  return {
    keyword: null,
    campaignId: null,
    projectId: "project-a",
    installs: 0,
    trials: 0,
    paid: 0,
    trialBillingExits: 0,
    value7PerInstallCents: null,
    value30PerInstallCents: null,
    value365PerInstallCents: null,
    ceilingCpiCents: null,
    spendCents: null,
    adInstalls: null,
    costPerInstallCents: null,
    forecast: null,
    ...overrides,
  };
}

/**
 * `GET /returns/forecast` of the sample month: product A with the app's and the UAE model, product B without a model;
 * three campaigns (one with three weekly snapshots, one losing, one without a forecast); two keywords without the ad
 * channel's spend (one without its text yet); billing problems; and the month's "Reklam kârı" with 82 % of the spend
 * forecast.
 */
export function sampleForecastView(overrides: Partial<BusinessForecastView> = {}): BusinessForecastView {
  return {
    month: RETURNS_MONTH,
    asOfDay: RETURNS_AS_OF,
    basis: "net",
    settings: { targetRatio: "1.3000", keepPercent: 70, stopPercent: 30 },
    products: [
      {
        projectId: "project-a",
        name: "Örnek uygulama A",
        app: forecastModel(),
        countries: [
          forecastModel({
            segment: "AE",
            multipliers: { 7: "13.1000", 14: "7.4000", 30: "4.2000", 60: "2.6000", 90: "2.1000", 180: "1.4200", 270: "1.1600" },
            multiplierCohorts: 5,
            backtest: { cohorts: 4, error30Percent: 31, error7Percent: null, sigma30: 0.35, sigma7: 0.35, accepted: false },
            adaptyK30: null,
            adaptyCohorts: 0,
          }),
        ],
        plans: { annualShare30Percent: 18, weeklyMonthlyK30: "4.6000" },
      },
      { projectId: "project-b", name: "Örnek uygulama B", app: null, countries: [], plans: { annualShare30Percent: null, weeklyMonthlyK30: null } },
    ],
    campaigns: [
      campaign({
        campaignId: "camp-gulf-a",
        name: "Körfez ülkeleri",
        countries: ["AE", "KW", "SA"],
        spend30Cents: "162000.0000000",
        installs30: 1200,
        taps30: 2150,
        forecast: sampleForecast(),
        billing: { trials: 610, trialBillingExits: 24, trialGraceExits: 6, graceEntries: 9, billingIssueEntries: 5 },
        history: [
          { week: "2026-11-23", roas30: "0.3000", roas365: "1.2400", probabilityProfit: 76, decision: "keep" },
          { week: "2026-11-16", roas30: "0.2900", roas365: "1.2100", probabilityProfit: 71, decision: "keep" },
          { week: "2026-11-09", roas30: "0.2800", roas365: "1.1800", probabilityProfit: 66, decision: "improve" },
        ],
      }),
      campaign({ campaignId: "camp-abd", name: "ABD genel arama", countries: ["US"], spend30Cents: "124000.0000000", forecast: losingForecast() }),
      campaign({ campaignId: "camp-new", name: "Yeni kampanya", projectId: "project-b", countries: ["DE"], spend30Cents: "5500.0000000" }),
    ],
    keywords: [
      keyword({
        keywordId: "kw-vpn",
        keyword: "vpn",
        campaignId: "camp-gulf-a",
        installs: 1200,
        trials: 300,
        paid: 69,
        trialBillingExits: 9,
        value7PerInstallCents: "11.0000000",
        value30PerInstallCents: "41.0000000",
        value365PerInstallCents: "164.0000000",
        ceilingCpiCents: "126.1500000",
      }),
      keyword({ keywordId: "1234567", installs: 40, trials: 0, paid: 0 }),
    ],
    keywordTotals: { installs: 2000, withoutKeyword: 800, weeks: 4 },
    billing: { graceEntries: 12, billingIssueEntries: 7, trialBillingExits: 9, trials: 300 },
    adProfit: {
      spendCents: "642000.0000000",
      installs: 4800,
      costPerInstallCents: "133.7500000",
      valuePerInstall365Cents: "152.0000000",
      expectedRevenueCents: "729600.0000000",
      expectedProfitCents: "87600.0000000",
      roas365: "1.1364",
      breakEvenDay: 290,
      coveredPercent: 82,
    },
    ...overrides,
  };
}

/** A month with nothing to forecast: no product, campaign or keyword. */
export function emptyForecastView(): BusinessForecastView {
  return sampleForecastView({
    products: [],
    campaigns: [],
    keywords: [],
    keywordTotals: { installs: 0, withoutKeyword: 0, weeks: 0 },
    billing: { graceEntries: null, billingIssueEntries: null, trialBillingExits: null, trials: null },
    adProfit: {
      spendCents: "0.0000000",
      installs: null,
      costPerInstallCents: null,
      valuePerInstall365Cents: null,
      expectedRevenueCents: null,
      expectedProfitCents: null,
      roas365: null,
      breakEvenDay: null,
      coveredPercent: null,
    },
  });
}
