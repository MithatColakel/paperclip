/**
 * Fork (finance): Finans enumerations and limits (doc §2.4): scalars, areas and budgets, ledger categories, sources
 * and key entry, measures and returns, cards, roles and limits. Device keys and setups are in `device.ts`, the HTTP
 * error codes in `errors.ts` and the settings defaults in `settings.ts`. Public through `../business-finance.ts`.
 */

// ---------------------------------------------------------------------------
// Scalars
// ---------------------------------------------------------------------------

/** Canonical cents string with 7 decimals (`numeric(24,7)`): 26.110 $ is "2611000.0000000" (§3.1). */
export type BusinessCents = string;
/** A calendar day "YYYY-MM-DD". */
export type BusinessDay = string;
/** A month "YYYY-MM". */
export type BusinessMonth = string;
/** A ratio ("her 1 $ kaç $") as a decimal string with 4 decimals, for example "1.2923". */
export type BusinessRatio = string;
/** A percent as a decimal string, for example "43" or "1.2". */
export type BusinessPercent = string;

// ---------------------------------------------------------------------------
// §2.4.1 Areas and budgets
// ---------------------------------------------------------------------------

export const BUSINESS_AREA_CHANNELS = ["apple_ads", "meta", "google_ads", "tiktok", "creative", "store_page", "content", "other"] as const;
export type BusinessAreaChannel = (typeof BUSINESS_AREA_CHANNELS)[number];
/** Channels whose spend is `ad_spend`. */
export const BUSINESS_AD_CHANNELS = ["apple_ads", "meta", "google_ads", "tiktok", "other"] as const;
export type BusinessAdChannel = (typeof BUSINESS_AD_CHANNELS)[number];
export const BUSINESS_AREA_STATUSES = ["draft", "active", "archived"] as const;
export type BusinessAreaStatus = (typeof BUSINESS_AREA_STATUSES)[number];
export const BUSINESS_AREA_RETURN_MEASURES = ["campaign", "total_method", "not_measured"] as const;
export type BusinessAreaReturnMeasure = (typeof BUSINESS_AREA_RETURN_MEASURES)[number];
export const BUSINESS_AREA_DEFAULT_RETURN_MEASURE = {
  apple_ads: "campaign", meta: "campaign", google_ads: "campaign", tiktok: "campaign",
  other: "campaign", creative: "not_measured", store_page: "total_method", content: "total_method",
} as const satisfies Record<BusinessAreaChannel, BusinessAreaReturnMeasure>;
/** `POST /areas/apply-template` (§6.3.1). */
export const BUSINESS_AREA_TEMPLATES = ["app_company"] as const;
export type BusinessAreaTemplate = (typeof BUSINESS_AREA_TEMPLATES)[number];
export const BUSINESS_BUDGET_STATUSES = ["draft", "requested", "approved", "rejected", "superseded"] as const;
export type BusinessBudgetStatus = (typeof BUSINESS_BUDGET_STATUSES)[number];
/** tr: Yolunda, Aşacak, Altında, Başlamadı, Bütçe yok */
export const BUSINESS_BUDGET_PACE_STATUSES = ["on_track", "will_exceed", "under", "not_started", "no_budget"] as const;
export type BusinessBudgetPaceStatus = (typeof BUSINESS_BUDGET_PACE_STATUSES)[number];
/** §4.3: a forecast below 80% of the plan is "Altında". */
export const BUSINESS_BUDGET_UNDER_RATIO = "0.80";
/** tr: Tuttu, Kısmen, Tutmadı, Sürüyor, Başlamadı, Ölçülmedi */
export const BUSINESS_REQUEST_RESULTS = ["met", "partial", "missed", "running", "not_started", "not_evaluated"] as const;
export type BusinessRequestResult = (typeof BUSINESS_REQUEST_RESULTS)[number];

// ---------------------------------------------------------------------------
// §2.4.2 Category ↔ area channel
// ---------------------------------------------------------------------------

export const BUSINESS_CATEGORY_AREA_CHANNELS = {
  ad_spend: BUSINESS_AD_CHANNELS, creative: ["creative"], store_page: ["store_page"], content: ["content"],
} as const;
export type BusinessMarketingCategory = keyof typeof BUSINESS_CATEGORY_AREA_CHANNELS;
/** Ad channels and the automatic source service that reports their spend (§4.3 item 3). */
export const BUSINESS_CHANNEL_SOURCE_SERVICES = {
  apple_ads: "apple_ads", meta: "meta_ads", google_ads: "google_ads", tiktok: "tiktok_ads",
} as const;

