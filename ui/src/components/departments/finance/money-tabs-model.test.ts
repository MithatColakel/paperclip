import { describe, expect, it } from "vitest";
import { BUSINESS_FINANCE_FEATURES, type BusinessFinanceAccess } from "@paperclipai/shared";
import { makeDecision, makeRoom } from "../rooms/test-fixtures";
import { sampleBudgetsView } from "./budget-test-fixtures";
import { financeAccess, sourceView } from "./finance-test-fixtures";
import {
  CAMPAIGN_SCREENS_MAX,
  campaignAreaCents,
  campaignBudgetUse,
  campaignCostSummary,
  campaignMoneyTabVisible,
  campaignRatioTone,
  campaignRevenueChart,
  campaignStillRunning,
  campaignTargetRatio,
  emptyScreenDraft,
  moneySettingsBody,
  moneySettingsForm,
  openFinanceInteractions,
  ratioBars,
  returnRowAdvice,
  returnRowDecision,
  returnRowNote,
  returnRowRatio,
  roomFinanceCards,
  roomLateSources,
  roomLossNote,
  roomMoneyTabVisible,
  roomProposalNote,
  screenSourceChoices,
  openBudgetCardLinks,
  openStopLinks,
  unknownBudgetCards,
  stopCardCandidates,
  stopCardRow,
  verdictRuleLines,
} from "./money-tabs-model";
import { stopBlock } from "./history-test-fixtures";
import {
  ADAPTY_SOURCE_A,
  ADAPTY_SOURCE_B,
  campaignMoney,
  marketingRoom,
  moneyDecisionItems,
  returnRow,
  sampleReturnsView,
} from "./money-tabs-test-fixtures";

const PHASE_2 = { ...BUSINESS_FINANCE_FEATURES, returns: true, campaignMoney: true };

function access(overrides: Partial<BusinessFinanceAccess> = {}): BusinessFinanceAccess {
  return financeAccess({ features: PHASE_2, ...overrides });
}

describe("money tabs: who sees them", () => {
  it("shows a campaign's money tab to owners and marketing deciders while Finans is on and campaign money shipped", () => {
    const campaign = { kind: "campaign" };
    expect(campaignMoneyTabVisible(access(), campaign)).toBe(true);
    expect(campaignMoneyTabVisible(access({ role: "marketing_decider" }), campaign)).toBe(true);
    // Kind: releases have no money tab.
    expect(campaignMoneyTabVisible(access(), { kind: "release" })).toBe(false);
    expect(campaignMoneyTabVisible(access(), null)).toBe(false);
    // Role: other members and agents (agents read the route but use no screen, §5.2).
    expect(campaignMoneyTabVisible(access({ role: "none" }), campaign)).toBe(false);
    expect(campaignMoneyTabVisible(access({ role: "agent_reader" }), campaign)).toBe(false);
    // Module state: off for everyone, the owner included (§11.1 "when the module is on").
    expect(campaignMoneyTabVisible(access({ enabled: false }), campaign)).toBe(false);
    // Phase gate (§11.3) and unknown access.
    expect(campaignMoneyTabVisible(access({ features: { ...PHASE_2, campaignMoney: false } }), campaign)).toBe(false);
    expect(campaignMoneyTabVisible(null, campaign)).toBe(false);
  });

  it("shows the money tab only in the room that decides marketing, to owners and marketing deciders, once returns shipped", () => {
    expect(roomMoneyTabVisible(access(), marketingRoom)).toBe(true);
    expect(roomMoneyTabVisible(access({ role: "marketing_decider" }), marketingRoom)).toBe(true);
    expect(roomMoneyTabVisible(access(), makeRoom({ categories: ["technical"] }))).toBe(false);
    expect(roomMoneyTabVisible(access(), null)).toBe(false);
    expect(roomMoneyTabVisible(access({ role: "none" }), marketingRoom)).toBe(false);
    expect(roomMoneyTabVisible(access({ enabled: false }), marketingRoom)).toBe(false);
    expect(roomMoneyTabVisible(access({ features: { ...PHASE_2, returns: false } }), marketingRoom)).toBe(false);
    expect(roomMoneyTabVisible(undefined, marketingRoom)).toBe(false);
  });
});

