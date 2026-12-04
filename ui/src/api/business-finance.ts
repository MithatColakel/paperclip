import type {
  BusinessCampaignChatView,
  BusinessCampaignKeywordsView,
  BusinessDeviceCandidatesResponse,
  BusinessDeviceSetupStartBody,
  BusinessDeviceSetupView,
  BusinessFinanceAccess,
  BusinessFinanceSettings,
  BusinessFinanceSettingsUpdate,
  BusinessSecretOptionsResponse,
  BusinessSourceActivateBody,
  BusinessSourceConnectBody,
  BusinessSourceCreateBody,
  BusinessSourceDisconnectBody,
  BusinessSourceResendBody,
  BusinessSourceSetupResponse,
  BusinessSourcesResponse,
  BusinessSourceTestResult,
  BusinessSourceUpdateBody,
  BusinessSourceView,
} from "@paperclipai/shared";
import { api } from "./client";
// Fork (finance, phase 1b): the ledger, exchange-rate and area reads of Kayıtlar (doc §6.3.1–§6.3.3).
import type {
  BusinessAreasResponse,
  BusinessEntriesQueryInput,
  BusinessEntriesResponse,
  BusinessEntryCreateBody,
  BusinessEntryVoidBody,
  BusinessEntryVoidResult,
  BusinessFxRatesQuery,
  BusinessFxRatesResponse,
  BusinessFxRatesSetBody,
  BusinessFxRatesSetResult,
  BusinessLedgerEntryDetail,
  BusinessLedgerEntryView,
} from "@paperclipai/shared";
// Fork (finance, phase 1b): Bütçe, the budget request and the Decision Center's money block (doc §6.3.5, §6.3.6).
import type {
  BusinessBudgetCopyMonthBody,
  BusinessBudgetDraftBody,
  BusinessBudgetOverrunBody,
  BusinessBudgetRequestBody,
  BusinessBudgetRequestCreated,
  BusinessBudgetSetBody,
  BusinessBudgetsCopyResult,
  BusinessBudgetsView,
  BusinessBudgetView,
  BusinessCardOpenedResult,
  BusinessConnectionAskBody,
  BusinessDecisionMoneyBlock,
} from "@paperclipai/shared";
// Fork (finance, phase 1b): Genel bakış and Tüm şirketler (doc §6.3.4, §6.3.7).
import type { BusinessFinanceCompaniesSummary, BusinessFinanceSummary } from "@paperclipai/shared";
// Fork (finance, phase 2): Getiri's read (doc §6.4).
import type { BusinessReturnsView } from "@paperclipai/shared";
// Fork (finance, phase 3): Getiri's "60 günden sonrası" read (doc §6.5).
import type { BusinessLongTermView } from "@paperclipai/shared";
// Fork (finance) plan 2026-12-04 Faz 3: the 1-year forecast and a new campaign's outlook (doc §4.12).
import type { BusinessForecastProposalView, BusinessForecastView } from "@paperclipai/shared";
// Fork (finance) AppsFlyer: what AppsFlyer counted per product and channel (doc §8.9).
import type { BusinessAttributionView } from "@paperclipai/shared";
// Fork (finance) AdMob/DigitalOcean: AdMob's "Google'a bağlan" (doc §8.10).
import type { BusinessGoogleOauthInfo, BusinessGoogleOauthStartBody, BusinessGoogleOauthStartResult } from "@paperclipai/shared";
// Fork (finance, phase 2): a campaign's return detail, campaign mapping and the stop card of Getiri (doc §6.4).
import type {
  BusinessCampaignListItem,
  BusinessCampaignsQuery,
  BusinessCampaignsResponse,
  BusinessCampaignStopBody,
  BusinessCampaignUpdateBody,
  BusinessReturnDetail,
} from "@paperclipai/shared";
// Fork (finance, phase 2): a campaign's "Para" tab (doc §6.4).
import type { BusinessCampaignMoney, BusinessCampaignMoneySettingsBody } from "@paperclipai/shared";
// Fork (finance, phase 2): the owner's direct approval of a campaign's own budget (doc §6.4).
import type { BusinessCampaignBudgetSetBody } from "@paperclipai/shared";
// Fork (finance, phase 3): month close, Ay kapanışı (doc §6.5).
import type { BusinessMonthClose, BusinessMonthReopenBody } from "@paperclipai/shared";
// Fork (finance, phase 3): Nakit, the cash view (doc §6.5).
import type { BusinessCashBalanceBody, BusinessCashScenario, BusinessCashView } from "@paperclipai/shared";
// Fork (finance, phase 1b): the owner's area writes of Ayarlar and Kurulum (doc §6.3.1).
import type {
  BusinessArea,
  BusinessAreaCreateBody,
  BusinessAreaTemplateBody,
  BusinessAreaTemplateResult,
  BusinessAreaUpdateBody,
} from "@paperclipai/shared";