// ---------------------------------------------------------------------------
// §2.4.3 Ledger
// ---------------------------------------------------------------------------

export const BUSINESS_LEDGER_DIRECTIONS = ["income", "expense"] as const;
export type BusinessLedgerDirection = (typeof BUSINESS_LEDGER_DIRECTIONS)[number];
export const BUSINESS_LEDGER_ENTRY_KINDS = ["source", "manual", "replacement", "close_adjustment", "prior_period_adjustment"] as const;
export type BusinessLedgerEntryKind = (typeof BUSINESS_LEDGER_ENTRY_KINDS)[number];
export const BUSINESS_SUBSCRIPTION_KINDS = ["new", "renewal"] as const;
export type BusinessSubscriptionKind = (typeof BUSINESS_SUBSCRIPTION_KINDS)[number];
/** tr: Reklamla, Reklamsız, Belirsiz */
export const BUSINESS_ACQUISITIONS = ["ad", "organic", "unknown"] as const;
export type BusinessAcquisition = (typeof BUSINESS_ACQUISITIONS)[number];
/** tr: Tahmini, Kesin */
export const BUSINESS_CERTAINTIES = ["estimated", "final"] as const;
export type BusinessCertainty = (typeof BUSINESS_CERTAINTIES)[number];
export const BUSINESS_WRITER_KINDS = ["user", "device", "pull", "system"] as const;
export type BusinessWriterKind = (typeof BUSINESS_WRITER_KINDS)[number];

/** P&L line order. `ai_agents` is virtual: read from `cost_events` (H8), no ledger category. */
export const BUSINESS_PNL_INCOME_GROUPS = ["subscription", "in_app_ads", "other_income"] as const;
export type BusinessPnlIncomeGroup = (typeof BUSINESS_PNL_INCOME_GROUPS)[number];
export const BUSINESS_PNL_EXPENSE_GROUPS = ["marketing", "servers", "ai_agents", "tools", "salaries", "fixed_other", "other_expense"] as const;
export type BusinessPnlExpenseGroup = (typeof BUSINESS_PNL_EXPENSE_GROUPS)[number];
export type BusinessPnlGroup = BusinessPnlIncomeGroup | BusinessPnlExpenseGroup;
/** Turkish group labels (server card texts and fallbacks; the UI uses `finance.json`). */
export const BUSINESS_PNL_GROUP_LABELS: Record<BusinessPnlGroup, string> = {
  subscription: "Abonelikten elinize geçen",
  in_app_ads: "Uygulama içi reklam geliri",
  other_income: "Diğer gelir",
  marketing: "Pazarlama",
  servers: "Sunucular",
  ai_agents: "Yapay zekâ ve ajanlar",
  tools: "Araçlar ve abonelikler",
  salaries: "Maaşlar",
  fixed_other: "Diğer sabit giderler",
  other_expense: "Diğer giderler",
};

export interface BusinessLedgerCategoryMeta {
  direction: BusinessLedgerDirection;
  /** 1 = stored positive; -1 = stored negative (store tax, refunds, store commission; plan §9.2). */
  sign: 1 | -1;
  pnlGroup: BusinessPnlGroup;
  /** May be typed by a person (`POST /entries`); the four subscription categories come from sources only. */
  manual: boolean;
  /** One of the four subscription categories (only they carry `subscription_kind` and `acquisition`). */
  subscription?: boolean;
  /** Marketing spend that belongs to an area. */
  marketing?: boolean;
  /** Settings switch that must be on for the category to count in the P&L (plan §11 item 1). */
  switch?: "includeSalaries" | "includeFixedCosts";
  tr: string;
}

