/**
 * Fork (finance, phase 2): the stop-or-continue card of a losing ad campaign (doc/business-finance.md §10.4, §6.4,
 * §5.2, §10.6).
 *
 * - `openCampaignStopCard` (`POST /campaign-stops`): an owner, a marketing decider or an authorized agent inside a run
 *   asks the deciders whether an ad campaign whose verdict is `losing` ("Zararda") should stop. The body carries the
 *   campaign's id only (H2): every number is computed here with Getiri's rules (`campaign-numbers.ts`) and frozen in the
 *   link's details. Refusals, in order: 409 `stop_cards_off` (Ayarlar switch), 404 `not_found` (no ad campaign of this
 *   company), then under the campaign's advisory lock 409 `stop_card_exists` (one open card per campaign), 409
 *   `stop_card_too_soon` (14 days after a "Devam et", `details.reopenAfter`), 409 `not_losing` (`details.verdict`).
 * - Deciders (§10.4; decision 4 of the phase-2 integration, 2026-11-29): the room that decides `marketing`, the same
 *   people who have marketing-decider access (`resolveRoutingTarget` with the category only, as `access.ts` resolves
 *   them), else the company's owners; an area's own room is not used for stop cards in this version. Owners may answer
 *   every routed card. Category `marketing`, buttons "Durdur" / "Devam et".
 *   The card itself is opened by the finance card core (`openFinanceDecisionCard` in `decision-cards.ts`: one
 *   transaction, an unassigned host task, the routed `request_confirmation`, the link and the activity rows).
 * - The answer (`decision-hook.ts` with `stop-decisions.ts`): "Durdur" marks the campaign stopped, "Devam et" starts the
 *   14-day wait; settle-on-read ends a card that expired or was withdrawn. Paperclip never touches the ad panel (H4).
 * - `buildStopMoneyBlock`: the card's numbers for the Decision Center (`GET /decision-links/:interactionId`, §6.3.6).
 * - `loadCampaignStopDecisions`: each campaign's live or latest answered stop card, for the Getiri rows (§6.4 `decision`).
 *
 * Activity rows carry ids only (H11). Every query filters by `company_id` (H5).
 */
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { businessCampaigns, businessDecisionLinks, projects } from "@paperclipai/db";
import {
  BUSINESS_CHANNEL_SOURCE_SERVICES,
  BUSINESS_FINANCE_SETTINGS_DEFAULTS,
  BUSINESS_SOURCE_SERVICES,
  compareCents,
  type BusinessCampaignStopBody,
  type BusinessCardOpenedResult,
  type BusinessDecisionLinkState,
  type BusinessDecisionMoneyBlock,
} from "@paperclipai/shared";
import { departmentService } from "../departments/departments.js";
import { financeError, type BusinessFinanceSettingsRow } from "./access.js";
import { loadBusinessCampaignNumbers, type BusinessCampaignNumbers } from "./campaign-numbers.js";
import { stopCardTexts } from "./card-texts.js";
import { openFinanceDecisionCard, type FinanceCardActor } from "./decision-cards.js";
import type { BusinessDecisionLinkRow } from "./decision-hook.js";
import { cardActorName } from "./decision-numbers.js";
import type { FinanceDbExecutor, FinanceTx } from "./sources.js";
import {
  readStopCardDetails,
  stopCardAnswer,
  stopCardReopenAfterOf,
  type BusinessStopAnswer,
  type BusinessStopCardDetails,
} from "./stop-decisions.js";

export { readStopCardDetails, type BusinessStopCardDetails };

/** At most this many profitable campaigns of the same product are compared on the card. */
const OTHER_CAMPAIGNS_SHOWN = 3;
/** Campaigns of the same product read for that comparison. */
const OTHER_CAMPAIGNS_READ = 50;

