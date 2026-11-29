/**
 * Fork (finance, phase 2): the budget of a Paperclip campaign on its "Para" tab (doc §2.3.3, §4.9, §6.3.5, §6.4, §10.2,
 * draft FinansKampanya). A campaign budget pays for the preparation (manual entries and agent cost; the spend of linked
 * ad campaigns counts in their own area's budget). Owners set it directly (`PUT /budgets/campaigns/:roadmapItemId`, no
 * card, §11.4 #28); marketing deciders ask the owners with a "Bütçe ve para" card (`POST /budget-requests` with
 * `roadmapItemId`, no month); both may keep a draft (`PUT /budget-drafts` with `roadmapItemId`). Pure, so every role
 * and state is tested without React; every body is checked with the shared schema before it is sent.
 */
import {
  businessBudgetDraftSchema,
  businessBudgetRequestSchema,
  businessCampaignBudgetSetSchema,
  compareCents,
  type BusinessBudgetDraftBody,
  type BusinessBudgetRequestBody,
  type BusinessCampaignBudgetSetBody,
  type BusinessCampaignMoney,
  type BusinessFinanceAccess,
  type BusinessFinanceLocale,
} from "@paperclipai/shared";
import { BUDGET_REASON_MAX, parseBudgetAmount } from "./budget-model";
import { financeErrorCode, financeErrorText } from "./finance-errors";
import type { FinanceTone } from "./finance-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** What the viewer does with the budget: set it (owners), ask for it (marketing deciders) or only read it. */
export type CampaignBudgetMode = "set" | "request" | "view";

export function campaignBudgetMode(access: Pick<BusinessFinanceAccess, "can">): CampaignBudgetMode {
  if (access.can.setBudget) return "set";
  if (access.can.requestBudget) return "request";
  return "view";
}

export type CampaignBudgetKind = "approved" | "requested" | "draft" | "rejected" | "superseded" | "none";

export interface CampaignBudgetState {
  /** The budget the money view shows (§6.4: the approved one, else the requested one, else the latest draft). */
  kind: CampaignBudgetKind;
  amountCents: string | null;
  decidedAt: string | null;
  decidedByName: string | null;
  /** The amount in force: only an approved budget counts (§4.9 budget use). */
  approvedCents: string | null;
  /** The campaign's open budget request card (`pendingDecisions` of kind `budget_request`; one at a time). */
  openRequest: { linkId: string; interactionId: string | null } | null;
  /**
   * The campaign's draft: the shown budget when it is one, else the live draft the money view sends next to an approved
   * or requested budget (review 2 #12, `money.draft`). It fills the form, and a request made from it names it
   * (`fromDraftId`). `agentName` names an authorized agent's proposal.
   */
  draft: { budgetId: string; amountCents: string; agentName: string | null } | null;
  /** The draft is not the shown budget: it sits next to an approved or requested one, so the panel names it. */
  draftBesideBudget: boolean;
}

const KNOWN_KINDS: ReadonlySet<string> = new Set(["approved", "requested", "draft", "rejected", "superseded"]);

export function campaignBudgetState(money: Pick<BusinessCampaignMoney, "budget" | "pendingDecisions" | "draft">): CampaignBudgetState {
  const budget = money.budget;
  const request = money.pendingDecisions.find((decision) => decision.kind === "budget_request") ?? null;
  const kind = (budget && KNOWN_KINDS.has(budget.status) ? budget.status : budget ? "superseded" : "none") as CampaignBudgetKind;
  const shownDraft = budget?.status === "draft" ? { budgetId: budget.budgetId, amountCents: budget.amountCents, agentName: null } : null;
  const liveDraft = !shownDraft && money.draft
    ? { budgetId: money.draft.budgetId, amountCents: money.draft.amountCents, agentName: money.draft.draftedByAgentName }
    : null;
  return {
    kind,
    amountCents: budget?.amountCents ?? null,
    decidedAt: budget?.decidedAt ?? null,
    decidedByName: budget?.decidedByName ?? null,
    approvedCents: budget?.status === "approved" ? budget.amountCents : null,
    openRequest: request ? { linkId: request.linkId, interactionId: request.interactionId } : null,
    draft: shownDraft ?? liveDraft,
    draftBesideBudget: liveDraft !== null,
  };
}

/** The state pill: approved green, waiting amber, a draft violet, a refusal red, nothing neutral. */
export const CAMPAIGN_BUDGET_TONE: Record<CampaignBudgetKind, FinanceTone> = {
  approved: "ok",
  requested: "warn",
  draft: "progress",
  rejected: "danger",
  superseded: "neutral",
  none: "neutral",
};

/**
 * A new budget waits while a request card is open: the owner's direct approval answers 409 `budget_request_open`
 * (answer the card instead, §6.4) and a second request is refused the same way, so neither form is offered.
 */
export function campaignBudgetBlocked(state: Pick<CampaignBudgetState, "openRequest" | "kind">): boolean {
  return state.openRequest !== null || state.kind === "requested";
}

export interface CampaignBudgetForm {
  amount: string;
  /** The owner's optional note, or the marketing decider's required reason (a person's words, §10.2 `why`). */
  text: string;
}

