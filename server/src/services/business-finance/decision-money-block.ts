/**
 * Fork (finance): the money block of a finance card in the Decision Center (doc/business-finance.md §6.3.6, §10.7).
 *
 * `readDecisionMoneyBlock` answers `GET /decision-links/:interactionId`: settle-on-read first (§10.6), then the link's
 * numbers as `BusinessDecisionMoneyBlock`. Readable by the company's owners (every kind) and by the card's own deciders
 * (`decision_routes.decider_user_ids`; marketing deciders read stop cards, phase 2). Everyone else, and a non-owner
 * while Finance is off, gets 404 `not_found`, so the card renders no block (§10.7: "404 renders nothing"). Decisions A
 * and B of the phase-2 review (2026-11-29): the block's readers are exactly the card's audience, so a decider reads the
 * product the card is about even when it is a private product they may not read elsewhere (the card's own question
 * names it, and they hold a read grant on its private host task, `card-audience.ts`); no other viewer ever gets the
 * block, so decision 6 needs no name check here.
 *
 * Budget requests read the numbers frozen on the budget row when the card opened (evidence, expected effect) and the
 * current plan frozen in the link (a campaign's own request, phase-2 integration: the campaign's frozen money as
 * `campaign`, named with its title); overruns read the link's frozen details; connection requests name the service, the
 * product, the permission, the device and the flow, and link to the flow of the source (created by an approval, or
 * found for that service and product) or to Kaynaklar while there is none. No amount comes from an agent (H2), and the
 * block carries no secret (H3).
 */
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  businessAreas,
  businessBudgets,
  businessDataSources,
  decisionRoutes,
  projects,
  businessDecisionLinks,
  roadmapItems,
} from "@paperclipai/db";
import {
  asOfDay as financeAsOfDay,
  normalizeCents,
  type BusinessBudgetEvidence,
  type BusinessBudgetExpected,
  type BusinessDecisionLinkKind,
  type BusinessDecisionLinkState,
  type BusinessDecisionMoneyBlock,
  type BusinessSourceService,
} from "@paperclipai/shared";
import { financeEnabled, financeError, type BusinessFinanceSettingsRow, type FinanceViewer } from "./access.js";
import { connectionPermissionText, type ConnectionCardFlow } from "./card-texts.js";
import { budgetRequestIncrease, connectionFlowOf, settleBusinessDecisionLinks } from "./decision-cards.js";
import { readOverrunCardDetails, type BusinessDecisionLinkRow } from "./decision-hook.js";
import { cardActorName, previousAreaRequests, userName, agentName } from "./decision-numbers.js";
import { financeTimeZone } from "./sources.js";
import { buildStopMoneyBlock } from "./stop-cards.js";

function readRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function notFound() {
  return financeError("not_found", "Decision link not found");
}

async function areaName(db: Db, companyId: string, areaId: string | null): Promise<string | null> {
  if (!areaId) return null;
  const [row] = await db
    .select({ name: businessAreas.name })
    .from(businessAreas)
    .where(and(eq(businessAreas.companyId, companyId), eq(businessAreas.id, areaId)));
  return row?.name ?? null;
}

/** Fork (finance, phase-2 integration): today's title of a campaign whose own budget a request asks for. */
async function campaignTitle(db: Db, companyId: string, roadmapItemId: string | null): Promise<string | null> {
  if (!roadmapItemId) return null;
  const [row] = await db
    .select({ title: roadmapItems.title })
    .from(roadmapItems)
    .where(and(eq(roadmapItems.companyId, companyId), eq(roadmapItems.id, roadmapItemId)));
  return row?.title ?? null;
}