describe("the campaign money view", () => {
  it("reads the budget use, with what is left or how far the cost passed it", () => {
    expect(campaignBudgetUse(campaignMoney())).toEqual({ width: 68, percent: "68", leftCents: "19000.0000000", overCents: null });
    // The manual and agent cost (58.000 → 580 $ of agent work) passed the 600 $ budget by 50 $.
    const over = campaignBudgetUse(
      campaignMoney({ cost: { ...campaignMoney().cost, agentCents: "58000.0000000", totalCents: "65000.0000000", budgetUsePercent: "108" } }),
    );
    expect(over).toEqual({ width: 100, percent: "108", leftCents: null, overCents: "5000.0000000" });
    expect(campaignBudgetUse(campaignMoney({ budget: null }))).toBeNull();
  });

  // Phase-2 integration: linked ad spend is in the total, never in the campaign budget's use (§4.9).
  it("leaves linked ad spend out of the budget's use, and follows the server's amount left", () => {
    const base = campaignMoney();
    const withAds = campaignMoney({ cost: { ...base.cost, adCents: "25000.0000000", totalCents: "66000.0000000" } });
    expect(campaignBudgetUse(withAds)).toEqual({ width: 68, percent: "68", leftCents: "19000.0000000", overCents: null });
    expect(campaignBudgetUse(campaignMoney({ cost: { ...withAds.cost, budgetLeftCents: "18000.0000000" } }))?.leftCents).toBe("18000.0000000");
    expect(campaignBudgetUse(campaignMoney({ cost: { ...withAds.cost, budgetLeftCents: "-2000.0000000", budgetUsePercent: "103" } }))).toEqual({
      width: 100,
      percent: "103",
      leftCents: null,
      overCents: "2000.0000000",
    });
    // No approved budget (the server sends null): no use is drawn.
    expect(campaignBudgetUse(campaignMoney({ cost: { ...withAds.cost, budgetLeftCents: null, budgetUsePercent: null } }))).toBeNull();
  });

  it("draws revenue by day, waiting days dashed, with the baseline line in total mode", () => {
    const chart = campaignRevenueChart(campaignMoney(), "total");
    expect(chart.bars.map((bar) => bar.pending)).toEqual([false, false, false, false, true, true, true]);
    expect(chart.measuredDays).toBe(4);
    expect([chart.from, chart.to]).toEqual(["2026-11-24", "2026-11-27"]);
    // The tallest day (1.180 $) sits under the 12 % headroom; the baseline (285 $) is a quarter of it.
    const tallest = chart.bars[1];
    expect(tallest.height).toBeCloseTo(89.3, 1);
    expect(chart.baselineHeight).toBeCloseTo(21.6, 1);
    expect(chart.extraAvailable).toBe(true);
  });

  it("draws revenue above the baseline in extra mode, and falls back to total without a baseline", () => {
    const money = campaignMoney({
      revenue: { ...campaignMoney().revenue, daily: [...campaignMoney().revenue.daily.slice(0, 4), { day: "2026-11-28", cents: "20000.0000000" }] },
    });
    const chart = campaignRevenueChart(money, "extra");
    expect(chart.bars.map((bar) => bar.cents)).toEqual([
      "32500.0000000",
      "89500.0000000",
      "55500.0000000",
      "34500.0000000",
      "-8500.0000000",
    ]);
    expect(chart.bars[4]).toMatchObject({ negative: true, height: 0, pending: false });
    expect(chart.baselineHeight).toBeNull();
    const noBaseline = campaignRevenueChart(campaignMoney({ revenue: { ...campaignMoney().revenue, baselinePerDayCents: null } }), "extra");
    expect(noBaseline.extraAvailable).toBe(false);
    expect(noBaseline.bars[0].cents).toBe("61000.0000000");
  });

  it("marks a list that starts after the campaign's start and sums only the shown days", () => {
    const whole = campaignRevenueChart(campaignMoney(), "total");
    expect(whole).toMatchObject({ truncated: false, shownCents: "326000.0000000" });
    const cut = campaignRevenueChart(campaignMoney({ startDate: "2026-08-01" }), "total");
    expect(cut.truncated).toBe(true);
    expect(cut.shownCents).toBe("326000.0000000");
    expect(campaignRevenueChart(campaignMoney({ startDate: "2026-08-01" }), "extra").shownCents).toBe("212000.0000000");
    expect(campaignRevenueChart(campaignMoney({ startDate: null }), "total").truncated).toBe(false);
  });

  it("counts the tasks behind the agent lines and the manual lines", () => {
    expect(campaignCostSummary(campaignMoney())).toEqual({ taskCount: 15, manualCount: 1 });
  });

  // Phase-2 integration: a task two agents worked on is one task; a manual line sums its entries; ad lines are neither.
  it("counts a task shared by agents once, the entries of each manual line, and no ad line", () => {
    const base = campaignMoney();
    const money = campaignMoney({
      cost: {
        ...base.cost,
        taskCount: 12,
        lines: [
          { label: "Kreatif üretim", cents: "7000.0000000", source: "manual", category: "creative", entryCount: 3, areaName: "Kreatif üretim" },
          { label: "Kreatif ajanları", cents: "16000.0000000", source: "agent", taskCount: 6 },
          { label: "Diğer ajan işleri", cents: "18000.0000000", source: "agent", taskCount: 9 },
          { label: "Örnek reklam kampanyası", cents: "25000.0000000", source: "ad", areaName: "Apple Ads · Örnek uygulama A" },
        ],
      },
    });
    expect(campaignCostSummary(money)).toEqual({ taskCount: 12, manualCount: 3 });
    // Without the server's count (an older server) the busiest agent's tasks stand in: never 6 + 9.
    expect(campaignCostSummary({ cost: { ...money.cost, taskCount: undefined } })).toEqual({ taskCount: 9, manualCount: 3 });
    // Area budgets get the manual entries and the ad spend (from `adCents`, else the ad lines), never agent cost.
    expect(campaignAreaCents(money)).toEqual({ totalCents: "32000.0000000", manualCents: "7000.0000000", adCents: "25000.0000000" });
    expect(campaignAreaCents({ cost: { ...money.cost, adCents: "20000.0000000" } }).totalCents).toBe("27000.0000000");
    expect(campaignAreaCents(base)).toEqual({ totalCents: "7000.0000000", manualCents: "7000.0000000", adCents: "0.0000000" });
  });

  // Review 2 #9: a manual line of a category that takes no area (tools, servers, …) counts in no area budget.
  it("counts only the manual lines that sit in an area towards area budgets", () => {
    const base = campaignMoney();
    const tools = { label: "Araçlar", cents: "4500.0000000", source: "manual" as const, category: "tools" as const, entryCount: 1 };
    const withTools = campaignMoney({
      cost: { ...base.cost, manualCents: "11500.0000000", totalCents: "45500.0000000", lines: [...base.cost.lines, tools] },
    });
    expect(campaignAreaCents(withTools)).toEqual({ totalCents: "7000.0000000", manualCents: "7000.0000000", adCents: "0.0000000" });
    const onlyTools = campaignMoney({ cost: { ...base.cost, manualCents: "4500.0000000", lines: [tools] } });
    expect(campaignAreaCents(onlyTools)).toEqual({ totalCents: "0.0000000", manualCents: "0.0000000", adCents: "0.0000000" });
  });

  it("tones the ratio tile by the verdict and knows when the campaign still runs", () => {
    expect(campaignRatioTone("early")).toBeNull();
    expect(campaignRatioTone("profitable")).toBe("ok");
    expect(campaignRatioTone("losing")).toBe("danger");
    expect(campaignStillRunning("live")).toBe(true);
    expect(campaignStillRunning("finished")).toBe(false);
    expect(campaignTargetRatio(campaignMoney({ verdict: { ...campaignMoney().verdict, target: null } }))).toBe("3.0000");
  });
});