export interface CampaignBudgetProblems {
  amount?: "empty" | "invalid" | "zero" | "same";
  text?: "empty" | "tooLong";
  /** The fields read, but the shared schema refused the body (never sent; shown so the press is not silent). */
  form?: "invalid";
}

export interface CampaignBudgetResult {
  problems: CampaignBudgetProblems;
  /** The amount the person typed, in cents, when it reads. */
  amountCents: string | null;
  set: BusinessCampaignBudgetSetBody | null;
  request: BusinessBudgetRequestBody | null;
  draft: BusinessBudgetDraftBody | null;
}

const EMPTY: CampaignBudgetResult = { problems: {}, amountCents: null, set: null, request: null, draft: null };

/**
 * Reads the form for the viewer's mode. The owner's amount may be 0 (as on an area, §6.3.5) and equal to the approved
 * one only with a new note (the server writes nothing for the same amount and no note); a request asks for more than 0,
 * never the amount already approved (as Bütçe isteği), and carries a reason. `draft` is the same amount kept as a draft
 * (the reason is optional there). Each body passes the shared schema or is not offered.
 */
export function campaignBudgetBodies(input: {
  form: CampaignBudgetForm;
  mode: CampaignBudgetMode;
  roadmapItemId: string;
  state: Pick<CampaignBudgetState, "approvedCents">;
  /** The draft the form was filled from (sent as `fromDraftId` with a request). */
  fromDraftId: string | null;
  locale: BusinessFinanceLocale;
}): CampaignBudgetResult {
  if (input.mode === "view") return EMPTY;
  const problems: CampaignBudgetProblems = {};
  const parsed = parseBudgetAmount(input.form.amount, input.locale);
  const amountCents = parsed.ok ? parsed.cents : null;
  const text = input.form.text.trim();
  if (!parsed.ok) problems.amount = parsed.reason;
  else if (input.mode === "request" && compareCents(parsed.cents, "0") <= 0) problems.amount = "zero";
  else if (
    input.state.approvedCents !== null
    && compareCents(parsed.cents, input.state.approvedCents) === 0
    && (input.mode === "request" || text === "")
  ) {
    problems.amount = "same";
  }
  if (text.length > BUDGET_REASON_MAX) problems.text = "tooLong";
  else if (input.mode === "request" && text === "") problems.text = "empty";

  const draftBody: BusinessBudgetDraftBody | null =
    amountCents !== null && problems.text !== "tooLong"
      ? { roadmapItemId: input.roadmapItemId, amountCents, ...(text ? { reason: text } : {}) }
      : null;
  const draft = draftBody && businessBudgetDraftSchema.safeParse(draftBody).success ? draftBody : null;
  if (amountCents === null || Object.keys(problems).length > 0) return { problems, amountCents, set: null, request: null, draft };

  if (input.mode === "set") {
    const body: BusinessCampaignBudgetSetBody = { amountCents, ...(text ? { note: text } : {}) };
    if (businessCampaignBudgetSetSchema.safeParse(body).success) return { problems, amountCents, set: body, request: null, draft };
    return { problems: { form: "invalid" }, amountCents, set: null, request: null, draft };
  }
  const body: BusinessBudgetRequestBody = {
    roadmapItemId: input.roadmapItemId,
    amountCents,
    reason: text,
    ...(input.fromDraftId ? { fromDraftId: input.fromDraftId } : {}),
  };
  if (businessBudgetRequestSchema.safeParse(body).success) return { problems, amountCents, set: null, request: body, draft };
  return { problems: { form: "invalid" }, amountCents, set: null, request: null, draft };
}

/**
 * A refused campaign budget write in the UI language. `budget_request_open` names the campaign (the shared text speaks
 * of an area) and is worded by role (review 2 #20, doc §11.3): owners answer that card, so they are told to answer it;
 * a marketing decider cannot, so they are told a new request opens once it is answered. Every other code keeps its
 * `finance.json` text.
 */
export function campaignBudgetRefusalText(error: unknown, t: Translate, mode: CampaignBudgetMode): string {
  if (financeErrorCode(error) !== "budget_request_open") return financeErrorText(error, t);
  return t(mode === "set" ? "financeTabs.campaign.budget.refusals.requestOpenOwner" : "financeTabs.campaign.budget.refusals.requestOpenOther");
}

/**
 * The waiting texts of the panel, by role (review 2 #20, doc §11.3): campaign budget cards are decided by the owners
 * (§10.2), so an owner reads "senin onayını bekliyor" and everyone else "şirketin sahibinin onayını bekliyor".
 */
export function campaignBudgetWaitingKey(kind: "requested" | "newRequest", mode: CampaignBudgetMode): string {
  const owner = mode === "set";
  if (kind === "requested") return owner ? "financeTabs.campaign.budget.state.requestedOwner" : "financeTabs.campaign.budget.state.requestedOther";
  return owner ? "financeTabs.campaign.budget.newRequestWaitingOwner" : "financeTabs.campaign.budget.newRequestWaitingOther";
}
