import { describe, expect, it } from "vitest";
import { BUSINESS_FINANCE_FEATURES, type DecisionCenterItem } from "@paperclipai/shared";
import {
  areaAdCampaigns,
  areaMonthProposals,
  areaOpenOverrunCard,
  budgetAmountInputText,
  budgetAreaBarTone,
  budgetChange,
  budgetForecastDiff,
  budgetHasProposals,
  budgetMarketingDeciders,
  budgetMonthName,
  budgetMonthTabs,
  budgetOverAreas,
  budgetPacePill,
  budgetPendingCards,
  budgetProposalRows,
  budgetQuestionKey,
  budgetRequestContext,
  budgetRequestMonths,
  budgetSourceMonth,
  budgetViewKind,
  defaultRequestMonth,
  financeDecisionInteractionId,
  formatSignedMoney,
  joinNames,
  liveDraft,
  overrunBarWidths,
  parseBudgetAmount,
  parseCountInput,
  parseRatioInput,
  ratioInputText,
  staleDraft,
} from "./budget-model";
import {
  BUDGET_MONTH,
  BUDGET_NEXT_MONTH,
  MARKETING_DECIDER_ACCESS,
  budgetAreaView,
  budgetLite,
  nextBudgetsView,
  pastBudgetsView,
  sampleBudgetsView,
} from "./budget-test-fixtures";
import { FINANCE_BUDGET_PATH, FINANCE_TAB_PAGES, financeGate, financeMenuTarget, financeVisibleTabs } from "./finance-model";

const area = (id: string) => sampleBudgetsView().areas.find((entry) => entry.areaId === id)!;

describe("Bütçe is registered (doc §11.1–§11.2)", () => {
  it("has a page, so a marketing decider gets the Finans row and lands on Bütçe", () => {
    expect(FINANCE_TAB_PAGES.budget).toBe(FINANCE_BUDGET_PATH);
    expect(FINANCE_BUDGET_PATH).toBe("/finance/budget");
    expect(financeVisibleTabs(MARKETING_DECIDER_ACCESS)).toEqual(["budget"]);
    expect(financeMenuTarget(MARKETING_DECIDER_ACCESS)).toBe("/finance/budget");
    expect(financeGate(MARKETING_DECIDER_ACCESS, "budget")).toEqual({ kind: "open" });
    expect(financeGate(MARKETING_DECIDER_ACCESS, null)).toEqual({ kind: "redirect", to: "/finance/budget" });
    expect(financeGate(MARKETING_DECIDER_ACCESS, "sources")).toEqual({ kind: "redirect", to: "/finance/budget" });
    // While the module is off a marketing decider still sees nothing.
    expect(financeMenuTarget({ ...MARKETING_DECIDER_ACCESS, enabled: false })).toBeNull();
    expect(financeGate({ ...MARKETING_DECIDER_ACCESS, enabled: false }, "budget")).toEqual({ kind: "off" });
  });
});

describe("months", () => {
  it("reads a past month as closed, the current one as live and a later one as its proposal", () => {
    expect(budgetViewKind("2026-10", BUDGET_MONTH)).toBe("past");
    expect(budgetViewKind(BUDGET_MONTH, BUDGET_MONTH)).toBe("current");
    expect(budgetViewKind("2027-01", BUDGET_MONTH)).toBe("proposal");
    // A later month's proposals are the `next` of the month before it.
    expect(budgetSourceMonth("2027-01", BUDGET_MONTH)).toBe(BUDGET_NEXT_MONTH);
    expect(budgetSourceMonth(BUDGET_NEXT_MONTH, BUDGET_MONTH)).toBe(BUDGET_MONTH);
    expect(budgetSourceMonth("2026-10", BUDGET_MONTH)).toBe("2026-10");
  });

  it("tags the month switch: this month, proposal, empty, past", () => {
    const current = sampleBudgetsView();
    const next = nextBudgetsView();
    expect(budgetMonthTabs({ currentMonth: BUDGET_MONTH, selected: BUDGET_MONTH, views: [current, next] })).toEqual([
      { month: "2026-11", tag: "current", pressed: true },
      { month: "2026-12", tag: "proposal", pressed: false },
      { month: "2027-01", tag: "empty", pressed: false },
    ]);
    // January's tag waits for December's answer; a past month from the header comes first.
    expect(budgetMonthTabs({ currentMonth: BUDGET_MONTH, selected: "2026-09", views: [current, null] })).toEqual([
      { month: "2026-09", tag: "past", pressed: true },
      { month: "2026-11", tag: "current", pressed: false },
      { month: "2026-12", tag: "proposal", pressed: false },
      { month: "2027-01", tag: null, pressed: false },
    ]);
    expect(budgetHasProposals(current)).toBe(true);
    expect(budgetHasProposals(next)).toBe(false);
  });

  it("offers the current month and the two after it in the dialog, next month by default", () => {
    expect(budgetRequestMonths(BUDGET_MONTH)).toEqual(["2026-11", "2026-12", "2027-01"]);
    expect(defaultRequestMonth(BUDGET_MONTH, null)).toBe("2026-12");
    expect(defaultRequestMonth(BUDGET_MONTH, "2027-01")).toBe("2027-01");
    expect(defaultRequestMonth(BUDGET_MONTH, BUDGET_MONTH)).toBe("2026-11");
    expect(defaultRequestMonth(BUDGET_MONTH, "2026-10")).toBe("2026-12");
    expect(budgetMonthName("2026-12", "tr")).toBe("Aralık");
    expect(budgetMonthName("2026-12", "en")).toBe("December");
  });
});