describe("the money settings form", () => {
  const money = campaignMoney();

  it("fills the form from the campaign and sends nothing while nothing changed", () => {
    const form = moneySettingsForm(money, "tr");
    expect(form.target).toBe("3");
    expect(form.screens).toEqual([
      { key: "screen-1", sourceId: ADAPTY_SOURCE_A, filter: "placement_id", externalId: "bf_2026", label: "Kampanya ekranı" },
    ]);
    expect(moneySettingsBody(form, money)).toEqual({ body: null, problems: { screens: {} }, changed: false });
  });

  it("sends the target alone when only the target changed, and null when it is cleared", () => {
    const form = moneySettingsForm(money, "tr");
    expect(moneySettingsBody({ ...form, target: "2,5" }, money).body).toEqual({ targetRatio: "2.5" });
    expect(moneySettingsBody({ ...form, target: "" }, money).body).toEqual({ targetRatio: null });
    expect(moneySettingsBody({ ...form, target: "abc" }, money)).toMatchObject({ body: null, problems: { target: "invalid" } });
    expect(moneySettingsBody({ ...form, target: "0" }, money).problems.target).toBe("invalid");
  });

  it("checks each screen and sends the whole set when it changed", () => {
    const form = moneySettingsForm(money, "en");
    const added = { ...form, screens: [...form.screens, emptyScreenDraft("new-1")] };
    expect(moneySettingsBody(added, money).problems.screens["new-1"]).toEqual({ sourceId: "required", externalId: "required", label: "required" });
    const invalid = {
      ...form,
      screens: [...form.screens, { key: "new-1", sourceId: ADAPTY_SOURCE_A, filter: "placement_id" as const, externalId: "bf 2026", label: "x".repeat(81) }],
    };
    expect(moneySettingsBody(invalid, money).problems.screens["new-1"]).toEqual({ externalId: "invalid", label: "tooLong" });
    const duplicate = {
      ...form,
      screens: [...form.screens, { key: "new-1", sourceId: ADAPTY_SOURCE_A, filter: "placement_id" as const, externalId: "bf_2026", label: "Copy" }],
    };
    expect(moneySettingsBody(duplicate, money).problems.screens["new-1"]).toEqual({ externalId: "duplicate" });
    const valid = {
      ...form,
      screens: [...form.screens, { key: "new-1", sourceId: ADAPTY_SOURCE_B, filter: "flow_id" as const, externalId: " flow.7 ", label: " Kampanya akışı " }],
    };
    expect(moneySettingsBody(valid, money).body).toEqual({
      screens: [
        { sourceId: ADAPTY_SOURCE_A, filter: "placement_id", externalId: "bf_2026", label: "Kampanya ekranı" },
        { sourceId: ADAPTY_SOURCE_B, filter: "flow_id", externalId: "flow.7", label: "Kampanya akışı" },
      ],
    });
    expect(moneySettingsBody({ ...form, screens: [] }, money).body).toEqual({ screens: [] });
  });

  it("refuses more screens than the schema allows", () => {
    const form = moneySettingsForm(money, "en");
    const screens = Array.from({ length: CAMPAIGN_SCREENS_MAX + 1 }, (_, index) => ({
      key: `s-${index}`,
      sourceId: ADAPTY_SOURCE_A,
      filter: "paywall_id" as const,
      externalId: `pw_${index}`,
      label: `Ekran ${index}`,
    }));
    expect(moneySettingsBody({ ...form, screens }, money)).toMatchObject({ body: null, problems: { tooMany: true } });
  });

  it("offers the server's Adapty sources, else the owner's own, and keeps a saved screen's source", () => {
    expect(screenSourceChoices({ money })).toEqual([
      { sourceId: ADAPTY_SOURCE_A, name: "Adapty · Örnek uygulama A" },
      { sourceId: ADAPTY_SOURCE_B, name: "Adapty · Örnek uygulama B" },
    ]);
    const ownerSources = [
      sourceView({ id: ADAPTY_SOURCE_B, name: "Adapty · Örnek uygulama B", service: "adapty", mode: "server_pull" }),
      sourceView({ id: "apple-source", name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" }),
    ];
    expect(screenSourceChoices({ money: { ...money, screenSources: undefined }, ownerSources })).toEqual([
      { sourceId: ADAPTY_SOURCE_B, name: "Adapty · Örnek uygulama B" },
      { sourceId: ADAPTY_SOURCE_A, name: null },
    ]);
    expect(screenSourceChoices({ money: { ...money, screenSources: undefined } })).toEqual([{ sourceId: ADAPTY_SOURCE_A, name: null }]);
  });
});

describe("the room returns rows", () => {
  it("reads a row's stop card as waiting, stopped or kept", () => {
    expect(returnRowDecision(returnRow({ id: "a", name: "A", decision: { linkId: "l", interactionId: "i", state: "open" } }))).toBe("open");
    expect(returnRowDecision(returnRow({ id: "a", name: "A", decision: { linkId: "l", interactionId: "i", state: "approved" } }))).toBe("stopped");
    expect(returnRowDecision(returnRow({ id: "a", name: "A", decision: { linkId: "l", interactionId: "i", state: "rejected", answer: "keep" } }))).toBe("kept");
    expect(returnRowDecision(returnRow({ id: "a", name: "A", decision: { linkId: "l", interactionId: "i", state: "expired" } }))).toBeNull();
    expect(returnRowDecision(returnRow({ id: "a", name: "A" }))).toBeNull();
  });

  it("words the suggestion from the stop card first and then the verdict", () => {
    const view = sampleReturnsView();
    const advice = (id: string) => returnRowAdvice(view.rows.find((row) => row.id === id)!);
    expect(advice("camp-abd")).toMatchObject({ key: "decisionOpen", tone: "warn", note: "openCard", interactionId: "int-stop" });
    expect(advice("camp-korfez")).toMatchObject({ key: "continue", tone: "ok", note: null });
    expect(advice("camp-marka")).toMatchObject({ key: "continue", note: "brandSearch" });
    expect(advice("camp-tr")).toMatchObject({ key: "watch", tone: "neutral" });
    expect(advice("camp-korfez-b")).toMatchObject({ key: "wait", note: "verdictOn", verdictFrom: "2027-01-18" });
    expect(returnRowAdvice(returnRow({ id: "x", name: "X", verdict: "losing" }))).toMatchObject({ key: "stop", tone: "danger", note: "noCard" });
    expect(
      returnRowAdvice(returnRow({ id: "x", name: "X", verdict: "losing", decision: { linkId: "l", interactionId: "i", state: "approved", answer: "stop" } })),
    ).toMatchObject({ key: "stopped", note: "stopDecided" });
    expect(
      returnRowAdvice(returnRow({ id: "x", name: "X", verdict: "losing", decision: { linkId: "l", interactionId: "i", state: "rejected" } })),
    ).toMatchObject({ key: "kept", note: "cooldown" });
  });

  // Review 2 decision C: after "Devam et" the room says until when, and the advice clears once the wait ended.
  it("names the day a Devam et wait ends, and reads an ended wait as no decision", () => {
    const now = new Date("2026-11-27T12:00:00.000Z");
    const kept = (reopenAfter: string) =>
      returnRow({ id: "x", name: "X", verdict: "losing", decision: { linkId: "l", interactionId: "i", state: "rejected", answer: "keep", reopenAfter } });
    const running = returnRowAdvice(kept("2026-12-12T12:00:00.000Z"), { now });
    expect(running).toMatchObject({ key: "kept", note: "keptUntil" });
    expect(running.keptUntil).toMatch(/^2026-12-1[123]$/);
    expect(returnRowDecision(kept("2026-11-20T12:00:00.000Z"), now)).toBeNull();
    expect(returnRowAdvice(kept("2026-11-20T12:00:00.000Z"), { now })).toMatchObject({ key: "stop", note: "noCard", keptUntil: null });
    const tile = roomLossNote(sampleReturnsView({ rows: [kept("2026-12-12T12:00:00.000Z")] }), now);
    expect(tile).toMatchObject({ kind: "one", name: "X", decision: "kept" });
    expect(tile.kind === "one" ? tile.keptUntil : null).toMatch(/^2026-12-1[123]$/);
    expect(roomLossNote(sampleReturnsView({ rows: [kept("2026-11-20T12:00:00.000Z")] }), now)).toEqual({
      kind: "one",
      name: "X",
      decision: null,
      keptUntil: null,
    });
  });

  // Review 2 #18: work without a stop card is reviewed, never "Durdur"; a losing ad campaign says when cards are off.
  it("words a losing row by its kind and the stop-card switch", () => {
    expect(returnRowAdvice(returnRow({ id: "s", name: "S", kind: "non_ad", verdict: "losing" }))).toMatchObject({ key: "review", tone: "danger", note: null });
    expect(returnRowAdvice(returnRow({ id: "p", name: "P", kind: "paperclip_campaign", verdict: "losing" }))).toMatchObject({ key: "review" });
    expect(returnRowAdvice(returnRow({ id: "a", name: "A", verdict: "losing" }), { stopCards: false })).toMatchObject({ key: "stop", note: "cardsOff" });
    expect(returnRowAdvice(returnRow({ id: "a", name: "A", verdict: "losing" }), { stopCards: true })).toMatchObject({ key: "stop", note: "noCard" });
  });

  it("shows the 60-day value of ads and the flat or total-method ratio of the other rows", () => {
    const view = sampleReturnsView();
    const row = (id: string) => view.rows.find((entry) => entry.id === id)!;
    expect(returnRowRatio(row("camp-korfez"))).toEqual({ value: "1.7100", estimated: false });
    expect(returnRowRatio(row("area-mg"))).toEqual({ value: "1.3800", estimated: true });
    expect(returnRowRatio(row(view.rows[5].id))).toEqual({ value: "7.9512", estimated: false });
  });

  it("notes how a row is measured, how old it is or when it paid back", () => {
    const view = sampleReturnsView();
    const note = (id: string) => returnRowNote(view.rows.find((row) => row.id === id)!, 60);
    expect(note("area-mg")).toEqual({ key: "totalMethod" });
    expect(note(view.rows[5].id)).toEqual({ key: "payback", day: 1 });
    expect(note("camp-korfez-b")).toEqual({ key: "age", days: 9, d7: "0.1900" });
    expect(note("camp-korfez")).toEqual({ key: "payback", day: 23 });
    expect(note("camp-abd")).toEqual({ key: "noPayback", days: 60 });
    expect(returnRowNote(returnRow({ id: "p", name: "P", kind: "paperclip_campaign", revenueCents: "1000.0000000" }), 60)).toEqual({
      key: "revenue",
      cents: "1000.0000000",
    });
  });

  it("names the losing campaigns behind the loss tile and their cards", () => {
    expect(roomLossNote(sampleReturnsView())).toEqual({ kind: "one", name: "ABD genel arama", decision: "open", keptUntil: null });
    expect(roomLossNote(sampleReturnsView({ rows: [] }))).toEqual({ kind: "none" });
    const two = sampleReturnsView({
      rows: [...sampleReturnsView().rows, returnRow({ id: "camp-x", name: "X", verdict: "losing" })],
    });
    expect(roomLossNote(two)).toEqual({ kind: "many", count: 2, waiting: 1 });
  });

  it("draws 7, 30 and 60 days against the target, capped at the track", () => {
    expect(ratioBars({ d7: "0.1400", d30: "0.4200", d60: "0.5800" }, "1.0000").map((bar) => bar.width)).toEqual([14, 42, 58]);
    expect(ratioBars({ d7: "2.5000", d30: null, d60: null }, "1.0000").map((bar) => bar.width)).toEqual([100, 0, 0]);
  });

  it("says which sources are late or failing, with their missing days", () => {
    expect(roomLateSources(sampleReturnsView())).toEqual([
      { sourceId: "source-apple-b", name: "Apple Ads · Örnek uygulama B", status: "late", missing: { from: "2026-11-26", to: "2026-11-27" }, noData: false },
    ]);
    const none = roomLateSources(
      sampleReturnsView({ sources: [{ sourceId: "s", name: "S", displayStatus: "error", lastDataDay: null }] }),
    );
    expect(none).toEqual([{ sourceId: "s", name: "S", status: "error", missing: null, noData: true }]);
  });
});

describe("the room's money cards and proposal", () => {
  it("lists the open finance cards the viewer may answer: stop cards first, then budget cards", () => {
    const budgets = sampleBudgetsView();
    const returns = sampleReturnsView();
    expect(openFinanceInteractions({ returns, budgets })).toEqual({
      stop: new Set(["int-stop"]),
      budget: new Set(["int-a-req", "int-b-over"]),
    });
    const cards = roomFinanceCards({ items: moneyDecisionItems(), returns, budgets });
    expect(cards.stop.map((item) => item.subjectId)).toEqual(["int-stop"]);
    expect(cards.budget.map((item) => item.subjectId).sort()).toEqual(["int-a-req", "int-b-over"]);
    // A marketing decider may not answer budget cards: they wait for the owner and stay out.
    const deciderItems = moneyDecisionItems().map((item) => (item.category === "budget" ? { ...item, viewerCanAnswer: false } : item));
    expect(roomFinanceCards({ items: deciderItems, returns, budgets }).budget).toEqual([]);
    // Without `viewerCanAnswer`, `isMine` decides.
    const older = [makeDecision({ subjectId: "int-stop", isMine: false })];
    expect(roomFinanceCards({ items: older, returns, budgets }).stop).toEqual([]);
    expect(stopCardRow(returns, "int-stop")?.name).toBe("ABD genel arama");
  });

  // Phase-2 integration: a stop card the month's returns rows do not name is found through its decision link.
  it("reads the decision links of the unknown marketing cards and lists their open stop cards", () => {
    const returns = sampleReturnsView();
    const budgets = sampleBudgetsView();
    const quiet = makeDecision({ subjectId: "int-stop-quiet", category: "marketing", viewerCanAnswer: true });
    const closed = makeDecision({ subjectId: "int-stop-old", category: "marketing", viewerCanAnswer: true });
    const notMine = makeDecision({ subjectId: "int-stop-other", category: "marketing", viewerCanAnswer: false });
    const question = makeDecision({ subjectId: "int-ask", category: "marketing", kind: "ask_user_questions", viewerCanAnswer: true });
    const items = [...moneyDecisionItems(), quiet, closed, notMine, question];
    // Known stop and budget cards, cards the viewer may not answer and other kinds are never read.
    expect(stopCardCandidates({ items, returns, budgets })).toEqual(["int-other", "int-stop-quiet", "int-stop-old"]);
    const linked = openStopLinks([
      { interactionId: "int-other", block: null },
      { interactionId: "int-stop-quiet", block: stopBlock() },
      { interactionId: "int-stop-old", block: stopBlock({}, "approved") },
      { interactionId: "int-budget-like", block: { ...stopBlock(), kind: "budget_request", stop: undefined } },
    ]);
    expect([...linked.keys()]).toEqual(["int-stop-quiet"]);
    expect(linked.get("int-stop-quiet")?.ratios.d60).toBe("0.5800");
    const cards = roomFinanceCards({ items, returns, budgets, linkedStops: linked });
    expect(cards.stop.map((item) => item.subjectId).sort()).toEqual(["int-stop", "int-stop-quiet"]);
    expect(cards.budget.map((item) => item.subjectId).sort()).toEqual(["int-a-req", "int-b-over"]);
    // Without the links only the returns rows name stop cards.
    expect(roomFinanceCards({ items, returns, budgets }).stop.map((item) => item.subjectId)).toEqual(["int-stop"]);
  });

  // Phase-2 integration: a Paperclip campaign's own budget request is not in `GET /budgets` (the phone's Kararlar).
  it("reads the decision links of unknown budget cards and keeps the open budget requests and overruns", () => {
    const campaignCard = makeDecision({ subjectId: "int-campaign-budget", category: "budget", viewerCanAnswer: true });
    const notMine = makeDecision({ subjectId: "int-budget-other", category: "budget", viewerCanAnswer: false });
    const marketing = makeDecision({ subjectId: "int-marketing", category: "marketing", viewerCanAnswer: true });
    const known = new Set(["int-a-req"]);
    const items = [makeDecision({ subjectId: "int-a-req", category: "budget", viewerCanAnswer: true }), campaignCard, notMine, marketing];
    expect(unknownBudgetCards(items, known)).toEqual(["int-campaign-budget"]);
    const cards = openBudgetCardLinks([
      { interactionId: "int-campaign-budget", block: { ...stopBlock(), kind: "budget_request", stop: undefined } },
      { interactionId: "int-over", block: { ...stopBlock(), kind: "budget_overrun", stop: undefined } },
      { interactionId: "int-done", block: { ...stopBlock({}, "approved"), kind: "budget_request", stop: undefined } },
      { interactionId: "int-stop", block: stopBlock() },
      { interactionId: "int-none", block: null },
    ]);
    expect([...cards]).toEqual(["int-campaign-budget", "int-over"]);
  });

  it("states next month's proposed total and the requests that wait for the owner", () => {
    expect(roomProposalNote(sampleBudgetsView())).toEqual({
      month: "2026-12",
      totalCents: "1080000.0000000",
      waiting: [{ areaId: "area-a", name: "Apple Ads · Örnek uygulama A", cents: "600000.0000000" }],
    });
    const quiet = sampleBudgetsView({
      areas: sampleBudgetsView().areas.map((area) => ({ ...area, next: { ...area.next, draft: null, requested: null, approved: null } })),
    });
    expect(roomProposalNote(quiet)).toBeNull();
  });

  it("spells the verdict rule with the company's thresholds", () => {
    expect(verdictRuleLines(sampleReturnsView().rule)).toEqual([
      { verdict: "profitable", params: { days: 60, min: "1.0000" } },
      { verdict: "borderline", params: { low: "0.8000", high: "1.0000" } },
      { verdict: "losing", params: { low: "0.8000" } },
      { verdict: "early", params: { early: 30, spend: "20000.0000000", days: 60 } },
    ]);
  });
});
