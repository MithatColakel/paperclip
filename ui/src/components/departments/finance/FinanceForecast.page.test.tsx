// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceForecastPage } from "../../../pages/departments/finance/FinanceForecastPage";
import { FinanceReturnsPage } from "../../../pages/departments/finance/FinanceReturnsPage";
import { emptyForecastView, priorForecast, sampleForecastView } from "./forecast-test-fixtures";
import { RETURNS_DECIDER_ACCESS, returnsAccess, sampleCampaigns, sampleReturnAreas, sampleReturnDetail, sampleReturnsView } from "./returns-test-fixtures";

/**
 * Fork (finance) plan 2026-12-04 Faz 3: "1 yıllık tahmin" (doc §4.12, plan §6): the settings line with the K6 note, the
 * month's "Reklam kârı", the campaigns with their forecasts and the last weeks, the keywords with the keywordless share
 * and the spend note, each product's models with their accuracy, billing problems, the empty and refused reads, the link
 * from Getiri and a new campaign's outlook.
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  forecastReturns: vi.fn(),
  forecastProposal: vi.fn(),
  returns: vi.fn(),
  returnDetail: vi.fn(),
  campaigns: vi.fn(),
  areas: vi.fn(),
  updateCampaign: vi.fn(),
  openCampaignStop: vi.fn(),
}));
const setBreadcrumbs = vi.hoisted(() => vi.fn());

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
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
let client: QueryClient;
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

async function renderAt(entry: string) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/:companyPrefix/finance/returns/forecast" element={<FinanceForecastPage />} />
            <Route path="/:companyPrefix/finance/returns" element={<FinanceReturnsPage />} />
            <Route path="*" element={<p>other page</p>} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

const renderPage = (entry = "/TES/finance/returns/forecast") => renderAt(entry);

/** Text with the formatter's no-break spaces read as plain spaces ("1,35 $"), whitespace collapsed. */
const n = (value: string | null | undefined) => (value ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
/** The text of every text node, joined with spaces (the way a reader hears adjacent spans). */
function words(element: Element | null | undefined): string {
  if (!element) return "";
  const parts: string[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) parts.push(node.textContent ?? "");
  return n(parts.join(" "));
}
const q = <T extends Element = HTMLElement>(selector: string, scope: ParentNode = container) => scope.querySelector<T>(selector);
const campaignRow = (id: string) => q(`[data-finance-forecast-campaign="${id}"]`);
const keywordRow = (id: string) => q(`[data-finance-forecast-keyword="${id}"]`);

function setValue(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

describe("Finans › Getiri › 1 yıllık tahmin", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.access.mockReset().mockResolvedValue(returnsAccess());
    financeApi.forecastReturns.mockReset().mockResolvedValue(sampleForecastView());
    financeApi.forecastProposal.mockReset();
    financeApi.returns.mockReset().mockResolvedValue(sampleReturnsView());
    financeApi.returnDetail.mockReset().mockImplementation(async (_companyId: string, campaignId: string) => sampleReturnDetail(campaignId));
    financeApi.campaigns.mockReset().mockResolvedValue({ campaigns: sampleCampaigns() });
    financeApi.areas.mockReset().mockResolvedValue({ areas: sampleReturnAreas() });
    financeApi.updateCampaign.mockReset();
    financeApi.openCampaignStop.mockReset();
    setBreadcrumbs.mockReset();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    client?.clear();
  });

  it("states the forecast's settings, the K6 note and the month's ad profit", async () => {
    await renderPage();
    await waitFor(() => expect(q("[data-finance-forecast-rules]")).not.toBeNull());
    expect(financeApi.forecastReturns).toHaveBeenCalledWith("company-1", null);
    // Everything comes from its own read.
    expect(financeApi.returns).not.toHaveBeenCalled();
    expect(setBreadcrumbs).toHaveBeenCalledWith([
      { label: "Finans", href: "/finance/overview" },
      { label: "Getiri", href: "/finance/returns" },
      { label: "1 yıllık tahmin" },
    ]);
    expect(q('[data-finance-tab="returns"]')?.getAttribute("aria-current")).toBe("page");
    expect(words(q("h2"))).toBe("1 yıllık tahmin");
    expect(words(q("[data-finance-forecast-settings-line]"))).toBe("Hedef: 1 yılda %130 · sürdür ≥ %70 · kapat < %30");
    expect(words(q("[data-finance-forecast-rules]"))).toContain("Model kararı, 60 günlük kararın yerine geçmez.");
    expect(q<HTMLAnchorElement>("[data-finance-forecast-rules] a")?.getAttribute("href")).toBe("/TES/finance/settings");
    expect(q<HTMLAnchorElement>("[data-finance-forecast-back]")?.getAttribute("href")).toBe("/TES/finance/returns");

    const profit = q("[data-finance-forecast-ad-profit]");
    expect(words(q("h2", profit!))).toBe("Reklam kârı (tahmini)");
    expect(words(profit)).toContain("Kasım ayının reklam harcaması 1 yılda ne getirir?");
    const figure = (kind: string) => words(q(`[data-finance-ad-profit="${kind}"]`, profit!));
    expect(figure("spend")).toBe("Reklam harcaması 6.420 $");
    expect(figure("installs")).toBe("Kurulum 4.800 CPI 1,34 $");
    expect(figure("value")).toBe("1 yılda kurulum başına değer 1,52 $ tahmini");
    expect(figure("roas")).toBe("1 yıl ROAS %114 tahmini");
    expect(figure("revenue")).toBe("Beklenen gelir (1 yıl) 7.296 $ tahmini");
    expect(figure("profit")).toBe("Beklenen kâr (1 yıl) +876 $ tahmini");
    expect(figure("breakEven")).toBe("Başa baş günü 290. gün tahmini");
    expect(words(q("[data-finance-ad-profit-covered]", profit!))).toBe(
      "Kurulum, değer, gelir, kâr ve ROAS yalnız tahmini olan kampanyalardan: harcamanın %82 kadarı. Kalan harcama bu rakamlara girmedi; sıfır sayılmadı.",
    );
    // The campaigns on each of the model's decisions.
    expect([...profit!.querySelectorAll("[data-finance-forecast-count]")].map((pill) => n(pill.textContent))).toEqual(["1 Sürdür", "1 Kapat"]);
  });

  it("lists every campaign of the last 30 days with its 1-year forecast, the last weeks and the billing share", async () => {
    await renderPage();
    await waitFor(() => expect(campaignRow("camp-gulf-a")).not.toBeNull());
    expect([...container.querySelectorAll("[data-finance-forecast-campaigns] th[scope=col]")].map((th) => n(th.textContent))).toEqual([
      "Reklam kampanyası",
      "Son 30 gün harcama",
      "CPI",
      "Gerçekleşen ROAS",
      "1 yıl ROAS (tahmini)",
      "Kâr olasılığı",
      "Başa baş",
      "Tavan teklif (CPT)",
      "Beklenen kâr (1 yıl)",
      "Model kararı",
    ]);
    const gulf = campaignRow("camp-gulf-a")!;
    expect(words(gulf)).toContain("Körfez ülkeleri Örnek uygulama A · AE, KW, SA");
    // "Son haftalar", oldest first; the billing share of the trials (24 of 610).
    expect(words(q("[data-finance-forecast-history]", gulf))).toBe("Son haftalar: %118 → %121 → %124");
    expect(words(q("[data-finance-forecast-billing-share]", gulf))).toBe("Ödeme sorunuyla biten deneme: %3,9");
    expect(words(gulf.querySelector("td"))).toBe("1.620 $");
    expect(words(q("[data-finance-forecast-cpi]", gulf))).toBe("1,35 $");
    expect(words(q("[data-finance-forecast-measured]", gulf))).toBe("7. gün %7 30. gün %30");
    expect(words(q("[data-finance-forecast-roas365]", gulf))).toBe("%121 aralık %95–%150");
    expect(words(q("[data-finance-forecast-probability]", gulf))).toBe("%74");
    expect(words(q("[data-finance-forecast-break-even]", gulf))).toBe("245. gün");
    expect(words(q("[data-finance-forecast-ceiling-cpt]", gulf))).toBe("0,70 $");
    expect(words(q("[data-finance-forecast-profit]", gulf))).toBe("+334 $");
    expect(words(q("[data-finance-forecast-decision-cell]", gulf))).toBe("Sürdür Güven: orta");
    expect(q("[data-finance-forecast-decision]", gulf)?.className).toContain("border-dashed");
    // Each name opens the campaign on Getiri.
    expect(q<HTMLAnchorElement>("a", gulf)?.getAttribute("href")).toBe("/TES/finance/returns?campaign=camp-gulf-a");

    const abd = campaignRow("camp-abd")!;
    expect(words(q("[data-finance-forecast-break-even]", abd))).toBe("1 yılda dönmüyor");
    expect(words(q("[data-finance-forecast-profit]", abd))).toBe("−484 $");
    expect(words(q("[data-finance-forecast-decision-cell]", abd))).toBe("Kapat Güven: yüksek");
    // No weekly snapshots yet, no trials counted: nothing is said.
    expect(q("[data-finance-forecast-history]", abd)).toBeNull();
    expect(q("[data-finance-forecast-billing-share]", abd)).toBeNull();

    const fresh = campaignRow("camp-new")!;
    expect(words(fresh)).toContain("Örnek uygulama B · DE");
    expect(words(q("[data-finance-forecast-roas365]", fresh))).toBe("—");
    expect(words(q("[data-finance-forecast-decision-cell]", fresh))).toBe("Tahmin yok: ürünün modeli henüz yok");
  });

  it("lists the keywords with the keywordless share and says the keyword spend comes with the device kit", async () => {
    await renderPage();
    await waitFor(() => expect(keywordRow("kw-vpn")).not.toBeNull());
    expect(words(q("[data-finance-forecast-keywords]"))).toContain("Son 4 hafta");
    const vpn = keywordRow("kw-vpn")!;
    expect(words(vpn.querySelector("th"))).toBe("vpn Körfez ülkeleri");
    expect([...vpn.querySelectorAll("td")].slice(0, 5).map((cell) => words(cell))).toEqual(["1.200", "300", "69", "%23", "9"]);
    expect(words(q("[data-finance-forecast-keyword-value]", vpn))).toBe("7. gün 0,11 $ 30. gün 0,41 $ 1 yıl 1,64 $ (tahmini)");
    expect(words(q("[data-finance-forecast-keyword-ceiling]", vpn))).toBe("1,26 $");
    // No spend from the ad channel yet: no CPI and no decision.
    expect(words(q("[data-finance-forecast-keyword-cpi]", vpn))).toBe("—");
    // A keyword without its text yet shows its id.
    expect(words(q("[data-finance-forecast-keyword-id]", keywordRow("1234567")!))).toBe("1234567");
    expect(words(q("[data-finance-forecast-keywordless]"))).toBe(
      "Kurulumların %40 kadarı kelimesiz: otomatik eşleşme veya organik (800 kurulum).",
    );
    expect(words(q("[data-finance-forecast-keyword-spend-note]"))).toContain("Kelime harcaması cihaz aracının 1.3.0 sürümüyle gelecek");
  });

  it("shows each product's models with their accuracy, the plan types and the billing problems", async () => {
    await renderPage();
    await waitFor(() => expect(q('[data-finance-forecast-product="project-a"]')).not.toBeNull());
    const productA = q('[data-finance-forecast-product="project-a"]')!;
    const app = q('[data-finance-forecast-model="all"]', productA)!;
    expect(words(app)).toContain("Tüm uygulama ×12,50 ×4,00 0,41 $");
    expect(words(q("[data-finance-forecast-backtest]", app))).toBe("±%18 sapma isabet kabul edilebilir");
    expect(words(q("[data-finance-forecast-adapty]", app))).toBe("×3,80 6 kuşak");
    const uae = q('[data-finance-forecast-model="AE"]', productA)!;
    expect(words(uae.querySelector("th"))).toBe("Birleşik Arap Emirlikleri");
    expect(words(q("[data-finance-forecast-k30]", uae))).toBe("×4,20");
    expect(words(q("[data-finance-forecast-backtest]", uae))).toBe("±%31 sapma");
    expect(q("[data-finance-forecast-accepted]", uae)).toBeNull();
    expect(words(q("[data-finance-forecast-plans]", productA))).toBe(
      "Yıllık planların 30. gün değerindeki payı: %18 · Haftalık ve aylık planların 30. günden 1 yıla çarpanı: ×4,60",
    );
    const productB = q('[data-finance-forecast-product="project-b"]')!;
    expect(words(q("[data-finance-forecast-product-empty]", productB))).toContain("Bu üründe henüz model yok");

    const billing = q("[data-finance-forecast-billing]")!;
    expect(words(q('[data-finance-forecast-billing-line="issue"]', billing))).toBe("Ödeme sorununa düşen abonelik: 7");
    expect(words(q('[data-finance-forecast-billing-line="grace"]', billing))).toBe("Ödeme için ek süreye giren abonelik: 12");
    expect(words(q('[data-finance-forecast-billing-line="trials"]', billing))).toBe("Denemelerin %3 kadarı ödeme sorunuyla bitti (9 / 300 deneme).");
    expect(words(q('[data-finance-forecast-rule="keep"]'))).toBe("Sürdür: kâra geçme olasılığı %70 veya üstü.");
    // The method starts with how the figures are worked out.
    expect([...container.querySelectorAll("[data-finance-forecast-rule]")].map((item) => item.getAttribute("data-finance-forecast-rule")).slice(0, 3)).toEqual([
      "value",
      "roas",
      "cpi",
    ]);
    expect(words(q('[data-finance-forecast-rule="roas"]'))).toContain("bugünkü CPI (son 30 günün harcaması ÷ reklam kanalının kurulumları)");
    expect(words(q('[data-finance-forecast-rule="cpi"]'))).toBe(
      "Başa baş CPI bu değerin kendisidir; tavan CPI = değer ÷ hedef (%130); tavan teklif (CPT) = tavan CPI × kurulum ÷ dokunma.",
    );
  });

  it("says plainly when the month has nothing to forecast", async () => {
    financeApi.forecastReturns.mockResolvedValue(emptyForecastView());
    await renderPage();
    await waitFor(() => expect(q("[data-finance-forecast-campaigns-empty]")).not.toBeNull());
    expect(words(q("[data-finance-forecast-campaigns-empty]"))).toContain("Son 30 günde harcaması olan reklam kampanyası yok");
    expect(words(q("[data-finance-forecast-keywords-empty]"))).toContain("Son haftalarda anahtar kelime verisi yok");
    expect(words(q("[data-finance-forecast-models-empty]"))).toContain("Henüz model yok");
    expect(words(q("[data-finance-forecast-billing-empty]"))).toBe("Ödeme sorunu verisi henüz yok.");
    expect(words(q("[data-finance-forecast-ad-profit-empty]"))).toBe("Bu ay kampanyalara bağlı reklam harcaması yok.");
    expect(q("[data-finance-forecast-keyword-spend-note]")).toBeNull();
    // No product: no new-campaign form either.
    expect(q("[data-finance-forecast-proposal]")).toBeNull();
  });

  it("shows a refused read with its code's text and reads again on retry", async () => {
    financeApi.forecastReturns.mockRejectedValueOnce(new ApiError("Forbidden", 403, { error: "Forbidden", code: "business_finance_forbidden" }));
    await renderPage();
    await waitFor(() => expect(words(container)).toContain("1 yıllık tahmin okunamadı"));
    expect(words(container)).toContain("Finans'ta bunu yapma iznin yok.");
    const retry = [...container.querySelectorAll("button")].find((button) => n(button.textContent) === "Tekrar dene");
    await act(async () => retry!.click());
    await waitFor(() => expect(campaignRow("camp-gulf-a")).not.toBeNull());
    expect(financeApi.forecastReturns).toHaveBeenCalledTimes(2);
  });

  it("reads the picked month and is linked from Getiri's verdict rule for that month", async () => {
    await renderAt("/TES/finance/returns?month=2026-10");
    await waitFor(() => expect(q("[data-finance-forecast-page-link]")).not.toBeNull());
    const link = q<HTMLAnchorElement>("[data-finance-forecast-page-link]");
    expect(n(link?.textContent)).toBe("1 yıllık tahmin");
    expect(link?.getAttribute("href")).toBe("/TES/finance/returns/forecast?month=2026-10");
    // Next to "60 günden sonrası".
    expect(link?.previousElementSibling?.getAttribute("data-finance-long-term-link")).toBe("");
    await act(async () => link!.click());
    await waitFor(() => expect(campaignRow("camp-gulf-a")).not.toBeNull());
    expect(location).toBe("/TES/finance/returns/forecast?month=2026-10");
    expect(financeApi.forecastReturns).toHaveBeenCalledWith("company-1", "2026-10");
    expect(q<HTMLAnchorElement>("a", campaignRow("camp-gulf-a")!)?.getAttribute("href")).toBe("/TES/finance/returns?month=2026-10&campaign=camp-gulf-a");
  });

  it("leaves the settings link to owners", async () => {
    financeApi.access.mockResolvedValue(RETURNS_DECIDER_ACCESS);
    await renderPage();
    await waitFor(() => expect(q("[data-finance-forecast-rules]")).not.toBeNull());
    expect(q("[data-finance-forecast-rules] a")).toBeNull();
  });

  it("works out a new campaign's outlook with its test rule, and refuses an amount that is not one", async () => {
    financeApi.forecastProposal.mockResolvedValue({
      projectId: "project-a",
      country: "AE",
      cpiCents: "150.0000000",
      cpiSource: "given",
      spendCents: "100000.0000000",
      forecast: priorForecast(),
      test: { installs: 300, budgetCents: "45000.0000000", minRoas7: "0.0800" },
    });
    await renderPage();
    await waitFor(() => expect(q("[data-finance-forecast-proposal]")).not.toBeNull());
    const form = q("[data-finance-forecast-proposal]")!;
    const field = <T extends HTMLElement>(name: string) => q<T>(`[data-finance-proposal-field="${name}"]`, form)!;
    // The countries with a model of the chosen product.
    expect([...field<HTMLSelectElement>("country").querySelectorAll("option")].map((option) => option.value)).toEqual(["", "AE"]);
    await act(async () => setValue(field<HTMLInputElement>("cpi"), "abc"));
    await act(async () => q<HTMLButtonElement>("[data-finance-proposal-submit]", form)!.click());
    expect(financeApi.forecastProposal).not.toHaveBeenCalled();
    expect(words(form)).toContain("CPI ve bütçe sıfırdan büyük bir tutar olmalı ya da boş kalmalı.");

    await act(async () => setValue(field<HTMLSelectElement>("country"), "AE"));
    await act(async () => setValue(field<HTMLInputElement>("cpi"), "1,50"));
    await act(async () => setValue(field<HTMLInputElement>("budget"), "1.000"));
    await act(async () => q<HTMLButtonElement>("[data-finance-proposal-submit]", form)!.click());
    await waitFor(() => expect(q("[data-finance-proposal-result]", form)).not.toBeNull());
    expect(financeApi.forecastProposal).toHaveBeenCalledWith("company-1", {
      projectId: "project-a",
      country: "AE",
      cpiCents: "150.0000000",
      spendCents: "100000.0000000",
    });
    expect(words(q("[data-finance-proposal-roas]", form))).toBe("1 yıl ROAS %96 (tahmini)");
    expect(words(q('[data-finance-proposal-line="probability"]', form))).toBe("Kâra geçme olasılığı: %45");
    expect(words(q('[data-finance-proposal-line="breakEven"]', form))).toBe("Başa baş: 1 yılda dönmüyor");
    expect(words(q('[data-finance-proposal-line="cpi"]', form))).toBe("Kullanılan CPI: 1,50 $ (senin girdiğin)");
    expect(words(q('[data-finance-proposal-line="test"]', form))).toBe(
      "Deneme kuralı: 300 kurulumdan sonra 7. gün ROAS %8 altındaysa durdur. Deneme bütçesi: 450 $.",
    );
  });

  it("reads in English", async () => {
    await i18n.changeLanguage("en");
    try {
      await renderPage();
      await waitFor(() => expect(campaignRow("camp-gulf-a")).not.toBeNull());
      expect(words(q("[data-finance-forecast-settings-line]"))).toBe("Target: 130% in a year · keep ≥ 70% · stop < 30%");
      expect(words(q("[data-finance-forecast-rules]"))).toContain("The model's decision does not replace the 60-day verdict.");
      expect(words(q("[data-finance-forecast-history]", campaignRow("camp-gulf-a")!))).toBe("Last weeks: 118% → 121% → 124%");
      expect(words(q("[data-finance-forecast-break-even]", campaignRow("camp-gulf-a")!))).toBe("day 245");
    } finally {
      await i18n.changeLanguage("tr");
    }
  });
});