describe("one area of the table (§4.3)", () => {
  it("shows one status pill: Aşacak or Doldu with the day, else the status", () => {
    expect(budgetPacePill(area("area-a"))).toEqual({ key: "willExceedOn", tone: "danger", day: "2026-11-30" });
    expect(budgetPacePill(area("area-kr"))).toEqual({ key: "on_track", tone: "ok", day: null });
    expect(budgetPacePill(area("area-mg"))).toEqual({ key: "under", tone: "neutral", day: null });
    expect(budgetPacePill(area("area-ic"))).toEqual({ key: "not_started", tone: "neutral", day: null });
    expect(budgetPacePill({ paceStatus: "no_budget", fillDay: null, filled: false })).toEqual({ key: "no_budget", tone: "neutral", day: null });
    expect(budgetPacePill({ paceStatus: "will_exceed", fillDay: null, filled: false })).toEqual({ key: "will_exceed", tone: "danger", day: null });
    expect(budgetPacePill({ paceStatus: "will_exceed", fillDay: "2026-10-25", filled: true })).toEqual({ key: "filledOn", tone: "danger", day: "2026-10-25" });
    expect(budgetPacePill({ paceStatus: "on_track", fillDay: "2026-11-27", filled: true })).toEqual({ key: "filledOn", tone: "warn", day: "2026-11-27" });
  });

  it("states the difference to the plan: the server's overrun, what is left, or exactly the plan", () => {
    expect(budgetForecastDiff(area("area-a"))).toEqual({ kind: "over", cents: "14000.0000000" });
    expect(budgetForecastDiff(area("area-kr"))).toEqual({ kind: "left", cents: "12000.0000000" });
    expect(budgetForecastDiff({ plan: area("area-kr").plan, forecastCents: "80000.0000000", overByCents: null })).toEqual({ kind: "exact", cents: "0.0000000" });
    expect(budgetForecastDiff({ plan: null, forecastCents: "500.0000000", overByCents: null })).toBeNull();
  });

  it("colours the bar with the shared rule: red over the plan, amber at the warning, otherwise neutral", () => {
    expect(budgetAreaBarTone(area("area-a"))).toBe("over");
    expect(budgetAreaBarTone({ ...area("area-kr"), warn: true })).toBe("warn");
    expect(budgetAreaBarTone(area("area-kr"))).toBe("neutral");
  });

  it("finds an area's open overrun card, its ad campaigns and the people who decide marketing", () => {
    expect(areaOpenOverrunCard(area("area-b"))).toBe("int-b-over");
    expect(areaOpenOverrunCard(area("area-a"))).toBeNull();
    expect(areaAdCampaigns(area("area-a")).map((campaign) => campaign.id)).toEqual(["camp-a1", "camp-a2"]);
    expect(areaAdCampaigns(area("area-kr"))).toEqual([]);
    expect(budgetMarketingDeciders(sampleBudgetsView())).toEqual(["Karar veren 1", "Karar veren 2"]);
    expect(joinNames(["A"], "veya")).toBe("A");
    expect(joinNames(["A", "B"], "veya")).toBe("A veya B");
    expect(joinNames(["A", "B", " ", "C"], "or")).toBe("A, B or C");
    expect(joinNames([], "veya")).toBe("");
  });

  it("never takes another month's open overrun card for the viewed month's (review 1b #8)", () => {
    const november = { linkId: "l-nov", kind: "budget_overrun" as const, interactionId: "int-nov", state: "open" as const, month: "2026-11" };
    const december = { linkId: "l-dec", kind: "budget_overrun" as const, interactionId: "int-dec", state: "open" as const, month: "2026-12" };
    // December needs a card while November's is still open: the row offers a new card, not November's.
    const needing = budgetAreaView({ areaId: "x", name: "X", paceStatus: "will_exceed", cardNeeded: true, openLinks: [november] });
    expect(areaOpenOverrunCard(needing, "2026-12")).toBeNull();
    expect(areaOpenOverrunCard(needing, "2026-11")).toBe("int-nov");
    // Both open: each month gets its own card, whatever the order.
    const both = budgetAreaView({ areaId: "x", name: "X", openLinks: [november, december] });
    expect(areaOpenOverrunCard(both, "2026-12")).toBe("int-dec");
    expect(areaOpenOverrunCard(both, "2026-11")).toBe("int-nov");
    expect(areaOpenOverrunCard(both, "2026-10")).toBeNull();
    // A server that does not name the month yet: a month that still needs a card has none of its own.
    const unnamed = { linkId: "l-nov", kind: "budget_overrun" as const, interactionId: "int-nov", state: "open" as const };
    expect(areaOpenOverrunCard({ ...needing, openLinks: [unnamed] }, "2026-12")).toBeNull();
    expect(areaOpenOverrunCard({ ...needing, cardNeeded: false, openLinks: [unnamed] }, "2026-12")).toBe("int-nov");

    // The side panel keeps every open card but names another month's with its month and none of this month's numbers.
    const cards = budgetPendingCards({ month: "2026-12", areas: [{ ...needing, openLinks: [november] }] });
    expect(cards.map((card) => [card.interactionId, card.month, card.viewMonth])).toEqual([["int-nov", "2026-11", false]]);
    expect(budgetPendingCards({ month: "2026-12", areas: [{ ...needing, openLinks: [unnamed] }] })).toMatchObject([
      { interactionId: "int-nov", month: null, viewMonth: false },
    ]);
    expect(budgetPendingCards({ month: "2026-12", areas: [both] }).map((card) => [card.interactionId, card.viewMonth])).toEqual([
      ["int-nov", false],
      ["int-dec", true],
    ]);
  });

  it("lists the open budget and overrun cards and the areas that will overrun", () => {
    const view = sampleBudgetsView();
    expect(budgetPendingCards(view).map((card) => [card.kind, card.interactionId, card.area.areaId])).toEqual([
      ["budget_request", "int-a-req", "area-a"],
      ["budget_overrun", "int-b-over", "area-b"],
    ]);
    expect(budgetOverAreas(view).map((entry) => entry.areaId)).toEqual(["area-a", "area-b"]);
    // A closed card and a link still waiting for its card are not pending.
    const closed = budgetAreaView({
      areaId: "area-x",
      name: "X",
      openLinks: [
        { linkId: "l1", kind: "budget_request", interactionId: "int-1", state: "approved" },
        { linkId: "l2", kind: "budget_overrun", interactionId: null, state: "open" },
        { linkId: "l3", kind: "campaign_stop", interactionId: "int-3", state: "open" },
      ],
    });
    expect(budgetPendingCards({ areas: [closed] })).toEqual([]);
  });
});