/** The channel's label on the card ("Apple Ads"), from its automatic source service. */
function channelLabel(channel: string): string {
  const service = (BUSINESS_CHANNEL_SOURCE_SERVICES as Record<string, keyof typeof BUSINESS_SOURCE_SERVICES | undefined>)[channel];
  return service ? BUSINESS_SOURCE_SERVICES[service].tr : channel;
}

/** The ad campaign of this company, or 404 (an Adapty screen is not an ad campaign). */
async function loadAdCampaign(executor: FinanceDbExecutor, companyId: string, campaignId: string) {
  const [row] = await executor
    .select({ id: businessCampaigns.id, kind: businessCampaigns.kind, projectId: businessCampaigns.projectId })
    .from(businessCampaigns)
    .where(and(eq(businessCampaigns.companyId, companyId), eq(businessCampaigns.id, campaignId)));
  if (!row || row.kind !== "ad_campaign") throw financeError("not_found", "Ad campaign not found");
  return row;
}

/**
 * Who decides a stop card (§10.4; decision 4 of the phase-2 integration): the deciders of the room that decides
 * `marketing`, resolved exactly as the marketing-decider role is (`resolveFinanceViewer` in `access.ts`), so whoever
 * answers the card may also open its money block and Getiri; a company without such a room, or a room without a
 * decider, sends it to the owners (`resolveRoutingTarget`). An area's own room is not used for stop cards.
 */
export async function stopCardRoute(
  executor: FinanceDbExecutor,
  companyId: string,
): Promise<{ departmentId: string | null; deciderUserIds: string[]; source: string }> {
  const target = await departmentService(executor as unknown as Db).resolveRoutingTarget(companyId, { category: "marketing" });
  return { departmentId: target.department?.id ?? null, deciderUserIds: target.deciderUserIds, source: target.source };
}

/** The newest stop card of the campaign whose "Devam et" still holds it back (`stop_card_too_soon`), with its end. */
async function keptUntil(tx: FinanceTx, companyId: string, campaignId: string, now: Date): Promise<{ linkId: string; reopenAfter: Date } | null> {
  const rows = await tx
    .select({ id: businessDecisionLinks.id, state: businessDecisionLinks.state, details: businessDecisionLinks.details, outcomeAt: businessDecisionLinks.outcomeAt })
    .from(businessDecisionLinks)
    .where(
      and(
        eq(businessDecisionLinks.companyId, companyId),
        eq(businessDecisionLinks.kind, "campaign_stop"),
        eq(businessDecisionLinks.businessCampaignId, campaignId),
        inArray(businessDecisionLinks.state, ["rejected", "changes_requested"]),
      ),
    )
    .orderBy(desc(businessDecisionLinks.outcomeAt));
  let latest: { linkId: string; reopenAfter: Date } | null = null;
  for (const row of rows) {
    const reopenAfter = stopCardReopenAfterOf(row);
    if (reopenAfter && reopenAfter > now && (!latest || reopenAfter > latest.reopenAfter)) latest = { linkId: row.id, reopenAfter };
  }
  return latest;
}

/** Profitable campaigns of the same product with a cost per paid subscriber, cheapest first (the card's comparison). */
function otherProfitableCampaigns(numbers: Map<string, BusinessCampaignNumbers>, campaignId: string) {
  return [...numbers.values()]
    .filter((entry) => entry.campaignId !== campaignId && entry.verdict.verdict === "profitable" && entry.costPerSubscriberCents !== null)
    .sort((a, b) => compareCents(a.costPerSubscriberCents as string, b.costPerSubscriberCents as string) || a.name.localeCompare(b.name, "tr"))
    .slice(0, OTHER_CAMPAIGNS_SHOWN);
}

/**
 * `POST /campaign-stops` (§6.4, §10.4): a stop card for a losing ad campaign (see the file comment for the refusals and
 * the deciders). The route has checked the caller, the module switch and the body, and settled ended cards first.
 */
