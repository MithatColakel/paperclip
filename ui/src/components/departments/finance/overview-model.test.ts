import { describe, expect, it } from "vitest";
import { addCents, type BusinessAttentionItem, type BusinessBudgetsView } from "@paperclipai/shared";
import { financeAccess, SAMPLE_AS_OF, SAMPLE_MONTH } from "./finance-test-fixtures";
import {
  attentionAction,
  attentionHref,
  attentionLinkMonth,
  browserAsOfDay,
  budgetSpentShare,
  companiesMonthRange,
  companiesShowAdReturn,
  companiesThroughDay,
  companyAdReturnLine,
  companyDataHealth,
  companyDecisionsPath,
  companyOverviewPath,
  companySetupPath,
  companySourcesPath,
  emptyMonthReason,
  expenseLineTextKey,
  moneyCardInteractionIds,
  orderCompanies,
  overviewTileComparison,
  ownedLiveCompanyIds,
  percentWidth,
  phoneBudgetAlert,
  phoneBudgetHref,
  phoneBudgetWording,
  phoneMoneyCards,
  pnlExpenseRows,
  pnlIncomeLines,
  pnlSwitches,
  productContributionRows,
  profitBars,
  profitChartMode,
  profitScale,
  profitTrend,
  safeFinanceLink,
  showsAllCompaniesLink,
  sixMonthsBars,
  summaryDayCount,
  summaryDays,
  summaryHasRevenueData,
  summaryIsEmpty,
  visibleAttention,
} from "./overview-model";
import {
  OTHER_CARD,
  OVERRUN_CARD,
  REQUEST_CARD,
  attentionItems,
  decisionItem,
  emptySummary,
  sampleBudgets,
  sampleCompanies,
  sampleSummary,
  usd,
} from "./overview-test-fixtures";

