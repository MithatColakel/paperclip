import { describe, expect, it } from "vitest";
import { businessFinanceApi } from "../../../api/business-finance";
import {
  ENTRIES_LINE_GROUPS,
  NO_ENTRIES_FILTERS,
  absCents,
  areasForCategory,
  categoriesOfGroup,
  centsToMajorText,
  emptyEntryForm,
  entriesFilterHref,
  entriesFiltersActive,
  entriesFiltersToParams,
  entriesLineValue,
  entriesQuery,
  entryAmountTone,
  entryBodyFromForm,
  entryCanCorrect,
  entryCategoryOptions,
  entryErrorField,
  entryFormFromEntry,
  entryFormProblems,
  entryHistoryPoints,
  entryNoteKeys,
  entrySignedUsdCents,
  entryTypeKey,
  entryValueChange,
  fxEditRow,
  fxRateTextFor,
  fxRowRate,
  fxRowsBody,
  fxRowsForDirection,
  fxRowsProblems,
  invertRate,
  isVirtualEntryId,
  majorTextForInput,
  parseEntriesFilters,
  parseMajorAmount,
  parseRateText,
  previewUsdCents,
  rateOnOrBefore,
  rateTextForInput,
  usdPerUnitFromInput,
  voidBodyFrom,
  type EntryFormState,
} from "./entries-model";
import {
  IDS,
  adaptyEntry,
  agentCostEntry,
  ledgerDetail,
  ledgerEntry,
  manualServerEntry,
  sampleAreas,
} from "./entries-test-fixtures";
import { FINANCE_ENTRIES_PATH, FINANCE_TAB_PAGES, financeGate, financeVisibleTabs } from "./finance-model";
import { financeAccess } from "./finance-test-fixtures";

/** Fork (finance): the rules of Kayıtlar, the entry dialog and the exchange-rate editor (doc §6.3.2–§6.3.3). */

describe("Kayıtlar in the tab registry (phase 1b)", () => {
  it("registers the page, so the header, the index and Kaynaklar's waiting links find it, for owners only", () => {
    expect(FINANCE_ENTRIES_PATH).toBe("/finance/entries");
    expect(FINANCE_TAB_PAGES.entries).toBe(FINANCE_ENTRIES_PATH);
    expect(financeVisibleTabs(financeAccess())).toContain("entries");
    expect(financeGate(financeAccess(), "entries")).toEqual({ kind: "open" });
    expect(financeVisibleTabs(financeAccess({ role: "marketing_decider", tabs: ["budget"] }))).not.toContain("entries");
  });
});

const sources = [
  { id: IDS.sourceApple, mode: "device_push" as const },
  { id: IDS.sourceInternal, mode: "internal" as const },
];

