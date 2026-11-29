import { describe, expect, it } from "vitest";
import { ApiError } from "../../../api/client";
import {
  campaignBudgetBlocked,
  campaignBudgetBodies,
  campaignBudgetMode,
  campaignBudgetRefusalText,
  campaignBudgetState,
  campaignBudgetWaitingKey,
} from "./campaign-budget-model";
import { financeAccess } from "./finance-test-fixtures";
import { CAMPAIGN_ITEM_ID, campaignMoney } from "./money-tabs-test-fixtures";

/**
 * Fork (finance, phase 2): the campaign budget of a campaign's "Para" tab (doc §4.9, §6.4, §10.2): who sets or asks for
 * it, what the money view's budget and open cards say, and the bodies of the direct approval, the request card and the
 * draft, each checked with the shared schema.
 */

const DRAFT_ID = "6c1f7a52-3b9e-4d2a-8f61-0e4b5d7c9a13";
const t = (key: string) => key;

describe("campaign budget rules", () => {
  it("lets owners set the budget, marketing deciders ask for it and others only read", () => {
    expect(campaignBudgetMode(financeAccess())).toBe("set");
    const decider = financeAccess({ role: "marketing_decider", can: { ...financeAccess().can, setBudget: false } });
    expect(campaignBudgetMode(decider)).toBe("request");
    const reader = financeAccess({ role: "none", can: { ...financeAccess().can, setBudget: false, requestBudget: false } });
    expect(campaignBudgetMode(reader)).toBe("view");
  });

  it("reads the shown budget, the amount in force and the open request card", () => {
    const approved = campaignBudgetState(campaignMoney());
    expect(approved).toMatchObject({ kind: "approved", amountCents: "60000.0000000", approvedCents: "60000.0000000", openRequest: null, draft: null });
    expect(campaignBudgetBlocked(approved)).toBe(false);

    // An increase waits for the owners while the approved budget stays in force.
    const waiting = campaignBudgetState(
      campaignMoney({
        pendingDecisions: [
          { linkId: "link-stop", kind: "campaign_stop", interactionId: "int-stop" },
          { linkId: "link-request", kind: "budget_request", interactionId: "int-request" },
        ],
      }),
    );
    expect(waiting.openRequest).toEqual({ linkId: "link-request", interactionId: "int-request" });
    expect(waiting.approvedCents).toBe("60000.0000000");
    expect(campaignBudgetBlocked(waiting)).toBe(true);

    const draft = campaignBudgetState(
      campaignMoney({ budget: { ...campaignMoney().budget!, budgetId: DRAFT_ID, status: "draft", decidedAt: null, decidedByName: null } }),
    );
    expect(draft).toMatchObject({ kind: "draft", approvedCents: null, draft: { budgetId: DRAFT_ID, amountCents: "60000.0000000" } });

    // A request whose card is gone still blocks a new one until a finance read sends it back to a draft (§10.6).
    const requested = campaignBudgetState(campaignMoney({ budget: { ...campaignMoney().budget!, status: "requested" } }));
    expect(requested).toMatchObject({ kind: "requested", openRequest: null, approvedCents: null });
    expect(campaignBudgetBlocked(requested)).toBe(true);

    expect(campaignBudgetState(campaignMoney({ budget: null }))).toMatchObject({ kind: "none", amountCents: null, draft: null });
  });

  // Review 2 #12: a draft saved while an approved budget exists is sent next to it and stays usable.
  it("keeps the live draft next to an approved budget, naming an agent's proposal", () => {
    const withDraft = campaignBudgetState(
      campaignMoney({ draft: { budgetId: DRAFT_ID, amountCents: "90000.0000000", updatedAt: "2026-11-25T10:00:00.000Z", draftedByAgentName: null } }),
    );
    expect(withDraft).toMatchObject({
      kind: "approved",
      approvedCents: "60000.0000000",
      draft: { budgetId: DRAFT_ID, amountCents: "90000.0000000", agentName: null },
      draftBesideBudget: true,
    });
    const agent = campaignBudgetState(
      campaignMoney({ draft: { budgetId: DRAFT_ID, amountCents: "90000.0000000", updatedAt: "2026-11-25T10:00:00.000Z", draftedByAgentName: "Örnek ajan" } }),
    );
    expect(agent.draft?.agentName).toBe("Örnek ajan");
    // The shown budget being the draft is not a second draft.
    const shown = campaignBudgetState(
      campaignMoney({ budget: { ...campaignMoney().budget!, budgetId: DRAFT_ID, status: "draft", decidedAt: null, decidedByName: null }, draft: null }),
    );
    expect(shown).toMatchObject({ kind: "draft", draftBesideBudget: false, draft: { budgetId: DRAFT_ID } });
    expect(campaignBudgetState(campaignMoney()).draftBesideBudget).toBe(false);
  });

  it("builds the owner's direct approval: any amount but the approved one without a note", () => {
    const state = campaignBudgetState(campaignMoney());
    const read = (amount: string, text = "") =>
      campaignBudgetBodies({ form: { amount, text }, mode: "set", roadmapItemId: CAMPAIGN_ITEM_ID, state, fromDraftId: null, locale: "tr" });

    expect(read("750").set).toEqual({ amountCents: "75000.0000000" });
    expect(read("1.250,50", "  Kreatif işler arttı  ").set).toEqual({ amountCents: "125050.0000000", note: "Kreatif işler arttı" });
    expect(read("0").set).toEqual({ amountCents: "0.0000000" });
    expect(read("600")).toMatchObject({ problems: { amount: "same" }, set: null });
    expect(read("600", "Yeni not").set).toEqual({ amountCents: "60000.0000000", note: "Yeni not" });
    expect(read("")).toMatchObject({ problems: { amount: "empty" }, set: null, draft: null });
    expect(read("6.5")).toMatchObject({ problems: { amount: "invalid" }, set: null });
    expect(read("750", "x".repeat(1001))).toMatchObject({ problems: { text: "tooLong" }, set: null, draft: null });
    // The amount reads in the UI language.
    expect(
      campaignBudgetBodies({ form: { amount: "1,250.50", text: "" }, mode: "set", roadmapItemId: CAMPAIGN_ITEM_ID, state, fromDraftId: null, locale: "en" }).set,
    ).toEqual({ amountCents: "125050.0000000" });
  });

  it("builds the marketing decider's request card and the draft for the campaign, with no month", () => {
    const state = campaignBudgetState(campaignMoney({ budget: null }));
    const read = (amount: string, text: string, fromDraftId: string | null = null) =>
      campaignBudgetBodies({ form: { amount, text }, mode: "request", roadmapItemId: CAMPAIGN_ITEM_ID, state, fromDraftId, locale: "tr" });

    expect(read("800", "Video işleri büyüdü").request).toEqual({ roadmapItemId: CAMPAIGN_ITEM_ID, amountCents: "80000.0000000", reason: "Video işleri büyüdü" });
    expect(read("800", "Video işleri büyüdü", DRAFT_ID).request).toEqual({
      roadmapItemId: CAMPAIGN_ITEM_ID,
      amountCents: "80000.0000000",
      reason: "Video işleri büyüdü",
      fromDraftId: DRAFT_ID,
    });
    // The reason is required for a card; a draft keeps the amount without one.
    const noReason = read("800", "   ");
    expect(noReason).toMatchObject({ problems: { text: "empty" }, request: null });
    expect(noReason.draft).toEqual({ roadmapItemId: CAMPAIGN_ITEM_ID, amountCents: "80000.0000000" });
    expect(read("0", "Neden")).toMatchObject({ problems: { amount: "zero" }, request: null });

    // A request never asks for the amount already approved.
    const approved = campaignBudgetState(campaignMoney());
    const same = campaignBudgetBodies({
      form: { amount: "600", text: "Aynı kalsın" },
      mode: "request",
      roadmapItemId: CAMPAIGN_ITEM_ID,
      state: approved,
      fromDraftId: null,
      locale: "tr",
    });
    expect(same).toMatchObject({ problems: { amount: "same" }, request: null });

    // A body the shared schema refuses is never sent, and the press says so.
    expect(read("800", "Neden", "not-a-uuid")).toMatchObject({ problems: { form: "invalid" }, request: null });
    expect(campaignBudgetBodies({ form: { amount: "800", text: "x" }, mode: "view", roadmapItemId: CAMPAIGN_ITEM_ID, state, fromDraftId: null, locale: "tr" })).toEqual({
      problems: {},
      amountCents: null,
      set: null,
      request: null,
      draft: null,
    });
  });

  // Review 2 #20 (doc §11.3): owners answer the card; a marketing decider cannot, so the text tells each what is next.
  it("names the campaign when a request card is already open, by role, and keeps every other code's text", () => {
    const open = new ApiError("Open request", 409, { error: "Open request", code: "budget_request_open" });
    expect(campaignBudgetRefusalText(open, t, "set")).toBe("financeTabs.campaign.budget.refusals.requestOpenOwner");
    expect(campaignBudgetRefusalText(open, t, "request")).toBe("financeTabs.campaign.budget.refusals.requestOpenOther");
    const missing = new ApiError("Not found", 404, { error: "Not found", code: "not_found" });
    expect(campaignBudgetRefusalText(missing, t, "set")).toBe("finance.errors.codes.not_found");
  });

  it("says a waiting request waits for the owner reading it, and for the owner otherwise", () => {
    expect(campaignBudgetWaitingKey("requested", "set")).toBe("financeTabs.campaign.budget.state.requestedOwner");
    expect(campaignBudgetWaitingKey("requested", "request")).toBe("financeTabs.campaign.budget.state.requestedOther");
    expect(campaignBudgetWaitingKey("newRequest", "set")).toBe("financeTabs.campaign.budget.newRequestWaitingOwner");
    expect(campaignBudgetWaitingKey("newRequest", "request")).toBe("financeTabs.campaign.budget.newRequestWaitingOther");
  });
});