describe("next month's proposal", () => {
  it("shows the open request, else the draft, else the approval, else the plan that carries over", () => {
    const { rows, totals } = budgetProposalRows(sampleBudgetsView());
    expect(rows.map((row) => [row.areaId, row.state, row.currentCents, row.proposalCents, row.diffCents])).toEqual([
      ["area-a", "requested", "450000.0000000", "600000.0000000", "150000.0000000"],
      ["area-b", "same", "250000.0000000", "250000.0000000", "0.0000000"],
      ["area-kr", "draft", "80000.0000000", "100000.0000000", "20000.0000000"],
      ["area-mg", "same", "30000.0000000", "30000.0000000", "0.0000000"],
      ["area-ic", "approved", "100000.0000000", "100000.0000000", "0.0000000"],
    ]);
    expect(rows[0]?.interactionId).toBe("int-a-req");
    expect(rows[2]?.budget?.draftedByAgentName).toBe("Örnek ajan");
    expect(totals).toEqual({ currentCents: "910000.0000000", proposalCents: "1080000.0000000", diffCents: "170000.0000000" });
  });

  it("prefers the open request to a draft, and a draft to an approval only when it was written after it (review 1b #4)", () => {
    const lite = (budgetId: string, amountCents: string, status: "draft" | "requested" | "approved", updatedAt = "") => ({
      budgetId,
      amountCents,
      status,
      reason: null,
      draftedByAgentName: null,
      updatedAt,
    });
    const view = {
      areas: [
        budgetAreaView({
          areaId: "both",
          name: "İstek ve taslak",
          next: {
            month: BUDGET_NEXT_MONTH,
            draft: lite("d1", "120000.0000000", "draft"),
            requested: { ...lite("r1", "150000.0000000", "requested"), interactionId: "int-r1" },
            approved: lite("a1", "110000.0000000", "approved"),
          },
        }),
        // A draft written after the month's approval is a new proposal: it shows, with the approval as a note.
        budgetAreaView({
          areaId: "draft-after",
          name: "Onaydan sonra taslak",
          next: {
            month: BUDGET_NEXT_MONTH,
            draft: lite("d2", "90000.0000000", "draft", "2026-11-27T10:00:00.000Z"),
            requested: null,
            approved: lite("a2", "110000.0000000", "approved", "2026-11-26T10:00:00.000Z"),
          },
        }),
        // The owner approved after the draft (the direct change leaves drafts in place): the approval is the proposal.
        budgetAreaView({
          areaId: "approved-after",
          name: "Taslaktan sonra onay",
          next: {
            month: BUDGET_NEXT_MONTH,
            draft: lite("d3", "450000.0000000", "draft", "2026-11-25T10:00:00.000Z"),
            requested: null,
            approved: lite("a3", "500000.0000000", "approved", "2026-11-26T10:00:00.000Z"),
          },
        }),
      ],
    };
    const { rows, totals } = budgetProposalRows(view);
    expect(rows.map((row) => [row.areaId, row.state, row.proposalCents, row.interactionId])).toEqual([
      ["both", "requested", "150000.0000000", "int-r1"],
      ["draft-after", "draft", "90000.0000000", null],
      ["approved-after", "approved", "500000.0000000", null],
    ]);
    expect(rows.map((row) => [row.approvedCents, row.staleDraft?.budgetId ?? null])).toEqual([
      ["110000.0000000", null],
      ["110000.0000000", null],
      [null, "d3"],
    ]);
    // The total adds the approval, not the older draft.
    expect(totals.proposalCents).toBe("740000.0000000");
  });

  it("keeps a draft only while it is newer than the month's approval", () => {
    const draft = { budgetId: "d", amountCents: "1", status: "draft" as const, reason: null, draftedByAgentName: null, updatedAt: "2026-11-27T10:00:00.000Z" };
    const approved = { ...draft, budgetId: "a", status: "approved" as const, updatedAt: "2026-11-27T11:00:00.000Z" };
    expect(liveDraft({ draft, approved: null })).toBe(draft);
    expect(liveDraft({ draft, approved })).toBeNull();
    expect(staleDraft({ draft, approved })).toBe(draft);
    expect(liveDraft({ draft: { ...draft, updatedAt: "2026-11-27T12:00:00.000Z" }, approved })?.budgetId).toBe("d");
    // The same moment counts as the approval's.
    expect(liveDraft({ draft: { ...draft, updatedAt: approved.updatedAt }, approved })).toBeNull();
    expect(staleDraft({ draft: null, approved })).toBeNull();
  });

  it("leaves archived areas out and counts a new area's proposal as its difference", () => {
    const view = {
      areas: [
        budgetAreaView({ areaId: "old", name: "Eski", status: "archived" }),
        budgetAreaView({
          areaId: "new",
          name: "Yeni kanal",
          plan: null,
          next: { month: BUDGET_NEXT_MONTH, draft: { budgetId: "d", amountCents: "150000.0000000", status: "draft", reason: null, draftedByAgentName: null, updatedAt: "" }, requested: null, approved: null },
        }),
        budgetAreaView({ areaId: "none", name: "Bütçesiz", plan: null }),
      ],
    };
    const { rows, totals } = budgetProposalRows(view);
    expect(rows.map((row) => [row.areaId, row.currentCents, row.proposalCents, row.diffCents])).toEqual([
      ["new", null, "150000.0000000", "150000.0000000"],
      ["none", null, null, null],
    ]);
    expect(totals).toEqual({ currentCents: "0.0000000", proposalCents: "150000.0000000", diffCents: "150000.0000000" });
  });
});

