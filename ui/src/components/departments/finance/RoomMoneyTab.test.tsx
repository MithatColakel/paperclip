// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BUSINESS_FINANCE_FEATURES, type BusinessFinanceAccess } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { RoomMoneyTab } from "./RoomMoneyTab";
import { pastBudgetsView, sampleBudgetsView } from "./budget-test-fixtures";
import { financeAccess } from "./finance-test-fixtures";
import { CAMPAIGN_ITEM_ID, marketingRoom, moneyDecisionItems, sampleReturnsView } from "./money-tabs-test-fixtures";
import { stopBlock } from "./history-test-fixtures";
import { makeDecision } from "../rooms/test-fixtures";

/**
 * Fork (finance, phase 2): the marketing room's "Para" tab (doc §4.3–§4.6, §10.4, §11.1, draft FinansPazarlama): the
 * four tiles, this month's budget per area with the total and next month's proposal, the returns table with verdicts
 * and suggestions, the open money cards as links to the Decision Center, the words chosen by role, the month picker and
 * each read failing on its own with the code's text.
 */

const financeApi = vi.hoisted(() => ({ budgets: vi.fn(), returns: vi.fn(), decisionLink: vi.fn(), areas: vi.fn() }));
const departmentsApi = vi.hoisted(() => ({ decisionCenter: vi.fn() }));

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/api/departments", () => ({ departmentsApi }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Örnek şirket" },
    companies: [{ id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" }],
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PHASE_2 = { ...BUSINESS_FINANCE_FEATURES, returns: true, campaignMoney: true };
const OWNER = financeAccess({ tabs: ["overview", "budget", "returns", "entries", "sources", "settings"], features: PHASE_2 });
const DECIDER = financeAccess({
  role: "marketing_decider",
  tabs: ["budget", "returns"],
  can: { setBudget: false, requestBudget: true, draftBudget: true, mapCampaigns: true, openOverrunCard: false, openStopCard: true },
  features: PHASE_2,
});

let container: HTMLDivElement;
let root: Root;
let location = "";

function LocationProbe() {
  const current = useLocation();
  location = `${current.pathname}${current.search}`;
  return null;
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function waitFor(assertion: () => void) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      assertion();
      return;
    } catch (error) {
      lastError = error;
      await settle();
    }
  }
  throw lastError;
}

async function renderTab(access: BusinessFinanceAccess = OWNER, entry = "/TES/rooms/pazarlama?tab=money") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/:companyPrefix/rooms/:roomKey" element={<RoomMoneyTab companyId="company-1" room={marketingRoom} access={access} />} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

const n = (value: string | null | undefined) => (value ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
const tile = (key: string) => n(container.querySelector(`[data-finance-tile="${key}"]`)?.textContent);
const block = (key: string) => container.querySelector<HTMLElement>(`[data-finance-block="${key}"]`);
const area = (id: string) => container.querySelector<HTMLElement>(`[data-finance-room-area="${id}"]`);
const returnRow = (id: string) => container.querySelector<HTMLElement>(`[data-finance-return-row="${id}"]`);
const cells = (row: HTMLElement | null) => [...(row?.querySelectorAll("td") ?? [])].map((cell) => n(cell.textContent));
const linkIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("a") ?? [])].find((anchor) => n(anchor.textContent) === text) as HTMLAnchorElement | undefined;
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => n(button.textContent) === text) as HTMLButtonElement | undefined;