export const BUSINESS_LEDGER_CATEGORIES = {
  // income: the subscription group sums to "Abonelikten elinize geçen" (plan §5.2)
  customers_paid:   { direction: "income",  sign: 1,  pnlGroup: "subscription",  subscription: true,  manual: false, tr: "Müşterilerin ödediği" },
  store_tax:        { direction: "income",  sign: -1, pnlGroup: "subscription",  subscription: true,  manual: false, tr: "Mağazanın kestiği vergi" },
  refunds:          { direction: "income",  sign: -1, pnlGroup: "subscription",  subscription: true,  manual: false, tr: "İadeler" },
  store_commission: { direction: "income",  sign: -1, pnlGroup: "subscription",  subscription: true,  manual: false, tr: "Mağaza payı" },
  in_app_ads:       { direction: "income",  sign: 1,  pnlGroup: "in_app_ads",    manual: true,  tr: "Uygulama içi reklam geliri" },
  other_income:     { direction: "income",  sign: 1,  pnlGroup: "other_income",  manual: true,  tr: "Diğer gelir" },
  // expense (stored positive; shown with a minus sign in Kayıtlar)
  ad_spend:         { direction: "expense", sign: 1,  pnlGroup: "marketing",     marketing: true, manual: true, tr: "Reklam harcaması" },
  creative:         { direction: "expense", sign: 1,  pnlGroup: "marketing",     marketing: true, manual: true, tr: "Kreatif üretim" },
  store_page:       { direction: "expense", sign: 1,  pnlGroup: "marketing",     marketing: true, manual: true, tr: "Mağaza sayfası çalışması" },
  content:          { direction: "expense", sign: 1,  pnlGroup: "marketing",     marketing: true, manual: true, tr: "İçerik ve influencer" },
  servers:          { direction: "expense", sign: 1,  pnlGroup: "servers",       manual: true, tr: "Sunucular" },
  tools:            { direction: "expense", sign: 1,  pnlGroup: "tools",         manual: true, tr: "Araçlar" },
  subscriptions:    { direction: "expense", sign: 1,  pnlGroup: "tools",         manual: true, tr: "Abonelikler" },
  salaries:         { direction: "expense", sign: 1,  pnlGroup: "salaries",      manual: true, switch: "includeSalaries",   tr: "Maaşlar" },
  fixed_other:      { direction: "expense", sign: 1,  pnlGroup: "fixed_other",   manual: true, switch: "includeFixedCosts", tr: "Diğer sabit giderler" },
  other_expense:    { direction: "expense", sign: 1,  pnlGroup: "other_expense", manual: true, tr: "Diğer giderler" },
} as const satisfies Record<string, BusinessLedgerCategoryMeta>;
export type BusinessLedgerCategory = keyof typeof BUSINESS_LEDGER_CATEGORIES;
/** Category keys in definition order (the database CHECK lists these values). */
export const BUSINESS_LEDGER_CATEGORY_KEYS = [
  "customers_paid", "store_tax", "refunds", "store_commission", "in_app_ads", "other_income",
  "ad_spend", "creative", "store_page", "content", "servers", "tools", "subscriptions", "salaries", "fixed_other", "other_expense",
] as const satisfies readonly BusinessLedgerCategory[];

export function businessCategoryMeta(category: BusinessLedgerCategory): BusinessLedgerCategoryMeta {
  return BUSINESS_LEDGER_CATEGORIES[category];
}
function categoriesWhere(test: (meta: BusinessLedgerCategoryMeta) => boolean): readonly BusinessLedgerCategory[] {
  return BUSINESS_LEDGER_CATEGORY_KEYS.filter((key) => test(businessCategoryMeta(key)));
}
export const BUSINESS_INCOME_CATEGORIES = categoriesWhere((meta) => meta.direction === "income");
export const BUSINESS_EXPENSE_CATEGORIES = categoriesWhere((meta) => meta.direction === "expense");
export const BUSINESS_SUBSCRIPTION_CATEGORIES = categoriesWhere((meta) => meta.subscription === true);
export const BUSINESS_MARKETING_CATEGORIES = categoriesWhere((meta) => meta.marketing === true);
export const BUSINESS_MANUAL_CATEGORIES = categoriesWhere((meta) => meta.manual);
/** Stored negative: store tax, refunds, store commission. */
export const BUSINESS_NEGATIVE_CATEGORIES = categoriesWhere((meta) => meta.sign === -1);