describe("the breakdown's lines (doc §4.1)", () => {
  it("lists customers paid, the three deductions, what is kept, the split and in-app ads with its certainty", () => {
    const lines = pnlIncomeLines(sampleSummary().pnl);
    expect(lines.map((line) => line.key)).toEqual([
      "customersPaid",
      "storeTax",
      "refunds",
      "storeCommission",
      "subscriptionNet",
      "newSubscriptions",
      "renewals",
      "inAppAds",
    ]);
    const byKey = Object.fromEntries(lines.map((line) => [line.key, line]));
    expect(byKey.customersPaid?.cents).toBe(usd(33600));
    expect(byKey.storeTax?.cents).toBe(usd(-2400));
    expect(byKey.subscriptionNet).toMatchObject({ cents: usd(24980), level: "subtotal" });
    expect(byKey.newSubscriptions).toMatchObject({ cents: usd(9240), sharePercent: "37" });
    expect(byKey.renewals).toMatchObject({ cents: usd(15740), sharePercent: "63" });
    expect(byKey.inAppAds).toMatchObject({ cents: usd(1130), certainty: "estimated" });
    expect(lines.some((line) => line.outsideTotal)).toBe(false);
  });

  it("marks in-app ad income final when every row is final, and nothing when none was entered", () => {
    expect(pnlIncomeLines(sampleSummary({ inAppAdsEstimated: false }).pnl).find((line) => line.key === "inAppAds")?.certainty).toBe("final");
    expect(pnlIncomeLines(emptySummary().pnl).find((line) => line.key === "inAppAds")?.certainty).toBeNull();
  });

  it("on the gross basis lists the deductions outside the total and the net figure for reference", () => {
    const lines = pnlIncomeLines(sampleSummary({ basis: "gross" }).pnl);
    const byKey = Object.fromEntries(lines.map((line) => [line.key, line]));
    expect(byKey.subscriptionGross).toMatchObject({ cents: usd(33600), level: "subtotal" });
    expect(byKey.subscriptionNet).toBeUndefined();
    expect(byKey.subscriptionNetInfo).toMatchObject({ cents: usd(24980), outsideTotal: true });
    expect(byKey.storeTax?.outsideTotal).toBe(true);
    expect(byKey.storeCommission?.outsideTotal).toBe(true);
  });

  it("adds the unknown kind and other income only when they carry money", () => {
    const pnl = sampleSummary().pnl;
    const withExtra = {
      ...pnl,
      income: { ...pnl.income, split: { ...pnl.income.split, unknownCents: usd(50) }, otherIncomeCents: usd(70) },
    };
    const keys = pnlIncomeLines(withExtra).map((line) => line.key);
    expect(keys).toContain("unknownKind");
    expect(keys[keys.length - 1]).toBe("otherIncome");
  });

  it("lists each expense group with its share, marketing's lines per area, and a group's lines only when it has two", () => {
    const rows = pnlExpenseRows(sampleSummary().pnl.expense);
    expect(rows.map((row) => row.id)).toEqual([
      "group:marketing",
      "ad_spend:area-apple-a",
      "ad_spend:area-apple-b",
      "creative",
      "store_page",
      "group:servers",
      "group:ai_agents",
      "group:tools",
    ]);
    expect(rows[0]).toMatchObject({ kind: "group", cents: usd(7150), sharePercent: "48" });
    expect(rows[1]).toMatchObject({ kind: "line", label: "Apple Ads · Örnek uygulama A", cents: usd(4180) });
    expect(rows.find((row) => row.id === "group:servers")?.sharePercent).toBe("33");
    // "Diğer giderler" at zero and salaries switched off are not drawn.
    expect(rows.some((row) => row.group === "other_expense" || row.group === "salaries")).toBe(false);
  });

  it("draws salaries once they are switched on, and a tools group's two lines", () => {
    const pnl = sampleSummary({ includeSalaries: true }).pnl;
    expect(pnlExpenseRows(pnl.expense).some((row) => row.id === "group:salaries")).toBe(true);
    expect(pnlSwitches(pnl.expense)).toEqual({ salaries: true, fixedCosts: false });
    expect(pnlSwitches(sampleSummary().pnl.expense)).toEqual({ salaries: false, fixedCosts: false });
    const tools = { ...pnl.expense, groups: pnl.expense.groups.map((group) => (group.group === "tools" ? { ...group, lines: [
      { key: "tools", label: "Araçlar", cents: usd(1000) },
      { key: "subscriptions", label: "Abonelikler", cents: usd(160) },
    ] } : group)) };
    expect(pnlExpenseRows(tools).filter((row) => row.group === "tools").map((row) => row.id)).toEqual(["group:tools", "tools", "subscriptions"]);
  });

  it("names a line by its key, except an area's ad spend, which carries its own name", () => {
    expect(expenseLineTextKey("creative")).toBe("creative");
    expect(expenseLineTextKey("ai_agents")).toBe("ai_agents");
    expect(expenseLineTextKey("ad_spend:area-1")).toBeNull();
  });
});

describe("products (doc §4.1.1)", () => {
  it("lists each product, then the shared costs, and the contributions add up to the profit", () => {
    const summary = sampleSummary();
    const rows = productContributionRows(summary);
    expect(rows.map((row) => row.name)).toEqual(["Örnek uygulama A", "Örnek uygulama B", null]);
    expect(rows[0]).toMatchObject({ incomeCents: usd(17900), directCents: usd(4680), contributionCents: usd(13220), sharePercent: "69" });
    expect(rows[2]).toMatchObject({ shared: true, incomeCents: null, directCents: usd(7760), contributionCents: usd(-7760), sharePercent: null });
    expect(addCents(...rows.map((row) => row.contributionCents))).toBe(summary.pnl.profitCents);
  });

  it("has no shared row when nothing is shared", () => {
    expect(productContributionRows(emptySummary())).toEqual([]);
  });
});