describe("Kayıtlar filters and the GET /entries query", () => {
  it("reads the filters from the address and ignores values that are not valid", () => {
    const params = new URLSearchParams(
      `month=2026-10&kind=expense&line=area:${IDS.areaAppleA}&product=shared&source=${IDS.sourceApple}&estimated=1&voided=1&entry=x`,
    );
    expect(parseEntriesFilters(params)).toEqual({
      month: "2026-10",
      kind: "expense",
      line: `area:${IDS.areaAppleA}`,
      product: "shared",
      source: IDS.sourceApple,
      estimatedOnly: true,
      fxEstimatedOnly: false,
      includeVoided: true,
    });
    const junk = new URLSearchParams("month=2026-13&kind=refunds&line=line:ai_agents&product=project-a&source=adapty&estimated=yes");
    expect(parseEntriesFilters(junk)).toEqual(NO_ENTRIES_FILTERS);
    expect(parseEntriesFilters(new URLSearchParams("line=line:marketing")).line).toBe("line:marketing");
    expect(parseEntriesFilters(new URLSearchParams("line=area:not-a-uuid")).line).toBeNull();
  });

  it("writes the filters back, leaving the defaults out and keeping the panel and dialog parameters", () => {
    const start = new URLSearchParams("entry=abc&new=expense&kind=income");
    const next = entriesFiltersToParams(start, { ...NO_ENTRIES_FILTERS, month: "2026-11", source: IDS.sourceApple, estimatedOnly: true });
    expect(next.get("entry")).toBe("abc");
    expect(next.get("new")).toBe("expense");
    expect(next.get("kind")).toBeNull();
    expect(next.get("month")).toBe("2026-11");
    expect(next.get("source")).toBe(IDS.sourceApple);
    expect(next.get("estimated")).toBe("1");
    expect(next.get("voided")).toBeNull();
    expect(parseEntriesFilters(next)).toEqual({ ...NO_ENTRIES_FILTERS, month: "2026-11", source: IDS.sourceApple, estimatedOnly: true });
    expect(entriesFiltersActive({ ...NO_ENTRIES_FILTERS, month: "2026-10" })).toBe(false);
    expect(entriesFiltersActive({ ...NO_ENTRIES_FILTERS, includeVoided: true })).toBe(true);
  });

  it("writes another screen's link into Kayıtlar the way the page reads it", () => {
    const href = entriesFilterHref("/finance/entries", { month: "2026-11", line: entriesLineValue({ kind: "area", id: IDS.areaAppleA }) });
    expect(href).toBe(`/finance/entries?month=2026-11&line=area%3A${IDS.areaAppleA}`);
    const query = new URLSearchParams(href.slice(href.indexOf("?") + 1));
    expect(parseEntriesFilters(query)).toEqual({ ...NO_ENTRIES_FILTERS, month: "2026-11", line: `area:${IDS.areaAppleA}` });
    expect(entriesQuery(parseEntriesFilters(query))).toMatchObject({ month: "2026-11", areaId: IDS.areaAppleA });
    expect(entriesFilterHref("/finance/entries", { estimatedOnly: true })).toBe("/finance/entries?estimated=1");
    expect(entriesFilterHref("/finance/entries", {})).toBe("/finance/entries");
  });

  it("reads the last-known-rate filter of the attention item's link and sends it as fxEstimatedOnly (review 1b #16)", () => {
    const filters = parseEntriesFilters(new URLSearchParams("fxEstimated=1&month=2026-10"));
    expect(filters).toEqual({ ...NO_ENTRIES_FILTERS, month: "2026-10", fxEstimatedOnly: true });
    expect(entriesQuery(filters)).toEqual({ month: "2026-10", fxEstimatedOnly: "true", includeAgentCost: "false" });
    expect(entriesFiltersActive(filters)).toBe(true);
    expect(entriesFilterHref("/finance/entries", { fxEstimatedOnly: true })).toBe("/finance/entries?fxEstimated=1");
    expect(parseEntriesFilters(new URLSearchParams("fxEstimated=yes")).fxEstimatedOnly).toBe(false);
  });

  it("offers every P&L line with categories and reaches AI cost through the source filter", () => {
    expect(ENTRIES_LINE_GROUPS).not.toContain("ai_agents");
    expect(ENTRIES_LINE_GROUPS).toEqual([
      "subscription", "in_app_ads", "other_income", "marketing", "servers", "tools", "salaries", "fixed_other", "other_expense",
    ]);
    expect(categoriesOfGroup("marketing")).toEqual(["ad_spend", "creative", "store_page", "content"]);
    expect(categoriesOfGroup("tools")).toEqual(["tools", "subscriptions"]);
    expect(categoriesOfGroup("subscription")).toEqual(["customers_paid", "store_tax", "refunds", "store_commission"]);
  });

  it("builds the query of each filter and says when the virtual AI-cost rows are left out", () => {
    expect(entriesQuery(NO_ENTRIES_FILTERS)).toEqual({});
    expect(entriesQuery({ ...NO_ENTRIES_FILTERS, month: "2026-11", kind: "expense" })).toEqual({ month: "2026-11", direction: "expense" });
    expect(entriesQuery({ ...NO_ENTRIES_FILTERS, kind: "income" })).toEqual({ direction: "income", includeAgentCost: "false" });
    expect(entriesQuery({ ...NO_ENTRIES_FILTERS, kind: "corrections" })).toEqual({ corrections: "true", includeAgentCost: "false" });
    expect(entriesQuery({ ...NO_ENTRIES_FILTERS, line: `area:${IDS.areaAppleA}` })).toEqual({ areaId: IDS.areaAppleA, includeAgentCost: "false" });
    expect(entriesQuery({ ...NO_ENTRIES_FILTERS, line: "line:tools" })).toEqual({ category: "tools,subscriptions", includeAgentCost: "false" });
    // Shared rows include the AI line; a product's rows do not.
    expect(entriesQuery({ ...NO_ENTRIES_FILTERS, product: "shared" })).toEqual({ projectId: "shared" });
    expect(entriesQuery({ ...NO_ENTRIES_FILTERS, product: IDS.projectA })).toEqual({ projectId: IDS.projectA, includeAgentCost: "false" });
    expect(entriesQuery({ ...NO_ENTRIES_FILTERS, source: IDS.sourceApple }, { sources })).toEqual({
      sourceId: IDS.sourceApple,
      includeAgentCost: "false",
    });
    expect(entriesQuery({ ...NO_ENTRIES_FILTERS, source: IDS.sourceInternal }, { sources })).toEqual({ sourceId: IDS.sourceInternal });
    expect(entriesQuery({ ...NO_ENTRIES_FILTERS, estimatedOnly: true, includeVoided: true }, { cursor: "c-2" })).toEqual({
      estimatedOnly: "true",
      includeVoided: "true",
      includeAgentCost: "false",
      cursor: "c-2",
    });
  });

  it("exports the whole filter as CSV: the same query without the page", () => {
    const query = entriesQuery({ ...NO_ENTRIES_FILTERS, month: "2026-11", kind: "expense", line: "line:servers" }, { cursor: "c-3" });
    expect(businessFinanceApi.entriesCsvUrl("company-1", { ...query, limit: 50 })).toBe(
      "/api/companies/company-1/business-finance/entries?month=2026-11&direction=expense&category=servers&includeAgentCost=false&format=csv",
    );
    expect(businessFinanceApi.entriesCsvUrl("company 1")).toBe("/api/companies/company%201/business-finance/entries?format=csv");
  });
});