/** Whether a manual marketing row of `category` may be booked on an area of `channel` (422 `area_channel_mismatch`). */
export function businessCategoryAllowsChannel(category: BusinessLedgerCategory, channel: BusinessAreaChannel): boolean {
  const allowed = (BUSINESS_CATEGORY_AREA_CHANNELS as Record<string, readonly string[]>)[category];
  return allowed !== undefined && allowed.includes(channel);
}
/** Salaries and fixed costs count only while their settings switch is on; every other category always counts. */
export function isBusinessCategoryCounted(
  category: BusinessLedgerCategory,
  switches: { includeSalaries: boolean; includeFixedCosts: boolean },
): boolean {
  const meta = businessCategoryMeta(category);
  return meta.switch === undefined || switches[meta.switch];
}
/** §3.5: a row priced with a last-known rate shows "Tahmini" whatever its certainty. */
export function effectiveCertainty(row: { fxEstimated: boolean; certainty: BusinessCertainty }): BusinessCertainty {
  return row.fxEstimated ? "estimated" : row.certainty;
}

// ---------------------------------------------------------------------------
// §2.4.4 Sources and key entry (device keys and setups: device.ts)
// ---------------------------------------------------------------------------

export const BUSINESS_SOURCE_MODES = ["server_pull", "device_push", "manual", "internal"] as const;
export type BusinessSourceMode = (typeof BUSINESS_SOURCE_MODES)[number];
export interface BusinessSourceServiceMeta {
  mode: BusinessSourceMode;
  phase: "1a" | "1b" | "2" | "3";
  perProduct: boolean;
  tr: string;
}
export const BUSINESS_SOURCE_SERVICES = {
  adapty:            { mode: "server_pull", phase: "1a", perProduct: true,  tr: "Adapty" },
  apple_ads:         { mode: "device_push", phase: "1a", perProduct: true,  tr: "Apple Ads" },
  manual_expenses:   { mode: "manual",      phase: "1b", perProduct: false, tr: "Sunucu, araç ve abonelik giderleri" },
  manual_income:     { mode: "manual",      phase: "1b", perProduct: false, tr: "Uygulama içi reklam geliri" },
  paperclip_costs:   { mode: "internal",    phase: "1b", perProduct: false, tr: "Yapay zekâ ve ajan maliyeti" },
  app_store_payouts: { mode: "device_push", phase: "3",  perProduct: true,  tr: "Mağaza ödeme raporu" },
  meta_ads:          { mode: "server_pull", phase: "3",  perProduct: true,  tr: "Meta" },
  google_ads:        { mode: "server_pull", phase: "3",  perProduct: true,  tr: "Google Ads" },
  tiktok_ads:        { mode: "server_pull", phase: "3",  perProduct: true,  tr: "TikTok" },
  // Fork (finance) AppsFlyer (2026-11-30, doc §8.9): one source per app; attribution counts only, no ledger row.
  appsflyer:         { mode: "server_pull", phase: "3",  perProduct: true,  tr: "AppsFlyer" },
  // Fork (finance) AdMob (2026-12-01, doc §8.10): one source per app; in-app ad income per Los Angeles day.
  admob:             { mode: "server_pull", phase: "3",  perProduct: true,  tr: "AdMob" },
  // Fork (finance) DigitalOcean (2026-12-01, doc §8.11): one source per company, split by DigitalOcean project; the
  // product is optional (none = "Ortak", the company's shared cost).
  digitalocean:      { mode: "server_pull", phase: "3",  perProduct: false, tr: "DigitalOcean" },
} as const satisfies Record<string, BusinessSourceServiceMeta>;
export type BusinessSourceService = keyof typeof BUSINESS_SOURCE_SERVICES;
export const BUSINESS_SOURCE_SERVICE_KEYS = [
  "adapty", "apple_ads", "manual_expenses", "manual_income", "paperclip_costs", "app_store_payouts", "meta_ads", "google_ads", "tiktok_ads",
  "appsflyer", "admob", "digitalocean",
] as const satisfies readonly BusinessSourceService[];
/** Services an owner may add with `POST /sources` in the shipped phase; the others answer 422 `service_not_available`. */
export const BUSINESS_CREATABLE_SOURCE_SERVICES = ["adapty", "apple_ads", "appsflyer", "admob", "digitalocean"] as const satisfies readonly BusinessSourceService[];
export function isBusinessSourceServiceCreatable(service: BusinessSourceService): boolean {
  return (BUSINESS_CREATABLE_SOURCE_SERVICES as readonly string[]).includes(service);
}
/** Stored states. */
export const BUSINESS_SOURCE_CONNECTION_STATES = ["not_connected", "setting_up", "connected", "error"] as const;
export type BusinessSourceConnectionState = (typeof BUSINESS_SOURCE_CONNECTION_STATES)[number];
/** tr: Bağlı değil, Kuruluyor, Bağlı, Gecikti, Hata, Süresi doluyor (plan §8.8; computed at read time, §7.2). */
export const BUSINESS_SOURCE_DISPLAY_STATUSES = ["not_connected", "setting_up", "connected", "late", "error", "expiring"] as const;
export type BusinessSourceDisplayStatus = (typeof BUSINESS_SOURCE_DISPLAY_STATUSES)[number];
export const BUSINESS_SOURCE_ERROR_CODES = [
  "auth_rejected", "secret_missing", "secret_inactive", "binding_missing", "secret_shared",
  "key_read_failed", "fx_rate_missing", "rate_limited", "provider_unavailable", "bad_request", "response_shape", "response_too_large",
  "currency_changed", "timezone_changed", "credential_expired",
  "scope_too_broad", "account_count", "read_failed", "key_revoked",
  // Fork (finance) AppsFlyer (doc §8.9): the typed app id is not in the token's account (permanent).
  "app_not_found",
  // Fork (finance) DigitalOcean (doc §8.11): "Dene" did not see a chosen project name in the invoice items (permanent).
  "project_not_found",
] as const;
export type BusinessSourceErrorCode = (typeof BUSINESS_SOURCE_ERROR_CODES)[number];
export interface BusinessSourceProvision {
  ledger: readonly BusinessLedgerCategory[];
  measures: readonly BusinessMeasureMetric[];
  campaigns: boolean;
  cohorts: boolean;
  storeReport: boolean;
  /** Fork (finance) AppsFlyer (doc §8.9): attribution day rows (`business_attribution_days`), never money. */
  attribution?: boolean;
}
/** What a batch of each service may contain (§6.6.3); a row outside the list refuses the whole batch. */
export const BUSINESS_SOURCE_PROVIDES = {
  adapty: {
    ledger: ["customers_paid", "store_tax", "refunds", "store_commission"],
    measures: ["installs", "trials_started", "new_paid_subscribers", "active_paid_subscribers", "expired_subscribers",
      "refund_count", "trials_started_by_install", "new_paid_by_install", "screen_revenue_net", "screen_revenue_gross",
      "trial_billing_exits_by_install", "trial_grace_exits_by_install"],
    campaigns: false, cohorts: true, storeReport: false,
  },
  apple_ads: { ledger: ["ad_spend"], measures: ["ad_impressions", "ad_taps", "ad_installs", "ad_tap_installs"], campaigns: true, cohorts: false, storeReport: false },
  app_store_payouts: { ledger: [], measures: [], campaigns: false, cohorts: false, storeReport: true },
  // Fork (finance) AppsFlyer (doc §8.9): attribution rows only; its cost is informational and never a ledger row.
  appsflyer: { ledger: [], measures: [], campaigns: false, cohorts: false, storeReport: false, attribution: true },
  // Fork (finance) AdMob (doc §8.10): the app's in-app ad income, one row per Los Angeles day.
  admob: { ledger: ["in_app_ads"], measures: [], campaigns: false, cohorts: false, storeReport: false },
  // Fork (finance) DigitalOcean (doc §8.11): the chosen projects' server cost, one row per UTC month (dated its 1st).
  digitalocean: { ledger: ["servers"], measures: [], campaigns: false, cohorts: false, storeReport: false },
  // phase 3 ad channels: same shape as apple_ads
} as const satisfies Partial<Record<BusinessSourceService, BusinessSourceProvision>>;
/** The allowed rows of a service; null for a service that writes no batches (manual, internal, not yet built). */
export function businessSourceProvision(service: BusinessSourceService): BusinessSourceProvision | null {
  return (BUSINESS_SOURCE_PROVIDES as Partial<Record<BusinessSourceService, BusinessSourceProvision>>)[service] ?? null;
}
/**
 * Fork (finance) AppsFlyer (doc §8.9): whether a service's batches carry money (ledger rows or a store report). The month
 * close's source check and Getiri's source list keep only these: an attribution source (AppsFlyer) never holds up a close
 * and is never listed as a money source.
 */