describe("charts", () => {
  it("scales six months by their largest bar", () => {
    const bars = sixMonthsBars(sampleSummary().sixMonths);
    expect(bars).toHaveLength(6);
    expect(bars[5]).toMatchObject({ month: SAMPLE_MONTH, incomeHeight: 100, partial: true });
    expect(bars[0]?.incomeHeight).toBeCloseTo(65.9, 1);
    expect(bars[0]?.expenseHeight).toBeCloseTo(46.3, 1);
    expect(sixMonthsBars([])).toEqual([]);
  });

  it("puts every company's chart on one scale, up for profit and down for loss", () => {
    const companies = sampleCompanies().companies;
    expect(profitScale(companies)).toBe(usd(11200));
    const loss = profitBars(companies[0]!.sixMonths!, profitScale(companies));
    expect(loss[0]).toMatchObject({ negative: true });
    expect(loss[0]?.height).toBeCloseTo(34.8, 1);
    expect(profitChartMode(companies[0]!.sixMonths!)).toBe("down");
    expect(profitChartMode(companies[1]!.sixMonths!)).toBe("up");
    expect(profitChartMode([{ profitCents: usd(10) }, { profitCents: usd(-10) }])).toBe("mixed");
  });

  it("reads the trend from the first month to the last whole one", () => {
    const companies = sampleCompanies().companies;
    expect(profitTrend(companies[1]!.sixMonths!, true)).toBe("profitUp");
    expect(profitTrend(companies[0]!.sixMonths!, true)).toBe("lossShrinking");
    // The month still running is left out: a weak first week never reads as a fall.
    expect(profitTrend([{ profitCents: usd(100) }, { profitCents: usd(200) }, { profitCents: usd(10) }], true)).toBe("profitUp");
    expect(profitTrend([{ profitCents: usd(100) }, { profitCents: usd(200) }, { profitCents: usd(10) }], false)).toBe("profitDown");
    expect(profitTrend([{ profitCents: usd(-100) }, { profitCents: usd(-300) }], false)).toBe("lossGrowing");
    expect(profitTrend([{ profitCents: usd(5) }, { profitCents: usd(5) }], false)).toBe("flat");
    expect(profitTrend([{ profitCents: usd(5) }], false)).toBeNull();
  });

  it("turns a server percent into a bar width between 0 and 100", () => {
    expect(percentWidth("48")).toBe(48);
    expect(percentWidth("140")).toBe(100);
    expect(percentWidth("-3")).toBe(0);
    expect(percentWidth(null)).toBe(0);
  });
});

