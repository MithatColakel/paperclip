// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceReturnsPage } from "../../../pages/departments/finance/FinanceReturnsPage";
import { financeAccess } from "./finance-test-fixtures";
import {
  RETURNS_DECIDER_ACCESS,
  returnsAccess,
  sampleCampaigns,
  sampleReturnAreas,
  sampleReturnDetail,
  sampleReturnsView,
} from "./returns-test-fixtures";

/**
 * Fork (finance, phase 2): Getiri (doc §11.1, draft FinansGetiri): the tiles, the total picture, the campaign table and
 * its states (Kârlı, Sınırda, Zararda, Erken with the days to its first verdict at day 60), the selected campaign's curve
 * with its text alternative, the funnel's weak steps and the country table, the product filter, the verdict rule, the
 * phase gate and the refusals.
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  returns: vi.fn(),
  returnDetail: vi.fn(),
  campaigns: vi.fn(),
  areas: vi.fn(),
  updateCampaign: vi.fn(),
  openCampaignStop: vi.fn(),
  enable: vi.fn(),
  // Fork (finance campaign panel, 2026-12-03): the panel's chat and keywords.
  campaignChat: vi.fn(),
  openCampaignChat: vi.fn(),
  campaignKeywords: vi.fn(),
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

async function renderPage(entry = "/TES/finance/returns") {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/:companyPrefix/finance/returns" element={<FinanceReturnsPage />} />
            <Route path="*" element={<p>other page</p>} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

/** Text with the formatter's no-break spaces read as plain spaces ("1.240 $"). */
const n = (value: string | null | undefined) => (value ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
/** The text of every text node, joined with spaces (the way a reader hears adjacent spans), whitespace collapsed. */
function words(element: Element | null | undefined): string {
  if (!element) return "";
  const parts: string[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) parts.push(node.textContent ?? "");
  return n(parts.join(" "));
}
// The campaign panel is a sheet portaled to the document's body, so every query reads the whole document.
const q = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const textOf = (selector: string) => words(q(selector));
const row = (id: string) => q(`[data-finance-returns-row="${id}"]`);
const tile = (key: string) => textOf(`[data-finance-tile="${key}"]`);
const buttonIn = (scope: ParentNode | null, label: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => n(button.textContent) === label) as HTMLButtonElement | undefined;

async function click(element: HTMLElement | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => {
    element!.click();
  });
  await settle();
}