export function businessSourceCarriesMoney(service: BusinessSourceService): boolean {
  const provision = businessSourceProvision(service);
  return provision !== null && (provision.ledger.length > 0 || provision.storeReport);
}
/**
 * Fork (finance) AdMob and DigitalOcean (doc §8.10, §8.11): whether a service's data feeds Getiri (campaign returns):
 * subscription or marketing rows, campaigns, cohorts or a store report. In-app ad income and server cost are company
 * money outside campaign returns, so AdMob and DigitalOcean sources stay off Getiri's source list.
 */
export function businessSourceFeedsReturns(service: BusinessSourceService): boolean {
  const provision = businessSourceProvision(service);
  if (provision === null) return false;
  if (provision.campaigns || provision.cohorts || provision.storeReport) return true;
  return provision.ledger.some((category) => {
    const meta = businessCategoryMeta(category);
    return meta.subscription === true || meta.marketing === true;
  });
}
/**
 * Fork (finance) AdMob and DigitalOcean (doc §8.10, §8.11): the zone of a server-pull provider's report days, where it is
 * not the finance time zone. The pull takes its yesterday and windows there, and activation its history range: AppsFlyer
 * and DigitalOcean report UTC days, AdMob Los Angeles days. Absent = the finance time zone (Adapty asks in it).
 */