describe("attention items (doc §4.1.4)", () => {
  it("leaves out kinds of a later phase and orders the rest by severity, then by kind", () => {
    // Phase 1's list, whatever the build's flag.
    const visible = visibleAttention(attentionItems(), { ...financeAccess().features, returns: false });
    expect(visible.map((item) => item.kind)).toEqual(["budget_overrun", "source_late", "missing_invoice", "fx_estimated"]);
    const shipped = visibleAttention(attentionItems(), { ...financeAccess().features, returns: true });
    expect(shipped.map((item) => item.kind)).toEqual(["budget_overrun", "stop_card", "source_late", "missing_invoice", "fx_estimated"]);
    expect(visibleAttention([{ ...attentionItems()[0]!, kind: "made_up" as never }], null)).toEqual([]);
  });

  it("opens an item's card in the Decision Center, else the page the server named", () => {
    const [late, overrun, , invoice, outside] = attentionItems() as [BusinessAttentionItem, BusinessAttentionItem, BusinessAttentionItem, BusinessAttentionItem, BusinessAttentionItem];
    expect(attentionAction(overrun)).toBe("openCard");
    expect(attentionHref(overrun)).toBe(`/decision-center/interaction/${OVERRUN_CARD}`);
    expect(attentionAction(late)).toBe("openSources");
    expect(attentionHref(late)).toBe("/finance/sources");
    expect(attentionAction(invoice)).toBe("enterExpense");
    expect(attentionHref(invoice)).toBe("/finance/entries?new=expense&recurringKey=servers%3Aornek-sunucu");
    expect(attentionAction({ kind: "budget_overrun", link: { path: "/finance/budget" } })).toBe("openBudget");
    expect(attentionAction(outside)).toBe("openRates");
    // Never an outside address.
    expect(attentionHref(outside)).toBeNull();
  });

  it("sends estimated rates to Kayıtlar's estimated rows and carries a past month on ledger links (decision 7)", () => {
    const rates = { kind: "fx_estimated" as const, link: { path: "/finance/entries?estimated=1" } };
    expect(attentionAction(rates)).toBe("openEstimated");
    // An older server's link to Ayarlar › Kurlar keeps its own words.
    expect(attentionAction({ kind: "fx_estimated", link: { path: "/finance/settings" } })).toBe("openRates");
    expect(attentionHref(rates)).toBe("/finance/entries?estimated=1");
    expect(attentionHref(rates, { month: "2026-10" })).toBe("/finance/entries?estimated=1&month=2026-10");
    const invoice = { link: { path: "/finance/entries?new=expense&recurringKey=servers%3Aornek-sunucu" } };
    expect(attentionHref(invoice, { month: "2026-10" })).toBe("/finance/entries?new=expense&recurringKey=servers%3Aornek-sunucu&month=2026-10");
    expect(attentionHref({ link: { path: "/finance/entries" } }, { month: "2026-10" })).toBe("/finance/entries?month=2026-10");
    // A month the server named stays; other pages, cards and a malformed month are left as they are.
    expect(attentionHref({ link: { path: "/finance/entries?month=2026-09&estimated=1" } }, { month: "2026-10" })).toBe(
      "/finance/entries?month=2026-09&estimated=1",
    );
    expect(attentionHref({ link: { path: "/finance/sources" } }, { month: "2026-10" })).toBe("/finance/sources");
    expect(attentionHref({ link: { path: "/finance/entriesx" } }, { month: "2026-10" })).toBe("/finance/entriesx");
    expect(attentionHref({ link: { path: "/finance/budget", interactionId: OVERRUN_CARD } }, { month: "2026-10" })).toBe(
      `/decision-center/interaction/${OVERRUN_CARD}`,
    );
    expect(attentionHref(rates, { month: "2026-13" as never })).toBe("/finance/entries?estimated=1");
    // The list's month: the summary's own unless it is the current finance month.
    expect(attentionLinkMonth({ month: "2026-11", asOfDay: "2026-11-27" })).toBeNull();
    expect(attentionLinkMonth({ month: "2026-10", asOfDay: "2026-11-27" })).toBe("2026-10");
    expect(attentionLinkMonth({ month: "2026-11", asOfDay: "2026-11-30" })).toBe("2026-11");
  });

  it("follows only company-relative Finans and Decision Center paths", () => {
    expect(safeFinanceLink("/finance")).toBe("/finance");
    expect(safeFinanceLink("/finance/settings#kurlar")).toBe("/finance/settings#kurlar");
    expect(safeFinanceLink("/decision-center/interaction/x")).toBe("/decision-center/interaction/x");
    for (const bad of ["https://x.example", "//x.example/finance", "/finance//x", "/agents", "finance", "/financex", "javascript:alert(1)", "/finance/\\x", null, undefined]) {
      expect(safeFinanceLink(bad as string | null | undefined), String(bad)).toBeNull();
    }
  });
});