describe("Finans › Getiri", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.access.mockReset().mockResolvedValue(returnsAccess());
    financeApi.returns.mockReset().mockResolvedValue(sampleReturnsView());
    financeApi.returnDetail.mockReset().mockImplementation(async (_companyId: string, campaignId: string) => sampleReturnDetail(campaignId));
    financeApi.campaigns.mockReset().mockResolvedValue({ campaigns: sampleCampaigns() });
    financeApi.areas.mockReset().mockResolvedValue({ areas: sampleReturnAreas() });
    financeApi.updateCampaign.mockReset();
    financeApi.openCampaignStop.mockReset();
    financeApi.enable.mockReset();
    financeApi.campaignChat.mockReset().mockImplementation(async (_companyId: string, campaignId: string) => ({
      campaignId, campaignName: campaignId, chatEnabled: true, agent: null, issue: null, blocked: "no_agent",
    }));
    financeApi.openCampaignChat.mockReset();
    financeApi.campaignKeywords.mockReset().mockImplementation(async (_companyId: string, campaignId: string) => ({
      campaignId, window: { fromDay: "2026-10-29", throughDay: "2026-11-27" }, currencies: [], firstDay: null, lastDay: null, rows: [],
    }));
    setBreadcrumbs.mockReset();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    client?.clear();
  });

  it("shows the tiles, the total picture and the table in the server's order", async () => {
    await renderPage();
    await waitFor(() => expect(row("camp-abd")).not.toBeNull());
    expect(financeApi.returns).toHaveBeenCalledWith("company-1", null);
    expect(tile("adSpend")).toContain("Kampanyalara bağlı reklam harcaması · Kasım");
    expect(tile("adSpend")).toContain("6.420 $");
    expect(tile("adSpend")).toContain("6 reklam kampanyası · Apple Ads");
    // Every ad spend row of the sample belongs to a campaign, so the tile leaves nothing out.
    expect(q('[data-finance-tile="adSpend"] [data-finance-tile-note="unlinked-ad-spend"]')).toBeNull();
    expect(tile("adReturn30")).toContain("1,05 $ getirdi");
    expect(tile("loss")).toContain("1.240 $");
    expect(tile("loss")).toContain("ABD genel arama · karar bekliyor");
    expect(tile("verdicts")).toContain("Hükümler (8 iş)");
    expect([...container.querySelectorAll('[data-finance-tile="verdicts"] [data-finance-verdict-count]')].map((pill) => n(pill.textContent))).toEqual([
      "3 Kârlı",
      "1 Sınırda",
      "1 Zararda",
      "3 Erken",
    ]);
    expect(tile("verdicts")).toContain("Hedef: 60 günde her 1 $ en az 1,00 $ getirsin");

    // The total picture: ad and non-ad subscribers, the total and the ad-only ratio (§4.6: 1,29 $ and 0,62 $).
    const picture = q("[data-finance-total-picture]");
    expect(words(picture)).toContain("Bütün ürünler birlikte · 1–27 Kas: ay içinde ilk kez ödeyen aboneler");
    expect(textOf('[data-finance-picture-row="ad"]')).toBe("Reklamla gelen Bir reklama dokunup gelenler 446 %43 3.980 $");
    expect(textOf('[data-finance-picture-row="organic"]')).toContain("594 %57 5.260 $");
    expect(textOf('[data-finance-picture-row="total"]')).toContain("1.040 %100 9.240 $");
    expect(q('[data-finance-picture-row="unknown"]')).toBeNull();
    expect(q("[data-finance-picture-bar]")?.getAttribute("role")).toBe("img");
    expect(q("[data-finance-picture-bar]")?.getAttribute("aria-label")).toBe("Reklamla gelen %43 · Reklamsız gelen %57");
    expect(textOf("[data-finance-picture-ratio]")).toContain("1,29 $ getirdi");
    expect(textOf("[data-finance-picture-ratio]")).toContain("Pazarlamaya 7.150 $ harcandı; bütün yeni abonelerden şimdiye dek 9.240 $ geldi.");
    expect(textOf("[data-finance-picture-ad-ratio]")).toContain("0,62 $");
    expect(q("[data-finance-picture-open]")).not.toBeNull();

    // The server's order: the open decision first, ads by spend, then the rest.
    expect([...container.querySelectorAll("[data-finance-returns-row]")].map((entry) => entry.getAttribute("data-finance-returns-row"))).toEqual([
      "camp-abd",
      "camp-gulf-a",
      "camp-uk",
      "camp-tr",
      "camp-gulf-b",
      "camp-brand",
      "roadmap-bf",
      "area-store-a",
    ]);
    expect(setBreadcrumbs).toHaveBeenCalledWith([{ label: "Finans", href: "/finance/overview" }, { label: "Getiri" }]);
    expect(q('[data-finance-tab="returns"]')?.getAttribute("aria-current")).toBe("page");
  });

  it("names the campaign tile's spend and says how much ad spend without a campaign the total picture adds (decision 8)", async () => {
    // 2.520 $ of ad spend was typed without a campaign: the total picture counts 8.940 $, the campaign rows 6.420 $.
    const base = sampleReturnsView();
    financeApi.returns.mockResolvedValue(
      sampleReturnsView({ totalPicture: { ...base.totalPicture, all: { ...base.totalPicture.all!, adSpendCents: "894000.0000000" } } }),
    );
    await renderPage();
    await waitFor(() => expect(row("camp-abd")).not.toBeNull());
    expect(tile("adSpend")).toContain("Kampanyalara bağlı reklam harcaması · Kasım 6.420 $");
    expect(textOf('[data-finance-tile="adSpend"] [data-finance-tile-note="unlinked-ad-spend"]')).toBe(
      "Bir kampanyaya bağlı olmayan 2.520 $ reklam harcaması bu rakamda yok; aşağıdaki toplam resim onu da sayar.",
    );
    expect(textOf("[data-finance-picture-ad-ratio]")).toContain("Reklama 8.940 $ harcandı");

    // The browser check's month: no campaign spent, all ad spend was typed by hand.
    await act(async () => root.unmount());
    root = createRoot(container);
    financeApi.returns.mockResolvedValue(
      sampleReturnsView({
        summary: { ...base.summary, adSpendCents: "0", adCampaignCount: 0 },
        totalPicture: { ...base.totalPicture, all: { ...base.totalPicture.all!, adSpendCents: "252000.0000000" } },
      }),
    );
    await renderPage();
    await waitFor(() => expect(row("camp-abd")).not.toBeNull());
    expect(tile("adSpend")).toContain("Kampanyalara bağlı reklam harcaması · Kasım 0 $ 0 reklam kampanyası");
    expect(textOf('[data-finance-tile="adSpend"] [data-finance-tile-note="unlinked-ad-spend"]')).toBe(
      "Bir kampanyaya bağlı olmayan 2.520 $ reklam harcaması bu rakamda yok; aşağıdaki toplam resim onu da sayar.",
    );
  });

  it("words each row's state: Kârlı, Sınırda, Zararda and Erken counted to day 60", async () => {
    await renderPage();
    await waitFor(() => expect(row("camp-abd")).not.toBeNull());
    const verdict = (id: string) => row(id)?.querySelector("[data-finance-verdict]")?.getAttribute("data-finance-verdict");
    const advice = (id: string) => words(row(id)?.querySelector("[data-finance-advice]"));
    const payback = (id: string) => words(row(id)?.querySelector("[data-finance-payback]"));

    expect(verdict("camp-abd")).toBe("losing");
    expect(words(row("camp-abd")?.querySelector("[data-finance-verdict]"))).toBe("Zararda");
    expect(row("camp-abd")?.querySelector('[data-finance-decision="open"]')).not.toBeNull();
    expect(advice("camp-abd")).toBe("Karar bekliyor Durdurma kartı açık");
    expect(payback("camp-abd")).toBe("60 günde dönmüyor");
    expect(words(row("camp-abd"))).toContain("abone başı 33,51 $");

    expect(verdict("camp-gulf-a")).toBe("profitable");
    expect(advice("camp-gulf-a")).toBe("Devam et ya da büyüt");
    expect(payback("camp-gulf-a")).toBe("23 günde geri dönüyor");
    expect(words(row("camp-gulf-a")?.querySelector('[data-finance-ratio="d60"]'))).toBe("60 gün: 1,71 $");

    expect(verdict("camp-tr")).toBe("borderline");
    expect(words(row("camp-tr")?.querySelector("[data-finance-verdict]"))).toBe("Sınırda");
    expect(advice("camp-tr")).toBe("İzle Teklifi düşürmeyi düşün");

    // Erken: 9 days old, the first verdict on 18 Jan, 52 days away (never "21 gün sonra", the drafts' day 30).
    expect(verdict("camp-gulf-b")).toBe("early");
    expect(words(row("camp-gulf-b")?.querySelector("[data-finance-verdict]"))).toBe("Erken");
    expect(advice("camp-gulf-b")).toBe("Bekle hüküm 52 gün sonra");
    expect(payback("camp-gulf-b")).toBe("9 gündür yayında");
    expect(words(row("camp-gulf-b"))).toContain("henüz erken");

    // Brand search: profitable, with the "Dikkat" mark.
    expect(words(row("camp-brand"))).toContain("Dikkat: bir kısmı zaten gelirdi");
    expect(advice("camp-brand")).toBe("Kapatıp dene Bir ülkede 7 gün");
    expect(payback("camp-brand")).toBe("7 günde geri dönüyor");

    // The Paperclip campaign: flat ratio and payback on total revenue; early by age (57 days to its verdict).
    expect(words(row("roadmap-bf"))).toContain("Her 1 $ → 7,95 $");
    expect(words(row("roadmap-bf"))).toContain("gelir 3.260 $");
    expect(payback("roadmap-bf")).toBe("1. günde geri döndü");
    expect(advice("roadmap-bf")).toBe("Bekle hüküm 57 gün sonra");
    expect(words(row("roadmap-bf"))).toContain("2 ürün · Paperclip kampanyası (reklamsız)");

    // The store page: the product's total ratio, estimated, and early by spend too.
    expect(words(row("area-store-a"))).toContain("1,38 $ Tahmini · toplam yöntemle");
    expect(words(row("area-store-a"))).toContain("tek tek ölçülemez");
    expect(payback("area-store-a")).toBe("—");
    expect(advice("area-store-a")).toBe("Bekle hüküm 49 gün sonra");
  });

  // Review 2 #16: the bars are coloured against the row's area's own target, as its verdict was judged.
  it("colours a campaign's bars against its area's own target", async () => {
    financeApi.areas.mockResolvedValue({
      areas: sampleReturnAreas().map((area) => (area.id === "area-apple-a" ? { ...area, returnTargetRatio: "1.2000" } : area)),
    });
    financeApi.returns.mockResolvedValue(
      sampleReturnsView({
        rows: sampleReturnsView().rows.map((entry) =>
          entry.id === "camp-gulf-a" ? { ...entry, ratios: { d7: "0.3800", d30: "0.9000", d60: "1.1000" }, verdict: "borderline" as const } : entry,
        ),
      }),
    );
    await renderPage();
    await waitFor(() => expect(row("camp-gulf-a")?.querySelector('[data-finance-ratio="d60"]')?.getAttribute("data-finance-ratio-tone")).toBe("warn"));
    // Against its area's 1,20 $, 1,10 $ is amber like the Sınırda pill; the other area keeps the company's 1,00 $.
    expect(financeApi.areas).toHaveBeenCalledWith("company-1", { includeArchived: true });
    expect(row("camp-uk")?.querySelector('[data-finance-ratio="d60"]')?.getAttribute("data-finance-ratio-tone")).toBe("ok");
    expect(q("[data-finance-area-targets-failed]")).toBeNull();
  });

  it("says the bars use the company target when the areas cannot be read", async () => {
    financeApi.areas.mockRejectedValue(new ApiError("boom", 500, { error: "boom" }));
    await renderPage();
    await waitFor(() => expect(q("[data-finance-area-targets-failed]")).not.toBeNull());
    expect(textOf("[data-finance-area-targets-failed]")).toBe(
      "Alanların kendi hedefleri okunamadı; çubukların rengi şirketin hedefine (1,00 $) göre. Hükümler alanın hedefiyle verildi.",
    );
  });

  // Review 2 #15: the 1,00 $ line and the bars resolve their percentages against one box (the line used to resolve
  // against the padded chart box, so a bar of exactly 1,00 $ ended under the line).
  it("draws the payback line and the bars on one scale box", async () => {
    await renderPage("/TES/finance/returns?campaign=camp-abd");
    await waitFor(() => expect(q("[data-finance-curve-line]")).not.toBeNull());
    const scale = q("[data-finance-curve-line]")!.parentElement!;
    expect(scale.className.split(/\s+/)).toContain("relative");
    expect(scale.className.split(/\s+/)).toContain("h-full");
    // No padding on the scale box: a `bottom: X%` and a bar's `height: X%` read the same height.
    expect(scale.className).not.toMatch(/(^|\s)p[tybxlr]?-\d/);
    expect(scale.querySelector('[data-finance-curve-bar="60"]')).not.toBeNull();
    // The outer box keeps the labels' headroom and positions nothing.
    expect(q("[data-finance-curve-chart]")!.className.split(/\s+/)).not.toContain("relative");
  });

  it("opens a picked row in the panel: the dated curve's text alternative, the weak funnel steps and the countries", async () => {
    // Fork (finance campaign panel, 2026-12-03): no row opens by itself; the picked one opens in the sheet.
    await renderPage();
    await waitFor(() => expect(row("camp-abd")).not.toBeNull());
    expect(q("[data-finance-campaign-panel]")).toBeNull();
    expect(financeApi.returnDetail).not.toHaveBeenCalled();
    await click(row("camp-abd")?.querySelector("button"));
    await waitFor(() => expect(q("[data-finance-curve-chart]")).not.toBeNull());
    expect(location).toBe("/TES/finance/returns?campaign=camp-abd");
    expect(financeApi.returnDetail).toHaveBeenCalledWith("company-1", "camp-abd", null, null);
    expect(row("camp-abd")?.querySelector("button[aria-pressed]")?.getAttribute("aria-pressed")).toBe("true");
    expect(q('[data-finance-campaign-panel="camp-abd"]')).not.toBeNull();

    const chart = q("[data-finance-curve-chart]");
    expect(chart?.getAttribute("role")).toBe("img");
    expect(n(chart?.getAttribute("aria-label"))).toContain("Gün gün her 1 $ için geri gelen: 7. gün 0,14 $");
    expect(q('[data-finance-curve-bar="60"] span:last-child')?.getAttribute("style")).toContain("height: 52%");
    expect(textOf("[data-finance-curve-note]")).toBe(
      "60. günde harcanan her 1 $ için 0,58 $ geri gelmiş oluyor; çizgiye ulaşmıyor: kampanya 60 günde harcadığını geri getirmiyor.",
    );
    expect(textOf("[data-finance-detail-fresh]")).toBe("Son veri günü 27 Kas");

    // The open stop card waits in the Decision Center: no answer buttons here.
    const side = q('[data-finance-side="decision-open"]');
    expect(words(side)).toContain("Durdurma kartı cevap bekliyor");
    expect(side?.querySelector("a")?.getAttribute("href")).toBe("/TES/decision-center/interaction/int-stop-1");
    expect(buttonIn(q("[data-finance-detail]"), "Durdur")).toBeUndefined();
    expect(q("[data-finance-open-stop]")).toBeNull();
    expect(textOf('[data-finance-side="advice-decide"]')).toContain("Öneri: Karar bekliyor");

    // §4.7: ABD is weak at the tap and the download step (the "Adımlar" tab).
    await click(q('[data-finance-panel-tab="funnel"]'));
    const step = (key: string) => q(`[data-finance-funnel-step="${key}"]`);
    await waitFor(() => expect(step("tap")).not.toBeNull());
    expect(step("tap")?.getAttribute("data-weak")).toBe("true");
    expect(step("download")?.getAttribute("data-weak")).toBe("true");
    expect(step("trial")?.getAttribute("data-weak")).toBeNull();
    expect(words(step("tap"))).toBe("Reklama dokunan 590 ilk adım · zayıf adım dokunma başı 2,10 $");
    expect(words(step("download"))).toBe("İndiren 270 indirme oranı %46 · zayıf adım indirme başı 4,59 $");
    expect(words(step("paid"))).toBe("Ücretli olan 37 ücretliye geçiş %25 abone başı 33,51 $");
    expect(textOf("[data-finance-funnel-note]")).toBe(
      "Zayıf adım: Reklama dokunan, İndiren. Bir adım, aynı kanaldaki öbür kampanyaların hepsinden kötüyse zayıf sayılır.",
    );

    // Countries: spend, taps and installs; no per-country cohort split yet (the "Ülkeler" tab).
    await click(q('[data-finance-panel-tab="countries"]'));
    await waitFor(() => expect(q('[data-finance-country="US"]')).not.toBeNull());
    expect(textOf('[data-finance-country="US"]')).toBe("Amerika Birleşik Devletleri 1.240 $ 590 270 — — —");
    expect(q("[data-finance-countries-note]")).not.toBeNull();

    // Closing the sheet leaves the table and drops the campaign from the address.
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await waitFor(() => expect(location).toBe("/TES/finance/returns"));
  });

  it("selects another row: Türkiye is weak at the trial and paid steps, with a gap noted", async () => {
    await renderPage();
    await waitFor(() => expect(row("camp-tr")).not.toBeNull());
    await click(row("camp-tr")?.querySelector("button"));
    await waitFor(() => expect(q('[data-finance-detail="camp-tr"] [data-finance-curve-note]')).not.toBeNull());
    expect(location).toBe("/TES/finance/returns?campaign=camp-tr");
    expect(financeApi.returnDetail).toHaveBeenCalledWith("company-1", "camp-tr", null, null);
    expect(textOf("[data-finance-curve-note]")).toContain("Bazı günlerin verisi eksik geldiği için o günler hesaba katılmadı.");
    expect(textOf('[data-finance-side="advice-watch"]')).toContain("her 1 $ için 0,92 $ geri geliyor");
    await click(q('[data-finance-panel-tab="funnel"]'));
    await waitFor(() => expect(q('[data-finance-funnel-step="trial"]')).not.toBeNull());
    expect(q('[data-finance-funnel-step="trial"]')?.getAttribute("data-weak")).toBe("true");
    expect(q('[data-finance-funnel-step="paid"]')?.getAttribute("data-weak")).toBe("true");
    expect(q('[data-finance-funnel-step="tap"]')?.getAttribute("data-weak")).toBeNull();
    expect(textOf("[data-finance-funnel-note]")).toContain("Zayıf adım: Denemeye başlayan, Ücretli olan.");
  });

  it("an early campaign says when its verdict comes, keeps the paid step pending and shows a late source", async () => {
    await renderPage("/TES/finance/returns?campaign=camp-gulf-b");
    await waitFor(() => expect(q('[data-finance-detail="camp-gulf-b"] [data-finance-curve-note]')).not.toBeNull());
    expect(textOf('[data-finance-detail-empty="early"]')).toBe("Henüz erken: kampanya 9 gündür yayında Hüküm 18 Oca tarihinde gelir (52 gün sonra).");
    expect(textOf("[data-finance-curve-note]")).toBe("Şimdilik 7. günde her 1 $ için 0,19 $ geldi; sonraki günlerin değeri o yaşa gelince ölçülür.");
    expect(n(q('[data-finance-curve-chart]')?.getAttribute("aria-label"))).toContain("14. gün ölçülmedi");
    expect(textOf('[data-finance-detail-fresh="late"]')).toBe("Son veri günü 25 Kas · gecikti");
    expect(textOf("[data-finance-stats]")).toContain("Hüküm tarihi 18 Oca hüküm 52 gün sonra");
    await click(q('[data-finance-panel-tab="funnel"]'));
    await waitFor(() => expect(q('[data-finance-funnel-step="paid"]')).not.toBeNull());
    const paid = q('[data-finance-funnel-step="paid"]');
    expect(paid?.getAttribute("data-pending")).toBe("true");
    expect(words(paid)).toBe("Ücretli olan 21 denemeler sürüyor henüz belli değil");
    expect(textOf("[data-finance-funnel-note]")).toContain("Denemeler sürdüğü için son adım henüz belli değil.");
  });

  it("marks a brand-search campaign and warns that its figure looks better than it is", async () => {
    await renderPage("/TES/finance/returns?campaign=camp-brand");
    await waitFor(() => expect(q("[data-finance-brand-warning]")).not.toBeNull());
    expect(q("[data-finance-brand-warning]")?.getAttribute("role")).toBe("note");
    expect(textOf("[data-finance-brand-warning]")).toContain("Dikkat: bu rakam olduğundan iyi görünür");
    expect(textOf("[data-finance-brand-warning]")).toContain("reklam bir ülkede 7 gün kapatılır");
    expect(textOf('[data-finance-side="advice-test"]')).toContain("Öneri: Kapatıp dene");
  });

  it("shows per-country subscribers, 60-day values and verdicts when the server splits cohorts by country", async () => {
    await renderPage("/TES/finance/returns?campaign=camp-gulf-a");
    await waitFor(() => expect(q("[data-finance-curve-note]")).not.toBeNull());
    expect(textOf("[data-finance-curve-note]")).toBe("Harcama 23. günde geri dönüyor; 60. günde her 1 $ için 1,71 $ gelmiş oluyor.");
    // A profitable campaign links to its area's budget request.
    expect(q("[data-finance-grow]")?.getAttribute("href")).toBe("/TES/finance/budget?request=new&areaId=area-apple-a");
    expect(words(q("[data-finance-grow]"))).toBe("Bu alanın bütçesini değiştir");
    await click(q('[data-finance-panel-tab="countries"]'));
    await waitFor(() => expect(q('[data-finance-country="AE"]')).not.toBeNull());
    expect(textOf('[data-finance-country="AE"]')).toBe("Birleşik Arap Emirlikleri 760 $ 1.080 600 71 1,92 $ Kârlı");
    expect(q('[data-finance-country="KW"] [data-finance-verdict="profitable"]')).not.toBeNull();
    expect(q("[data-finance-countries-note]")).toBeNull();
  });

  it("explains how a Paperclip campaign and a non-ad area are measured, without a detail read", async () => {
    await renderPage("/TES/finance/returns?campaign=roadmap-bf");
    await waitFor(() => expect(q('[data-finance-detail-empty="campaign"]')).not.toBeNull());
    expect(financeApi.returnDetail).not.toHaveBeenCalled();
    expect(textOf('[data-finance-detail-empty="campaign"]')).toContain("Kampanya ekranlarından 3.260 $ gelir geldi; her 1 $ 7,95 $ getirdi.");
    const open = [...document.querySelectorAll<HTMLAnchorElement>('[data-finance-detail="roadmap-bf"] a')].find((link) => n(link.textContent) === "Kampanyayı aç");
    // Campaign money has shipped (decision 8 of the phase-2 integration): the link opens the campaign's "Para" tab.
    expect(open?.getAttribute("href")).toBe("/TES/roadmap/roadmap-bf?tab=money");

    await click(row("area-store-a")?.querySelector("button"));
    await waitFor(() => expect(q('[data-finance-detail-empty="nonAd"]')).not.toBeNull());
    expect(financeApi.returnDetail).not.toHaveBeenCalled();
    const budget = [...document.querySelectorAll<HTMLAnchorElement>('[data-finance-detail="area-store-a"] a')].find(
      (link) => n(link.textContent) === "Bu alanın bütçesini aç",
    );
    expect(budget?.getAttribute("href")).toBe("/TES/finance/budget");
  });

  // Owner 2026-12-04 ("kurulum maliyetine göre"): an ad campaign's installs of the month and the CPI under its spend.
  it("shows an ad campaign's month installs and the cost of one install (CPI) under its spend", async () => {
    await renderPage();
    await waitFor(() => expect(row("camp-gulf-a")).not.toBeNull());
    expect(words(row("camp-gulf-a")?.querySelector("[data-finance-spend]"))).toBe("1.620 $ 1.200 kurulum kurulum başına 1,35 $ (CPI)");
    expect(words(row("camp-gulf-a")?.querySelector("[data-finance-cpi]"))).toBe("kurulum başına 1,35 $ (CPI)");
    // A row the server sent no installs for keeps the plain amount.
    expect(row("camp-abd")?.querySelector("[data-finance-installs]")).toBeNull();
  });

  // Review 2 #11: a Paperclip campaign's amount is its cost to date (§6.4), never "Kasım harcaması".
  it("labels a Paperclip campaign's amount as the campaign's total cost, in the table and the detail", async () => {
    await renderPage("/TES/finance/returns?campaign=roadmap-bf");
    await waitFor(() => expect(q('[data-finance-detail="roadmap-bf"]')).not.toBeNull());
    expect(words(row("roadmap-bf")?.querySelector("[data-finance-spend]"))).toBe("410 $ kampanyanın toplam maliyeti");
    // An ad campaign's cell stays the month's spend, without the note.
    expect(words(row("camp-abd")?.querySelector("[data-finance-spend]"))).toBe("1.240 $");
    expect(textOf('[data-finance-detail="roadmap-bf"] [data-finance-detail-sub]')).toBe(
      "2 ürün · Paperclip kampanyası (reklamsız) · kampanyanın toplam maliyeti 410 $",
    );
    expect(textOf('[data-finance-detail="roadmap-bf"] [data-finance-detail-sub]')).not.toContain("harcaması");
    // The cost to date includes linked ad spend (§4.9), so it is never called preparation alone.
    expect(textOf('[data-finance-detail-empty="campaign"]')).toContain(
      "Kampanyanın şimdiye dek toplam maliyeti 410 $: elle girilen giderler, kampanyanın görevlerindeki ajan maliyeti ve bağlı reklam kampanyalarının kampanya günlerindeki harcaması.",
    );
    expect(textOf('[data-finance-detail="roadmap-bf"] [data-finance-stats]')).toContain("Maliyet 410 $ toplam: hazırlık, ajan işi ve bağlı reklamlar");

    await click(row("camp-abd")?.querySelector("button"));
    await waitFor(() => expect(q('[data-finance-detail="camp-abd"]')).not.toBeNull());
    expect(textOf('[data-finance-detail="camp-abd"] [data-finance-detail-sub]')).toBe("Örnek uygulama A · Apple Ads · Kasım harcaması 1.240 $");
  });

  it("filters the total picture and the table by product", async () => {
    await renderPage();
    await waitFor(() => expect(q('[data-finance-product="project-b"]')).not.toBeNull());
    expect(words(q('[data-finance-product="all"]'))).toBe("Tümü 8");
    expect(q('[data-finance-product="all"]')?.getAttribute("aria-pressed")).toBe("true");
    await click(q('[data-finance-product="project-b"]'));
    await waitFor(() => expect(row("camp-abd")).toBeNull());
    expect(location).toBe("/TES/finance/returns?product=project-b");
    expect([...container.querySelectorAll("[data-finance-returns-row]")].map((entry) => entry.getAttribute("data-finance-returns-row"))).toEqual([
      "camp-uk",
      "camp-gulf-b",
      "roadmap-bf",
    ]);
    expect(words(q("[data-finance-total-picture]"))).toContain("Örnek uygulama B · 1–27 Kas");
    expect(textOf('[data-finance-picture-row="ad"]')).toContain("118 %38 1.090 $");
    expect(textOf("[data-finance-picture-ratio]")).toContain("1,13 $ getirdi");
    // Fork (finance campaign panel): picking a product opens no campaign by itself.
    expect(q("[data-finance-campaign-panel]")).toBeNull();
  });

  it("states the confirmed verdict rule, Erken until the 60-day value", async () => {
    await renderPage();
    await waitFor(() => expect(q("[data-finance-verdict-rule]")).not.toBeNull());
    expect(textOf('[data-finance-rule="profitable"]')).toBe("Kârlı 60 günde her 1 $ en az 1,00 $ getirdi. Öneri: devam et ya da büyüt.");
    expect(textOf('[data-finance-rule="borderline"]')).toBe("Sınırda 60 günde 0,80 $ ile 1,00 $ arası. Öneri: izle, teklifi düşür.");
    expect(textOf('[data-finance-rule="losing"]')).toBe("Zararda 60 günde 0,80 $ altında. Pazarlama karar verenlerine durdurma kartı açılabilir.");
    expect(textOf('[data-finance-rule="early"]')).toBe(
      "Erken Kampanya 30 günden yeniyse ya da 200 $ altında harcadıysa hüküm verilmez. 60 günlük değer gelene dek de Erken kalır: ilk hüküm 60. günde gelir, öncesinde tahmini hüküm verilmez.",
    );
    expect(textOf("[data-finance-rule-note]")).toContain("elinize geçen tutardır");
    // Owners get the settings link; a marketing decider does not (§11.4 #48).
    expect(q("[data-finance-rule-note] a")?.getAttribute("href")).toBe("/TES/finance/settings");
  });

  it("follows the company's own thresholds and income basis, and hides the settings link from a marketing decider", async () => {
    financeApi.access.mockResolvedValue(RETURNS_DECIDER_ACCESS);
    financeApi.returns.mockResolvedValue(
      sampleReturnsView({
        basis: "gross",
        rule: { verdictDays: 45, profitableMin: "1.2000", borderlineMin: "0.9000", earlyAgeDays: 30, earlySpendMinCents: "50000.0000000" },
      }),
    );
    await renderPage();
    await waitFor(() => expect(q("[data-finance-verdict-rule]")).not.toBeNull());
    expect(textOf('[data-finance-rule="profitable"]')).toContain("45 günde her 1 $ en az 1,20 $ getirdi.");
    expect(textOf('[data-finance-rule="early"]')).toContain("500 $ altında");
    expect(textOf('[data-finance-rule="early"]')).toContain("ilk hüküm 45. günde gelir");
    expect(textOf("[data-finance-rule-note]")).toContain("Gelir brüt satıştır");
    // Fork (finance, phase 3): the note's links for a marketing decider are "60 günden sonrası" and, since plan
    // 2026-12-04 Faz 3, "1 yıllık tahmin"; never the settings.
    expect(q('[data-finance-rule-note] a[href="/TES/finance/settings"]')).toBeNull();
    // No campaign is picked, so "60 günden sonrası" opens the whole month.
    expect([...container.querySelectorAll("[data-finance-rule-note] a")].map((link) => link.getAttribute("href"))).toEqual([
      "/TES/finance/returns/long-term",
      "/TES/finance/returns/forecast",
    ]);
    // Marketing deciders see the Getiri tab and Bütçe only.
    expect([...container.querySelectorAll("[data-finance-tab]")].map((tab) => tab.getAttribute("data-finance-tab"))).toEqual(["budget", "returns"]);
  });

  it("opens a Paperclip campaign on its tasks while campaign money is off", async () => {
    financeApi.access.mockResolvedValue(returnsAccess({ features: { ...returnsAccess().features, campaignMoney: false } }));
    await renderPage("/TES/finance/returns?campaign=roadmap-bf");
    await waitFor(() => expect(q('[data-finance-detail-empty="campaign"]')).not.toBeNull());
    const open = [...document.querySelectorAll<HTMLAnchorElement>('[data-finance-detail="roadmap-bf"] a')].find((link) => n(link.textContent) === "Kampanyayı aç");
    expect(open?.getAttribute("href")).toBe("/TES/roadmap/roadmap-bf");
  });

  it("stays hidden while the returns feature is off: the page sends to the first tab and reads nothing", async () => {
    const base = financeAccess();
    financeApi.access.mockResolvedValue(
      financeAccess({ tabs: ["overview", "budget", "returns", "entries", "sources", "settings"], features: { ...base.features, returns: false } }),
    );
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("other page"));
    expect(location).toBe("/TES/finance/overview");
    expect(financeApi.returns).not.toHaveBeenCalled();
  });

  it("shows a refused read with the code's text and a retry", async () => {
    financeApi.returns.mockRejectedValueOnce(new ApiError("forbidden", 403, { error: "Forbidden", code: "business_finance_forbidden" }));
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Getiri okunamadı"));
    expect(container.textContent).toContain("Finans'ta bunu yapma iznin yok.");
    await click(buttonIn(container, "Tekrar dene"));
    await waitFor(() => expect(row("camp-abd")).not.toBeNull());
  });

  it("shows a failed campaign detail with the code's text and a retry, leaving the table in place", async () => {
    financeApi.returnDetail.mockRejectedValueOnce(new ApiError("not found", 404, { error: "Not found", code: "not_found" }));
    await renderPage("/TES/finance/returns?campaign=camp-abd");
    await waitFor(() => expect(q("[data-finance-detail-error]")).not.toBeNull());
    expect(row("camp-abd")).not.toBeNull();
    expect(textOf("[data-finance-detail-error]")).toContain("Kampanyanın ayrıntısı okunamadı.");
    await click(buttonIn(q("[data-finance-detail-error]"), "Tekrar dene"));
    await waitFor(() => expect(q("[data-finance-curve-chart]")).not.toBeNull());
  });
});