export async function openCampaignStopCard(
  db: Db,
  input: { companyId: string; actor: FinanceCardActor; body: BusinessCampaignStopBody; settings: BusinessFinanceSettingsRow | null; now: Date },
): Promise<BusinessCardOpenedResult> {
  const { companyId, body, settings, now } = input;
  if (!(settings?.stopCardSuggestionsEnabled ?? BUSINESS_FINANCE_SETTINGS_DEFAULTS.stopCardSuggestionsEnabled)) {
    throw financeError("stop_cards_off", "Stop cards are switched off in the finance settings");
  }
  const campaign = await loadAdCampaign(db, companyId, body.campaignId);
  const opened = await openFinanceDecisionCard(db, {
    companyId,
    kind: "campaign_stop",
    category: "marketing",
    actor: input.actor,
    now,
    lockKeys: [`paperclip:business-finance:campaign_stop:${companyId}:${campaign.id}`],
    duplicate: { code: "stop_card_exists", message: "This campaign already has an open stop card" },
    prepare: async (tx) => {
      const [open] = await tx
        .select({ id: businessDecisionLinks.id })
        .from(businessDecisionLinks)
        .where(
          and(
            eq(businessDecisionLinks.companyId, companyId),
            eq(businessDecisionLinks.kind, "campaign_stop"),
            eq(businessDecisionLinks.businessCampaignId, campaign.id),
            eq(businessDecisionLinks.state, "open"),
          ),
        );
      if (open) throw financeError("stop_card_exists", "This campaign already has an open stop card", { linkId: open.id });
      const kept = await keptUntil(tx, companyId, campaign.id, now);
      if (kept) {
        throw financeError("stop_card_too_soon", "A new stop card opens 14 days after a \"Devam et\" answer", {
          linkId: kept.linkId,
          reopenAfter: kept.reopenAfter.toISOString(),
        });
      }
      // The campaign and the other ad campaigns of its product (the card compares their cost per paid subscriber).
      const others = campaign.projectId
        ? (
          await tx
            .select({ id: businessCampaigns.id })
            .from(businessCampaigns)
            .where(
              and(
                eq(businessCampaigns.companyId, companyId),
                eq(businessCampaigns.projectId, campaign.projectId),
                eq(businessCampaigns.kind, "ad_campaign"),
                ne(businessCampaigns.id, campaign.id),
              ),
            )
            .orderBy(desc(businessCampaigns.lastSeenDay))
            .limit(OTHER_CAMPAIGNS_READ)
        ).map((row) => row.id)
        : [];
      const loaded = await loadBusinessCampaignNumbers(tx, { companyId, settings, campaignIds: [campaign.id, ...others], now });
      const numbers = loaded.campaigns.get(campaign.id);
      if (!numbers) throw financeError("not_found", "Ad campaign not found");
      if (numbers.verdict.verdict !== "losing") {
        throw financeError("not_losing", "Only a campaign whose verdict is losing gets a stop card", { verdict: numbers.verdict.verdict });
      }
      const otherCampaigns = otherProfitableCampaigns(loaded.campaigns, campaign.id);
      const [project] = numbers.projectId
        ? await tx.select({ name: projects.name }).from(projects).where(and(eq(projects.companyId, companyId), eq(projects.id, numbers.projectId)))
        : [];
      const details: BusinessStopCardDetails = {
        verdict: numbers.verdict.verdict,
        ratio60: numbers.ratios.d60,
        monthSpendCents: numbers.monthSpendCents,
        month: numbers.month,
        asOfDay: loaded.asOfDay,
        projectId: numbers.projectId,
        verdictDays: numbers.rule.verdictDays,
        verdictRatio: numbers.verdictRatio,
        targetRatio: numbers.rule.profitableMin,
        borderlineRatio: numbers.rule.borderlineMin,
        ratios: numbers.ratios,
        paybackDay: numbers.payback.day,
        paidSubscribers: numbers.paidSubscribers,
        costPerSubscriberCents: numbers.costPerSubscriberCents,
        lifetimeSpendCents: numbers.lifetimeSpendCents,
        last30SpendCents: numbers.last30SpendCents,
        startDay: numbers.startDay,
        ageDays: numbers.verdict.ageDays,
        otherCampaigns: otherCampaigns.map((other) => ({ campaignId: other.campaignId, costPerSubscriberCents: other.costPerSubscriberCents })),
      };
      const texts = stopCardTexts({
        campaignName: numbers.name,
        productName: project?.name ?? null,
        channelLabel: channelLabel(numbers.channel),
        month: details.month,
        monthSpendCents: details.monthSpendCents,
        last30SpendCents: numbers.last30SpendCents,
        paidSubscribers: details.paidSubscribers,
        costPerSubscriberCents: details.costPerSubscriberCents,
        verdictDays: details.verdictDays,
        // A losing verdict always read a ratio (§4.5: a null ratio is "Erken").
        verdictRatio: details.verdictRatio ?? "0",
        targetRatio: details.targetRatio,
        borderlineRatio: details.borderlineRatio,
        ratios: details.ratios,
        paybackDay: details.paybackDay,
        lifetimeSpendCents: details.lifetimeSpendCents,
        startDay: details.startDay,
        ageDays: details.ageDays,
        brandSearch: numbers.brandSearch,
        otherCampaigns: otherCampaigns.map((other) => ({ name: other.name, costPerSubscriberCents: other.costPerSubscriberCents })),
        openerName: await cardActorName(tx, companyId, input.actor.actorType, (input.actor.actorType === "agent" ? input.actor.agentId : input.actor.userId) ?? ""),
        openerKind: input.actor.actorType,
      });
      return {
        link: {
          businessCampaignId: campaign.id,
          areaId: numbers.areaId,
          roadmapItemId: numbers.roadmapItemId,
          month: details.month,
          details: details as unknown as Record<string, unknown>,
        },
        texts,
        projectId: numbers.projectId,
        route: await stopCardRoute(tx, companyId),
        result: null,
        activity: (linkId: string) => ({
          action: "business_finance.stop_card_opened",
          entityType: "business_decision_link",
          entityId: linkId,
          details: { linkId, campaignId: campaign.id },
        }),
      };
    },
  });
  return { link: { id: opened.link.id, interactionId: opened.link.interactionId }, issue: opened.issue };
}

