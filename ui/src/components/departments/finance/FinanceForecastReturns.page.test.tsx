// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessReturnDetail } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { FinanceReturnsPage } from "../../../pages/departments/finance/FinanceReturnsPage";
import { forecastReturnsView } from "./forecast-test-fixtures";
import { returnsAccess, sampleCampaigns, sampleReturnAreas, sampleReturnDetail } from "./returns-test-fixtures";

/**
 * Fork (finance) plan 2026-12-04 Faz 3: the 1-year forecast on Getiri. The table's "1 yıl (tahmini)" column (expected
 * ROAS, the model's dashed decision and the chance of profit; "—" without a forecast) and the campaign panel's scorecard
 * ("Karne"): the decision with its confidence and the K6 note, the measured and expected ROAS, Adapty's second opinion,
 * the probabilities, the ROAS needed in the owner's sentence, the break-even day, the CPI figures, the expected profit,
 * the expected curve and what the forecast stands on.
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  returns: vi.fn(),
  returnDetail: vi.fn(),
  campaigns: vi.fn(),
  areas: vi.fn(),
  updateCampaign: vi.fn(),
  openCampaignStop: vi.fn(),
  campaignChat: vi.fn(),
  openCampaignChat: vi.fn(),
  campaignKeywords: vi.fn(),
}));
const knowledgeApi = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn() }));
const issuesApiMock = vi.hoisted(() => ({ listComments: vi.fn(), addComment: vi.fn() }));
const setBreadcrumbs = vi.hoisted(() => vi.fn());

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/api/agentKnowledge", () => ({ agentKnowledgeApi: knowledgeApi }));
vi.mock("@/api/issues", () => ({ issuesApi: issuesApiMock }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Örnek şirket" },
    companies: [{ id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" }],
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has no ResizeObserver; the chat's message box measures itself with one.
if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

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

/** Text with the formatter's no-break spaces read as plain spaces, whitespace collapsed. */
const n = (value: string | null | undefined) => (value ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
function words(element: Element | null | undefined): string {
  if (!element) return "";
  const parts: string[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) parts.push(node.textContent ?? "");
  return n(parts.join(" "));
}
// The panel is a sheet in a portal: read the whole document.
const q = <T extends Element = HTMLElement>(selector: string, scope: ParentNode = document) => scope.querySelector<T>(selector);
const row = (id: string) => q(`[data-finance-returns-row="${id}"]`);
const scorecard = () => q("[data-finance-scorecard]");
const figure = (kind: string) => words(q(`[data-finance-forecast-figure="${kind}"]`, scorecard()!));
const money = (kind: string) => words(q(`[data-finance-forecast-money="${kind}"]`, scorecard()!));

async function renderPage(entry = "/TES/finance/returns") {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/:companyPrefix/finance/returns" element={<FinanceReturnsPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

describe("Finans › Getiri: the 1-year forecast", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const view = forecastReturnsView();
    financeApi.access.mockReset().mockResolvedValue(returnsAccess());
    financeApi.returns.mockReset().mockResolvedValue(view);
    // The detail's own row carries the campaign's forecast as `GET /returns/campaigns/:id` sends it.
    financeApi.returnDetail.mockReset().mockImplementation(async (_companyId: string, campaignId: string): Promise<BusinessReturnDetail> => {
      const detail = sampleReturnDetail(campaignId);
      const own = view.rows.find((entry) => entry.id === campaignId);
      return { ...detail, row: own ?? detail.row };
    });
    financeApi.campaigns.mockReset().mockResolvedValue({ campaigns: sampleCampaigns() });
    financeApi.areas.mockReset().mockResolvedValue({ areas: sampleReturnAreas() });
    financeApi.updateCampaign.mockReset();
    financeApi.openCampaignStop.mockReset();
    financeApi.campaignChat.mockReset().mockResolvedValue({ campaignId: "camp-gulf-a", campaignName: "Körfez ülkeleri", chatEnabled: false, agent: null, issue: null, blocked: null });
    financeApi.openCampaignChat.mockReset();
    financeApi.campaignKeywords.mockReset().mockResolvedValue({ campaignId: "camp-gulf-a", window: null, currencies: [], firstDay: null, lastDay: null, rows: [] });
    knowledgeApi.list.mockReset().mockResolvedValue({ entries: [], canWrite: false, activeCount: 0, inBriefCount: 0 });
    issuesApiMock.listComments.mockReset().mockResolvedValue([]);
    setBreadcrumbs.mockReset();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    client?.clear();
    document.body.innerHTML = "";
  });

  it("adds '1 yıl (tahmini)' beside the verdict: the expected ROAS, the model's decision and the chance of profit", async () => {
    await renderPage();
    await waitFor(() => expect(row("camp-gulf-a")).not.toBeNull());
    const heads = [...document.querySelectorAll("[data-finance-returns-table] th[scope=col]")].map((th) => n(th.textContent));
    expect(heads.indexOf("1 yıl (tahmini)")).toBe(heads.indexOf("Hüküm") + 1);
    const cell = (id: string) => q("[data-finance-forecast-column]", row(id)!);

    expect(words(cell("camp-gulf-a"))).toBe("%121 Sürdür kâr olasılığı %74");
    expect(q("[data-finance-forecast-roas]", cell("camp-gulf-a")!)?.textContent).toBe("%121");
    const pill = q("[data-finance-forecast-decision]", cell("camp-gulf-a")!);
    expect(pill?.getAttribute("data-finance-forecast-decision")).toBe("keep");
    // An estimate: dashed, beside the solid 60-day verdict.
    expect(pill?.className).toContain("border-dashed");
    expect(q("[data-finance-verdict]", row("camp-gulf-a")!)?.className).not.toContain("border-dashed");
    expect(words(cell("camp-abd"))).toBe("%61 Kapat kâr olasılığı %12");
    expect(words(cell("camp-gulf-b"))).toBe("%96 Erken kâr olasılığı %45");

    // No model yet, a Paperclip campaign and an area: no forecast.
    for (const id of ["camp-tr", "roadmap-bf", "area-store-a"]) {
      expect(q("[data-finance-forecast-cell]", row(id)!)?.getAttribute("data-finance-forecast-cell")).toBe("none");
      expect(words(cell(id))).toBe("—");
    }
    // Under the table, what the column is (K6).
    expect(words(q("[data-finance-forecast-note]"))).toContain("Model kararı, 60 günlük kararın yerine geçmez.");
    // The 60-day verdict and the advice stay as they were.
    expect(words(q("[data-finance-verdict]", row("camp-abd")!))).toBe("Zararda");
    expect(words(q("[data-finance-advice]", row("camp-abd")!))).toBe("Karar bekliyor Durdurma kartı açık");
  });

  it("opens the campaign's scorecard on top of its panel, with the owner's sentences and every figure", async () => {
    await renderPage("/TES/finance/returns?campaign=camp-gulf-a");
    await waitFor(() => expect(scorecard()).not.toBeNull());
    const card = scorecard()!;
    expect(words(q("h3", card))).toBe("Karne: 1 yıllık tahmin");
    expect(q("[data-finance-forecast-decision]", card)?.getAttribute("data-finance-forecast-decision")).toBe("keep");
    expect(words(q("[data-finance-forecast-confidence]", card))).toBe("Güven: orta");
    expect(words(q("[data-finance-forecast-decision-text]", card))).toBe("Kâra geçme olasılığı yüksek. Olduğu gibi sürdür.");
    expect(words(q("[data-finance-forecast-k6]", card))).toBe(
      "Model kararı, 60 günlük kararın yerine geçmez. Modelin geçmişteki isabeti henüz yeterli değil; kararı dikkatle oku.",
    );

    expect(figure("roas7")).toBe("7. gün ROAS %7 gerçekleşen");
    expect(figure("roas30")).toBe("30. gün ROAS %30 gerçekleşen");
    expect(figure("roas365")).toBe("1 yıl ROAS (tahmini) %121 aralık %95–%150 (%80 olasılıkla)");
    expect(figure("adapty")).toBe("Adapty'nin tahmini %118 1 yıl ROAS, ikinci görüş");
    expect(figure("probabilityProfit")).toBe("Kâra geçme olasılığı %74 1 yıl içinde");
    expect(figure("probabilityTarget")).toBe("Hedefe ulaşma olasılığı %38 hedef: 1 yılda %130");
    expect(figure("breakEven")).toBe("Başa baş günü 245. gün tahmini");
    expect(figure("profit")).toBe("Beklenen kâr (1 yıl) +334 $ son 30 günün harcamasından, tahmini");
    // How the 1-year ROAS is worked out: a year's value per install over today's CPI.
    expect(words(q("[data-finance-forecast-math]", card))).toBe(
      "Hesap: bir kurulumun 1 yıllık tahmini değeri 1,63 $ ÷ bugünkü CPI 1,35 $ = 1 yıl ROAS %121. CPI yükselirse ROAS hemen düşer.",
    );
    expect(words(q("h3 + span", card))).toBe("Bugünkü CPI ile (son 30 gün)");

    // The owner's sentence, for day 7 and day 30, to break even and to reach the target.
    const need = (key: string) => q(`[data-finance-forecast-need="${key}"]`, card);
    expect(words(need("breakEven-7"))).toBe("Kâra geçmek için 7. günde en az %8 ROAS gerekli; şu an %7.");
    expect(need("breakEven-7")?.getAttribute("data-met")).toBe("false");
    expect(words(need("breakEven-30"))).toBe("Kâra geçmek için 30. günde en az %25 ROAS gerekli; şu an %30.");
    expect(need("breakEven-30")?.getAttribute("data-met")).toBe("true");
    expect(words(need("target-7"))).toBe("Hedefe (%130) ulaşmak için 7. günde en az %10 ROAS gerekli; şu an %7.");
    expect(words(need("target-30"))).toBe("Hedefe (%130) ulaşmak için 30. günde en az %33 ROAS gerekli; şu an %30.");

    expect(money("cpi")).toBe("CPI (son 30 gün) 1,35 $ bir kurulumun maliyeti");
    expect(money("breakEvenCpi")).toBe("Başa baş CPI 1,63 $ 1 yılda kurulum başına beklenen gelir; daha pahalı kurulum zarar ettirir");
    expect(money("ceilingCpi")).toBe("Tavan CPI 1,25 $ hedefe ulaştıran en yüksek CPI (değer ÷ hedef)");
    expect(money("ceilingCpt")).toBe("Tavan teklif (CPT) 0,70 $ dokunma başına en yüksek teklif (tavan CPI × kurulum ÷ dokunma)");
    expect(words(q("[data-finance-forecast-cut]", card))).toBe("Bu CPI ile 1 yılda kâra geçiliyor.");

    // The expected curve as a small age table; from day 270 the spend has come back.
    const curve = q("[data-finance-forecast-curve]", card)!;
    expect([...curve.querySelectorAll("th")].map((th) => n(th.textContent))).toEqual(["7. gün", "14. gün", "30. gün", "60. gün", "90. gün", "180. gün", "270. gün", "365. gün"]);
    expect([...curve.querySelectorAll("td")].map((td) => n(td.textContent))).toEqual(["%9,7", "%17", "%30", "%48", "%60", "%87", "%105", "%121"]);
    expect(q('[data-finance-forecast-curve-age="270"]', curve)?.className).toContain("font-semibold");
    expect(q('[data-finance-forecast-curve-age="180"]', curve)?.className).not.toContain("font-semibold");

    expect(words(q("[data-finance-forecast-basis]", card))).toBe(
      "30. gün değerinden, 9 kurulum günü, 900 kurulum, 45 ödeyen; Birleşik Arap Emirlikleri modeli.",
    );
    expect(q<HTMLAnchorElement>("[data-finance-forecast-link]", card)?.getAttribute("href")).toBe("/TES/finance/returns/forecast");
    // On top of the panel's Getiri tab, before the curve.
    const tab = q('[data-finance-panel-tabpanel="returns"]')!;
    const order = [...tab.querySelectorAll("[data-finance-scorecard], [data-finance-curve]")].map((node) =>
      node.hasAttribute("data-finance-scorecard") ? "scorecard" : "curve",
    );
    expect(order[0]).toBe("scorecard");
  });

  it("reads the campaign's own detail when it has come, and says what a losing campaign needs", async () => {
    // The detail read is newer than Getiri's row: the scorecard follows it.
    financeApi.returnDetail.mockImplementation(async (_companyId: string, campaignId: string) => {
      const detail = sampleReturnDetail(campaignId);
      const view = forecastReturnsView();
      const own = view.rows.find((entry) => entry.id === campaignId)!;
      return { ...detail, row: { ...own, forecast: { ...own.forecast!, probabilityProfit: 10 } } };
    });
    await renderPage("/TES/finance/returns?campaign=camp-abd");
    await waitFor(() => expect(figure("probabilityProfit")).toContain("%10"));
    const card = scorecard()!;
    expect(q("[data-finance-forecast-decision]", card)?.getAttribute("data-finance-forecast-decision")).toBe("stop");
    expect(words(q("[data-finance-forecast-confidence]", card))).toBe("Güven: yüksek");
    expect(words(q("[data-finance-forecast-k6]", card))).toContain("Modelin geçmişteki isabeti kabul edilebilir.");
    expect(figure("breakEven")).toBe("Başa baş günü 1 yılda dönmüyor tahmini");
    expect(figure("profit")).toContain("−484 $");
    expect(q("[data-finance-forecast-figure=\"adapty\"]", card)).toBeNull();
    expect(words(q("[data-finance-forecast-cut]", card))).toBe("Kâra geçmek için CPI %39 düşmeli: 4,59 $ → 2,80 $.");
    expect(words(q("[data-finance-forecast-basis]", card))).toBe("30. gün değerinden, 30 kurulum günü, 270 kurulum, 37 ödeyen; uygulama modeli.");
    // The 60-day verdict and its stop card stay beside it.
    expect(q('[data-finance-side="decision-open"]')).not.toBeNull();
  });

  it("says a new ad stands on its country's behaviour and needs more data", async () => {
    await renderPage("/TES/finance/returns?campaign=camp-gulf-b");
    await waitFor(() => expect(scorecard()).not.toBeNull());
    const card = scorecard()!;
    expect(words(q("[data-finance-forecast-decision-text]", card))).toBe(
      "Veri az ya da kurulum veya ödeyen sayısı bilinmiyor. Karar için en az 7 kurulum günü, 300 kurulum ve 20 ödeyen gerekir.",
    );
    expect(words(q("[data-finance-forecast-basis]", card))).toBe("Yeni reklam: ülkenin davranışından; uygulama modeli.");
    expect(words(q('[data-finance-forecast-need="breakEven-7"]', card))).toBe("Kâra geçmek için 7. günde en az %8 ROAS gerekli; henüz ölçülmedi.");
    expect(figure("roas7")).toBe("7. gün ROAS — gerçekleşen");
    expect(words(q("[data-finance-forecast-cut]", card))).toBe("Kâra geçmek için CPI %4 düşmeli: 1,35 $ → 1,30 $.");
  });

  it("shows no scorecard for a campaign without a forecast", async () => {
    await renderPage("/TES/finance/returns?campaign=camp-tr");
    await waitFor(() => expect(q("[data-finance-curve]")).not.toBeNull());
    expect(scorecard()).toBeNull();
  });

  it("reads in English", async () => {
    await i18n.changeLanguage("en");
    try {
      await renderPage("/TES/finance/returns?campaign=camp-gulf-a");
      await waitFor(() => expect(scorecard()).not.toBeNull());
      const card = scorecard()!;
      expect(words(q('[data-finance-forecast-need="breakEven-7"]', card))).toBe("To break even, ROAS must be at least 8% on day 7; now 7%.");
      expect(words(q("[data-finance-forecast-k6]", card))).toContain("The model's decision does not replace the 60-day verdict.");
      expect(words(q("[data-finance-forecast-column]", row("camp-gulf-a")!))).toBe("121% Keep chance of profit 74%");
    } finally {
      await i18n.changeLanguage("tr");
    }
  });
});
