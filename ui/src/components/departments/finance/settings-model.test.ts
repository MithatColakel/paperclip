import { describe, expect, it } from "vitest";
import { BUSINESS_AREA_CHANNELS, businessAreaNeedsProduct, type DepartmentSummary, type Project } from "@paperclipai/shared";
import {
  areaCounts,
  areaFormProblems,
  areaFormValue,
  areaMarketingRoom,
  areaMissesProduct,
  areaNeedsProduct,
  areaRoomOptions,
  areaTarget,
  areaTemplatePreview,
  areaUpdateBody,
  financeProducts,
  financeSettingsDirty,
  financeSettingsForm,
  financeSettingsUpdate,
  financeSetupDone,
  financeSetupProgress,
  financeSetupSourcesOptional,
  financeVerdictRuleChanged,
  forecastTargetInputText,
  formForecastRule,
  formVerdictRule,
  parseForecastTargetPercent,
  ratioInputText,
  roomDeciderNames,
  setupBudgetPlan,
  setupBudgetText,
  setupSources,
  sortAreas,
} from "./settings-model";
import { sourceView } from "./finance-test-fixtures";
import { areaView, projectView as project, settingsView } from "./settings-test-fixtures";

/**
 * Fork (finance, phase 1b): the rules of Ayarlar and Kurulum (doc §6.2.2, §6.3.1, §11.1, §11.4). Names are made up
 * ("Örnek uygulama A"); amounts are sample values.
 */

const SHA = "ab".repeat(32);