describe("the phone summary", () => {
  it("collects the open money cards from the budgets and the attention items, and lists only the viewer's", () => {
    const ids = moneyCardInteractionIds({ budgets: sampleBudgets(), attention: attentionItems() });
    expect([...ids].sort()).toEqual([OVERRUN_CARD, REQUEST_CARD].sort());
    const budgets: BusinessBudgetsView = sampleBudgets();
    budgets.areas[0]!.openLinks.push({ linkId: "closed", kind: "budget_overrun", interactionId: OTHER_CARD, state: "approved" });
    expect(moneyCardInteractionIds({ budgets }).has(OTHER_CARD)).toBe(false);
    const items = [
      decisionItem(REQUEST_CARD),
      decisionItem(OTHER_CARD),
      decisionItem(OVERRUN_CARD, { viewerCanAnswer: false, isMine: false }),
      decisionItem("approval-1", { subjectKind: "approval" }),
    ];
    expect(phoneMoneyCards(items, new Set([REQUEST_CARD, OVERRUN_CARD, "approval-1"])).map((item) => item.subjectId)).toEqual([REQUEST_CARD]);
  });

  it("names the area that fills soonest, its open card and how many more will overrun", () => {
    const alert = phoneBudgetAlert(sampleBudgets());
    expect(alert?.area.areaId).toBe("area-apple-b");
    expect(alert?.interactionId).toBeNull();
    expect(alert?.others).toBe(1);
    const onlyA = { areas: sampleBudgets().areas.slice(0, 1) };
    expect(phoneBudgetAlert(onlyA)).toMatchObject({ interactionId: OVERRUN_CARD, others: 0 });
    expect(phoneBudgetAlert({ areas: [] })).toBeNull();
    expect(phoneBudgetAlert(null)).toBeNull();
  });

  it("never takes an earlier month's open overrun card for the budget month's card (review 1b #8)", () => {
    const december = sampleBudgets();
    december.month = "2026-12";
    december.areas = december.areas.slice(0, 1).map((area) => ({
      ...area,
      cardNeeded: true,
      openLinks: [{ linkId: "link-overrun", kind: "budget_overrun" as const, interactionId: OVERRUN_CARD, state: "open" as const, month: "2026-11" }],
    }));
    // November's card is still open on 2 December: December's line opens Bütçe, not November's card.
    expect(phoneBudgetAlert(december)).toMatchObject({ interactionId: null });
    december.areas[0]!.openLinks.push({ linkId: "link-dec", kind: "budget_overrun", interactionId: OTHER_CARD, state: "open", month: "2026-12" });
    expect(phoneBudgetAlert(december)).toMatchObject({ interactionId: OTHER_CARD });
  });

  it("words a past month's budget as a result and links Bütçe to that month (review 1b #20)", () => {
    const october = { ...sampleBudgets(), month: "2026-10" };
    const filled = { area: { ...sampleBudgets().areas[0]!, filled: true, fillDay: "2026-10-25" } };
    expect(phoneBudgetWording(october, filled)).toEqual({ past: true, alert: "filled" });
    expect(phoneBudgetWording(october, { area: { ...filled.area, filled: false, fillDay: null } })).toEqual({ past: true, alert: "overPast" });
    expect(phoneBudgetWording(october, null)).toEqual({ past: true, alert: null });
    // The current month: a day still to come, a plan already reached ("doldu"), or no day at all.
    const november = sampleBudgets();
    expect(phoneBudgetWording(november, { area: november.areas[0]! })).toEqual({ past: false, alert: "fillsOn" });
    expect(phoneBudgetWording(november, { area: { ...november.areas[0]!, filled: true, fillDay: "2026-11-20" } })).toEqual({ past: false, alert: "filled" });
    expect(phoneBudgetWording(november, { area: { ...november.areas[0]!, fillDay: null } })).toEqual({ past: false, alert: "noDay" });
    expect(phoneBudgetHref("/finance/budget", october)).toBe("/finance/budget?month=2026-10");
    expect(phoneBudgetHref("/finance/budget", november)).toBe("/finance/budget");
    expect(phoneBudgetHref("/finance/budget", null)).toBe("/finance/budget");
  });

  it("draws the budget bar as spent against the plan", () => {
    expect(budgetSpentShare(sampleBudgets().totals)).toBeCloseTo(78.6, 1);
    expect(budgetSpentShare({ planCents: "0", spentCents: usd(10) })).toBe(0);
  });
});