describe("the request dialog", () => {
  it("reads the current month's own row", () => {
    const context = budgetRequestContext({ areaId: "area-mg", month: BUDGET_MONTH, current: sampleBudgetsView(), next: null });
    expect(context).toMatchObject({ planCents: "30000.0000000", planState: "carried", carriedFrom: "2026-10", draft: null, requested: null });
    expect(budgetRequestContext({ areaId: "area-a", month: BUDGET_MONTH, current: sampleBudgetsView(), next: null })).toMatchObject({
      planCents: "450000.0000000",
      planState: "approved",
      carriedFrom: null,
    });
  });

  it("reads next month from the current month's next: approval, carry-over, draft and open request", () => {
    const current = sampleBudgetsView();
    expect(budgetRequestContext({ areaId: "area-ic", month: BUDGET_NEXT_MONTH, current, next: null })).toMatchObject({
      planCents: "100000.0000000",
      planState: "approved",
      carriedFrom: null,
    });
    expect(budgetRequestContext({ areaId: "area-b", month: BUDGET_NEXT_MONTH, current, next: null })).toMatchObject({
      planCents: "250000.0000000",
      planState: "carried",
      carriedFrom: BUDGET_MONTH,
    });
    const kr = budgetRequestContext({ areaId: "area-kr", month: BUDGET_NEXT_MONTH, current, next: null });
    expect(kr.draft?.budgetId).toBe("budget-kr-draft");
    expect(kr.campaigns).toEqual([]);
    const a = budgetRequestContext({ areaId: "area-a", month: BUDGET_NEXT_MONTH, current, next: null });
    expect(a.requested?.interactionId).toBe("int-a-req");
    expect(a.campaigns.map((campaign) => campaign.name)).toEqual(["Örnek kampanya 1", "Örnek kampanya 2"]);
    expect(a.area?.areaId).toBe("area-a");
  });

  it("reads the month after from next month's answer, and is unknown until that answer arrives", () => {
    const current = sampleBudgetsView();
    expect(budgetRequestContext({ areaId: "area-b", month: "2027-01", current, next: null })).toMatchObject({
      planState: "unknown",
      planCents: null,
      proposalsKnown: false,
    });
    expect(budgetRequestContext({ areaId: "area-b", month: "2027-01", current, next: nextBudgetsView() })).toMatchObject({
      planCents: "250000.0000000",
      planState: "carried",
      carriedFrom: BUDGET_MONTH,
      proposalsKnown: true,
    });
  });

  it("reads the current month's own draft and open request from the month before's answer (review 1b #5)", () => {
    const current = sampleBudgetsView();
    const draft = budgetLite({ budgetId: "draft-nov", amountCents: "550000.0000000", reason: "Ay sonuna yetişsin.", draftedByAgentName: "Örnek ajan" });
    const previous = pastBudgetsView();
    previous.areas = [
      { ...previous.areas[0]!, next: { month: BUDGET_MONTH, draft, requested: null, approved: null } },
      budgetAreaView({
        areaId: "area-b",
        name: "Apple Ads · Örnek uygulama B",
        next: {
          month: BUDGET_MONTH,
          draft: null,
          requested: { ...budgetLite({ budgetId: "req-nov", amountCents: "300000.0000000", status: "requested" }), interactionId: "int-nov" },
          approved: null,
        },
      }),
    ];
    const a = budgetRequestContext({ areaId: "area-a", month: BUDGET_MONTH, current, next: null, previous });
    expect(a).toMatchObject({ planCents: "450000.0000000", planState: "approved", proposalsKnown: true, requested: null });
    expect(a.draft?.budgetId).toBe("draft-nov");
    const b = budgetRequestContext({ areaId: "area-b", month: BUDGET_MONTH, current, next: null, previous });
    expect(b.requested?.interactionId).toBe("int-nov");
    // Without the month before's answer (or with another month's), nothing is known about the month's drafts.
    expect(budgetRequestContext({ areaId: "area-a", month: BUDGET_MONTH, current, next: null })).toMatchObject({ draft: null, proposalsKnown: false });
    expect(budgetRequestContext({ areaId: "area-a", month: BUDGET_MONTH, current, next: null, previous: current })).toMatchObject({
      draft: null,
      proposalsKnown: false,
    });
    expect(areaMonthProposals(previous, BUDGET_MONTH, "area-a")?.draft?.budgetId).toBe("draft-nov");
    expect(areaMonthProposals(previous, BUDGET_MONTH, "area-none")).toEqual({ draft: null, requested: null });
    expect(areaMonthProposals(previous, BUDGET_NEXT_MONTH, "area-a")).toBeNull();
  });

  it("never fills the form from a draft older than the month's approval (review 1b #4)", () => {
    const current = sampleBudgetsView();
    current.areas = current.areas.map((entry) =>
      entry.areaId === "area-kr"
        ? {
            ...entry,
            next: {
              ...entry.next,
              draft: budgetLite({ budgetId: "old-draft", amountCents: "100000.0000000", updatedAt: "2026-11-20T09:00:00.000Z" }),
              approved: budgetLite({ budgetId: "approved-dec", amountCents: "90000.0000000", status: "approved", updatedAt: "2026-11-26T09:00:00.000Z" }),
            },
          }
        : entry,
    );
    const kr = budgetRequestContext({ areaId: "area-kr", month: BUDGET_NEXT_MONTH, current, next: null });
    expect(kr).toMatchObject({ planCents: "90000.0000000", planState: "approved", draft: null });
  });

  it("writes a stored 60-day minimum back into the field in the UI language", () => {
    expect(ratioInputText("1.2000", "tr")).toBe("1,2");
    expect(ratioInputText("1.25", "en")).toBe("1.25");
    expect(ratioInputText("2", "tr")).toBe("2");
    expect(parseRatioInput(ratioInputText("1.2000", "tr"))).toEqual({ ok: true, ratio: "1.2" });
  });

  it("reads the amount as typed in the UI language and refuses what it would have to guess", () => {
    expect(parseBudgetAmount("6.000", "tr")).toEqual({ ok: true, cents: "600000.0000000" });
    expect(parseBudgetAmount("6000", "tr")).toEqual({ ok: true, cents: "600000.0000000" });
    expect(parseBudgetAmount(" 6.000,50 $", "tr")).toEqual({ ok: true, cents: "600050.0000000" });
    expect(parseBudgetAmount("1.234.567", "tr")).toEqual({ ok: true, cents: "123456700.0000000" });
    expect(parseBudgetAmount("0", "tr")).toEqual({ ok: true, cents: "0.0000000" });
    expect(parseBudgetAmount("6,000.50", "en")).toEqual({ ok: true, cents: "600050.0000000" });
    expect(parseBudgetAmount("6000.5", "en")).toEqual({ ok: true, cents: "600050.0000000" });
    for (const [text, locale] of [["6.5", "tr"], ["6,000", "tr"], ["6.000,505", "tr"], ["-5", "tr"], ["abc", "tr"], ["6.000", "en"], ["1e5", "en"]] as const) {
      expect(parseBudgetAmount(text, locale), `${locale} ${text}`).toEqual({ ok: false, reason: "invalid" });
    }
    expect(parseBudgetAmount("  ", "tr")).toEqual({ ok: false, reason: "empty" });
    // A draft's amount goes back into the field in a form the parser reads again.
    expect(budgetAmountInputText("600000.0000000", "tr")).toBe("6.000");
    expect(budgetAmountInputText("600050.0000000", "tr")).toBe("6.000,50");
    expect(budgetAmountInputText("600050.0000000", "en")).toBe("6,000.50");
    expect(parseBudgetAmount(budgetAmountInputText("123456789.0000000", "tr"), "tr")).toEqual({ ok: true, cents: "123456789.0000000" });
  });

  it("reads the expected result: a whole number of subscribers and a ratio above zero", () => {
    expect(parseCountInput("250", "tr")).toEqual({ ok: true, count: 250 });
    expect(parseCountInput("1.250", "tr")).toEqual({ ok: true, count: 1250 });
    expect(parseCountInput("1,250", "en")).toEqual({ ok: true, count: 1250 });
    expect(parseCountInput("12,5", "tr")).toEqual({ ok: false, reason: "invalid" });
    expect(parseCountInput("", "tr")).toEqual({ ok: false, reason: "empty" });
    expect(parseRatioInput("1,20")).toEqual({ ok: true, ratio: "1.20" });
    expect(parseRatioInput("1.2")).toEqual({ ok: true, ratio: "1.2" });
    expect(parseRatioInput("0")).toEqual({ ok: false, reason: "invalid" });
    expect(parseRatioInput("1,23456")).toEqual({ ok: false, reason: "invalid" });
    expect(parseRatioInput("")).toEqual({ ok: false, reason: "empty" });
  });

  it("says how the amount changes the plan and picks the card question of §10.2", () => {
    expect(budgetChange("450000.0000000", "600000.0000000")).toEqual({ kind: "increase", cents: "150000.0000000" });
    expect(budgetChange("450000.0000000", "400000.0000000")).toEqual({ kind: "decrease", cents: "-50000.0000000" });
    expect(budgetChange("450000.0000000", "450000.0000000")).toEqual({ kind: "same", cents: "0.0000000" });
    expect(budgetChange(null, "150000.0000000")).toEqual({ kind: "new", cents: "150000.0000000" });
    expect(budgetQuestionKey("450000.0000000", "600000.0000000")).toBe("questionUp");
    expect(budgetQuestionKey("450000.0000000", "400000.0000000")).toBe("questionDown");
    expect(budgetQuestionKey(null, "150000.0000000")).toBe("questionNew");
    // The shared formatter puts a no-break space before "$" (§3.3).
    expect(formatSignedMoney("150000.0000000", "tr")).toBe("+1.500\u00a0$");
    expect(formatSignedMoney("-50000.0000000", "tr")).toBe("−500\u00a0$");
    expect(formatSignedMoney("0.0000000", "tr")).toBe("0\u00a0$");
    expect(formatSignedMoney("150000.0000000", "en")).toBe("+$1,500");
  });
});