describe("how a ledger row reads", () => {
  it("tells income, expense and corrections apart and signs the amount as it moves the books", () => {
    expect(entryTypeKey(adaptyEntry())).toBe("income");
    expect(entryTypeKey(ledgerEntry())).toBe("expense");
    expect(entryTypeKey(ledgerEntry({ entryKind: "replacement" }))).toBe("correction");
    expect(entryTypeKey(ledgerEntry({ entryKind: "prior_period_adjustment" }))).toBe("correction");
    expect(entrySignedUsdCents(ledgerEntry())).toBe("-3820.0000000");
    expect(entrySignedUsdCents(adaptyEntry())).toBe("21270.0000000");
    const refund = adaptyEntry({ category: "refunds", usdCents: "-2999.0000000", amountCents: "-2999.0000000" });
    expect(entrySignedUsdCents(refund)).toBe("-2999.0000000");
    expect(entryAmountTone(adaptyEntry())).toBe("in");
    expect(entryAmountTone(refund)).toBe("deduction");
    expect(entryAmountTone(ledgerEntry())).toBe("out");
    // A close adjustment that lowers an expense brings money back.
    expect(entryAmountTone(ledgerEntry({ entryKind: "close_adjustment", usdCents: "-500.0000000" }))).toBe("in");
  });

  it("notes a correction, a later value, a last-known rate and what a typed row waits for", () => {
    expect(entryNoteKeys(manualServerEntry())).toEqual(["awaitingInvoice"]);
    expect(entryNoteKeys(manualServerEntry({ direction: "income", category: "in_app_ads", pnlGroup: "in_app_ads" }))).toEqual(["monthEnd"]);
    expect(entryNoteKeys(ledgerEntry({ revision: 2 }))).toEqual(["revised"]);
    expect(entryNoteKeys(ledgerEntry({ fxEstimated: true, certainty: "final" }))).toEqual(["fxEstimated"]);
    expect(entryNoteKeys(manualServerEntry({ entryKind: "replacement", certainty: "final" }))).toEqual(["replacement"]);
    expect(entryNoteKeys(manualServerEntry({ voidedAt: "2026-11-27T10:00:00.000Z" }))).toEqual([]);
  });

  it("offers a correction only for stored rows that are not voided", () => {
    expect(entryCanCorrect(ledgerEntry())).toBe(true);
    expect(entryCanCorrect(agentCostEntry())).toBe(false);
    expect(entryCanCorrect(ledgerEntry({ voidedAt: "2026-11-27T10:00:00.000Z" }))).toBe(false);
    expect(isVirtualEntryId("agent-cost:2026-11-26")).toBe(true);
    expect(isVirtualEntryId(IDS.entryApple)).toBe(false);
  });

  it("rebuilds the values a source sent, oldest first, from the replaced-value history", () => {
    const detail = ledgerDetail(ledgerEntry({ revision: 3, usdCents: "3820.0000000", amountCents: "3820.0000000" }), {
      history: [
        { at: "2026-11-27T02:10:00.000Z", amountCents: "3690.0000000", usdCents: "3690.0000000", batchKey: "b1" },
        { at: "2026-11-28T02:10:00.000Z", amountCents: "3700.0000000", usdCents: "3700.0000000", batchKey: "b2" },
      ],
    });
    expect(entryHistoryPoints(detail)).toEqual({
      olderLost: 0,
      points: [
        { at: "2026-11-26T02:10:00.000Z", usdCents: "3690.0000000", amountCents: "3690.0000000", first: true },
        { at: "2026-11-27T02:10:00.000Z", usdCents: "3700.0000000", amountCents: "3700.0000000", first: false },
        { at: "2026-11-28T02:10:00.000Z", usdCents: "3820.0000000", amountCents: "3820.0000000", first: false },
      ],
    });
    expect(entryValueChange(detail)).toEqual({ firstUsdCents: "3690.0000000", currentUsdCents: "3820.0000000", diffUsdCents: "130.0000000" });
    expect(entryValueChange(ledgerDetail(ledgerEntry()))).toBeNull();
    expect(absCents("-130.0000000")).toBe("130.0000000");
    expect(absCents("130")).toBe("130.0000000");
    // At most 20 values are kept: when older ones were dropped, the oldest kept value has no arrival time.
    const trimmed = entryHistoryPoints({ ...detail, revision: 5 });
    expect(trimmed.olderLost).toBe(2);
    expect(trimmed.points[0]?.at).toBeNull();
  });
});