describe("the month", () => {
  it("covers day 1 to the last complete day, and tells an empty month apart", () => {
    expect(summaryDays(SAMPLE_MONTH, SAMPLE_AS_OF)).toEqual({ firstDay: "2026-11-01", throughDay: SAMPLE_AS_OF });
    expect(summaryDayCount(SAMPLE_MONTH, SAMPLE_AS_OF)).toBe(27);
    expect(summaryDays("2026-12", SAMPLE_AS_OF)).toBeNull();
    expect(summaryIsEmpty(emptySummary())).toBe(true);
    expect(summaryIsEmpty(sampleSummary())).toBe(false);
    expect(emptyMonthReason(SAMPLE_MONTH, SAMPLE_AS_OF)).toBe("noData");
    // On the 1st of December the month has no complete day yet.
    expect(emptyMonthReason("2026-12", "2026-11-30")).toBe("notStarted");
    expect(emptyMonthReason("2027-02", SAMPLE_AS_OF)).toBe("future");
  });

  it("reads yesterday in the browser's time zone", () => {
    expect(browserAsOfDay(new Date("2026-11-28T12:00:00.000Z"))).toMatch(/^2026-11-2[78]$/);
  });
});

describe("Tüm şirketler", () => {
  const companies = [
    { id: "company-1", status: "active" as const },
    { id: "company-2", status: "active" as const },
    { id: "company-3", status: "archived" as const },
    { id: "company-4", status: "active" as const },
  ];

  it("counts the live companies the person owns, as the summary does", () => {
    const access = {
      source: "session",
      memberships: [
        { companyId: "company-1", membershipRole: "owner" as const, status: "active" as const },
        { companyId: "company-2", membershipRole: "owner" as const, status: "active" as const },
        { companyId: "company-3", membershipRole: "owner" as const, status: "active" as const },
        { companyId: "company-4", membershipRole: "admin" as const, status: "active" as const },
      ],
    };
    expect(ownedLiveCompanyIds(access, companies)).toEqual(["company-1", "company-2"]);
    const suspended = { ...access, memberships: access.memberships.map((entry) => (entry.companyId === "company-2" ? { ...entry, status: "suspended" as const } : entry)) };
    expect(ownedLiveCompanyIds(suspended, companies)).toEqual(["company-1"]);
    expect(ownedLiveCompanyIds({ source: "local_implicit", memberships: undefined }, companies)).toEqual(["company-1", "company-2", "company-4"]);
    expect(ownedLiveCompanyIds({ source: "session", memberships: undefined }, companies)).toEqual([]);
    expect(ownedLiveCompanyIds(null, companies)).toEqual([]);
    expect(ownedLiveCompanyIds(access, undefined)).toEqual([]);
  });

  it("shows the header link to an owner of this company who owns another", () => {
    expect(showsAllCompaniesLink("owner", ["company-1", "company-2"])).toBe(true);
    expect(showsAllCompaniesLink("owner", ["company-1"])).toBe(false);
    expect(showsAllCompaniesLink("marketing_decider", ["company-1", "company-2"])).toBe(false);
  });

  it("builds each company's own addresses from its prefix", () => {
    expect(companyOverviewPath("iki")).toBe("/IKI/finance/overview");
    expect(companySourcesPath("IKI")).toBe("/IKI/finance/sources");
    expect(companyDecisionsPath("IKI")).toBe("/IKI/decision-center");
    expect(companySetupPath("UCU")).toMatch(/^\/UCU\/finance(\/setup)?$/);
    expect(companyOverviewPath(null)).toBeNull();
    expect(companyOverviewPath(" ")).toBeNull();
  });

  it("reads data health, orders set-up companies first and finds the cards' months", () => {
    expect(companyDataHealth({ lateSources: 1, errorSources: 2 })).toEqual({ kind: "error", count: 2, tone: "danger" });
    expect(companyDataHealth({ lateSources: 1, errorSources: 0 })).toEqual({ kind: "late", count: 1, tone: "warn" });
    expect(companyDataHealth(undefined)).toEqual({ kind: "ok", count: 0, tone: "ok" });
    const summary = sampleCompanies();
    const reordered = [summary.companies[2]!, ...summary.companies.slice(0, 2)];
    expect(orderCompanies(reordered).map((company) => company.companyId)).toEqual(["company-2", "company-1", "company-3"]);
    expect(companiesMonthRange(summary.companies)).toEqual({ from: "2026-06", to: "2026-11" });
    expect(companiesThroughDay(summary.companies)).toBe(SAMPLE_AS_OF);
    expect(companiesMonthRange([])).toBeNull();
  });

  // Phase-2 integration: the ad return column follows what the server sends.
  it("shows the ad return column only once returns ship and the server sends the figure", () => {
    const summary = sampleCompanies();
    const sent = summary.companies.map((company, index) => (index === 0 ? { ...company, adReturn30: null } : company));
    expect(companiesShowAdReturn(summary.companies, { returns: true })).toBe(false);
    // A null value is sent (no 30-day value yet), so the column shows with a dash for that company.
    expect(companiesShowAdReturn(sent, { returns: true })).toBe(true);
    expect(companiesShowAdReturn(sent, { returns: false })).toBe(false);
    expect(companiesShowAdReturn([], { returns: true })).toBe(false);
  });

  it("reads a company card's ad return line with the non-zero verdict counts in the verdict order", () => {
    expect(companyAdReturnLine({})).toBeNull();
    expect(
      companyAdReturnLine({ adReturn30: "1.0500000", verdictCounts: { profitable: 3, borderline: 0, losing: 1, early: 2 } }),
    ).toEqual({
      ratio: "1.0500000",
      verdicts: [
        { verdict: "profitable", count: 3 },
        { verdict: "losing", count: 1 },
        { verdict: "early", count: 2 },
      ],
    });
    // No 30-day value yet, and a row that sends no counts.
    expect(companyAdReturnLine({ adReturn30: null })).toEqual({ ratio: null, verdicts: null });
    expect(companyAdReturnLine({ verdictCounts: { profitable: 0, borderline: 0, losing: 0, early: 0 } })).toEqual({ ratio: null, verdicts: [] });
  });
});