async function budgetRequestBlock(
  db: Db,
  input: { companyId: string; link: BusinessDecisionLinkRow; settings: BusinessFinanceSettingsRow | null; now: Date },
): Promise<BusinessDecisionMoneyBlock["budgetRequest"]> {
  const { companyId, link } = input;
  if (!link.budgetId) return undefined;
  const [budget] = await db
    .select()
    .from(businessBudgets)
    .where(and(eq(businessBudgets.companyId, companyId), eq(businessBudgets.id, link.budgetId)));
  if (!budget) return undefined;
  const details = readRecord(link.details);
  const currentPlanCents = typeof details.currentPlanCents === "string" ? normalizeCents(details.currentPlanCents) : null;
  const evidence = readRecord(budget.evidence) as Partial<BusinessBudgetEvidence>;
  const zero = normalizeCents("0");
  const monthStatus = evidence.monthStatus ?? { planCents: zero, spentCents: zero, forecastCents: zero, fillDay: null };
  const asOf = financeAsOfDay(input.now, financeTimeZone(input.settings));
  const previous = budget.areaId
    ? await previousAreaRequests(db, { companyId, areaId: budget.areaId, excludeBudgetId: budget.id, asOf, decidedBefore: budget.requestedAt })
    : [];
  // Fork (finance, phase-2 integration): a campaign's own budget request names the campaign and its frozen money.
  const title = await campaignTitle(db, companyId, budget.roadmapItemId);
  const campaign = evidence.campaign ? { ...evidence.campaign, title: title ?? "—" } : undefined;
  return {
    areaName: (await areaName(db, companyId, budget.areaId)) ?? title ?? "—",
    ...(campaign ? { campaign } : {}),
    month: budget.month,
    currentPlanCents,
    requestedCents: normalizeCents(budget.amountCents),
    increaseCents: budgetRequestIncrease(budget.amountCents, currentPlanCents),
    monthStatus,
    campaigns: (evidence.campaigns ?? []).map((campaign) => ({
      name: campaign.name,
      monthSpendCents: campaign.monthSpendCents,
      // Fork (finance, phase 2): the numbers frozen with the request (`decision-cards.ts`); absent on phase-1b requests.
      paidSubscribers: campaign.paidSubscribers ?? null,
      costPerSubscriberCents: campaign.costPerSubscriberCents ?? null,
      ratios: campaign.ratios ?? { d7: null, d30: null, d60: campaign.ratio60 ?? null },
      paybackDay: campaign.paybackDay ?? null,
      verdict: campaign.verdict,
      brandSearch: campaign.brandSearch,
    })),
    expectedEffect: budget.expectedEffect
      ? { increaseCents: budget.expectedEffect.increaseCents, revenue60Cents: budget.expectedEffect.revenue60Cents }
      : null,
    expected: (budget.expected ?? {}) as BusinessBudgetExpected,
    previousRequests: previous.map((request) => ({
      month: request.month,
      fromCents: request.fromCents,
      toCents: request.toCents,
      result: request.result,
      expected: request.expected,
      actual: request.actual,
    })),
    requesterName: (await userName(db, budget.requestedByUserId)) ?? budget.requestedByUserId ?? "—",
    draftedByAgentName: await agentName(db, companyId, budget.draftedByAgentId),
  };
}

async function overrunBlock(db: Db, companyId: string, link: BusinessDecisionLinkRow): Promise<BusinessDecisionMoneyBlock["overrun"]> {
  const details = readOverrunCardDetails(link.details);
  if (!details || !link.month) return undefined;
  return {
    areaName: (await areaName(db, companyId, link.areaId)) ?? "—",
    month: link.month,
    planCents: details.planCents,
    spentCents: details.spentCents,
    spentPercent: details.spentPercent,
    forecastCents: details.forecastCents,
    overByCents: details.overByCents,
    newAmountCents: details.newAmountCents,
    fillDay: details.fillDay,
    paceCentsPerDay: details.paceCentsPerDay,
  };
}

/** The company-relative path of the flow that connects a source (the Kaynaklar pages of phase 1a). */
export function connectionFlowPath(sourceId: string | null, flow: ConnectionCardFlow): string {
  if (!sourceId) return "/finance/sources";
  return flow === "device_setup" ? `/finance/sources/${sourceId}/device-setup` : `/finance/sources/${sourceId}/connect`;
}