describe("the settings form (PUT /settings)", () => {
  it("opens with the saved values as the person types them", () => {
    const tr = financeSettingsForm(settingsView(), "tr");
    expect(tr).toMatchObject({ profitableMin: "1,00", borderlineMin: "0,80", earlyAgeDays: "30", earlySpend: "200", budgetWarnPercent: "80" });
    expect(financeSettingsForm(settingsView(), "en")).toMatchObject({ profitableMin: "1.00", borderlineMin: "0.80" });
    expect(financeSettingsForm(settingsView({ verdictProfitableMin: "1.2345" }), "tr").profitableMin).toBe("1,2345");
    expect(ratioInputText("0.8000", "tr")).toBe("0,80");
  });

  it("sends only the fields that changed, nothing when nothing did", () => {
    const settings = settingsView();
    const form = financeSettingsForm(settings, "tr");
    expect(financeSettingsUpdate(settings, form, "tr")).toEqual({ body: {}, problems: {} });
    expect(financeSettingsDirty(settings, form, "tr")).toBe(false);
    const changed = {
      ...form,
      includeSalaries: true,
      verdictDays: 45 as const,
      profitableMin: "1,20",
      earlySpend: "250",
      budgetWarnPercent: "90",
      overrunCardsEnabled: false,
      incomeBasis: "gross" as const,
      timeZone: "America/New_York",
    };
    expect(financeSettingsDirty(settings, changed, "tr")).toBe(true);
    expect(financeSettingsUpdate(settings, changed, "tr")).toEqual({
      body: {
        includeSalaries: true,
        verdictDays: 45,
        verdictProfitableMin: "1.20",
        earlySpendMinCents: "25000.0000000",
        budgetWarnPercent: 90,
        overrunCardsEnabled: false,
        incomeBasis: "gross",
        timeZone: "America/New_York",
      },
      problems: {},
    });
    // A ratio typed with another number of decimals is the same ratio.
    expect(financeSettingsUpdate(settings, { ...form, profitableMin: "1" }, "tr").body).toEqual({});
  });

  it("refuses what the server refuses, before any request", () => {
    const settings = settingsView();
    const form = financeSettingsForm(settings, "tr");
    expect(financeSettingsUpdate(settings, { ...form, timeZone: "Mars/Olympus" }, "tr").problems).toEqual({ timeZone: "timeZone" });
    expect(financeSettingsUpdate(settings, { ...form, profitableMin: "0" }, "tr").problems).toEqual({ profitableMin: "ratio" });
    // 422 thresholds_invalid: the borderline minimum must stay below the profitable one.
    expect(financeSettingsUpdate(settings, { ...form, borderlineMin: "1,00" }, "tr").problems).toEqual({ borderlineMin: "order" });
    expect(financeSettingsUpdate(settings, { ...form, earlyAgeDays: "0" }, "tr").problems).toEqual({ earlyAgeDays: "days" });
    expect(financeSettingsUpdate(settings, { ...form, earlyAgeDays: "366" }, "tr").problems).toEqual({ earlyAgeDays: "days" });
    expect(financeSettingsUpdate(settings, { ...form, earlySpend: "2.5.0" }, "tr").problems).toEqual({ earlySpend: "amount" });
    expect(financeSettingsUpdate(settings, { ...form, budgetWarnPercent: "101" }, "tr").problems).toEqual({ budgetWarnPercent: "percent" });
    expect(financeSettingsUpdate(settings, { ...form, deviceKitVersion: "x".repeat(41) }, "tr").problems).toEqual({ deviceKitVersion: "kitVersion" });
    expect(financeSettingsUpdate(settings, { ...form, deviceKitSha256: "abc" }, "tr").problems).toEqual({ deviceKitSha256: "kitSha" });
  });

  it("pins the device kit and clears a pin with an empty field (null)", () => {
    const settings = settingsView();
    const form = financeSettingsForm(settings, "tr");
    expect(financeSettingsUpdate(settings, { ...form, deviceKitVersion: " 1.2.3 ", deviceKitSha256: SHA.toUpperCase() }, "tr").body).toEqual({
      deviceKitVersion: "1.2.3",
      deviceKitSha256: SHA,
    });
    const pinned = settingsView({ deviceKitVersion: "1.2.3", deviceKitSha256: SHA });
    const pinnedForm = financeSettingsForm(pinned, "tr");
    expect(pinnedForm).toMatchObject({ deviceKitVersion: "1.2.3", deviceKitSha256: SHA });
    expect(financeSettingsUpdate(pinned, { ...pinnedForm, deviceKitVersion: "", deviceKitSha256: "  " }, "tr").body).toEqual({
      deviceKitVersion: null,
      deviceKitSha256: null,
    });
  });

  it("sends the authorized agents as a set, lower-cased and once each", () => {
    const settings = settingsView({ agentReaderIds: ["agent-a"] });
    const form = financeSettingsForm(settings, "tr");
    expect(financeSettingsUpdate(settings, { ...form, agentReaderIds: ["AGENT-A"] }, "tr").body).toEqual({});
    expect(financeSettingsUpdate(settings, { ...form, agentReaderIds: ["agent-a", "AGENT-B", "agent-b"] }, "tr").body).toEqual({
      agentReaderIds: ["agent-a", "agent-b"],
    });
    expect(financeSettingsUpdate(settings, { ...form, agentReaderIds: [] }, "tr").body).toEqual({ agentReaderIds: [] });
  });

  it("reads the typed verdict thresholds, null where the text is not valid yet", () => {
    const form = financeSettingsForm(settingsView(), "tr");
    expect(formVerdictRule({ ...form, profitableMin: "1,5", earlySpend: "300" }, "tr")).toEqual({
      verdictDays: 60,
      profitableMin: "1.5",
      borderlineMin: "0.80",
      earlyAgeDays: 30,
      earlySpendCents: "30000.0000000",
    });
    expect(formVerdictRule({ ...form, profitableMin: "abc", earlyAgeDays: "" }, "tr")).toMatchObject({ profitableMin: null, earlyAgeDays: null });
  });
});