describe("amounts and rates typed in the UI language", () => {
  it("reads Turkish and English amounts as the API's major-unit text", () => {
    expect(parseMajorAmount("412,00", "tr")).toEqual({ value: "412.00" });
    expect(parseMajorAmount("1.234,56", "tr")).toEqual({ value: "1234.56" });
    expect(parseMajorAmount("1.234", "tr")).toEqual({ value: "1234" });
    expect(parseMajorAmount("412.5", "tr")).toEqual({ value: "412.5" });
    expect(parseMajorAmount(" 1 234,5 ", "tr")).toEqual({ value: "1234.5" });
    expect(parseMajorAmount("1,234.56", "en")).toEqual({ value: "1234.56" });
    expect(parseMajorAmount("1,234", "en")).toEqual({ value: "1234" });
    expect(parseMajorAmount("412,50", "en")).toEqual({ value: "412.50" });
    expect(parseMajorAmount("007", "en")).toEqual({ value: "7" });
  });

  it("names what is wrong with an amount", () => {
    expect(parseMajorAmount("", "tr")).toEqual({ problem: "empty" });
    expect(parseMajorAmount("12 TL", "tr")).toEqual({ problem: "format" });
    expect(parseMajorAmount("1,2,3", "tr")).toEqual({ problem: "format" });
    expect(parseMajorAmount("1.2.3", "en")).toEqual({ problem: "format" });
    expect(parseMajorAmount("12,345", "tr")).toEqual({ problem: "decimals" });
    expect(parseMajorAmount("0,00", "tr")).toEqual({ problem: "zero" });
    expect(parseMajorAmount("1234567890123", "en")).toEqual({ problem: "tooLarge" });
  });

  it("turns stored cents into the input's text", () => {
    expect(centsToMajorText("41200.0000000")).toBe("412.00");
    expect(centsToMajorText("-2999.0000000")).toBe("29.99");
    expect(centsToMajorText("5.0000000")).toBe("0.05");
    expect(majorTextForInput("412.00", "tr")).toBe("412,00");
    expect(majorTextForInput("412.00", "en")).toBe("412.00");
  });

  it("reads rates in either direction and turns them into USD per unit with the shared ratio", () => {
    expect(parseRateText("0,029")).toEqual({ value: "0.029" });
    expect(parseRateText("34.48")).toEqual({ value: "34.48" });
    expect(parseRateText("")).toEqual({ problem: "empty" });
    expect(parseRateText("1,2.3")).toEqual({ problem: "format" });
    expect(parseRateText("0.1234567890123")).toEqual({ problem: "format" });
    expect(parseRateText("0")).toEqual({ problem: "zero" });
    expect(usdPerUnitFromInput("1,0842", "usd_per_unit")).toEqual({ value: "1.0842" });
    expect(usdPerUnitFromInput("34,4827", "units_per_usd")).toEqual({ value: "0.029000049300" });
    expect(invertRate("0.029", 4)).toBe("34.4828");
    expect(rateTextForInput("1.084200000000", "tr")).toBe("1,0842");
    expect(rateTextForInput("2.000000000000", "en")).toBe("2");
    expect(rateTextForInput("34", "tr")).toBe("34");
  });

  it("finds the rate a day would use: its own, else the latest earlier one (estimated), else none", () => {
    const rates = [
      { day: "2026-11-20", currency: "EUR", usdPerUnit: "1.08", enteredByName: "Sahip", updatedAt: "2026-11-20T09:00:00.000Z" },
      { day: "2026-11-24", currency: "EUR", usdPerUnit: "1.0842", enteredByName: "Sahip", updatedAt: "2026-11-24T09:00:00.000Z" },
      { day: "2026-11-25", currency: "TRY", usdPerUnit: "0.029", enteredByName: null, updatedAt: "2026-11-25T09:00:00.000Z" },
    ];
    expect(rateOnOrBefore(rates, "EUR", "2026-11-24")).toEqual({ usdPerUnit: "1.0842", day: "2026-11-24", estimated: false });
    expect(rateOnOrBefore(rates, "EUR", "2026-11-26")).toEqual({ usdPerUnit: "1.0842", day: "2026-11-24", estimated: true });
    expect(rateOnOrBefore(rates, "EUR", "2026-11-19")).toBeNull();
    expect(rateOnOrBefore(rates, "GBP", "2026-11-26")).toBeNull();
    expect(previewUsdCents("412.00", "1.0842")).toBe("44669.0400000");
  });
});