describe("polish after phase 1b: one comparison rule and no judgement without revenue data", () => {
  it("gives every tile the same rule: the change when there is one, else nothing to compare with", () => {
    const comparison = sampleSummary().comparison!;
    expect(overviewTileComparison(null, "income")).toEqual({ kind: "none" });
    expect(overviewTileComparison(comparison, "income")).toEqual({
      kind: "change",
      month: comparison.previousMonth,
      percent: comparison.incomeChangePercent,
      previousProfitCents: null,
    });
    expect(overviewTileComparison(comparison, "profit")).toEqual({
      kind: "change",
      month: comparison.previousMonth,
      percent: comparison.profitChangePercent,
      previousProfitCents: comparison.previousProfitCents,
    });
    // An empty previous month: every tile reads "nothing to compare with", the profit tile too (it once said "0 $ idi").
    const empty = { ...comparison, incomeChangePercent: null, expenseChangePercent: null, profitChangePercent: null, previousProfitCents: "0.0000000" };
    for (const tile of ["income", "expense", "profit"] as const) {
      expect(overviewTileComparison(empty, tile)).toEqual({ kind: "noBase", month: comparison.previousMonth });
    }
    expect(overviewTileComparison({ ...comparison, expenseChangePercent: null }, "expense")).toEqual({ kind: "noBase", month: comparison.previousMonth });
  });

  it("knows whether a revenue source delivered the month's subscription data", () => {
    expect(summaryHasRevenueData(sampleSummary())).toBe(true);
    expect(summaryHasRevenueData({ ...sampleSummary(), subscribers: null })).toBe(true);
    expect(summaryHasRevenueData(emptySummary())).toBe(false);
    const empty = emptySummary();
    expect(summaryHasRevenueData({ ...empty, subscribers: sampleSummary().subscribers })).toBe(true);
    // A refund alone is still revenue data from the source.
    const refunds = { ...empty.pnl, income: { ...empty.pnl.income, refundsCents: usd(-10) } };
    expect(summaryHasRevenueData({ ...empty, pnl: refunds })).toBe(true);
  });
});