describe("areas", () => {
  const rooms = {
    departments: [
      { id: "room-m", name: "Pazarlama odası", sortOrder: 2, archivedAt: null, members: [
        { userId: "u1", name: "Karar veren A", role: "decider" },
        { userId: "u2", name: "Üye", role: "member" },
        { userId: "u3", name: "Karar veren B", role: "decider" },
        { userId: "u1", name: "Karar veren A", role: "decider" },
      ] },
      { id: "room-k", name: "Kreatif oda", sortOrder: 1, archivedAt: null, members: [] },
      { id: "room-x", name: "Eski oda", sortOrder: 0, archivedAt: "2026-10-01T00:00:00.000Z", members: [] },
    ] as unknown as DepartmentSummary[],
    categoryRoutes: { marketing: "room-m" },
  };

  it("names the room that decides an area's marketing, its own room first", () => {
    expect(areaMarketingRoom(rooms, null)?.id).toBe("room-m");
    expect(areaMarketingRoom(rooms, "room-k")?.id).toBe("room-k");
    expect(areaMarketingRoom(rooms, "room-x")).toBeNull();
    expect(areaMarketingRoom({ departments: rooms.departments, categoryRoutes: {} }, null)).toBeNull();
    expect(areaMarketingRoom(null, null)).toBeNull();
    expect(roomDeciderNames(areaMarketingRoom(rooms, null))).toEqual(["Karar veren A", "Karar veren B"]);
    expect(roomDeciderNames(areaMarketingRoom(rooms, "room-k"))).toEqual([]);
    expect(areaRoomOptions(rooms)).toEqual([
      { id: "room-k", name: "Kreatif oda" },
      { id: "room-m", name: "Pazarlama odası" },
    ]);
  });

  it("lists the products a template or an area can name, like the server", () => {
    const projects = [
      project("p-b", "Örnek uygulama B"),
      project("p-a", "Örnek uygulama A"),
      project("p-old", "Eski", { archivedAt: new Date("2026-01-01") }),
      project("p-private", "Gizli", { visibility: "private" } as Partial<Project>),
      project("p-me", "Benim işlerim", { personalOwnerUserId: "user-owner" }),
      project("p-legacy", "Çekirdek", { visibility: undefined }),
    ];
    expect(financeProducts(projects).map((product) => product.id)).toEqual(["p-legacy", "p-a", "p-b"]);
  });

  it("shows an area's target: its own, the settings value, or none for creative work", () => {
    expect(areaTarget({ returnMeasure: "campaign", returnTargetRatio: null }, "1.0000")).toEqual({ kind: "ratio", ratio: "1.0000", own: false, measure: "campaign" });
    expect(areaTarget({ returnMeasure: "campaign", returnTargetRatio: "1.2000" }, "1.0000")).toEqual({ kind: "ratio", ratio: "1.2000", own: true, measure: "campaign" });
    expect(areaTarget({ returnMeasure: "total_method", returnTargetRatio: null }, "1.0000")).toMatchObject({ measure: "total_method" });
    expect(areaTarget({ returnMeasure: "not_measured", returnTargetRatio: "1.5000" }, "1.0000")).toEqual({ kind: "not_measured" });
  });

  it("orders live areas first and counts active areas, drafts and archived ones", () => {
    const areas = [
      areaView({ id: "a3", key: "c", name: "C", status: "archived", archivedAt: "2026-11-02T00:00:00.000Z", sortOrder: 0 }),
      areaView({ id: "a2", key: "b", name: "B", status: "active", sortOrder: 2 }),
      areaView({ id: "a1", key: "a", name: "A", status: "draft", sortOrder: 1 }),
    ];
    expect(sortAreas(areas).map((area) => area.id)).toEqual(["a1", "a2", "a3"]);
    expect(areaCounts(areas)).toEqual({ active: 1, drafts: 1, archived: 1 });
  });

  it("checks the area form and sends only what changed (the key never changes)", () => {
    const area = areaView({ id: "a1", key: "apple-ads-ornek-uygulama-a", name: "Apple Ads · Örnek uygulama A", returnTargetRatio: "1.2000" });
    const value = areaFormValue(area, "tr");
    expect(value).toEqual({ name: area.name, channel: "apple_ads", projectId: "project-a", departmentId: "", targetRatio: "1,20" });
    expect(areaUpdateBody(area, value)).toEqual({});
    expect(areaUpdateBody(area, { ...value, name: "  Yeni\nad  ", projectId: "", departmentId: "room-k", targetRatio: "" })).toEqual({
      name: "Yeni ad",
      projectId: null,
      departmentId: "room-k",
      returnTargetRatio: null,
    });
    expect(areaUpdateBody(area, { ...value, targetRatio: "1,2" })).toEqual({});
    expect(areaUpdateBody(area, { ...value, targetRatio: "1,5", channel: "meta" })).toEqual({ channel: "meta", returnTargetRatio: "1.5" });
    expect(areaFormProblems({ ...value, name: "​ \n" })).toEqual([{ field: "name", reason: "empty" }]);
    expect(areaFormProblems({ ...value, targetRatio: "0" })).toEqual([{ field: "targetRatio", reason: "invalid" }]);
    expect(areaFormProblems(value)).toEqual([]);
  });
});