async function connectionBlock(db: Db, companyId: string, link: BusinessDecisionLinkRow): Promise<BusinessDecisionMoneyBlock["connection"]> {
  if (!link.requestedService) return undefined;
  const service = link.requestedService as BusinessSourceService;
  const details = readRecord(link.details);
  const flow: ConnectionCardFlow = details.flow === "device_setup" || details.flow === "key_entry" ? details.flow : connectionFlowOf(service);
  const [project] = link.requestedProjectId
    ? await db
      .select({ name: projects.name })
      .from(projects)
      .where(and(eq(projects.companyId, companyId), eq(projects.id, link.requestedProjectId)))
    : [];
  // The source an approval created or found; else the one the owner may have added since, for that service and product.
  const linked = link.sourceId
    ? await db
      .select({ id: businessDataSources.id })
      .from(businessDataSources)
      .where(and(eq(businessDataSources.companyId, companyId), eq(businessDataSources.id, link.sourceId), isNull(businessDataSources.archivedAt)))
      .then((rows) => rows[0]?.id ?? null)
    : null;
  const sourceId = linked ?? (link.requestedProjectId
    ? await db
      .select({ id: businessDataSources.id })
      .from(businessDataSources)
      .where(
        and(
          eq(businessDataSources.companyId, companyId),
          eq(businessDataSources.service, service),
          eq(businessDataSources.projectId, link.requestedProjectId),
          isNull(businessDataSources.archivedAt),
        ),
      )
      .then((rows) => rows[0]?.id ?? null)
    : null);
  return {
    service,
    productName: project?.name ?? null,
    permission: connectionPermissionText(service),
    deviceName: typeof details.deviceName === "string" ? details.deviceName : null,
    flow,
    sourceId,
    flowPath: connectionFlowPath(sourceId, flow),
  };
}

/** The money block of one link (no access check; `readDecisionMoneyBlock` checks the viewer). */
export async function buildDecisionMoneyBlock(
  db: Db,
  input: { companyId: string; link: BusinessDecisionLinkRow; settings: BusinessFinanceSettingsRow | null; now: Date },
): Promise<BusinessDecisionMoneyBlock> {
  const { companyId, link } = input;
  const block: BusinessDecisionMoneyBlock = {
    linkId: link.id,
    kind: link.kind as BusinessDecisionLinkKind,
    state: link.state as BusinessDecisionLinkState,
    openedBy: {
      actorType: link.openedByActorType === "agent" ? "agent" : "user",
      name: await cardActorName(db, companyId, link.openedByActorType, link.openedById),
    },
  };
  if (link.kind === "budget_request") block.budgetRequest = await budgetRequestBlock(db, input);
  else if (link.kind === "budget_overrun") block.overrun = await overrunBlock(db, companyId, link);
  else if (link.kind === "connection_request") block.connection = await connectionBlock(db, companyId, link);
  // Fork (finance, phase 2): a stop card's frozen numbers and its answer (`stop-cards.ts`).
  else if (link.kind === "campaign_stop") block.stop = await buildStopMoneyBlock(db, companyId, link);
  return block;
}

/**
 * `GET /decision-links/:interactionId` (§6.3.6): settles the company's ended cards, then returns the card's money
 * block to an owner or to one of the card's deciders; 404 for everyone else and for a card without a finance link.
 */
export async function readDecisionMoneyBlock(
  db: Db,
  input: { companyId: string; interactionId: string; viewer: FinanceViewer; settings: BusinessFinanceSettingsRow | null; now: Date },
): Promise<BusinessDecisionMoneyBlock> {
  const { companyId, interactionId, viewer } = input;
  if (viewer.role !== "owner" && viewer.role !== "marketing_decider") throw notFound();
  if (viewer.role !== "owner" && !financeEnabled(input.settings)) throw notFound();
  await settleBusinessDecisionLinks(db, companyId, input.now);
  const [link] = await db
    .select()
    .from(businessDecisionLinks)
    .where(and(eq(businessDecisionLinks.companyId, companyId), eq(businessDecisionLinks.interactionId, interactionId)));
  if (!link) throw notFound();
  if (viewer.role !== "owner") {
    const [route] = await db
      .select({ deciderUserIds: decisionRoutes.deciderUserIds })
      .from(decisionRoutes)
      .where(
        and(
          eq(decisionRoutes.companyId, companyId),
          eq(decisionRoutes.subjectKind, "interaction"),
          eq(decisionRoutes.subjectId, interactionId),
        ),
      );
    if (!route || !(route.deciderUserIds ?? []).includes(viewer.userId)) throw notFound();
  }
  return buildDecisionMoneyBlock(db, { companyId, link, settings: input.settings, now: input.now });
}