/** The stop card's money block (§6.3.6): the frozen numbers, today's names, and the answer once given. */
export async function buildStopMoneyBlock(
  executor: FinanceDbExecutor,
  companyId: string,
  link: Pick<BusinessDecisionLinkRow, "businessCampaignId" | "details" | "state" | "outcomeAt">,
): Promise<BusinessDecisionMoneyBlock["stop"]> {
  const details = readStopCardDetails(link.details);
  if (!details) return undefined;
  const ids = [...new Set([link.businessCampaignId, ...details.otherCampaigns.map((other) => other.campaignId)].filter((id): id is string => Boolean(id)))];
  const campaigns = new Map(
    ids.length === 0
      ? []
      : (
        await executor
          .select({ id: businessCampaigns.id, name: businessCampaigns.name, projectId: businessCampaigns.projectId })
          .from(businessCampaigns)
          .where(and(eq(businessCampaigns.companyId, companyId), inArray(businessCampaigns.id, ids)))
      ).map((row) => [row.id, row] as const),
  );
  const campaign = link.businessCampaignId ? campaigns.get(link.businessCampaignId) : undefined;
  const projectId = details.projectId ?? campaign?.projectId ?? null;
  const [project] = projectId
    ? await executor.select({ name: projects.name }).from(projects).where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)))
    : [];
  return {
    campaignName: campaign?.name ?? "—",
    productName: project?.name ?? null,
    month: details.month,
    monthSpendCents: details.monthSpendCents,
    ...(details.last30SpendCents ? { last30SpendCents: details.last30SpendCents } : {}),
    paidSubscribers: details.paidSubscribers,
    costPerSubscriberCents: details.costPerSubscriberCents,
    otherCampaignsCostPerSubscriber: details.otherCampaigns.map((other) => ({
      name: campaigns.get(other.campaignId)?.name ?? "—",
      costPerSubscriberCents: other.costPerSubscriberCents,
    })),
    ratios: details.ratios,
    target: details.targetRatio,
    verdict: details.verdict,
    verdictDays: details.verdictDays,
    paybackDay: details.paybackDay,
    answer: details.answer ?? stopCardAnswer(link.state),
    reopenAfter: stopCardReopenAfterOf(link)?.toISOString() ?? null,
  };
}