describe("Kurulum", () => {
  it("counts the four steps and names the next one", () => {
    // One of two sources was started and does not work yet.
    const setup = { areas: true, sourcesConnected: 1, sourcesTotal: 2, sourcesWaiting: 1, budget: false, target: true };
    expect(financeSetupDone(setup)).toEqual({ areas: true, sources: false, budget: false, target: true });
    expect(financeSetupProgress(setup)).toEqual({ done: 2, total: 4, next: "sources" });
    expect(financeSetupProgress({ areas: true, sourcesConnected: 2, sourcesTotal: 2, sourcesWaiting: 0, budget: true, target: true })).toEqual({ done: 4, total: 4, next: null });
  });

  // Fork (finance, owner request 2026-11-30): connecting a source is optional (doc §6.2.2, §7.7).
  it("never holds the setup up for a connection nobody started", () => {
    const none = { areas: true, sourcesConnected: 0, sourcesTotal: 0, sourcesWaiting: 0, budget: true, target: true };
    // No source at all: nothing to wait for, every step done.
    expect(financeSetupDone(none).sources).toBe(true);
    expect(financeSetupProgress(none)).toEqual({ done: 4, total: 4, next: null });
    expect(financeSetupSourcesOptional(none)).toBe(true);
    // A source added but never connected (an approved request, a disconnect) holds nothing up either.
    const unconnected = { ...none, sourcesTotal: 2, sourcesConnected: 1 };
    expect(financeSetupDone(unconnected).sources).toBe(true);
    expect(financeSetupSourcesOptional(unconnected)).toBe(false);
    expect(financeSetupSourcesOptional({ ...none, sourcesTotal: 1 })).toBe(true);
    // A connection that was started (a saved key not tried yet, a device setup, an error) is the next step.
    const started = { ...none, sourcesTotal: 1, sourcesWaiting: 1 };
    expect(financeSetupProgress(started)).toEqual({ done: 3, total: 4, next: "sources" });
    expect(financeSetupSourcesOptional(started)).toBe(false);
  });

  it("previews the template with the server's rule: existing keys and live pairs are skipped", () => {
    const projects = [project("p-a", "Örnek uygulama A"), project("p-b", "Örnek uygulama B")];
    const fresh = areaTemplatePreview(projects, []);
    expect(fresh.map((item) => [item.key, item.exists])).toEqual([
      ["apple-ads-ornek-uygulama-a", false],
      ["apple-ads-ornek-uygulama-b", false],
      ["kreatif-uretim", false],
      ["magaza-sayfasi-calismasi", false],
      ["icerik-ve-influencer", false],
    ]);
    const existing = [
      // An archived area keeps its key forever.
      areaView({ id: "x1", key: "kreatif-uretim", name: "Kreatif üretim", channel: "creative", projectId: null, status: "archived" }),
      // A live area of the same channel and product, made by hand under another key.
      areaView({ id: "x2", key: "elle", name: "Elle", channel: "apple_ads", projectId: "p-b", status: "active" }),
      // An archived pair does not block.
      areaView({ id: "x3", key: "eski", name: "Eski", channel: "store_page", projectId: null, status: "archived" }),
    ];
    expect(areaTemplatePreview(projects, existing).filter((item) => item.exists).map((item) => item.key)).toEqual([
      "apple-ads-ornek-uygulama-b",
      "kreatif-uretim",
    ]);
  });

  it("saves only the budgets that differ from the plan in effect and adds up what is typed", () => {
    const areas = [
      areaView({ id: "a1", key: "a", name: "A", currentPlan: { amountCents: "450000.0000000", carriedOverFrom: null } }),
      areaView({ id: "a2", key: "b", name: "B" }),
      areaView({ id: "a3", key: "c", name: "C" }),
      areaView({ id: "a4", key: "d", name: "D", status: "archived", archivedAt: "2026-11-02T00:00:00.000Z" }),
    ];
    expect(setupBudgetText(areas[0]!, "tr")).toBe("4.500");
    expect(setupBudgetText(areas[1]!, "tr")).toBe("");
    // A's plan is kept as typed; B gets 2.500; C stays empty.
    expect(setupBudgetPlan(areas, { a2: "2.500" }, "tr")).toEqual({
      changes: [{ areaId: "a2", amountCents: "250000.0000000" }],
      problems: [],
      totalCents: "700000.0000000",
    });
    expect(setupBudgetPlan(areas, { a1: "4.800", a3: "x" }, "tr")).toEqual({
      changes: [{ areaId: "a1", amountCents: "480000.0000000" }],
      problems: ["a3"],
      totalCents: "480000.0000000",
    });
    expect(setupBudgetPlan(areas, { a4: "100" }, "tr").changes).toEqual([]);
  });

  it("splits the sources into connections and ready ones", () => {
    const sources = [
      sourceView({ id: "s1", name: "Adapty · Örnek uygulama A", service: "adapty", mode: "server_pull" }),
      sourceView({ id: "s2", name: "Elle", service: "manual_expenses", mode: "manual" }),
      sourceView({ id: "s3", name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" }),
      sourceView({ id: "s4", name: "Ajan maliyeti", service: "paperclip_costs", mode: "internal" }),
    ];
    const split = setupSources(sources);
    expect(split.connections.map((source) => source.id)).toEqual(["s1", "s3"]);
    expect(split.ready.map((source) => source.id)).toEqual(["s2", "s4"]);
  });
});

describe("phase 2 and the polish after phase 1b", () => {
  it("sends the stop-card switch only when it changed (`stopCardSuggestionsEnabled`)", () => {
    const settings = settingsView();
    const form = financeSettingsForm(settings, "tr");
    expect(form.stopCardSuggestionsEnabled).toBe(true);
    expect(financeSettingsUpdate(settings, { ...form, stopCardSuggestionsEnabled: false }, "tr")).toEqual({
      body: { stopCardSuggestionsEnabled: false },
      problems: {},
    });
    expect(financeSettingsDirty(settings, { ...form, stopCardSuggestionsEnabled: false }, "tr")).toBe(true);
    const off = settingsView({ stopCardSuggestionsEnabled: false });
    expect(financeSettingsForm(off, "tr").stopCardSuggestionsEnabled).toBe(false);
    expect(financeSettingsUpdate(off, financeSettingsForm(off, "tr"), "tr").body).toEqual({});
  });

  it("says when the form changes the verdict rule, which the month's counts follow only once saved", () => {
    expect(financeVerdictRuleChanged({})).toBe(false);
    expect(financeVerdictRuleChanged({ stopCardSuggestionsEnabled: false, includeSalaries: true })).toBe(false);
    for (const body of [
      { verdictDays: 45 as const },
      { verdictProfitableMin: "1.2" },
      { verdictBorderlineMin: "0.7" },
      { earlyAgeDays: 20 },
      { earlySpendMinCents: "10000" },
    ]) {
      expect(financeVerdictRuleChanged(body), JSON.stringify(body)).toBe(true);
    }
  });

  it("asks an ad channel for a product: no 'Bütün ürünler' for spend that joins by product", () => {
    expect(["apple_ads", "meta", "google_ads", "tiktok"].every((channel) => areaNeedsProduct(channel as never))).toBe(true);
    // Phase-2 integration: the server's rule (`businessAreaNeedsProduct`): "Diğer" is typed by hand and may be shared.
    expect(["other", "creative", "store_page", "content"].some((channel) => areaNeedsProduct(channel as never))).toBe(false);
    for (const channel of BUSINESS_AREA_CHANNELS) expect(areaNeedsProduct(channel), channel).toBe(businessAreaNeedsProduct(channel));
    expect(areaFormProblems({ name: "Diğer · ortak", channel: "other", projectId: "", departmentId: "", targetRatio: "" })).toEqual([]);
    const blank = { name: "TikTok · Örnek", channel: "tiktok" as const, projectId: "", departmentId: "", targetRatio: "" };
    expect(areaFormProblems(blank)).toEqual([{ field: "projectId", reason: "required" }]);
    expect(areaFormProblems({ ...blank, projectId: "project-a" })).toEqual([]);
    expect(areaFormProblems({ ...blank, channel: "creative" })).toEqual([]);
    // An area saved before the rule keeps its missing product while its channel stays, so it can still be renamed.
    const legacy = areaView({ id: "old", key: "apple-ads-ortak", name: "Apple Ads ortak", projectId: null, projectName: null });
    expect(areaMissesProduct(legacy)).toBe(true);
    expect(areaMissesProduct({ channel: "creative", projectId: null })).toBe(false);
    expect(areaMissesProduct({ channel: "apple_ads", projectId: "project-a" })).toBe(false);
    const renamed = { ...areaFormValue(legacy, "tr"), name: "Apple Ads ortak (eski)" };
    expect(areaFormProblems(renamed, legacy)).toEqual([]);
    expect(areaFormProblems({ ...renamed, channel: "meta" }, legacy)).toEqual([{ field: "projectId", reason: "required" }]);
    // Moving a shared creative area onto an ad channel needs a product too.
    const creative = areaView({ id: "kr", key: "kreatif", name: "Kreatif", channel: "creative", projectId: null, projectName: null });
    expect(areaFormProblems({ ...areaFormValue(creative, "tr"), channel: "apple_ads" }, creative)).toEqual([{ field: "projectId", reason: "required" }]);
  });
});

// Fork (finance) plan 2026-12-04 Faz 3 (K2, K8): the 1-year forecast's target and thresholds in the settings form.
describe("the forecast settings (PUT /settings)", () => {
  it("opens with the target as a percent and the thresholds as typed", () => {
    expect(financeSettingsForm(settingsView(), "tr")).toMatchObject({ forecastTargetPercent: "130", forecastKeepPercent: "70", forecastStopPercent: "30" });
    expect(forecastTargetInputText("1.3250", "tr")).toBe("132,5");
    expect(forecastTargetInputText("1.3250", "en")).toBe("132.5");
    expect(forecastTargetInputText("10.0000", "tr")).toBe("1000");
  });

  it("reads the typed target as the ratio the server stores, 100–1000 % with at most two decimals", () => {
    expect(parseForecastTargetPercent("130")).toEqual({ ok: true, ratio: "1.3000" });
    expect(parseForecastTargetPercent("132,5")).toEqual({ ok: true, ratio: "1.3250" });
    expect(parseForecastTargetPercent(" %150 ")).toEqual({ ok: true, ratio: "1.5000" });
    expect(parseForecastTargetPercent("100")).toEqual({ ok: true, ratio: "1.0000" });
    expect(parseForecastTargetPercent("1000")).toEqual({ ok: true, ratio: "10.0000" });
    for (const bad of ["99", "1001", "", "abc", "130,555", "-130"]) expect(parseForecastTargetPercent(bad), bad).toEqual({ ok: false });
  });

  it("sends only the changed forecast values and checks them as the server does", () => {
    const settings = settingsView();
    const form = financeSettingsForm(settings, "tr");
    expect(financeSettingsUpdate(settings, { ...form, forecastTargetPercent: "130,00" }, "tr")).toEqual({ body: {}, problems: {} });
    expect(financeSettingsUpdate(settings, { ...form, forecastTargetPercent: "150", forecastKeepPercent: "80", forecastStopPercent: "20" }, "tr")).toEqual({
      body: { forecastTargetRatio: "1.5000", forecastKeepPercent: 80, forecastStopPercent: 20 },
      problems: {},
    });
    expect(financeSettingsUpdate(settings, { ...form, forecastTargetPercent: "90" }, "tr").problems).toEqual({ forecastTargetPercent: "forecastTarget" });
    expect(financeSettingsUpdate(settings, { ...form, forecastKeepPercent: "1" }, "tr").problems).toEqual({ forecastKeepPercent: "forecastKeep" });
    expect(financeSettingsUpdate(settings, { ...form, forecastStopPercent: "99" }, "tr").problems).toEqual({ forecastStopPercent: "forecastStop" });
    expect(financeSettingsUpdate(settings, { ...form, forecastStopPercent: "70" }, "tr").problems).toEqual({ forecastStopPercent: "forecastOrder" });
    // The forecast values do not change the 60-day verdict counts.
    expect(financeVerdictRuleChanged({ forecastTargetRatio: "1.5000", forecastKeepPercent: 80 })).toBe(false);
    expect(formForecastRule({ ...form, forecastTargetPercent: "x", forecastKeepPercent: "75" })).toEqual({ targetRatio: null, keepPercent: 75, stopPercent: 30 });
  });
});