describe("Pazarlama › Para", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.budgets.mockReset().mockImplementation(async (_companyId: string, month?: string | null) =>
      month === "2026-10" ? pastBudgetsView() : sampleBudgetsView(),
    );
    financeApi.returns.mockReset().mockImplementation(async (_companyId: string, month?: string | null) =>
      month === "2026-10" ? sampleReturnsView({ month: "2026-10", rows: [], sources: [] }) : sampleReturnsView(),
    );
    departmentsApi.decisionCenter.mockReset().mockResolvedValue({
      companyId: "company-1",
      view: "all",
      items: moneyDecisionItems(),
      counts: { mine: 4, all: 4, byDepartment: { pazarlama: 2 }, unrouted: 2 },
    });
    // A marketing card without a finance link (404) is not a money card.
    financeApi.decisionLink.mockReset().mockRejectedValue(new ApiError("Not found", 404, { error: "Not found" }));
    // No area has a target of its own: the company's rule applies.
    financeApi.areas.mockReset().mockResolvedValue({ areas: [] });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("sums up the month: spent, forecast, the 30-day return and the spend on losing campaigns", async () => {
    await renderTab();
    await waitFor(() => expect(tile("loss")).toContain("1.240 $"));
    expect(financeApi.budgets).toHaveBeenCalledWith("company-1", null);
    expect(financeApi.returns).toHaveBeenCalledWith("company-1", null);
    expect(tile("spent")).toBe("Bu ay harcanan7.150 $9.100 $ planın %79 kadarı");
    expect(tile("forecast")).toBe("Ay sonu tahmini8.097 $plan 9.100 $ · 2 alan bütçesini aşacak");
    expect(tile("return30")).toBe("30 günde her 1 $ ortalama1,05 $Kasım 2026 · kampanyalara bağlı reklam harcaması 6.420 $");
    expect(tile("loss")).toBe("Zararda duran harcama1.240 $ABD genel arama · karar senden bekleniyor");
  });

  it("shows this month's budget per area with the Bütçe pills, the total and next month's proposal", async () => {
    await renderTab();
    await waitFor(() => expect(block("room-budget")).toBeTruthy());
    const budget = block("room-budget")!;
    expect(n(budget.querySelector("h2")?.textContent)).toBe("Bu ayın bütçesi");
    expect(n(budget.textContent)).toContain("Kasım 2026 · 5 pazarlama alanı · harcanan / planlanan");
    expect(n(area("area-a")?.querySelector("[data-finance-room-area-figures]")?.textContent)).toBe("4.180 $ / 4.500 $ · %93");
    expect(n(area("area-a")?.querySelector("[data-finance-room-area-forecast]")?.textContent)).toBe(
      "Ay sonu tahmini 4.640 $ · 30 Kas tarihinde dolar",
    );
    expect(area("area-a")?.querySelector("[data-finance-pace]")?.textContent).toBe("Aşacak · 30 Kas");
    expect(n(area("area-b")?.querySelector("[data-finance-room-area-forecast]")?.textContent)).toBe(
      "Ay sonu tahmini 2.657 $ · 29 Kas tarihinde dolar · 2 gün eksik; tahminle dolduruldu",
    );
    expect(area("area-mg")?.querySelector("[data-finance-pace]")?.textContent).toBe("Altında");
    expect(n(area("area-ic")?.querySelector("[data-finance-room-area-forecast]")?.textContent)).toBe("Ay sonu tahmini 0 $ · henüz harcama yok");
    expect(n(area("area-a")?.querySelector('[role="img"]')?.getAttribute("aria-label"))).toContain("4.180 $ harcandı, plan 4.500 $.");
    // The elapsed tick of the current month (§4.3 item 10).
    expect(area("area-a")?.querySelector("[data-finance-bar-marker]")).toBeTruthy();
    const total = budget.querySelector("[data-finance-room-total]")!;
    expect(n(total.textContent)).toContain("Toplam7.150 $ / 9.100 $ · %79");
    expect(n(total.querySelector("[data-finance-room-total-forecast]")?.textContent)).toBe(
      "Ay sonu tahmini 8.097 $ · toplam plan içinde · 2 alan aşacak",
    );
    expect(n(budget.querySelector("[data-finance-room-proposal]")?.textContent)).toBe(
      "Aralık 2026 için önerilen toplam 10.800 $. Apple Ads · Örnek uygulama A: 6.000 $ senin onayını bekliyor.",
    );
    // The legend never prints the warning percent (settings are owner-only, §11.1).
    expect(n(budget.textContent)).toContain("Uyarı sınırı geçildi");
    expect(n(budget.textContent)).not.toContain("%80");
    expect(linkIn(budget, "Bütçe'de aç")?.getAttribute("href")).toBe("/TES/finance/budget");
    expect(linkIn(budget, "Bütçeyi değiştir")?.getAttribute("href")).toBe("/TES/finance/budget?request=new");
  });

  it("lists the running campaigns with their 60-day value, verdict and suggestion in the server's order", async () => {
    await renderTab();
    await waitFor(() => expect(block("room-returns")).toBeTruthy());
    const returns = block("room-returns")!;
    expect(n(returns.textContent)).toContain("Hedef: 60 günde her 1 $ en az 1,00 $ geri gelsin.");
    const order = [...returns.querySelectorAll("[data-finance-return-row]")].map((row) => row.getAttribute("data-finance-return-row"));
    expect(order).toEqual(["camp-abd", "camp-korfez", "camp-tr", "camp-korfez-b", "camp-marka", CAMPAIGN_ITEM_ID, "area-mg"]);
    expect(cells(returnRow("camp-abd"))).toEqual([
      "ABD genel aramaÖrnek uygulama A · Apple Ads",
      "1.240 $",
      "0,58 $60 günde dönmüyor",
      "Zararda",
      "Karar bekliyorkartı gör",
    ]);
    expect(linkIn(returnRow("camp-abd"), "kartı gör")?.getAttribute("href")).toBe("/TES/decision-center/interaction/int-stop");
    expect(cells(returnRow("camp-korfez"))[2]).toBe("1,71 $23. günde geri döndü");
    expect(cells(returnRow("camp-korfez"))[4]).toBe("Devam");
    expect(cells(returnRow("camp-tr"))[3]).toBe("Sınırda");
    expect(cells(returnRow("camp-tr"))[4]).toBe("İzle");
    expect(cells(returnRow("camp-korfez-b"))).toEqual([
      "Körfez ülkeleriÖrnek uygulama B · Apple Ads",
      "930 $",
      "—9 gündür yayında · 7 günde 0,19 $",
      "Erken",
      "Beklehüküm 18 Oca tarihinde",
    ]);
    expect(cells(returnRow("camp-marka"))[0]).toBe("Marka aramalarıDikkatÖrnek uygulama A · Apple Ads");
    expect(cells(returnRow("camp-marka"))[4]).toBe("Devamdikkat: bir kısmı zaten gelirdi");
    expect(cells(returnRow(CAMPAIGN_ITEM_ID))).toEqual([
      "Örnek kampanya (Paperclip)Kampanya · Örnek uygulama A ve Örnek uygulama B",
      "410 $kampanyanın toplam maliyeti",
      "7,95 $1. günde geri döndü",
      "Erken",
      "Bekle",
    ]);
    expect(linkIn(returnRow(CAMPAIGN_ITEM_ID), "Örnek kampanya (Paperclip)")?.getAttribute("href")).toBe(
      `/TES/roadmap/${CAMPAIGN_ITEM_ID}?tab=money`,
    );
    expect(cells(returnRow("area-mg"))[2]).toBe("1,38 $tek tek ölçülemez · toplam yöntemle tahmini");
    expect(n(returns.querySelector("[data-finance-room-returns-summary]")?.textContent)).toBe(
      "Kasım 2026 · kampanyalara bağlı reklam harcaması 6.420 $ · 30 günde her 1 $ ortalama 1,05 $ getirdi · hükümler: 3 Kârlı, 1 Sınırda, 1 Zararda, 3 Erken",
    );
    expect(n(returns.querySelector('[data-finance-room-late="source-apple-b"]')?.textContent)).toBe(
      "Apple Ads · Örnek uygulama B verisi gecikti: 26–27 Kas eksik. Bu kaynağın kampanyalarında hüküm son gelen veriyle hesaplanıyor.",
    );
    expect(linkIn(returns, "Getiri'de aç")?.getAttribute("href")).toBe("/TES/finance/returns");
  });

  // Review 2 #16: an open stop card's bars use its campaign's area's own target, as the verdict and the card do.
  it("draws a stop card's bars against the campaign's area target", async () => {
    financeApi.areas.mockResolvedValue({
      areas: [
        {
          id: "area-a",
          key: "area-a",
          name: "Apple Ads · Örnek uygulama A",
          channel: "apple_ads",
          projectId: "project-a",
          projectName: "Örnek uygulama A",
          departmentId: null,
          returnMeasure: "campaign",
          returnTargetRatio: "1.2000",
          status: "active",
          sortOrder: 0,
          archivedAt: null,
          currentPlan: null,
        },
      ],
    });
    await renderTab();
    await waitFor(() => expect(container.querySelector('[data-finance-room-card="int-stop"] [role="img"]')).toBeTruthy());
    await waitFor(() =>
      expect(n(container.querySelector('[data-finance-room-card="int-stop"] [role="img"]')?.getAttribute("aria-label"))).toBe(
        "Her 1 $ için 7 günde 0,14 $, 30 günde 0,42 $, 60 günde 0,58 $ geldi. Hedef 1,20 $.",
      ),
    );
    expect(financeApi.areas).toHaveBeenCalledWith("company-1", { includeArchived: true });
    expect(container.querySelector("[data-finance-room-area-targets-failed]")).toBeNull();
  });

  it("says the stop cards' bars use the company target when the areas cannot be read", async () => {
    financeApi.areas.mockRejectedValue(new ApiError("boom", 500, { error: "boom" }));
    await renderTab();
    await waitFor(() => expect(container.querySelector("[data-finance-room-area-targets-failed]")).toBeTruthy());
    expect(n(container.querySelector("[data-finance-room-area-targets-failed]")?.textContent)).toBe(
      "Alanların kendi hedefleri okunamadı; çubuklar şirketin hedefine (1,00 $) göre çizildi.",
    );
  });

  // Review 2 decision C: after "Devam et" the table and the loss tile name the day the 14-day wait ends.
  it("names the day a Devam et wait ends in the table and on the loss tile", async () => {
    const view = sampleReturnsView();
    financeApi.returns.mockResolvedValue({
      ...view,
      rows: view.rows.map((row) =>
        row.id === "camp-abd"
          ? { ...row, decision: { linkId: "link-stop", interactionId: "int-stop", state: "rejected" as const, answer: "keep" as const, reopenAfter: "2099-12-12T12:00:00.000Z" } }
          : row,
      ),
    });
    await renderTab();
    await waitFor(() => expect(returnRow("camp-abd")).toBeTruthy());
    expect(cells(returnRow("camp-abd"))[4]).toMatch(/^İzle1[123] Ara tarihinde yeniden ölçülür$/);
    expect(tile("loss")).toMatch(/^Zararda duran harcama1\.240 \$ABD genel arama · 1[123] Ara tarihinde yeniden ölçülür$/);
    expect(n(container.textContent)).not.toContain("14 gün sonra");
  });

  // Review 2 #18: a losing row without a stop card (here a store page) is reviewed, never "Durdur".
  it("asks to review losing work that has no stop card", async () => {
    const view = sampleReturnsView();
    financeApi.returns.mockResolvedValue({ ...view, rows: view.rows.map((row) => (row.id === "area-mg" ? { ...row, verdict: "losing" as const } : row)) });
    await renderTab();
    await waitFor(() => expect(returnRow("area-mg")).toBeTruthy());
    expect(cells(returnRow("area-mg"))[4]).toBe("Gözden geçir");
    expect(returnRow("area-mg")?.querySelector("[data-finance-advice]")?.getAttribute("data-finance-advice")).toBe("review");
  });

  // Review 2 #17 (decision 6): a product the viewer may not read is named as such, never "bütün ürünler".
  it("names a product the viewer may not read as such, never as every product", async () => {
    const view = sampleReturnsView();
    financeApi.returns.mockResolvedValue({
      ...view,
      products: [
        { projectId: "project-a", name: null, rowCount: 5 },
        { projectId: "project-b", name: "Örnek uygulama B", rowCount: 3 },
      ],
    });
    await renderTab(DECIDER);
    await waitFor(() => expect(returnRow("camp-abd")).toBeTruthy());
    expect(cells(returnRow("camp-abd"))[0]).toBe("ABD genel aramagörme iznin olmayan bir ürün · Apple Ads");
    expect(cells(returnRow(CAMPAIGN_ITEM_ID))[0]).toBe("Örnek kampanya (Paperclip)Kampanya · Örnek uygulama B ve görme iznin olmayan bir ürün");
    expect(n(block("room-returns")?.textContent)).not.toContain("bütün ürünler");
  });

  it("offers \"Getiri'de aç\" only to a viewer who has the Getiri tab", async () => {
    await renderTab(financeAccess({ features: PHASE_2 }));
    await waitFor(() => expect(block("room-returns")).toBeTruthy());
    expect(linkIn(block("room-returns"), "Getiri'de aç")).toBeUndefined();
  });

  it("links the open money cards the viewer may answer to the Decision Center", async () => {
    await renderTab();
    await waitFor(() => expect(container.querySelector("[data-finance-room-card]")).toBeTruthy());
    const decisions = block("room-decisions")!;
    expect(n(decisions.querySelector("[data-finance-room-decisions-sub]")?.textContent)).toBe(
      "3 karar · Karar veren 1 veya Karar veren 2 ya da şirketin sahibi, ilk cevap geçerli",
    );
    const stop = decisions.querySelector<HTMLElement>('[data-finance-room-card="int-stop"]')!;
    expect(n(stop.textContent)).toContain("Örnek uygulama A · ABD genel arama reklamı durdurulsun mu?");
    expect(stop.querySelector('[role="img"]')?.getAttribute("aria-label")?.replace(/ /g, " ")).toBe(
      "Her 1 $ için 7 günde 0,14 $, 30 günde 0,42 $, 60 günde 0,58 $ geldi. Hedef 1,00 $.",
    );
    expect(linkIn(stop, "Karar merkezinde aç")?.getAttribute("href")).toBe("/TES/decision-center/interaction/int-stop");
    const budgetCards = decisions.querySelector<HTMLElement>("[data-finance-room-budget-cards]")!;
    const hrefs = [...budgetCards.querySelectorAll("a")].map((anchor) => anchor.getAttribute("href")).sort();
    expect(hrefs).toEqual(["/TES/decision-center/interaction/int-a-req", "/TES/decision-center/interaction/int-b-over"]);
    // The room's other marketing card is not a money card.
    expect(n(decisions.textContent)).not.toContain("Black Friday bildirimi gitsin mi?");
    // No answer buttons on the tab (H10): every card opens in the Decision Center.
    expect(buttonIn(decisions, "Durdur")).toBeUndefined();
  });

  // Phase-2 integration: a stop card whose campaign has no row in the viewed month is found through its decision link.
  it("lists an open stop card that the month's returns rows do not name, from its decision link", async () => {
    departmentsApi.decisionCenter.mockResolvedValue({
      companyId: "company-1",
      view: "all",
      items: [
        ...moneyDecisionItems(),
        makeDecision({
          subjectId: "int-stop-quiet",
          category: "marketing",
          department: { id: "room-mkt", key: "pazarlama", name: "Pazarlama ve büyüme", color: null },
          card: { question: "Örnek uygulama A · Örnek kampanya 2 reklamı durdurulsun mu?", what: "", why: "", ifYes: "", ifNo: "" },
          viewerCanAnswer: true,
        }),
      ],
      counts: { mine: 5, all: 5, byDepartment: { pazarlama: 3 }, unrouted: 2 },
    });
    financeApi.decisionLink.mockImplementation(async (_companyId: string, interactionId: string) => {
      if (interactionId === "int-stop-quiet") return stopBlock({ ratios: { d7: "0.2000", d30: "0.4000", d60: "0.6000" } });
      throw new ApiError("Not found", 404, { error: "Not found" });
    });
    await renderTab();
    await waitFor(() => expect(container.querySelector('[data-finance-room-card="int-stop-quiet"]')).toBeTruthy());
    // Only the marketing cards no returns row names are read: never the known stop card or the budget cards.
    expect(financeApi.decisionLink.mock.calls.map((call) => call[1]).sort()).toEqual(["int-other", "int-stop-quiet"]);
    const quiet = container.querySelector<HTMLElement>('[data-finance-room-card="int-stop-quiet"]')!;
    // The figures frozen on the card when it opened stand in for the missing row.
    expect(n(quiet.querySelector('[role="img"]')?.getAttribute("aria-label"))).toBe(
      "Her 1 $ için 7 günde 0,20 $, 30 günde 0,40 $, 60 günde 0,60 $ geldi. Hedef 1,00 $.",
    );
    expect(linkIn(quiet, "Karar merkezinde aç")?.getAttribute("href")).toBe("/TES/decision-center/interaction/int-stop-quiet");
    const decisions = block("room-decisions")!;
    expect(n(decisions.querySelector("[data-finance-room-decisions-sub]")?.textContent)).toContain("4 karar");
    expect(n(decisions.textContent)).not.toContain("Black Friday bildirimi gitsin mi?");
    expect(decisions.querySelector("[data-finance-room-link-error]")).toBeNull();
  });

  it("waits for the returns before it reads a marketing card's link", async () => {
    let release: (value: unknown) => void = () => undefined;
    financeApi.returns.mockImplementation(() => new Promise((resolve) => (release = resolve)));
    await renderTab();
    await waitFor(() => expect(container.querySelector("[data-finance-room-card]")).toBeNull());
    await waitFor(() => expect(departmentsApi.decisionCenter).toHaveBeenCalled());
    await settle();
    expect(financeApi.decisionLink).not.toHaveBeenCalled();
    await act(async () => release(sampleReturnsView()));
    await waitFor(() => expect(financeApi.decisionLink).toHaveBeenCalledWith("company-1", "int-other"));
    // The returns row names the known stop card, so its link is never read.
    expect(financeApi.decisionLink).not.toHaveBeenCalledWith("company-1", "int-stop");
  });

  it("still names the open stop cards through their links while the returns cannot be read", async () => {
    financeApi.returns.mockRejectedValue(new ApiError("Server", 500, { error: "Server" }));
    financeApi.decisionLink.mockImplementation(async (_companyId: string, interactionId: string) => {
      if (interactionId === "int-stop") return stopBlock();
      throw new ApiError("Not found", 404, { error: "Not found" });
    });
    await renderTab();
    await waitFor(() => expect(container.querySelector('[data-finance-room-card="int-stop"]')).toBeTruthy());
    expect(n(container.querySelector('[data-finance-room-card="int-stop"] [role="img"]')?.getAttribute("aria-label"))).toBe(
      "Her 1 $ için 7 günde 0,14 $, 30 günde 0,42 $, 60 günde 0,58 $ geldi. Hedef 1,00 $.",
    );
    expect(block("room-returns")?.hasAttribute("data-finance-failed")).toBe(true);
  });

  it("says when a marketing card's decision link cannot be read, and reads it again on retry", async () => {
    financeApi.decisionLink.mockRejectedValue(new ApiError("Server", 500, { error: "Server" }));
    await renderTab();
    await waitFor(() => expect(block("room-decisions")?.querySelector("[data-finance-room-link-error]")).toBeTruthy());
    const failure = block("room-decisions")!.querySelector<HTMLElement>("[data-finance-room-link-error]")!;
    expect(n(failure.textContent)).toContain("Bir pazarlama kartının durdurma kartı olup olmadığı okunamadı");
    expect(n(failure.textContent)).toContain("Kart Karar merkezinde görünür.");
    // The known stop card is still listed.
    expect(container.querySelector('[data-finance-room-card="int-stop"]')).toBeTruthy();
    financeApi.decisionLink.mockRejectedValue(new ApiError("Not found", 404, { error: "Not found" }));
    const calls = financeApi.decisionLink.mock.calls.length;
    await act(async () => buttonIn(failure, "Tekrar dene")!.click());
    await waitFor(() => expect(financeApi.decisionLink.mock.calls.length).toBeGreaterThan(calls));
    await waitFor(() => expect(block("room-decisions")?.querySelector("[data-finance-room-link-error]")).toBeNull());
  });

  it("says so when no money decision waits for the viewer", async () => {
    departmentsApi.decisionCenter.mockResolvedValue({
      companyId: "company-1",
      view: "all",
      items: [],
      counts: { mine: 0, all: 0, byDepartment: {}, unrouted: 0 },
    });
    await renderTab();
    await waitFor(() => expect(n(block("room-decisions")?.querySelector("[data-finance-room-decisions-sub]")?.textContent)).toBe("Bekleyen para kararın yok"));
    expect(container.querySelector("[data-finance-room-card]")).toBeNull();
    expect(container.querySelector("[data-finance-room-budget-cards]")).toBeNull();
  });

  it("words the tab for a marketing decider: no budget cards of the owner, a request instead of a change", async () => {
    departmentsApi.decisionCenter.mockResolvedValue({
      companyId: "company-1",
      view: "all",
      items: moneyDecisionItems().map((item) => (item.category === "budget" ? { ...item, viewerCanAnswer: false } : item)),
      counts: { mine: 2, all: 4, byDepartment: { pazarlama: 2 }, unrouted: 2 },
    });
    await renderTab(DECIDER);
    await waitFor(() => expect(container.querySelector("[data-finance-room-card]")).toBeTruthy());
    expect(n(block("room-decisions")?.querySelector("[data-finance-room-decisions-sub]")?.textContent)).toBe(
      "1 karar · Karar veren 1 veya Karar veren 2 ya da şirketin sahibi, ilk cevap geçerli",
    );
    expect(container.querySelector("[data-finance-room-budget-cards]")).toBeNull();
    expect(linkIn(block("room-budget"), "Bütçe isteği")?.getAttribute("href")).toBe("/TES/finance/budget?request=new");
    expect(n(block("room-budget")?.querySelector("[data-finance-room-proposal]")?.textContent)).toContain(
      "Apple Ads · Örnek uygulama A: 6.000 $ şirketin sahibinin onayını bekliyor.",
    );
    expect(n(block("room-whats-here")?.textContent)).toContain("Şirketin toplam kâr-zararını yalnız sahip görür.");
    expect(linkIn(block("room-whats-here"), "Genel bakışı aç")).toBeUndefined();
    const who = block("room-who")!;
    expect(n(who.querySelector('[data-finance-room-who="budget"]')?.textContent)).toBe(
      "Bütçeyi onaylarŞirketin sahibi. Bütçe isteğin ona kart olarak gider.",
    );
    expect(n(who.querySelector('[data-finance-room-who="marketing"]')?.textContent)).toBe(
      "Pazarlama kararını verirKarar veren 1 veya Karar veren 2. İlk cevap geçerli; şirketin sahibi de cevaplayabilir.",
    );
    expect(n(who.querySelector('[data-finance-room-who="numbers"]')?.textContent)).toContain("her sabah 05:00 UTC saatinde gönderir.");
  });

  it("explains the verdicts with the company's thresholds and this month's counts", async () => {
    await renderTab();
    await waitFor(() => expect(block("room-verdicts")).toBeTruthy());
    const verdicts = block("room-verdicts")!;
    const rows = [...verdicts.querySelectorAll("[data-finance-room-verdict]")].map((row) => n(row.textContent));
    expect(rows).toEqual([
      "Kârlı60 günde 1,00 $ ve üstü3",
      "Sınırda0,80 $ ve üstü, 1,00 $ altı1",
      "Zararda0,80 $ altı1",
      "ErkenKampanya 30 günden yeniyse, harcaması 200 $ altındaysa ya da 60 günlük değeri henüz yoksa3",
    ]);
    expect(n(verdicts.textContent)).toContain("Sağdaki sayı: Kasım 2026 içinde o hükümde kaç iş var.");
    expect(n(block("room-who")?.querySelector('[data-finance-room-who="budget"]')?.textContent)).toBe(
      "Bütçeyi onaylarSen (şirketin sahibi). Bütçe istekleri sana kart olarak gelir.",
    );
  });

  it("reads a past month from the period picker's address, without the elapsed tick or a proposal", async () => {
    await renderTab(OWNER, "/TES/rooms/pazarlama?tab=money&month=2026-10");
    await waitFor(() => expect(block("room-budget")).toBeTruthy());
    expect(financeApi.budgets).toHaveBeenCalledWith("company-1", "2026-10");
    expect(financeApi.returns).toHaveBeenCalledWith("company-1", "2026-10");
    expect(tile("spent")).toBe("Ekim 2026 harcaması3.620 $3.500 $ planın %103 kadarı");
    expect(tile("forecast")).toBe("Ay sonu3.620 $plan 3.500 $ · 1 alan bütçesini aştı");
    expect(n(block("room-budget")?.querySelector("h2")?.textContent)).toBe("Ekim 2026 bütçesi");
    expect(n(area("area-a")?.querySelector("[data-finance-room-area-forecast]")?.textContent)).toBe("Ay sonu 3.620 $");
    expect(area("area-a")?.querySelector("[data-finance-bar-marker]")).toBeNull();
    expect(block("room-budget")?.querySelector("[data-finance-room-proposal]")).toBeNull();
    expect(n(block("room-returns")?.querySelector("[data-finance-room-no-rows]")?.textContent)).toBe("Ekim 2026 içinde harcaması olan kampanya yok.");
    expect(linkIn(block("room-budget"), "Bütçe'de aç")?.getAttribute("href")).toBe("/TES/finance/budget?month=2026-10");
    expect(linkIn(block("room-returns"), "Getiri'de aç")?.getAttribute("href")).toBe("/TES/finance/returns?month=2026-10");
    expect(location).toBe("/TES/rooms/pazarlama?tab=money&month=2026-10");
  });

  // Review 2 #19: a failed GET /budgets says so in the two budget tiles, with a retry, never "Yükleniyor…" for good.
  it("says in the budget tiles that the budget could not be read, and reads it again from there", async () => {
    financeApi.budgets.mockRejectedValueOnce(new ApiError("boom", 500, { error: "boom" }));
    await renderTab();
    await waitFor(() => expect(container.querySelector('[data-finance-block="room-budget"][data-finance-failed]')).toBeTruthy());
    expect(tile("spent")).toBe("Bu ay harcanan—Bütçe okunamadıTekrar dene");
    expect(tile("forecast")).toBe("Ay sonu tahmini—Bütçe okunamadı");
    expect(tile("spent")).not.toContain("Yükleniyor");
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-finance-tile="spent"] [data-finance-tile-retry="budget"]')!.click();
    });
    await waitFor(() => expect(tile("spent")).toBe("Bu ay harcanan7.150 $9.100 $ planın %79 kadarı"));
    expect(tile("forecast")).toBe("Ay sonu tahmini8.097 $plan 9.100 $ · 2 alan bütçesini aşacak");
    expect(container.querySelector("[data-finance-tile-retry]")).toBeNull();
  });

  it("shows each failed read on its own with the code's text, and reads it again on retry", async () => {
    financeApi.budgets.mockRejectedValueOnce(new ApiError("disabled", 409, { error: "disabled", code: "business_finance_disabled" }));
    financeApi.returns.mockRejectedValue(new ApiError("forbidden", 403, { error: "forbidden", code: "business_finance_forbidden" }));
    departmentsApi.decisionCenter.mockRejectedValueOnce(new ApiError("boom", 500, { error: "boom" }));
    await renderTab();
    await waitFor(() => expect(container.querySelector('[data-finance-block="room-budget"][data-finance-failed]')).toBeTruthy());
    const failedBudget = block("room-budget")!;
    expect(n(failedBudget.textContent)).toContain("Bütçe okunamadı");
    expect(n(failedBudget.textContent)).toContain("Finans bu şirkette kapalı.");
    await waitFor(() => expect(container.querySelector('[data-finance-block="room-returns"][data-finance-failed]')).toBeTruthy());
    expect(n(block("room-returns")?.textContent)).toContain("Finans'ta bunu yapma iznin yok.");
    expect(tile("return30")).toBe("30 günde her 1 $ ortalama—Getiri okunamadı");
    expect(tile("loss")).toBe("Zararda duran harcama—Getiri okunamadı");
    await waitFor(() => expect(n(block("room-decisions")?.textContent)).toContain("Kararlar okunamadı: İstek tamamlanamadı (hata 500)."));

    await act(async () => {
      buttonIn(failedBudget, "Tekrar dene")!.click();
    });
    await waitFor(() => expect(container.querySelector('[data-finance-block="room-budget"][data-finance-failed]')).toBeNull());
    expect(tile("spent")).toBe("Bu ay harcanan7.150 $9.100 $ planın %79 kadarı");
    // Stop cards are known from the returns rows; while returns fail, only the budget cards can be named.
    await act(async () => {
      buttonIn(block("room-decisions"), "Tekrar dene")!.click();
    });
    await waitFor(() => expect(container.querySelector("[data-finance-room-budget-cards]")).toBeTruthy());
    expect(container.querySelector("[data-finance-room-card]")).toBeNull();
  });
});