function financePath(companyId: string): string {
  return `/companies/${encodeURIComponent(companyId)}/business-finance`;
}

function sourcePath(companyId: string, sourceId: string): string {
  return `${financePath(companyId)}/sources/${encodeURIComponent(sourceId)}`;
}

function setupPath(companyId: string, setupId: string): string {
  return `${financePath(companyId)}/device-setups/${encodeURIComponent(setupId)}`;
}

/** Fork (finance, phase 1b): `?a=1&b=2` of the values that are set (an empty string when none is). */
function ledgerQueryString(query: Readonly<Record<string, unknown>>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === "string" ? value !== "" : typeof value === "number" || typeof value === "boolean") {
      params.set(key, String(value));
    }
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/**
 * Fork (finance): the phase 1a routes of Finans (doc/business-finance.md §6.2), the `departmentsApi` style.
 * Server routes live in `server/src/routes/business-finance.ts`; every response sets `Cache-Control: no-store`.
 *
 * `connect` is the only call that carries a key value. Callers pass the value straight from the input and keep it
 * nowhere else (no query cache, no mutation variables, no state after the request); no response ever echoes it.
 */
export const businessFinanceApi = {
  /** `GET /access`: the viewer's role, tabs and counts. Never 403 for a member (role `none`). */
  access: (companyId: string) => api.get<BusinessFinanceAccess>(`${financePath(companyId)}/access`),
  settings: (companyId: string) => api.get<BusinessFinanceSettings>(`${financePath(companyId)}/settings`),
  updateSettings: (companyId: string, body: BusinessFinanceSettingsUpdate) =>
    api.put<BusinessFinanceSettings>(`${financePath(companyId)}/settings`, body),
  enable: (companyId: string) => api.post<BusinessFinanceSettings>(`${financePath(companyId)}/enable`, {}),
  disable: (companyId: string) => api.post<BusinessFinanceSettings>(`${financePath(companyId)}/disable`, {}),

  /** `GET /sources?month=`; without a month the server answers for the current month of the finance time zone. */
  sources: (companyId: string, month?: string | null) =>
    api.get<BusinessSourcesResponse>(
      `${financePath(companyId)}/sources${month ? `?month=${encodeURIComponent(month)}` : ""}`,
    ),
  createSource: (companyId: string, body: BusinessSourceCreateBody) =>
    api.post<BusinessSourceView>(`${financePath(companyId)}/sources`, body),
  updateSource: (companyId: string, sourceId: string, body: BusinessSourceUpdateBody) =>
    api.patch<BusinessSourceView>(sourcePath(companyId, sourceId), body),

  // Key entry (server-pull sources, §7.3).
  secretOptions: (companyId: string, sourceId: string) =>
    api.get<BusinessSecretOptionsResponse>(`${sourcePath(companyId, sourceId)}/secret-options`),
  connect: (companyId: string, sourceId: string, body: BusinessSourceConnectBody) =>
    api.post<BusinessSourceView>(`${sourcePath(companyId, sourceId)}/connect`, body),
  test: (companyId: string, sourceId: string) =>
    api.post<BusinessSourceTestResult>(`${sourcePath(companyId, sourceId)}/test`, {}),
  activate: (companyId: string, sourceId: string, body: BusinessSourceActivateBody) =>
    api.post<BusinessSourceView>(`${sourcePath(companyId, sourceId)}/activate`, body),
  // Fork (finance) AdMob/DigitalOcean: AdMob's Google sign-in (doc §8.10), owner only.
  /**
   * `GET /sources/:id/oauth/google` (AdMob): the redirect URI the owner's Google web client must list as its only one,
   * or why "Google'a bağlan" cannot run here (`available: false`, `oauth_public_url_missing`: no https public address).
   */
  googleOauthInfo: (companyId: string, sourceId: string) =>
    api.get<BusinessGoogleOauthInfo>(`${sourcePath(companyId, sourceId)}/oauth/google`),
  /**
   * `POST /sources/:id/oauth/google/start { clientId, clientSecret }` (AdMob): the Google sign-in page to open, single use
   * for 10 minutes. Like `connect`, it carries a secret: callers pass the client secret straight from its input and keep
   * it nowhere else; the response never echoes it. 409 `oauth_public_url_missing` without an https public address.
   */
  startGoogleOauth: (companyId: string, sourceId: string, body: BusinessGoogleOauthStartBody) =>
    api.post<BusinessGoogleOauthStartResult>(`${sourcePath(companyId, sourceId)}/oauth/google/start`, body),
  pullNow: (companyId: string, sourceId: string) =>
    api.post<BusinessSourceView>(`${sourcePath(companyId, sourceId)}/pull-now`, {}),
  disconnect: (companyId: string, sourceId: string, body: BusinessSourceDisconnectBody = {}) =>
    api.post<BusinessSourceView>(`${sourcePath(companyId, sourceId)}/disconnect`, body),
  /**
   * Fork (owner 2026-12-03) "Kaynağı kaldır" (`POST /sources/:id/archive`, 204): a source that takes no data leaves
   * Kaynaklar; its rows stay. 409 `source_already_connected` while it is connected, `source_wrong_mode` for manual ones.
   */
  archive: (companyId: string, sourceId: string) =>
    api.post<void>(`${sourcePath(companyId, sourceId)}/archive`, {}),
  /**
   * "Şu günden yeniden çek" (`POST /sources/:id/resend { from }`): a server pull reads again from that day up to
   * yesterday; a device source gets it back as `resumeFromDay` on its next send.
   */
  resend: (companyId: string, sourceId: string, body: BusinessSourceResendBody) =>
    api.post<BusinessSourceView>(`${sourcePath(companyId, sourceId)}/resend`, body),

  // Device setup (device-push sources, §7.4).
  deviceCandidates: (companyId: string, sourceId: string) =>
    api.get<BusinessDeviceCandidatesResponse>(`${sourcePath(companyId, sourceId)}/device-candidates`),
  startDeviceSetup: (companyId: string, sourceId: string, body: BusinessDeviceSetupStartBody) =>
    api.post<BusinessDeviceSetupView>(`${sourcePath(companyId, sourceId)}/device-setup`, body),
  sourceSetup: (companyId: string, sourceId: string) =>
    api.get<BusinessSourceSetupResponse>(`${sourcePath(companyId, sourceId)}/setup`),
  providerDone: (companyId: string, setupId: string) =>
    api.post<BusinessDeviceSetupView>(`${setupPath(companyId, setupId)}/provider-done`, {}),
  recheck: (companyId: string, setupId: string) =>
    api.post<BusinessDeviceSetupView>(`${setupPath(companyId, setupId)}/recheck`, {}),
  cancelSetup: (companyId: string, setupId: string) =>
    api.post<BusinessDeviceSetupView>(`${setupPath(companyId, setupId)}/cancel`, {}),

  // Fork (finance, phase 1b): areas (§6.3.1), the ledger (Kayıtlar, §6.3.2) and exchange rates (§6.3.3).
  /** `GET /areas`: owners, marketing deciders and authorized agents; archived areas only when asked. */
  areas: (companyId: string, options: { includeArchived?: boolean } = {}) =>
    api.get<BusinessAreasResponse>(
      `${financePath(companyId)}/areas${options.includeArchived ? "?includeArchived=true" : ""}`,
    ),
  /** `GET /entries` (owner): one page of the filtered ledger with totals for the whole filter. */
  entries: (companyId: string, query: BusinessEntriesQueryInput = {}) =>
    api.get<BusinessEntriesResponse>(`${financePath(companyId)}/entries${ledgerQueryString({ ...query, format: undefined })}`),
  /**
   * The "Dışa aktar (CSV)" link of the same filter (`GET /entries?format=csv`, owner): the whole filter, not a page, so
   * the cursor and the page size are left out. The server answers `Content-Disposition: attachment`.
   */
  entriesCsvUrl: (companyId: string, query: BusinessEntriesQueryInput = {}) =>
    `/api${financePath(companyId)}/entries${ledgerQueryString({ ...query, cursor: undefined, limit: undefined, format: "csv" })}`,
  /** `GET /entries/:entryId` (owner): the row with its history, replacement chain and links. Stored rows only. */
  entry: (companyId: string, entryId: string) =>
    api.get<BusinessLedgerEntryDetail>(`${financePath(companyId)}/entries/${encodeURIComponent(entryId)}`),
  /** `POST /entries` (owner): a manual expense or income row. */
  createEntry: (companyId: string, body: BusinessEntryCreateBody) =>
    api.post<BusinessLedgerEntryView>(`${financePath(companyId)}/entries`, body),
  /** `POST /entries/:entryId/void` (owner): voids the row and writes the optional replacement in one transaction. */
  voidEntry: (companyId: string, entryId: string, body: BusinessEntryVoidBody) =>
    api.post<BusinessEntryVoidResult>(`${financePath(companyId)}/entries/${encodeURIComponent(entryId)}/void`, body),
  /** `GET /fx-rates?currency=&from=&to=` (owner). */
  fxRates: (companyId: string, query: BusinessFxRatesQuery = {}) =>
    api.get<BusinessFxRatesResponse>(`${financePath(companyId)}/fx-rates${ledgerQueryString(query)}`),
  /** `PUT /fx-rates` (owner): stores the day rates and recomputes the rows that used an older or estimated rate. */
  setFxRates: (companyId: string, body: BusinessFxRatesSetBody) =>
    api.put<BusinessFxRatesSetResult>(`${financePath(companyId)}/fx-rates`, body),

  // Fork (finance, phase 1b): budgets (§6.3.5) and the Decision Center's money block (§6.3.6).
  /** `GET /budgets?month=` (owner, marketing decider, authorized agent); without a month: the current finance month. */
  budgets: (companyId: string, month?: string | null) =>
    api.get<BusinessBudgetsView>(`${financePath(companyId)}/budgets${month ? `?month=${encodeURIComponent(month)}` : ""}`),
  /** `PUT /budgets/areas/:areaId/months/:month` (owner): approves the amount directly, no card (the current or a later month). */
  setAreaBudget: (companyId: string, areaId: string, month: string, body: BusinessBudgetSetBody) =>
    api.put<BusinessBudgetView>(
      `${financePath(companyId)}/budgets/areas/${encodeURIComponent(areaId)}/months/${encodeURIComponent(month)}`,
      body,
    ),
  /** `PUT /budget-drafts` (owner, marketing decider; agents' drafts are labelled): one draft per area and month. */
  saveBudgetDraft: (companyId: string, body: BusinessBudgetDraftBody) =>
    api.put<BusinessBudgetView>(`${financePath(companyId)}/budget-drafts`, body),
  /** `POST /budgets/copy-month`: a draft per active area with a plan in `fromMonth` and nothing yet in `toMonth`. */
  copyBudgetMonth: (companyId: string, body: BusinessBudgetCopyMonthBody) =>
    api.post<BusinessBudgetsCopyResult>(`${financePath(companyId)}/budgets/copy-month`, body),
  /** `POST /budget-requests` (owner, marketing decider): opens the "Bütçe ve para" card on its own host task. */
  requestBudget: (companyId: string, body: BusinessBudgetRequestBody) =>
    api.post<BusinessBudgetRequestCreated>(`${financePath(companyId)}/budget-requests`, body),
  /** `POST /budget-overruns` (owner; authorized agents with a run): the overrun card of an area of the current month. */
  openBudgetOverrun: (companyId: string, body: BusinessBudgetOverrunBody) =>
    api.post<BusinessCardOpenedResult>(`${financePath(companyId)}/budget-overruns`, body),
  /**
   * Fork (finance, owner request 2026-11-30): `POST /connection-requests` from a marketing decider: asks the owners to
   * connect a service (the product optional) with the "Erişim ve güvenlik" card; 409 `connection_request_open` while the
   * same request waits.
   */
  requestConnection: (companyId: string, body: BusinessConnectionAskBody) =>
    api.post<BusinessCardOpenedResult>(`${financePath(companyId)}/connection-requests`, body),
  /** `GET /decision-links/:interactionId`: the money block of a finance card; 404 when there is none for the viewer. */
  decisionLink: (companyId: string, interactionId: string) =>
    api.get<BusinessDecisionMoneyBlock>(`${financePath(companyId)}/decision-links/${encodeURIComponent(interactionId)}`),

  // Fork (finance, phase 1b): Genel bakış (§6.3.4) and Tüm şirketler (§6.3.7).
  /** `GET /summary?month=` (owner): the month's P&L, products, subscribers, six months, freshness and attention items. */
  summary: (companyId: string, month?: string | null) =>
    api.get<BusinessFinanceSummary>(`${financePath(companyId)}/summary${month ? `?month=${encodeURIComponent(month)}` : ""}`),
  /** `GET /api/me/business-finance/summary?month=` (signed-in board user): every company the caller owns; read-only. */
  companiesSummary: (month?: string | null) =>
    api.get<BusinessFinanceCompaniesSummary>(`/me/business-finance/summary${month ? `?month=${encodeURIComponent(month)}` : ""}`),

  // Fork (finance, phase 3): Nakit, the cash view (§6.5); owner only, both work while the module is off.
  /**
   * `GET /cash?month=&scenario=approved|proposal` (owner): the month's money expected in and out, the weekly balances,
   * the low point and the payout table; without a month: the current finance month. 409 `cash_balance_missing` until a
   * bank balance is typed.
   */
  cash: (companyId: string, month: string | null | undefined, scenario: BusinessCashScenario) =>
    api.get<BusinessCashView>(`${financePath(companyId)}/cash${ledgerQueryString({ month: month ?? undefined, scenario })}`),
  /** `PUT /cash/balance { amountCents, day }` (owner): the bank balance the cash view starts from; answers the settings. */
  setCashBalance: (companyId: string, body: BusinessCashBalanceBody) =>
    api.put<BusinessFinanceSettings>(`${financePath(companyId)}/cash/balance`, body),

  // Fork (finance, phase 2): returns (§6.4).
  /**
   * `GET /returns?month=&projectId=` (owner, marketing decider, authorized agent): every campaign's return with its
   * verdict, the total picture and the summary counts; without a month: the current finance month.
   */
  returns: (companyId: string, month?: string | null, projectId?: string | null) =>
    api.get<BusinessReturnsView>(`${financePath(companyId)}/returns${ledgerQueryString({ month: month ?? undefined, projectId: projectId ?? undefined })}`),
  /**
   * `GET /returns/campaigns/:campaignId?month=` (owner, marketing decider, authorized agent): an ad campaign's curve,
   * payback, funnel, countries and freshness (Getiri's selected row); without a month: the current finance month.
   */
  returnDetail: (companyId: string, campaignId: string, month?: string | null, window?: { from: string; to: string } | null) =>
    api.get<BusinessReturnDetail>(
      `${financePath(companyId)}/returns/campaigns/${encodeURIComponent(campaignId)}${ledgerQueryString({
        month: month ?? undefined,
        from: window?.from,
        to: window?.to,
      })}`,
    ),
  /**
   * Fork (finance campaign panel, 2026-12-03): `GET /returns/campaigns/:campaignId/keywords?from&to`: the campaign's
   * Apple Ads keywords over the install days (default: the last 30 complete days), by spend.
   */
  campaignKeywords: (companyId: string, campaignId: string, window?: { from: string; to: string } | null) =>
    api.get<BusinessCampaignKeywordsView>(
      `${financePath(companyId)}/returns/campaigns/${encodeURIComponent(campaignId)}/keywords${ledgerQueryString({ from: window?.from, to: window?.to })}`,
    ),
  /**
   * Fork (finance campaign chat, 2026-12-03): the caller's conversation with the campaign agent about one ad campaign.
   * `GET` reads it (null `issue` until opened); `POST` opens it (before the first message).
   */
  campaignChat: (companyId: string, campaignId: string) =>
    api.get<BusinessCampaignChatView>(`${financePath(companyId)}/campaigns/${encodeURIComponent(campaignId)}/chat`),
  openCampaignChat: (companyId: string, campaignId: string) =>
    api.post<BusinessCampaignChatView>(`${financePath(companyId)}/campaigns/${encodeURIComponent(campaignId)}/chat`, {}),
  // Fork (finance, phase 3): beyond 60 days (§6.5).
  /**
   * `GET /returns/long-term?month=` (owner, marketing decider, authorized agent): each ad campaign's return of every
   * spent dollar at 60 days and at 4, 6, 9 and 12 months, measured where its cohorts reached the age and otherwise
   * forecast from its own (else its product's) multipliers, with the expected 12-month verdict; no forecast below 180
   * days of history. Without a month: the current finance month.
   */
  longTermReturns: (companyId: string, month?: string | null) =>
    api.get<BusinessLongTermView>(`${financePath(companyId)}/returns/long-term${month ? `?month=${encodeURIComponent(month)}` : ""}`),
  // Fork (finance) plan 2026-12-04 Faz 3: the 1-year forecast (doc §4.12).
  /**
   * `GET /returns/forecast?month=&projectId=` (owner, marketing decider, authorized agent): per product the models, the
   * ad campaigns of the last 30 days with their 1-year forecasts, the keywords of the last four weeks, billing problems
   * and the month's "Reklam kârı". Every figure is an estimate; the 60-day verdicts do not change (K6). Without a month:
   * the current finance month.
   */
  forecastReturns: (companyId: string, month?: string | null, projectId?: string | null) =>
    api.get<BusinessForecastView>(
      `${financePath(companyId)}/returns/forecast${ledgerQueryString({ month: month ?? undefined, projectId: projectId ?? undefined })}`,
    ),
  /**
   * `GET /returns/forecast/proposal?projectId=&country=&cpiCents=&spendCents=` (same readers): a new campaign's outlook
   * from its country's behaviour (else the app's), with a test budget and its stop rule.
   */
  forecastProposal: (
    companyId: string,
    query: { projectId: string; country?: string | null; cpiCents?: string | null; spendCents?: string | null },
  ) =>
    api.get<BusinessForecastProposalView>(
      `${financePath(companyId)}/returns/forecast/proposal${ledgerQueryString({
        projectId: query.projectId,
        country: query.country ?? undefined,
        cpiCents: query.cpiCents ?? undefined,
        spendCents: query.spendCents ?? undefined,
      })}`,
    ),
  // Fork (finance) AppsFlyer (§8.9).
  /**
   * `GET /attribution?month=` (owner, marketing decider, authorized agent): AppsFlyer's installs, clicks, impressions,
   * cost and top campaigns per product and channel on the month's UTC days, with each AppsFlyer source's status. Not
   * P&L. Without a month: the current finance month.
   */
  attribution: (companyId: string, month?: string | null) =>
    api.get<BusinessAttributionView>(`${financePath(companyId)}/attribution${month ? `?month=${encodeURIComponent(month)}` : ""}`),
  /** `GET /campaigns?sourceId=&unmapped=true` (owner, marketing decider): the company's campaigns with their mapping. */
  campaigns: (companyId: string, query: BusinessCampaignsQuery = {}) =>
    api.get<BusinessCampaignsResponse>(`${financePath(companyId)}/campaigns${ledgerQueryString(query)}`),
  /**
   * `PATCH /campaigns/:campaignId` (owner, marketing decider): the campaign's area, Paperclip campaign or "Dikkat" mark;
   * `attributionKey` is the owner's only (422 `area_channel_mismatch`, `link_not_in_company`).
   */
  updateCampaign: (companyId: string, campaignId: string, body: BusinessCampaignUpdateBody) =>
    api.patch<BusinessCampaignListItem>(`${financePath(companyId)}/campaigns/${encodeURIComponent(campaignId)}`, body),
  /**
   * `POST /campaign-stops { campaignId }` (owner, marketing decider; authorized agents with a run): the stop-or-continue
   * card of a losing ad campaign, on its own host task (409 `not_losing`, `stop_cards_off`, `stop_card_exists`,
   * `stop_card_too_soon`).
   */
  openCampaignStop: (companyId: string, body: BusinessCampaignStopBody) =>
    api.post<BusinessCardOpenedResult>(`${financePath(companyId)}/campaign-stops`, body),

  // Fork (finance, phase 2): a campaign's "Para" tab (§6.4, §4.9).
  /**
   * `GET /roadmap-items/:roadmapItemId/money?month=` (owner, marketing decider, authorized agent): the campaign's budget,
   * cost, screen revenue, verdict and waiting money cards; 404 when the item is not a campaign of this company.
   */
  campaignMoney: (companyId: string, roadmapItemId: string, month?: string | null) =>
    api.get<BusinessCampaignMoney>(
      `${financePath(companyId)}/roadmap-items/${encodeURIComponent(roadmapItemId)}/money${month ? `?month=${encodeURIComponent(month)}` : ""}`,
    ),
  /**
   * `PUT /roadmap-items/:roadmapItemId/money-settings` (owner, marketing decider): the campaign's own target and its
   * Adapty screens (≤ 10; the set is replaced); 422 `link_not_in_company` for a source that is not an Adapty source here.
   */
  setCampaignMoneySettings: (companyId: string, roadmapItemId: string, body: BusinessCampaignMoneySettingsBody) =>
    api.put<BusinessCampaignMoney>(`${financePath(companyId)}/roadmap-items/${encodeURIComponent(roadmapItemId)}/money-settings`, body),
  /**
   * `PUT /budgets/campaigns/:roadmapItemId` (owner): approves a Paperclip campaign's own budget directly, no card
   * (409 `budget_request_open` while a request card waits: answer the card instead). Marketing deciders ask with
   * `requestBudget({ roadmapItemId, … })`, which opens a card for the owners.
   */
  setCampaignBudget: (companyId: string, roadmapItemId: string, body: BusinessCampaignBudgetSetBody) =>
    api.put<BusinessBudgetView>(`${financePath(companyId)}/budgets/campaigns/${encodeURIComponent(roadmapItemId)}`, body),

  // Fork (finance, phase 3): month close, Ay kapanışı (§6.5); owner only, all work while the module is off.
  /** `GET /month-closes/:month` (owner): the checklist, the estimated-against-final list and the month's state. */
  monthClose: (companyId: string, month: string) =>
    api.get<BusinessMonthClose>(`${financePath(companyId)}/month-closes/${encodeURIComponent(month)}`),
  /**
   * `POST /month-closes/:month/close` (owner): writes the close adjustments, marks the month final and locks it (422
   * `month_not_past`, 409 `month_not_ready`, `previous_month_open`).
   */
  closeMonth: (companyId: string, month: string) =>
    api.post<BusinessMonthClose>(`${financePath(companyId)}/month-closes/${encodeURIComponent(month)}/close`, {}),
  /** `POST /month-closes/:month/reopen { reason }` (owner): 409 `next_month_closed` while the next month is closed. */
  reopenMonth: (companyId: string, month: string, body: BusinessMonthReopenBody) =>
    api.post<BusinessMonthClose>(`${financePath(companyId)}/month-closes/${encodeURIComponent(month)}/reopen`, body),
  /** `POST /month-closes/:month/reminders/:recurringKey/dismiss` (owner): "Girildi say" for that month (404 unknown key). */
  dismissMonthReminder: (companyId: string, month: string, recurringKey: string) =>
    api.post<BusinessMonthClose>(
      `${financePath(companyId)}/month-closes/${encodeURIComponent(month)}/reminders/${encodeURIComponent(recurringKey)}/dismiss`,
      {},
    ),

  // Fork (finance, phase 1b): the owner's area writes (§6.3.1), for Ayarlar and Kurulum; all work while the module is off.
  /** `POST /areas` (owner): a new area, always a draft until its first budget is approved (201). */
  createArea: (companyId: string, body: BusinessAreaCreateBody) =>
    api.post<BusinessArea>(`${financePath(companyId)}/areas`, body),
  /** `PATCH /areas/:areaId` (owner): any field but the key, which never changes (409 `area_archived` once archived). */
  updateArea: (companyId: string, areaId: string, body: BusinessAreaUpdateBody) =>
    api.patch<BusinessArea>(`${financePath(companyId)}/areas/${encodeURIComponent(areaId)}`, body),
  /** `POST /areas/:areaId/archive` (owner): its rows and budgets stay (409 `area_has_open_request`). */
  archiveArea: (companyId: string, areaId: string) =>
    api.post<BusinessArea>(`${financePath(companyId)}/areas/${encodeURIComponent(areaId)}/archive`, {}),
  /** `DELETE /areas/:areaId` (owner): only an unused draft (204; 409 `area_in_use`). */
  deleteArea: (companyId: string, areaId: string) =>
    api.delete<void>(`${financePath(companyId)}/areas/${encodeURIComponent(areaId)}`),
  /** `POST /areas/apply-template` (owner): the template's areas as drafts; keys and pairs that exist are skipped. */
  applyAreaTemplate: (companyId: string, body: BusinessAreaTemplateBody) =>
    api.post<BusinessAreaTemplateResult>(`${financePath(companyId)}/areas/apply-template`, body),
};