/** A campaign's live or latest answered stop card, as a Getiri row's `decision` reads it (§6.4). */
export interface BusinessCampaignStopDecision {
  linkId: string;
  interactionId: string | null;
  state: BusinessDecisionLinkState;
  answer?: BusinessStopAnswer;
  /** A "Devam et" card: when a new card may open (14 days after the answer). */
  reopenAfter: string | null;
}

/**
 * Whether a campaign's stop decision still stands at `now` (decision C of the phase-2 review, 2026-11-29): a "Devam et"
 * holds the campaign for 14 days and is no decision any more once its `reopenAfter` has come (the instant from which
 * `POST /campaign-stops` opens a new card again), so Getiri, the room's tab and the attention list read the verdict
 * again. A "Devam et" without a known end holds nothing, as for `stop_card_too_soon` (`keptUntil`). An open card and a
 * "Durdur" stand until a newer card.
 */
export function stopDecisionStands(decision: Pick<BusinessCampaignStopDecision, "answer" | "reopenAfter">, now: Date): boolean {
  if (decision.answer !== "keep") return true;
  return decision.reopenAfter !== null && Date.parse(decision.reopenAfter) > now.getTime();
}

/**
 * Each campaign's stop decision: its open card, else its newest answered one ("Durdur" or "Devam et"); a card that ended
 * without an answer is no decision. `campaignIds` limits the read (all the company's campaigns when left out). The
 * readers ask `stopDecisionStands` whether a "Devam et" still holds.
 */
export async function loadCampaignStopDecisions(
  executor: FinanceDbExecutor,
  companyId: string,
  campaignIds?: readonly string[],
): Promise<Map<string, BusinessCampaignStopDecision>> {
  const out = new Map<string, BusinessCampaignStopDecision>();
  if (campaignIds && campaignIds.length === 0) return out;
  const rows = await executor
    .select({
      id: businessDecisionLinks.id,
      campaignId: businessDecisionLinks.businessCampaignId,
      interactionId: businessDecisionLinks.interactionId,
      state: businessDecisionLinks.state,
      details: businessDecisionLinks.details,
      outcomeAt: businessDecisionLinks.outcomeAt,
    })
    .from(businessDecisionLinks)
    .where(
      and(
        eq(businessDecisionLinks.companyId, companyId),
        eq(businessDecisionLinks.kind, "campaign_stop"),
        inArray(businessDecisionLinks.state, ["open", "approved", "rejected", "changes_requested"]),
        campaignIds ? inArray(businessDecisionLinks.businessCampaignId, [...campaignIds]) : undefined,
      ),
    )
    .orderBy(desc(businessDecisionLinks.createdAt), desc(businessDecisionLinks.id));
  for (const row of rows) {
    if (!row.campaignId) continue;
    const current = out.get(row.campaignId);
    if (current && (current.state === "open" || row.state !== "open")) continue;
    const answer = stopCardAnswer(row.state);
    out.set(row.campaignId, {
      linkId: row.id,
      interactionId: row.interactionId,
      state: row.state as BusinessDecisionLinkState,
      ...(answer ? { answer } : {}),
      reopenAfter: stopCardReopenAfterOf(row)?.toISOString() ?? null,
    });
  }
  return out;
}
