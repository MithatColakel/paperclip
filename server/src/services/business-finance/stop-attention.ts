/**
 * Fork (finance, phase-2 integration, 2026-11-29): the stop cards of the summary's attention list (`stop_card`,
 * doc/business-finance.md §4.1.4, §10.4): every open stop card, and the losing ad campaigns that need one.
 *
 * A campaign needs a card while every condition `POST /campaign-stops` checks holds and the campaign still runs: stop
 * cards are on (`stop_card_suggestions_enabled`, else `stop_cards_off`), its verdict is `losing` by Getiri's rule
 * (`loadBusinessCampaignNumbers`, else `not_losing`), it has no open card (`stop_card_exists`), no "Devam et" holds it back
 * (14 days, `stop_card_too_soon`), its latest answer is not "Durdur" (a person stops it in the ad panel; Getiri reads
 * "Panelde durdur" then), and it has ad spend on the complete days of the month of the last complete day, the stop
 * card's own month (a campaign that no longer spends needs no card). Open cards are listed whatever month the summary
 * shows (they wait for an answer now); the summary asks for the needed ones only for the current month, as for the
 * overrun cards. Numbers are Getiri's as of the last complete day. Reads only; every query filters by `company_id` (H5).
 *
 * Cost per summary read: the company's stop links (one query), its campaigns with spend in the month (one query) and one
 * campaign-numbers read for those campaigns together (a handful of queries).
 */
import {
  BUSINESS_FINANCE_SETTINGS_DEFAULTS,
  asOfDay as financeAsOfDay,
  businessMonthDays,
  businessMonthOfDay,
  compareCents,
  type BusinessAttentionStopInput,
} from "@paperclipai/shared";
import type { BusinessFinanceSettingsRow } from "./access.js";
import { loadBusinessCampaignNumbers, loadBusinessMonthAdCampaignIds, type BusinessCampaignNumbers } from "./campaign-numbers.js";
import { financeTimeZone, type FinanceDbExecutor } from "./sources.js";
import { loadCampaignStopDecisions, stopDecisionStands, type BusinessCampaignStopDecision } from "./stop-cards.js";

/**
 * Whether a campaign without an open card may get one now (the decision is its newest answered card, if any): no
 * decision, or one that no longer stands (a "Devam et" whose 14 days are over: `stopDecisionStands`, the rule Getiri's
 * rows read too). An open card, a "Durdur" and a running "Devam et" stand, so they hold it back.
 */
function cardAllowed(decision: BusinessCampaignStopDecision | undefined, now: Date): boolean {
  return !decision || !stopDecisionStands(decision, now);
}

function stopInput(numbers: BusinessCampaignNumbers, decision: BusinessCampaignStopDecision | null): BusinessAttentionStopInput {
  return {
    campaignId: numbers.campaignId,
    name: numbers.name,
    linkId: decision?.linkId ?? null,
    interactionId: decision?.interactionId ?? null,
    month: numbers.month,
    monthSpendCents: numbers.monthSpendCents,
    verdictRatio: numbers.verdictRatio,
    verdictDays: numbers.rule.verdictDays,
    targetRatio: numbers.rule.profitableMin,
  };
}

/** Open stop cards first, then the losing campaigns that need one; each group by the month's spend, then by name. */
export async function loadBusinessStopAttention(
  executor: FinanceDbExecutor,
  input: { companyId: string; settings: BusinessFinanceSettingsRow | null; now: Date; includeNeeded: boolean },
): Promise<BusinessAttentionStopInput[]> {
  const { companyId, settings, now } = input;
  const decisions = await loadCampaignStopDecisions(executor, companyId);
  const openIds = [...decisions].filter(([, decision]) => decision.state === "open" && decision.interactionId !== null).map(([id]) => id);
  const cardsOn = settings?.stopCardSuggestionsEnabled ?? BUSINESS_FINANCE_SETTINGS_DEFAULTS.stopCardSuggestionsEnabled;
  const asOf = financeAsOfDay(now, financeTimeZone(settings));
  const spendIds = input.includeNeeded && cardsOn
    ? await loadBusinessMonthAdCampaignIds(executor, companyId, businessMonthDays(businessMonthOfDay(asOf), asOf))
    : [];
  const ids = [...new Set([...openIds, ...spendIds])];
  if (ids.length === 0) return [];
  const numbers = (await loadBusinessCampaignNumbers(executor, { companyId, settings, campaignIds: ids, now })).campaigns;
  const bySpend = (a: BusinessCampaignNumbers, b: BusinessCampaignNumbers) =>
    compareCents(b.monthSpendCents, a.monthSpendCents) || a.name.localeCompare(b.name, "tr") || (a.campaignId < b.campaignId ? -1 : 1);
  const open = openIds
    .map((id) => numbers.get(id))
    .filter((entry): entry is BusinessCampaignNumbers => entry !== undefined)
    .sort(bySpend)
    .map((entry) => stopInput(entry, decisions.get(entry.campaignId) ?? null));
  const needed = spendIds
    .map((id) => numbers.get(id))
    .filter((entry): entry is BusinessCampaignNumbers =>
      entry !== undefined && entry.kind === "ad_campaign" && entry.verdict.verdict === "losing" && cardAllowed(decisions.get(entry.campaignId), now))
    .sort(bySpend)
    .map((entry) => stopInput(entry, null));
  return [...open, ...needed];
}