export const BUSINESS_SOURCE_REPORT_TIME_ZONES = {
  appsflyer: "UTC",
  admob: "America/Los_Angeles",
  digitalocean: "UTC",
} as const satisfies Partial<Record<BusinessSourceService, string>>;
export function businessSourceReportTimeZone(service: BusinessSourceService): string | null {
  return (BUSINESS_SOURCE_REPORT_TIME_ZONES as Partial<Record<BusinessSourceService, string>>)[service] ?? null;
}

export const BUSINESS_SECRET_ORIGINS = ["created", "selected"] as const;
export type BusinessSecretOrigin = (typeof BUSINESS_SECRET_ORIGINS)[number];

export const BUSINESS_FX_RATE_SOURCES = ["manual"] as const;
export type BusinessFxRateSource = (typeof BUSINESS_FX_RATE_SOURCES)[number];

/** Why a vault secret cannot be picked for a source (§6.2.5). */
export const BUSINESS_SECRET_OPTION_BLOCKED_REASONS = ["bound_to_agent", "in_use"] as const;
export type BusinessSecretOptionBlockedReason = (typeof BUSINESS_SECRET_OPTION_BLOCKED_REASONS)[number];
/** "Geçmişi doldur" choices of `POST /sources/:id/activate`. */
export const BUSINESS_BACKFILL_CHOICES = ["month", "6m", "12m"] as const;
export type BusinessBackfillChoice = (typeof BUSINESS_BACKFILL_CHOICES)[number];

// ---------------------------------------------------------------------------
// §2.4.5 Measures and returns
// ---------------------------------------------------------------------------