describe("the Decision Center's money block (§10.7)", () => {
  const card = (overrides: Partial<Pick<DecisionCenterItem, "subjectKind" | "subjectId" | "kind" | "category">>) => ({
    subjectKind: "interaction" as const,
    subjectId: "interaction-1",
    kind: "request_confirmation",
    category: "budget" as DecisionCenterItem["category"],
    ...overrides,
  });

  it("asks for budget, connection and, since phase 2 shipped, marketing (stop) cards", () => {
    expect(financeDecisionInteractionId(card({}))).toBe("interaction-1");
    expect(financeDecisionInteractionId(card({ category: "access_security" }))).toBe("interaction-1");
    // Phase 1 (returns off) asks nothing for a marketing card; the build's flag decides by default, and returns are on
    // (decision 8 of the phase-2 integration).
    expect(financeDecisionInteractionId(card({ category: "marketing" }), { returns: false })).toBeNull();
    expect(financeDecisionInteractionId(card({ category: "marketing" }), { returns: true })).toBe("interaction-1");
    expect(BUSINESS_FINANCE_FEATURES.returns).toBe(true);
    expect(financeDecisionInteractionId(card({ category: "marketing" }))).toBe("interaction-1");
    expect(financeDecisionInteractionId(card({ category: "creative" }))).toBeNull();
    expect(financeDecisionInteractionId(card({ category: null }))).toBeNull();
    expect(financeDecisionInteractionId(card({ subjectKind: "approval" }))).toBeNull();
    expect(financeDecisionInteractionId(card({ kind: "ask_user_questions" }))).toBeNull();
  });

  it("draws the overrun bar on one scale: spent, the cap and the part past it", () => {
    const widths = overrunBarWidths({ planCents: "450000.0000000", spentCents: "418000.0000000", forecastCents: "464000.0000000" });
    expect(widths.cap).toBeCloseTo(97, 0);
    expect(widths.spent).toBeCloseTo(90.1, 1);
    expect(widths.cap + widths.over).toBeCloseTo(100, 5);
    expect(overrunBarWidths({ planCents: "0", spentCents: "0", forecastCents: "0" })).toEqual({ spent: 0, cap: 0, over: 0 });
  });
});