describe("the entry dialog's form and bodies", () => {
  function filled(overrides: Partial<EntryFormState> = {}): EntryFormState {
    return {
      ...emptyEntryForm("expense", "2026-11-28"),
      amountText: "1.234,50",
      category: "servers",
      vendor: " Örnek sunucu ",
      note: " Kasım ",
      ...overrides,
    };
  }

  it("names every field that keeps the form from being sent", () => {
    expect(entryFormProblems(emptyEntryForm("expense", "2026-11-28"), "tr")).toEqual({ amount: "empty", category: "required" });
    expect(entryFormProblems(filled({ category: "creative" }), "tr")).toEqual({ area: "required" });
    expect(entryFormProblems(filled({ recurring: true, vendor: " " }), "tr")).toEqual({ vendor: "required" });
    expect(entryFormProblems(filled({ direction: "income", category: "in_app_ads", recurring: true, vendor: "" }), "tr")).toEqual({});
    expect(entryFormProblems(filled({ currency: "EU", day: "2026-02-30" }), "tr")).toEqual({ currency: "invalid", day: "invalid" });
  });

  it("builds the POST /entries body through the shared schema", () => {
    expect(entryBodyFromForm(filled({ recurring: true, areaId: IDS.areaAppleA }), "tr")).toEqual({
      day: "2026-11-28",
      direction: "expense",
      category: "servers",
      amount: "1234.50",
      currency: "USD",
      areaId: null,
      projectId: null,
      roadmapItemId: null,
      vendor: "Örnek sunucu",
      note: "Kasım",
      certainty: "estimated",
      recurring: true,
      attachmentAssetId: null,
    });
    const income = entryBodyFromForm(
      filled({ direction: "income", category: "in_app_ads", currency: "EUR", projectId: IDS.projectA, vendor: "", note: "" }),
      "tr",
    );
    expect(income).toMatchObject({ direction: "income", category: "in_app_ads", currency: "EUR", projectId: IDS.projectA, vendor: null, note: null });
    expect(income).not.toHaveProperty("recurring");
    expect(
      entryBodyFromForm(filled({ category: "creative", areaId: IDS.areaCreative, attachment: { assetId: IDS.asset, filename: "f.pdf", contentType: "application/pdf" } }), "tr"),
    ).toMatchObject({ areaId: IDS.areaCreative, attachmentAssetId: IDS.asset });
    expect(entryBodyFromForm(filled({ amountText: "" }), "tr")).toBeNull();
  });

  it("starts a correction from the row's values and keeps a category that is not manual", () => {
    const form = entryFormFromEntry(ledgerEntry({ amountCents: "4410.0000000" }), "tr");
    expect(form).toMatchObject({
      direction: "expense",
      day: "2026-11-26",
      amountText: "44,10",
      currency: "USD",
      category: "ad_spend",
      areaId: IDS.areaAppleA,
      projectId: IDS.projectA,
      certainty: "estimated",
    });
    expect(entryCategoryOptions("income")).toEqual(["in_app_ads", "other_income"]);
    expect(entryCategoryOptions("expense")).toEqual([
      "ad_spend", "creative", "store_page", "content", "servers", "tools", "subscriptions", "salaries", "fixed_other", "other_expense",
    ]);
    expect(entryCategoryOptions("income", "customers_paid")).toEqual(["customers_paid", "in_app_ads", "other_income"]);
    expect(entryCategoryOptions("expense", "servers")).toHaveLength(10);
  });

  it("lists only the live areas whose channel the category allows", () => {
    const areas = sampleAreas();
    expect(areasForCategory("ad_spend", areas).map((area) => area.id)).toEqual([IDS.areaAppleA]);
    expect(areasForCategory("creative", areas).map((area) => area.id)).toEqual([IDS.areaCreative]);
    expect(areasForCategory("store_page", areas)).toEqual([]);
    expect(areasForCategory("servers", areas)).toEqual([]);
  });

  it("builds the void body with or without its replacement and puts field refusals at their field", () => {
    const replacement = entryBodyFromForm(filled(), "tr")!;
    expect(voidBodyFrom(" Fatura geldi ", null)).toEqual({ reason: "Fatura geldi" });
    expect(voidBodyFrom("Fatura geldi", replacement)).toEqual({ reason: "Fatura geldi", replacement });
    expect(voidBodyFrom("  ", null)).toBeNull();
    expect(entryErrorField("area_channel_mismatch")).toBe("area");
    expect(entryErrorField("vendor_required")).toBe("vendor");
    expect(entryErrorField("fx_rate_missing")).toBe("currency");
    expect(entryErrorField("category_not_manual")).toBe("category");
    expect(entryErrorField("month_closed")).toBeNull();
  });
});