export const BUSINESS_MEASURE_UNITS = ["count", "usd_cents"] as const;
export type BusinessMeasureUnit = (typeof BUSINESS_MEASURE_UNITS)[number];
export const BUSINESS_MEASURE_BASES = ["day", "snapshot", "install_day"] as const;
export type BusinessMeasureBasis = (typeof BUSINESS_MEASURE_BASES)[number];
export interface BusinessMeasureMetricMeta {
  unit: BusinessMeasureUnit;
  basis: BusinessMeasureBasis;
}
export const BUSINESS_MEASURE_METRICS = {
  ad_impressions:            { unit: "count",     basis: "day" },
  ad_taps:                   { unit: "count",     basis: "day" },
  ad_installs:               { unit: "count",     basis: "day" },   // Apple total_installs (tap + view)
  ad_tap_installs:           { unit: "count",     basis: "day" },   // Apple tap_installs; the funnel's tap → install step
  installs:                  { unit: "count",     basis: "day" },
  trials_started:            { unit: "count",     basis: "day" },
  new_paid_subscribers:      { unit: "count",     basis: "day" },
  active_paid_subscribers:   { unit: "count",     basis: "snapshot" },   // end of day; never summed over days
  expired_subscribers:       { unit: "count",     basis: "day" },
  refund_count:              { unit: "count",     basis: "day" },
  trials_started_by_install: { unit: "count",     basis: "install_day" },
  new_paid_by_install:       { unit: "count",     basis: "install_day" },
  screen_revenue_net:        { unit: "usd_cents", basis: "day" },        // attribution view only, never in the P&L
  screen_revenue_gross:      { unit: "usd_cents", basis: "day" },
  // Fork (finance) plan 2026-12-04 Faz 1: trials of an install day that ended with a billing issue, or in the store's
  // grace period, without paying (yet): the funnel's trial-step exit reasons, per campaign (doc §8.8.8).
  trial_billing_exits_by_install: { unit: "count", basis: "install_day" },
  trial_grace_exits_by_install:   { unit: "count", basis: "install_day" },
} as const satisfies Record<string, BusinessMeasureMetricMeta>;
export type BusinessMeasureMetric = keyof typeof BUSINESS_MEASURE_METRICS;
export const BUSINESS_MEASURE_METRIC_KEYS = [
  "ad_impressions", "ad_taps", "ad_installs", "ad_tap_installs", "installs", "trials_started", "new_paid_subscribers", "active_paid_subscribers",
  "expired_subscribers", "refund_count", "trials_started_by_install", "new_paid_by_install", "screen_revenue_net", "screen_revenue_gross",
  "trial_billing_exits_by_install", "trial_grace_exits_by_install",
] as const satisfies readonly BusinessMeasureMetric[];
export const BUSINESS_RETURN_AGES = [7, 14, 21, 30, 45, 60] as const;
export type BusinessReturnAge = (typeof BUSINESS_RETURN_AGES)[number];
export const BUSINESS_LONG_TERM_AGES = [120, 180, 270, 365] as const;
export type BusinessLongTermAge = (typeof BUSINESS_LONG_TERM_AGES)[number];
export const BUSINESS_COHORT_SCOPES = ["campaign", "organic", "all"] as const;
export type BusinessCohortScope = (typeof BUSINESS_COHORT_SCOPES)[number];
export const BUSINESS_RETURN_LOOKBACK_DAYS = 120;
/**
 * Fork (finance, owner 2026-12-04, plan K2 "az veri sınırı 300 kurulum, 20 ödeyen, 7 gün"): an ad campaign's value at the
 * verdict age gives a verdict only when it stands on at least this many install days, Adapty-attributed installs and
 * paying subscribers; below any of them the campaign stays "Erken" with the reason "veri az" (§4.5). Judged where the
 * cohort rows carry Adapty's counts (`verdictSampleShort`).
 */
export const BUSINESS_VERDICT_SAMPLE_MINIMUMS = { installDays: 7, installs: 300, paidSubscribers: 20 } as const;
/** tr: Kârlı, Sınırda, Zararda, Erken */
export const BUSINESS_VERDICTS = ["profitable", "borderline", "losing", "early"] as const;
export type BusinessVerdict = (typeof BUSINESS_VERDICTS)[number];
export const BUSINESS_STOP_CARD_COOLDOWN_DAYS = 14;
/** Campaign funnel steps (§4.7): reklama dokunan → indiren → denemeye başlayan → ücretli olan. */
export const BUSINESS_FUNNEL_STEPS = ["tap", "download", "trial", "paid"] as const;
export type BusinessFunnelStepKey = (typeof BUSINESS_FUNNEL_STEPS)[number];
/** `business_campaigns.kind` and the Adapty filter of a mapped screen (§2.3.4). */
export const BUSINESS_CAMPAIGN_KINDS = ["ad_campaign", "adapty_screen"] as const;
export type BusinessCampaignKind = (typeof BUSINESS_CAMPAIGN_KINDS)[number];
export const BUSINESS_SCREEN_FILTERS = ["placement_id", "paywall_id", "flow_id"] as const;
export type BusinessScreenFilter = (typeof BUSINESS_SCREEN_FILTERS)[number];

// ---------------------------------------------------------------------------
// §2.4.6 Cards, month close, roles, limits (error codes: errors.ts)
// ---------------------------------------------------------------------------

