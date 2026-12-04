// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BUSINESS_FINANCE_FEATURES, type BusinessBudgetsView, type DecisionCenterItem } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceOverviewPage } from "../../../pages/departments/finance/FinanceOverviewPage";
import { financeAccess } from "./finance-test-fixtures";
import { FINANCE_PHONE_MEDIA_QUERY } from "./overview-model";
import { OTHER_CARD, OVERRUN_CARD, REQUEST_CARD, decisionItem, emptySummary, sampleBudgets, sampleSummary } from "./overview-test-fixtures";
import { sampleReturnsView, stopBlock } from "./history-test-fixtures";
import { sampleForecastView } from "./forecast-test-fixtures";

/**
 * Fork (finance): Genel bakış below 768 px (doc §11.1, draft TelefonFinans): the segmented "Özet · Kararlar", the
 * profit card, the marketing budget with the area that fills soonest, the money cards of Finans that wait for the
 * viewer (each opening its Decision Center card), and the refusals of each read. No answer buttons, "Geri al" or
 * "Başka tutar yaz" on the phone (answers stay in the Decision Center, doc §11.4).
 */

// Fork (finance, phase 2): `returns` is Getiri's read, used by the phone once returns ship.
// Fork (finance) plan 2026-12-04 Faz 3: `forecastReturns` feeds the phone's three forecast numbers.
const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  summary: vi.fn(),
  budgets: vi.fn(),
  enable: vi.fn(),
  returns: vi.fn(),
  decisionLink: vi.fn(),
  forecastReturns: vi.fn(),
}));
const departments = vi.hoisted(() => ({ decisionCenter: vi.fn() }));
const setBreadcrumbs = vi.hoisted(() => vi.fn());
const media = vi.hoisted(() => ({ phone: true }));

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/api/departments", () => ({ departmentsApi: departments }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Örnek şirket" },
    companies: [{ id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" }],
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let budgets: BusinessBudgetsView;
let centerItems: DecisionCenterItem[];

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

async function renderPage(entry = "/TES/finance/overview") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/:companyPrefix/finance/overview" element={<FinanceOverviewPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

/** Text with the no-break space between an amount and "$" (doc §3.3) read as a plain space. */
const content = (node: Node | null | undefined) => (node?.textContent ?? "").replace(/ /g, " ");
const phone = (part: string) => container.querySelector<HTMLElement>(`[data-finance-phone="${part}"]`);
const tab = (key: string) => container.querySelector<HTMLButtonElement>(`[data-finance-phone-tab="${key}"]`);
const panel = () => container.querySelector<HTMLElement>("[data-finance-phone-panel]");

describe("Finans › Genel bakış on a phone", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    media.phone = true;
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => ({
        matches: query === FINANCE_PHONE_MEDIA_QUERY ? media.phone : false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    budgets = sampleBudgets();
    centerItems = [
      decisionItem(OVERRUN_CARD, { deadlineAt: "2020-11-28T09:00:00.000Z" }),
      decisionItem(REQUEST_CARD, {
        card: {
          question: "Apple Ads · Örnek uygulama B Aralık bütçesi 2.500 $'dan 3.000 $'a çıksın mı?",
          what: "Aylık bütçe 3.000 $ olur.",
          why: "Kampanyalar günlük tavana takılıyor.",
          ifYes: "Aralık planı 3.000 $ olur.",
          ifNo: "Aralık bütçesi 2.500 $ kalır.",
        },
      }),
      // A card of another part of the company is not a money decision of Finans.
      decisionItem(OTHER_CARD, { category: "technical", card: { question: "Sunucu yükseltilsin mi?", what: "", why: "", ifYes: "", ifNo: "" } }),
    ];
    financeApi.access.mockReset().mockResolvedValue(financeAccess());
    financeApi.summary.mockReset().mockImplementation(async () => sampleSummary());
    financeApi.budgets.mockReset().mockImplementation(async () => budgets);
    financeApi.enable.mockReset();
    financeApi.returns.mockReset().mockResolvedValue(sampleReturnsView());
    financeApi.forecastReturns.mockReset().mockResolvedValue(sampleForecastView());
    // A marketing card without a finance link (404) is not a money card.
    financeApi.decisionLink.mockReset().mockRejectedValue(new ApiError("Not found", 404, { error: "Not found" }));
    departments.decisionCenter.mockReset().mockImplementation(async () => ({
      companyId: "company-1",
      view: "mine",
      items: centerItems,
      counts: { mine: centerItems.length, all: centerItems.length, byDepartment: {}, unrouted: 0 },
    }));
    setBreadcrumbs.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
    delete (window as { matchMedia?: unknown }).matchMedia;
  });

  it("opens on the summary: the profit card, the marketing budget and what needs attention", async () => {
    // Phase 1's summary (no Getiri block yet), whatever the build's flag.
    financeApi.access.mockResolvedValue(financeAccess({ features: { ...BUSINESS_FINANCE_FEATURES, returns: false } }));
    await renderPage();
    await waitFor(() => expect(phone("profit")).not.toBeNull());
    expect(container.querySelector("[data-finance-phone-summary]")).not.toBeNull();
    // The desktop blocks are not drawn on a phone.
    expect(container.querySelector('[data-finance-block="breakdown"]')).toBeNull();
    expect(tab("summary")?.getAttribute("aria-selected")).toBe("true");
    expect(tab("decisions")?.getAttribute("aria-selected")).toBe("false");
    expect(panel()?.getAttribute("aria-labelledby")).toBe(tab("summary")?.id);

    const profit = content(phone("profit"));
    expect(profit).toContain("Kâr · Kasım, 27 gün");
    expect(profit).toContain("Ekim ayının aynı gününe göre");
    expect(profit).toContain("+%17");
    expect(profit).toContain("11.200 $");
    expect(profit).toContain("kâr marjı %43");
    expect(phone("profit")?.querySelector("[data-finance-month-certainty]")?.textContent).toBe("Tahmini · ay kapanınca kesinleşir");
    expect(content(phone("income"))).toContain("26.110 $");
    expect(content(phone("expense"))).toContain("14.910 $");

    await waitFor(() => expect(content(phone("budget"))).toContain("7.150 $"));
    const budget = content(phone("budget"));
    expect(budget).toContain("Pazarlama bütçesi");
    expect(budget).toContain("/ 9.100 $ harcandı");
    expect(budget).toContain("Ay sonu tahmini 8.097 $");
    expect(phone("budget")?.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Bütçenin %79 kadarı harcandı");
    expect(phone("budget")?.querySelector("[data-finance-budget-tone]")?.getAttribute("data-finance-budget-tone")).toBe("neutral");
    // The area that fills soonest, with the other one counted.
    expect(content(phone("budget-alert"))).toContain("Apple Ads · Örnek uygulama B 29 Kas tarihinde dolacak · +1 alan daha");
    expect(financeApi.budgets).toHaveBeenCalledWith("company-1", null);

    expect(container.querySelector('[data-finance-block="attention"]')?.textContent).toContain("Dikkat isteyenler");
    for (const gone of ["Değerler örnektir", "Geri al", "Başka tutar yaz", "Getiri"]) {
      expect(content(container), gone).not.toContain(gone);
    }
  });

  it("lists the viewer's money cards of Finans under Kararlar, each opening its Decision Center card", async () => {
    await renderPage();
    await waitFor(() => expect(tab("decisions")?.textContent).toContain("2"));
    expect(tab("decisions")?.textContent).toContain("2 bekleyen karar");
    await act(async () => tab("decisions")!.click());
    expect(tab("decisions")?.getAttribute("aria-selected")).toBe("true");
    await waitFor(() => expect(container.querySelector("[data-finance-card]")).not.toBeNull());
    expect(content(phone("decisions-intro"))).toBe("2 para kararı seni bekliyor");
    const cards = [...container.querySelectorAll<HTMLAnchorElement>("[data-finance-card]")];
    expect(cards.map((card) => card.getAttribute("data-finance-card"))).toEqual([OVERRUN_CARD, REQUEST_CARD]);
    expect(cards[0]?.getAttribute("href")).toBe(`/TES/decision-center/interaction/${OVERRUN_CARD}`);
    expect(content(cards[0])).toContain("Apple Ads · Örnek uygulama A bütçesi ay bitmeden dolacak: 140 $ ek verilsin mi?");
    expect(content(cards[0])).toContain("Bütçe ve para");
    expect(content(cards[0])).toContain("Cevap bekleniyor:");
    expect(content(cards[1])).toContain("Aylık bütçe 3.000 $ olur.");
    expect(content(container)).not.toContain("Sunucu yükseltilsin mi?");
    expect(content(container)).toContain("Kart Karar merkezinde açılır; cevabını orada verirsin.");
    // No answer is given on the phone: the buttons stay in the Decision Center card.
    expect(container.querySelector("[data-finance-phone-panel] button")).toBeNull();
    expect(departments.decisionCenter).toHaveBeenCalledWith("company-1", "mine");
  });

  it("words a past month's budget as a result and opens Bütçe on that month (review 1b #20)", async () => {
    const sample = sampleBudgets();
    budgets = {
      ...sample,
      month: "2026-10",
      daysInMonth: 31,
      daysElapsed: 31,
      monthElapsedPercent: "100",
      areas: sample.areas.slice(0, 1).map((area) => ({ ...area, filled: true, fillDay: "2026-10-25", openLinks: [] })),
    };
    await renderPage("/TES/finance/overview?month=2026-10");
    await waitFor(() => expect(phone("budget-alert")).not.toBeNull());
    expect(financeApi.budgets).toHaveBeenCalledWith("company-1", "2026-10");
    const budget = content(phone("budget"));
    expect(budget).toContain("Ay sonu 8.097 $");
    expect(budget).not.toContain("Ay sonu tahmini");
    expect(content(phone("budget-alert"))).toContain("Apple Ads · Örnek uygulama A 25 Eki tarihinde doldu");
    expect(content(phone("budget-alert"))).not.toContain("dolacak");
    expect(container.querySelector('[data-finance-phone="open-budget"]')?.getAttribute("href")).toBe("/TES/finance/budget?month=2026-10");
  });

  it("moves to Kararlar from the budget line when the area's overrun card waits", async () => {
    budgets = { ...sampleBudgets(), areas: sampleBudgets().areas.slice(0, 1) };
    await renderPage();
    await waitFor(() => expect(container.querySelector('[data-finance-phone="decide"]')).not.toBeNull());
    expect(content(phone("budget-alert"))).toContain("Apple Ads · Örnek uygulama A 30 Kas tarihinde dolacak");
    await act(async () => container.querySelector<HTMLButtonElement>('[data-finance-phone="decide"]')!.click());
    expect(tab("decisions")?.getAttribute("aria-selected")).toBe("true");
    await waitFor(() => expect(container.querySelector(`[data-finance-card="${OVERRUN_CARD}"]`)).not.toBeNull());
  });

  it("switches the views with the arrow keys", async () => {
    await renderPage();
    await waitFor(() => expect(tab("summary")).not.toBeNull());
    await act(async () => {
      tab("summary")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(tab("decisions")?.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab("decisions"));
    await act(async () => {
      tab("decisions")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    });
    expect(tab("summary")?.getAttribute("aria-selected")).toBe("true");
  });

  it("says when no money decision waits", async () => {
    centerItems = [decisionItem(OTHER_CARD, { category: "technical" })];
    await renderPage();
    await waitFor(() => expect(tab("decisions")).not.toBeNull());
    await act(async () => tab("decisions")!.click());
    await waitFor(() => expect(phone("decisions-intro")).not.toBeNull());
    expect(content(phone("decisions-intro"))).toBe("Sende bekleyen para kararı yok.");
    expect(container.querySelector("[data-finance-card]")).toBeNull();
  });

  it("shows each refused read with its code's text", async () => {
    financeApi.budgets.mockRejectedValue(new ApiError("Forbidden", 403, { error: "Forbidden", code: "business_finance_forbidden" }));
    departments.decisionCenter.mockRejectedValue(new ApiError("Server", 500, { error: "Server" }));
    await renderPage();
    await waitFor(() => expect(content(phone("budget"))).toContain("Bütçe yüklenemedi: Finans'ta bunu yapma iznin yok."));
    await act(async () => tab("decisions")!.click());
    await waitFor(() => expect(content(panel())).toContain("Kararlar yüklenemedi:"));
    expect(content(panel())).toContain("hata 500");
  });

  it("says that money cards may be missing when the budgets cannot be read", async () => {
    financeApi.budgets.mockRejectedValue(new ApiError("Server", 503, { error: "Server" }));
    await renderPage();
    await waitFor(() => expect(tab("decisions")).not.toBeNull());
    await act(async () => tab("decisions")!.click());
    await waitFor(() => expect(content(panel())).toContain("Bütçe yüklenemedi:"));
    // The overrun card still comes through the attention items.
    await waitFor(() => expect(container.querySelector(`[data-finance-card="${OVERRUN_CARD}"]`)).not.toBeNull());
    expect(container.querySelector(`[data-finance-card="${REQUEST_CARD}"]`)).toBeNull();
  });

  it("says why an empty month is empty instead of a profit card of zeros", async () => {
    financeApi.summary.mockImplementation(async () => emptySummary());
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-empty]")).not.toBeNull());
    expect(container.querySelector("[data-finance-empty]")?.getAttribute("data-finance-empty")).toBe("noData");
    expect(phone("profit")).toBeNull();
    expect(phone("budget")).not.toBeNull();
  });

  it("shows the desktop page again at a wider width", async () => {
    media.phone = false;
    await renderPage();
    await waitFor(() => expect(container.querySelector('[data-finance-block="breakdown"]')).not.toBeNull());
    expect(container.querySelector("[data-finance-phone-summary]")).toBeNull();
    expect(financeApi.budgets).not.toHaveBeenCalled();
    expect(departments.decisionCenter).not.toHaveBeenCalled();
  });

  it("adds the Getiri block once returns ship, and counts an open stop card among the money cards", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ features: { ...BUSINESS_FINANCE_FEATURES, returns: true } }));
    centerItems = [
      ...centerItems,
      decisionItem("int-stop", {
        category: "marketing",
        card: { question: "Örnek uygulama A · Örnek kampanya 2 reklamı durdurulsun mu?", what: "Kampanya durur.", why: "", ifYes: "", ifNo: "" },
      }),
    ];
    await renderPage();
    await waitFor(() => expect(phone("returns")?.querySelector("[data-finance-phone-verdicts]")).toBeTruthy());
    expect(financeApi.returns).toHaveBeenCalledWith("company-1", null);
    const returns = content(phone("returns"));
    expect(returns).toContain("Getiri");
    expect(returns).toContain("30 günde her 1 $ ortalama 1,05 $ getirdi");
    expect([...phone("returns")!.querySelectorAll("[data-finance-verdict-count]")].map((pill) => pill.textContent)).toEqual([
      "3 Kârlı",
      "1 Sınırda",
      "1 Zararda",
      "3 Erken",
    ]);
    expect(returns).toContain("Örnek kampanya 2 · Örnek uygulama A60 günde her 1 $ → 0,58 $Zararda");
    // The block sits under the budget, above what needs attention.
    const order = [...panel()!.children].map((child) => child.getAttribute("data-finance-phone") ?? child.tagName.toLowerCase());
    expect(order.indexOf("budget")).toBeLessThan(order.indexOf("returns"));

    // The open stop card of the returns rows waits for the viewer under Kararlar.
    await waitFor(() => expect(tab("decisions")?.textContent).toContain("3"));
    await act(async () => tab("decisions")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-card="int-stop"]')).not.toBeNull());
    expect(content(container.querySelector('[data-finance-card="int-stop"]'))).toContain("Pazarlama");
  });

  // Phase-2 integration: a stop card whose campaign has no returns row this month is found through its decision link.
  it("counts an open stop card that the month's returns rows do not name, from its decision link", async () => {
    centerItems = [
      ...centerItems,
      decisionItem("int-stop-quiet", {
        category: "marketing",
        card: { question: "Örnek uygulama B · Örnek kampanya 7 reklamı durdurulsun mu?", what: "Kampanya durur.", why: "", ifYes: "", ifNo: "" },
      }),
      decisionItem("int-marketing-other", {
        category: "marketing",
        card: { question: "Bildirim gitsin mi?", what: "", why: "", ifYes: "", ifNo: "" },
      }),
    ];
    financeApi.decisionLink.mockImplementation(async (_companyId: string, interactionId: string) => {
      if (interactionId === "int-stop-quiet") return stopBlock({ campaignName: "Örnek kampanya 7" });
      throw new ApiError("Not found", 404, { error: "Not found" });
    });
    await renderPage();
    await waitFor(() => expect(financeApi.decisionLink).toHaveBeenCalledWith("company-1", "int-stop-quiet"));
    await act(async () => tab("decisions")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-card="int-stop-quiet"]')).not.toBeNull());
    // A marketing card without a finance link stays out.
    expect(container.querySelector('[data-finance-card="int-marketing-other"]')).toBeNull();
    expect(container.querySelector("[data-finance-phone-link-error]")).toBeNull();
  });

  // Phase-2 integration: a Paperclip campaign's own budget request is not in `GET /budgets` (areas only).
  it("counts a campaign's budget request from its decision link, and leaves other budget cards out", async () => {
    centerItems = [
      ...centerItems,
      decisionItem("int-campaign-budget", {
        card: { question: "Örnek kampanya kampanyası için bütçe 800 $ olsun mu?", what: "Kampanya bütçesi 800 $ olur.", why: "", ifYes: "", ifNo: "" },
      }),
      decisionItem("int-budget-other", { card: { question: "Yazılım aboneliği alınsın mı?", what: "", why: "", ifYes: "", ifNo: "" } }),
    ];
    financeApi.decisionLink.mockImplementation(async (_companyId: string, interactionId: string) => {
      if (interactionId === "int-campaign-budget") return { linkId: "link-campaign", kind: "budget_request", state: "open" };
      throw new ApiError("Not found", 404, { error: "Not found" });
    });
    await renderPage();
    await waitFor(() => expect(financeApi.decisionLink).toHaveBeenCalledWith("company-1", "int-campaign-budget"));
    // The area cards `GET /budgets` names are never read again.
    expect(financeApi.decisionLink).not.toHaveBeenCalledWith("company-1", OVERRUN_CARD);
    expect(financeApi.decisionLink).not.toHaveBeenCalledWith("company-1", REQUEST_CARD);
    await act(async () => tab("decisions")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-card="int-campaign-budget"]')).not.toBeNull());
    expect(container.querySelector('[data-finance-card="int-budget-other"]')).toBeNull();
    expect(content(phone("decisions-intro"))).toBe("3 para kararı seni bekliyor");
    expect(container.querySelector("[data-finance-phone-budget-link-error]")).toBeNull();
  });

  it("says when a budget card's link could not be read", async () => {
    centerItems = [...centerItems, decisionItem("int-campaign-budget")];
    financeApi.decisionLink.mockRejectedValue(new ApiError("Boom", 500, { error: "Boom" }));
    await renderPage();
    await waitFor(() => expect(tab("decisions")).toBeTruthy());
    await act(async () => tab("decisions")!.click());
    await waitFor(() => expect(container.querySelector("[data-finance-phone-budget-link-error]")).not.toBeNull());
    expect(content(container.querySelector("[data-finance-phone-budget-link-error]"))).toContain(
      "Bir bütçe kartının kampanya bütçesi isteği olup olmadığı okunamadı",
    );
  });

  it("waits for Getiri's read before it reads a marketing card's link", async () => {
    // A stop card only the returns rows name (no attention item or budget link names it).
    const view = sampleReturnsView();
    view.rows = view.rows.map((row) =>
      row.decision?.interactionId === "int-stop" ? { ...row, decision: { ...row.decision, interactionId: "int-stop-row" } } : row,
    );
    centerItems = [
      ...centerItems,
      decisionItem("int-stop-row", {
        category: "marketing",
        card: { question: "Örnek uygulama A · Örnek kampanya 2 reklamı durdurulsun mu?", what: "", why: "", ifYes: "", ifNo: "" },
      }),
    ];
    let release: (value: unknown) => void = () => undefined;
    financeApi.returns.mockImplementation(() => new Promise((resolve) => (release = resolve)));
    await renderPage();
    await waitFor(() => expect(departments.decisionCenter).toHaveBeenCalled());
    await waitFor(() => expect(phone("profit")).not.toBeNull());
    await settle();
    expect(financeApi.decisionLink).not.toHaveBeenCalled();
    await act(async () => release(view));
    await waitFor(() => expect(phone("returns")?.querySelector("[data-finance-phone-verdicts]")).toBeTruthy());
    // The returns row names the stop card, so its link is never read; it still counts under Kararlar.
    expect(financeApi.decisionLink).not.toHaveBeenCalledWith("company-1", "int-stop-row");
    await act(async () => tab("decisions")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-card="int-stop-row"]')).not.toBeNull());
  });

  it("reads no returns before they ship", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ features: { ...BUSINESS_FINANCE_FEATURES, returns: false } }));
    await renderPage();
    await waitFor(() => expect(phone("profit")).not.toBeNull());
    await waitFor(() => expect(content(phone("budget"))).toContain("7.150 $"));
    expect(phone("returns")).toBeNull();
    expect(financeApi.returns).not.toHaveBeenCalled();
    // Fork (finance) plan 2026-12-04 Faz 3: nor the 1-year forecast.
    expect(phone("forecast")).toBeNull();
    expect(financeApi.forecastReturns).not.toHaveBeenCalled();
  });

  // Fork (finance) plan 2026-12-04 Faz 3 (plan §6 "Telefon özeti"): the same three numbers as the desktop.
  it("shows the 1-year forecast's three numbers: expected ROAS, expected profit and the campaigns per decision", async () => {
    await renderPage();
    await waitFor(() => expect(phone("forecast")?.querySelector('[data-finance-phone-forecast="roas"]')).toBeTruthy());
    expect(financeApi.forecastReturns).toHaveBeenCalledWith("company-1", null);
    const block = phone("forecast")!;
    expect(content(block.querySelector("h2"))).toBe("1 yıllık tahmin");
    expect(content(block.querySelector('[data-finance-phone-forecast="roas"]'))).toBe("Beklenen 1 yıl ROAS%114");
    expect(content(block.querySelector('[data-finance-phone-forecast="profit"]'))).toBe("Beklenen kâr (1 yıl)+876 $");
    expect([...block.querySelectorAll("[data-finance-forecast-count]")].map((pill) => pill.textContent)).toEqual(["1 Sürdür", "1 Kapat"]);
    expect(content(block)).toContain("tahmini rakamlardır");
    // Only the campaigns with a forecast are counted; their share of the spend is said.
    expect(content(block.querySelector("[data-finance-phone-forecast-covered]"))).toBe("Yalnız tahmini olan kampanyalar sayıldı: harcamanın %82 kadarı.");
    expect(block.querySelector("[data-finance-phone-forecast-open]")?.getAttribute("href")).toBe("/TES/finance/returns/forecast");
  });

  it("says when the 1-year forecast cannot be read, and shows nothing for a month without ad spend", async () => {
    financeApi.forecastReturns.mockRejectedValue(new ApiError("Server", 500, { error: "Internal error" }));
    await renderPage();
    await waitFor(() => expect(phone("forecast")?.querySelector('[role="alert"]')).toBeTruthy());
    expect(content(phone("forecast"))).toContain("Reklam kârı okunamadı: İstek tamamlanamadı (hata 500).");

    await act(async () => root.unmount());
    root = createRoot(container);
    financeApi.forecastReturns.mockClear();
    financeApi.summary.mockImplementation(async () => emptySummary());
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-empty]")).not.toBeNull());
    expect(phone("forecast")).toBeNull();
    expect(financeApi.forecastReturns).not.toHaveBeenCalled();
  });

  it("words the profit card's comparison by the tiles' one rule (polish after phase 1b)", async () => {
    const sample = sampleSummary();
    financeApi.summary.mockImplementation(async () => ({
      ...sample,
      comparison: { ...sample.comparison!, incomeChangePercent: null, expenseChangePercent: null, profitChangePercent: null, previousProfitCents: "0.0000000" },
    }));
    await renderPage();
    await waitFor(() => expect(phone("profit")).not.toBeNull());
    expect(content(phone("profit")?.querySelector("[data-finance-tile-compare]"))).toBe("Ekim ayında karşılaştıracak rakam yok");
    expect(phone("profit")?.querySelector("[data-finance-change]")).toBeNull();
  });
});