describe("the exchange-rate editor's rows", () => {
  const row = (day: string, currency: string, rateText: string, key = `${currency}-${day}`) => ({ key, day, currency, rateText });

  it("names each row's problems, duplicates included", () => {
    expect(
      fxRowsProblems(
        [
          row("2026-11-27", "eur", "1,08"),
          row("2026-11-27", "EUR", "1,09", "dup"),
          row("2026-11-31", "USD", ""),
          row("2026-11-26", "TL", "0"),
          row("2026-11-26", "GBP", "1.2.3"),
        ],
        "usd_per_unit",
      ),
    ).toEqual([{}, { day: "duplicate" }, { day: "dayInvalid", currency: "usd", rate: "empty" }, { currency: "currencyInvalid", rate: "zero" }, { rate: "format" }]);
  });

  it("builds the PUT /fx-rates body in USD per unit, inverting rates typed the other way round", () => {
    expect(fxRowsBody([row("2026-11-27", " eur ", "1,0842"), row("2026-11-27", "TRY", "0,029")], "usd_per_unit")).toEqual({
      rates: [
        { day: "2026-11-27", currency: "EUR", usdPerUnit: "1.0842" },
        { day: "2026-11-27", currency: "TRY", usdPerUnit: "0.029" },
      ],
    });
    expect(fxRowsBody([row("2026-11-27", "EUR", "1,08")], "units_per_usd")).toEqual({
      rates: [{ day: "2026-11-27", currency: "EUR", usdPerUnit: "0.925925925926" }],
    });
    expect(fxRowsBody([row("2026-11-27", "USD", "1")], "usd_per_unit")).toBeNull();
    expect(fxRowsBody([], "usd_per_unit")).toBeNull();
  });

  it("inverts a twelve-decimal rate from its own digits, so 34,48 typed the other way round reads 34,48 again (review 1b #23)", () => {
    // 34,48 typed as "1 $ = ? TRY" is stored as 0.029002320186; its six-decimal inverse is 34.48 again.
    expect(usdPerUnitFromInput("34,48", "units_per_usd")).toEqual({ value: "0.029002320186" });
    expect(invertRate("0.029002320186", 6)).toBe("34.480000");
    expect(fxRateTextFor("0.029002320186", "units_per_usd", "tr")).toBe("34,48");
    expect(invertRate("0.029000000000", 6)).toBe("34.482759");
    expect(invertRate("0", 6)).toBeNull();
    expect(invertRate("abc", 6)).toBeNull();
    expect(invertRate("1000000000000", 6)).toBeNull();
  });

  it("sends the stored rate of a row Değiştir filled while its text is unchanged, in either reading (review 1b #23)", () => {
    const stored = { day: "2026-11-20", currency: "TRY", usdPerUnit: "0.029000000000" };
    const edited = { key: "k", ...fxEditRow(stored, "units_per_usd", "tr") };
    expect(edited.rateText).toBe("34,482759");
    expect(fxRowRate(edited, "units_per_usd")).toEqual({ value: "0.029000000000" });
    expect(fxRowsBody([edited], "units_per_usd")).toEqual({ rates: [{ day: "2026-11-20", currency: "TRY", usdPerUnit: "0.029000000000" }] });
    // Without the stored rate the same text would save a different rate.
    expect(usdPerUnitFromInput("34,482759", "units_per_usd")).toEqual({ value: "0.028999999681" });
    // A new reading writes the row again from the stored rate; typed rows keep their text.
    const [flipped, typed] = fxRowsForDirection([edited, row("2026-11-21", "EUR", "0,92")], "usd_per_unit", "tr");
    expect(flipped?.rateText).toBe("0,029");
    expect(fxRowRate(flipped!, "usd_per_unit")).toEqual({ value: "0.029000000000" });
    expect(typed?.rateText).toBe("0,92");
    // An edited text is the owner's own rate.
    expect(fxRowRate({ ...edited, rateText: "34,5" }, "units_per_usd")).toEqual({ value: "0.028985507246" });
  });
});