export const BUSINESS_DECISION_LINK_KINDS = ["budget_request", "budget_overrun", "campaign_stop", "connection_request"] as const;
export type BusinessDecisionLinkKind = (typeof BUSINESS_DECISION_LINK_KINDS)[number];
export const BUSINESS_DECISION_LINK_STATES = ["open", "approved", "rejected", "changes_requested", "expired", "cancelled"] as const;
export type BusinessDecisionLinkState = (typeof BUSINESS_DECISION_LINK_STATES)[number];
export const BUSINESS_MONTH_CLOSE_STATES = ["open", "closed"] as const;
export type BusinessMonthCloseState = (typeof BUSINESS_MONTH_CLOSE_STATES)[number];
export const BUSINESS_FINANCE_ROLES = ["owner", "marketing_decider", "agent_reader", "none"] as const;
export type BusinessFinanceRole = (typeof BUSINESS_FINANCE_ROLES)[number];
export const BUSINESS_PULL_DEFAULT_LOCAL_TIME = "07:00";
export const BUSINESS_RESEND_DAYS = 7;
export const BUSINESS_SOURCE_LATE_AFTER_HOURS = 36;
export const BUSINESS_EXPIRY_WARNING_DAYS = 14;
/**
 * `deviceRows`: rows of one device batch (§9.6), each giving at most one `ad_spend` row and four measures. The smallest row
 * the device schema accepts is 72 bytes with its comma, so a 2 MB body (`deviceBodyBytes`) carries at most 27,775 rows:
 * the body limit always binds first, whatever the kit's split (it splits by days and by 1.5 MB, never by row count).
 * `campaignRows`: campaigns one batch may name (the device's `campaigns` list and the batch writer's plan alike, phase 1a
 * review decision 4); more answer a coded 422 `ingest_rows_invalid` (list `campaigns`), never a 400 without a code.
 */
export const BUSINESS_INGEST_LIMITS = { windowMaxDays: 31, maxPastDays: 400, ledgerRows: 5_000, measureRows: 20_000,
  campaignRows: 5_000, cohortRows: 20_000, storeReportLines: 2_000, deviceBodyBytes: 2_000_000, deviceRows: 28_000 } as const;
/**
 * Flipped to true by the PR that ships each phase; the UI hides tabs whose feature is false. Fork (finance, phase 2):
 * `returns` is on since `GET /returns` and `GET /returns/campaigns/:id` exist (`business-finance-returns.ts`);
 * `campaignMoney` since the Para tab's routes exist and the pull reads the named screens' revenue (phase-2 integration,
 * decision 8, 2026-11-29: tests assume both are on, and the "later phase hidden" tests use monthClose, cash, longTerm).
 * Fork (finance, phase 3, 2026-11-29): `monthClose` (Ay kapanışı, `GET /month-closes/:month` and its writes), `cash`
 * (Nakit, `GET /cash`, `PUT /cash/balance`; owners get the `cash` tab) and `longTerm` (60 günden sonrası,
 * `GET /returns/long-term`) are on with the phase-3 routes; tests that need a phase off pass an explicit features object.
 */
/**
 * Fork (finance) plan 2026-12-04 Faz 1: `insights` = the pull's insight reads after its returns reads (cohort curves,
 * the provider's predictions, retention, billing events, the keyword funnel; doc §8.8.8).
 */
export const BUSINESS_FINANCE_FEATURES = { returns: true, campaignMoney: true, monthClose: true, cash: true, longTerm: true, insights: true } as const;
export type BusinessFinanceFeatures = { [K in keyof typeof BUSINESS_FINANCE_FEATURES]: boolean };
/** Finance tabs (`GET /access`). */
export const BUSINESS_FINANCE_TABS = ["overview", "budget", "returns", "cash", "entries", "sources", "settings"] as const;
export type BusinessFinanceTab = (typeof BUSINESS_FINANCE_TABS)[number];
export const BUSINESS_DECISION_ACTOR_TYPES = ["user", "agent"] as const;
export type BusinessDecisionActorType = (typeof BUSINESS_DECISION_ACTOR_TYPES)[number];
export const BUSINESS_CASH_SCENARIOS = ["approved", "proposal"] as const;
export type BusinessCashScenario = (typeof BUSINESS_CASH_SCENARIOS)[number];
/** "Dikkat isteyenler" kinds in display order, most severe first (§4.1.4). */
export const BUSINESS_ATTENTION_KINDS = ["source_error", "budget_overrun", "stop_card", "source_late", "source_expiring",
  "missing_invoice", "budget_warn", "fx_estimated", "unmapped_spend"] as const;
export type BusinessAttentionKind = (typeof BUSINESS_ATTENTION_KINDS)[number];
/** High: broken data or a money card that waits for an answer; everything else is normal. */
export const BUSINESS_ATTENTION_SEVERITY: Record<BusinessAttentionKind, "high" | "normal"> = {
  source_error: "high", budget_overrun: "high", stop_card: "high", source_late: "normal", source_expiring: "normal",
  missing_invoice: "normal", budget_warn: "normal", fx_estimated: "normal", unmapped_spend: "normal",
};
