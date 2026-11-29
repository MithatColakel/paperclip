// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceLongTermPage } from "../../../pages/departments/finance/FinanceLongTermPage";
import { FinanceReturnsPage } from "../../../pages/departments/finance/FinanceReturnsPage";
import { LONG_TERM_SOURCE_A, LONG_TERM_SOURCE_B, sampleLongTermView } from "./long-term-test-fixtures";
import {
  RETURNS_DECIDER_ACCESS,
  returnsAccess,
  sampleCampaigns,
  sampleReturnAreas,
  sampleReturnDetail,
  sampleReturnsView,
} from "./returns-test-fixtures";

/**
 * Fork (finance, phase 3): "60 günden sonrası" (doc §6.5, §11.1, draft FinansUzunVade): the table of each ad campaign's
 * return over time with its measured and estimated marks, the selected campaign's chart (measured bars solid, forecast
 * bars dashed) and sentence, the 180-day threshold and the other reasons a row has no forecast, the link from Getiri,
 * the phase gate and the refusals.
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  longTermReturns: vi.fn(),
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
            <Route path="/:companyPrefix/finance/returns/long-term" element={<FinanceLongTermPage />} />
            <Route path="/:companyPrefix/finance/returns" element={<FinanceReturnsPage />} />
            <Route path="*" element={<p>other page</p>} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

const renderPage = (entry = "/TES/finance/returns/long-term") => renderAt(entry);

/** Text with the formatter's no-break spaces read as plain spaces ("1,71 $"). */
const n = (value: string | null | undefined) => (value ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
/** The text of every text node, joined with spaces (the way a reader hears adjacent spans), whitespace collapsed. */
function words(element: Element | null | undefined): string {
  if (!element) return "";
  const parts: string[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) parts.push(node.textContent ?? "");
  return n(parts.join(" "));
}
const q = <T extends Element = HTMLElement>(selector: string, scope: ParentNode = container) => scope.querySelector<T>(selector);
const row = (id: string) => q(`[data-finance-long-term-row="${id}"]`);
const cell = (id: string, age: number) => q(`[data-finance-long-term-cell="${age}"]`, row(id) ?? container);
const detail = () => q("[data-finance-long-term-detail]");
const note = (kind: string) => q(`[data-finance-long-term-note="${kind}"]`);
const buttonIn = (scope: ParentNode | null, label: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => n(button.textContent) === label) as HTMLButtonElement | undefined;

async function click(element: HTMLElement | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => {
    element!.click();
  });
  await settle();
}

describe("Finans › Getiri › 60 günden sonrası", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.access.mockReset().mockResolvedValue(returnsAccess());
    financeApi.longTermReturns.mockReset().mockResolvedValue(sampleLongTermView());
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

  it("lists each ad campaign's return over time, measured values apart from the forecasts", async () => {
    await renderPage();
    await waitFor(() => expect(row("camp-gulf-a")).not.toBeNull());
    expect(financeApi.longTermReturns).toHaveBeenCalledWith("company-1", null);
    // Everything the page shows comes from its own read.
    expect(financeApi.returns).not.toHaveBeenCalled();
    expect(setBreadcrumbs).toHaveBeenCalledWith([
      { label: "Finans", href: "/finance/overview" },
      { label: "Getiri", href: "/finance/returns" },
      { label: "60 günden sonrası" },
    ]);
    expect(q('[data-finance-tab="returns"]')?.getAttribute("aria-current")).toBe("page");
    expect(words(q("h2"))).toBe("60 günden sonrası");
    expect(words(container)).toContain("Bu sayfadaki 12 ay rakamları ve ölçülmemiş her rakam tahmindir.");
    expect(words(container)).not.toContain("Aşama 3");

    // The draft's columns, in the server's order.
    expect([...container.querySelectorAll("[data-finance-long-term-table] th[scope=col]")].map((th) => n(th.textContent))).toEqual([
      "Reklam kampanyası",
      "60 gün (ölçülen)",
      "6 ay",
      "12 ay (tahmini)",
      "60 günlük hüküm",
      "12 ayda beklenen",
    ]);
    expect([...container.querySelectorAll("[data-finance-long-term-row]")].map((entry) => entry.getAttribute("data-finance-long-term-row"))).toEqual([
      "camp-gulf-a",
      "camp-brand",
      "camp-tr",
      "camp-abd",
      "camp-uk",
      "camp-gulf-b",
      "camp-de",
      "camp-nl",
      "camp-se",
    ]);

    // The line under each name: the product and the channel (two "Körfez ülkeleri" campaigns stay apart).
    const sub = (id: string) => words(q("[data-finance-long-term-sub]", row(id)!));
    expect(sub("camp-gulf-a")).toBe("Örnek uygulama A · Apple Ads");
    expect(sub("camp-gulf-b")).toBe("Örnek uygulama B · Apple Ads");
    expect(sub("camp-nl")).toBe("Görme iznin olmayan bir ürün · Apple Ads");

    // Körfez ülkeleri (A): the measured 60 days and 6 months; the 12-month column is the forecast behind the expected verdict.
    expect(words(cell("camp-gulf-a", 60))).toBe("1,71 $");
    expect(cell("camp-gulf-a", 60)?.getAttribute("data-measured")).toBe("measured");
    expect(words(cell("camp-gulf-a", 180))).toBe("2,35 $ ölçülen");
    expect(words(cell("camp-gulf-a", 365))).toBe("2,90 $");
    expect(cell("camp-gulf-a", 365)?.getAttribute("data-measured")).toBe("estimated");
    // Türkiye: only the 60 days are measured.
    expect(words(cell("camp-tr", 60))).toBe("0,92 $");
    expect(words(cell("camp-tr", 180))).toBe("1,18 $ tahmini");

    // The 60-day verdict solid, the expected 12-month one dashed, worded when it differs.
    const verdict = (id: string) => words(q("[data-finance-verdict]", row(id)!));
    const expected = (id: string) => q("[data-finance-expected]", row(id)!);
    expect(verdict("camp-gulf-a")).toBe("Kârlı");
    expect(n(expected("camp-gulf-a")?.textContent)).toBe("Kârlı");
    expect(expected("camp-gulf-a")?.className).toContain("border-dashed");
    expect(q("[data-finance-verdict]", row("camp-gulf-a")!)?.className).not.toContain("border-dashed");
    expect(verdict("camp-tr")).toBe("Sınırda");
    expect(n(expected("camp-tr")?.textContent)).toBe("Kârlı olması bekleniyor");
    expect(verdict("camp-abd")).toBe("Zararda");
    expect(n(expected("camp-abd")?.textContent)).toBe("Sınırda olması bekleniyor");
    // Körfez ülkeleri (B): new, no 60-day value, no forecast.
    expect(verdict("camp-gulf-b")).toBe("Erken");
    expect(expected("camp-gulf-b")?.getAttribute("data-finance-expected")).toBe("early");
    expect(n(expected("camp-gulf-b")?.textContent)).toBe("Erken");
    expect(words(cell("camp-gulf-b", 60))).toBe("—");
    expect(words(cell("camp-gulf-b", 365))).toBe("—");
    // The "Dikkat" mark of a brand-search campaign.
    expect(words(row("camp-brand"))).toContain("Dikkat: bir kısmı zaten gelirdi");
    expect(words(row("camp-gulf-a"))).not.toContain("Dikkat");

    expect(words(q("[data-finance-long-term-legend]"))).toBe(
      "Dolu etiket: 60 günlük ölçümle verilen hüküm Kesik çizgili etiket: tahmine dayanan beklenti",
    );
  });

  it("draws the selected campaign's curve with measured bars solid and forecast bars dashed", async () => {
    await renderPage();
    await waitFor(() => expect(detail()).not.toBeNull());
    expect(detail()?.getAttribute("data-finance-long-term-detail")).toBe("camp-gulf-a");
    expect(row("camp-gulf-a")?.querySelector("button")?.getAttribute("aria-pressed")).toBe("true");
    expect(words(q("h2", detail()!))).toBe("Körfez ülkeleri");
    expect(words(detail())).toContain("Örnek uygulama A · Apple Ads");
    expect(words(q("[data-finance-long-term-verdicts]"))).toBe("60 günlük hüküm Kârlı 12 ayda beklenen Kârlı");

    const chart = q('[data-finance-long-term-bars][role="img"]');
    expect(n(chart?.getAttribute("aria-label"))).toBe(
      "Körfez ülkeleri, harcanan her 1 $ için gelen: 60 gün 1,71 $ (ölçülen), 4 ay 2,05 $ (ölçülen), 6 ay 2,35 $ (ölçülen), 9 ay 2,65 $ (tahmini), 12 ay 2,90 $ (tahmini). Hedef 1,00 $.",
    );
    expect([...container.querySelectorAll("[data-finance-long-term-bar]")].map((bar) => bar.getAttribute("data-measured"))).toEqual([
      "measured",
      "measured",
      "measured",
      "estimated",
      "estimated",
    ]);
    expect(q('[data-finance-long-term-bar="365"] span[style]')?.className).toContain("border-dashed");
    expect(q('[data-finance-long-term-bar="60"] span[style]')?.className).not.toContain("border-dashed");
    expect(words(q("[data-finance-long-term-story]"))).toBe(
      "Harcama 60 günde dönüyor. 6 ayda her 1 $ 2,35 $ getirdi. Tahmine göre 12 ayda her 1 $ 2,90 $ getiriyor.",
    );
    expect(q("[data-finance-long-term-note]")).toBeNull();

    // Türkiye: back by the forecast in month 4; the pick goes into the address.
    await click(row("camp-tr")?.querySelector("button"));
    await waitFor(() => expect(detail()?.getAttribute("data-finance-long-term-detail")).toBe("camp-tr"));
    expect(location).toBe("/TES/finance/returns/long-term?campaign=camp-tr");
    expect(row("camp-tr")?.querySelector("button")?.getAttribute("aria-pressed")).toBe("true");
    expect(row("camp-gulf-a")?.querySelector("button")?.getAttribute("aria-pressed")).toBe("false");
    expect(words(q("[data-finance-long-term-verdicts]"))).toBe("60 günlük hüküm Sınırda 12 ayda beklenen Kârlı olması bekleniyor");
    expect(words(q("[data-finance-long-term-story]"))).toBe(
      "Harcama 60 günde dönmüyor ama tahmine göre 4. ayda dönüyor. 12 ayda her 1 $ 1,35 $ getiriyor.",
    );
    expect(q("[data-finance-long-term-back]")?.getAttribute("href")).toBe("/TES/finance/returns?campaign=camp-tr");

    // A brand-search campaign's sentence ends with the "Dikkat" note.
    await click(row("camp-brand")?.querySelector("button"));
    await waitFor(() => expect(words(q("[data-finance-long-term-story]"))).toContain("Dikkat: bu abonelerin bir kısmı reklam olmasa da gelirdi."));
  });

  it("explains the 180-day threshold: no forecast without 6 months of history", async () => {
    await renderPage("/TES/finance/returns/long-term?campaign=camp-de");
    await waitFor(() => expect(detail()?.getAttribute("data-finance-long-term-detail")).toBe("camp-de"));
    // The method panel states the rule; the draft's renewal-rate line is gone (no annual-renewal model).
    const method = words(q("[data-finance-long-term-method]"));
    expect(method).toContain("Tahmin nasıl yapılır");
    expect(method).toContain("En az 6 aylık geçmişi olmayan kampanyada tahmin yapılmaz.");
    expect(method).toContain("Kampanyanın o yaşa varmış eski kuşağı yoksa aynı ürünün bütün kuşaklarına bakılır.");
    expect(method).toContain("Yıllık yenilemeler ayrıca hesaplanmaz");
    expect(method).not.toContain("%38");
    // The table says why there is no forecast.
    expect(words(q("[data-finance-long-term-expected]", row("camp-de")!))).toBe("Tahmin yok En az 6 aylık geçmiş gerekir");
    expect(q("[data-finance-long-term-no-forecast]", row("camp-gulf-b")!)).toBeNull();
    expect(q("[data-finance-long-term-no-forecast]", row("camp-gulf-a")!)).toBeNull();
    // The detail draws the measured ages only and says why.
    expect([...container.querySelectorAll("[data-finance-long-term-bar]")].map((bar) => bar.getAttribute("data-measured"))).toEqual([
      "measured",
      "measured",
      "none",
      "none",
      "none",
    ]);
    expect(n(q('[data-finance-long-term-bars][role="img"]')?.getAttribute("aria-label"))).toContain("6 ay — (tahmin yok)");
    expect(words(note("history_too_short"))).toBe(
      "Tahmin yapılmaz Bu kampanyanın en eski kuşağı 180 günden genç. En az 6 aylık geçmişi olmayan kampanyada tahmin yapılmaz; burada yalnız ölçülen rakamlar var. Kampanyanın ilk harcaması 130 gün önceydi.",
    );
    expect(note("history_too_short")?.getAttribute("role")).toBe("note");

    // A new campaign (Erken): nothing to draw yet.
    await click(row("camp-gulf-b")?.querySelector("button"));
    await waitFor(() => expect(q("[data-finance-long-term-nothing]")).not.toBeNull());
    expect(q("[data-finance-long-term-nothing]")?.getAttribute("data-finance-long-term-nothing")).toBe("early");
    expect(words(q("[data-finance-long-term-nothing]"))).toBe(
      "Henüz erken: tahmin yapılmaz Kampanya yeni; 60 günlük ölçümü henüz yok. En az 6 aylık geçmişi olmayan kampanyada tahmin yapılmaz.",
    );
    expect(q("[data-finance-long-term-chart]")).toBeNull();
  });

  it("says when a forecast stands on the product's cohorts, and when none could be made", async () => {
    await renderPage("/TES/finance/returns/long-term?campaign=camp-nl");
    await waitFor(() => expect(detail()?.getAttribute("data-finance-long-term-detail")).toBe("camp-nl"));
    expect(words(note("from_product"))).toBe("Bu kampanyanın o yaşa varmış kuşağı olmadığından tahmin, ürünün bütün kuşaklarına dayanıyor.");
    expect(words(detail())).toContain("Görme iznin olmayan bir ürün · Apple Ads");

    expect(words(q("[data-finance-long-term-expected]", row("camp-se")!))).toBe("Tahmin yok 12 aya varan kuşak yok");
    await click(row("camp-se")?.querySelector("button"));
    await waitFor(() => expect(note("no_multiplier")).not.toBeNull());
    expect(words(note("no_multiplier"))).toBe(
      "Tahmin yapılamadı Bu kampanyanın da ürününün de 12 aya varmış kuşağı yok; burada yalnız ölçülen rakamlar var.",
    );
    expect(note("from_product")).toBeNull();
    expect(words(q("[data-finance-long-term-story]"))).toBe("Harcama 60 günde dönüyor. 6 ayda her 1 $ 1,41 $ getirdi.");
  });

  it("says which source's reads beyond 60 days are not verified or failed, for this page only (decision 2)", async () => {
    // Every read works in the sample: no notice.
    await renderPage();
    await waitFor(() => expect(row("camp-gulf-a")).not.toBeNull());
    expect(q("[data-finance-long-term-reads]")).toBeNull();

    financeApi.longTermReturns.mockResolvedValue(
      sampleLongTermView({
        reads: [
          { sourceId: LONG_TERM_SOURCE_A, projectId: "project-a", state: "failed", code: "bad_request", failedAt: "2026-11-28T12:00:00.000Z", readAt: "2026-11-20T12:00:00.000Z" },
          { sourceId: LONG_TERM_SOURCE_B, projectId: "project-b", state: "unverified", code: null, failedAt: null, readAt: null },
          { sourceId: "3a000000-0000-4000-8000-0000000000c1", projectId: "project-c", state: "failed", code: "response_shape", failedAt: "2026-11-28T12:30:00.000Z", readAt: null },
        ],
      }),
    );
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderPage();
    await waitFor(() => expect(q("[data-finance-long-term-reads]")).not.toBeNull());
    const notice = q("[data-finance-long-term-reads]")!;
    expect(notice.getAttribute("role")).toBe("status");
    expect(words(notice.querySelector("span"))).toBe("Bazı kaynakların 60 günden sonraki okumaları eksik");
    expect([...notice.querySelectorAll("[data-finance-long-term-read]")].map((item) => [item.getAttribute("data-finance-long-term-read"), words(item)])).toEqual([
      [
        "failed",
        "Adapty · Örnek uygulama A: okunamadı. Son deneme 28 Kas tarihinde başarısız oldu. Sağlayıcı isteği kabul etmedi. 4–12 ay değerleri 20 Kas tarihindeki son başarılı okumaya dayanıyor.",
      ],
      [
        "unverified",
        "Adapty · Örnek uygulama B: doğrulanmadı. 60 günden sonrası bu kaynaktan henüz başarıyla okunmadı; 4, 6, 9 ve 12 ay değerleri eksik olabilir.",
      ],
      [
        "failed",
        "Adapty · görme iznin olmayan bir ürün: okunamadı. Son deneme 28 Kas tarihinde başarısız oldu. Sağlayıcının cevabı beklenen biçimde değil. Bu kaynaktan henüz başarılı bir okuma yok; 4–12 ay değerleri eksik olabilir.",
      ],
    ]);
    expect(words(notice)).toContain("Bu durum yalnız bu sayfayı etkiler: günlük rakamlar, kaynağın Kaynaklar'daki durumu ve sonraki çekim değişmez.");
    // The table still shows what was read before.
    expect(row("camp-gulf-a")).not.toBeNull();
  });

  it("keeps the period of the address, shows it in the header and goes back to Getiri on it", async () => {
    financeApi.longTermReturns.mockResolvedValue(sampleLongTermView({ month: "2026-10", asOfDay: "2026-10-31" }));
    await renderPage("/TES/finance/returns/long-term?month=2026-10");
    await waitFor(() => expect(row("camp-gulf-a")).not.toBeNull());
    expect(financeApi.longTermReturns).toHaveBeenCalledWith("company-1", "2026-10");
    expect(q('button[aria-label^="Dönem:"]')?.getAttribute("aria-label")).toBe("Dönem: Ekim 2026");
    expect(q("[data-finance-long-term-back]")?.getAttribute("href")).toBe("/TES/finance/returns?month=2026-10&campaign=camp-gulf-a");
  });

  it("opens for a marketing decider too", async () => {
    financeApi.access.mockResolvedValue(RETURNS_DECIDER_ACCESS);
    await renderPage();
    await waitFor(() => expect(row("camp-gulf-a")).not.toBeNull());
    expect(location).toBe("/TES/finance/returns/long-term");
  });

  it("opens Getiri while beyond 60 days has not shipped", async () => {
    const access = returnsAccess();
    financeApi.access.mockResolvedValue(returnsAccess({ features: { ...access.features, longTerm: false } }));
    await renderPage("/TES/finance/returns/long-term?month=2026-10");
    await waitFor(() => expect(location).toBe("/TES/finance/returns?month=2026-10"));
    expect(financeApi.longTermReturns).not.toHaveBeenCalled();
  });

  it("shows a refused read with the code's text and a retry", async () => {
    financeApi.longTermReturns.mockRejectedValueOnce(new ApiError("forbidden", 403, { error: "Forbidden", code: "business_finance_forbidden" }));
    await renderPage();
    await waitFor(() => expect(words(container)).toContain("60 günden sonrası okunamadı"));
    expect(words(container)).toContain("Finans'ta bunu yapma iznin yok.");
    await click(buttonIn(container, "Tekrar dene"));
    await waitFor(() => expect(row("camp-gulf-a")).not.toBeNull());
    expect(financeApi.longTermReturns).toHaveBeenCalledTimes(2);
  });

  it("says so when no campaign has a long-term row", async () => {
    financeApi.longTermReturns.mockResolvedValue(sampleLongTermView({ rows: [] }));
    await renderPage();
    await waitFor(() => expect(q("[data-finance-long-term-empty]")).not.toBeNull());
    expect(words(q("[data-finance-long-term-empty]"))).toContain("Bu ay 60 günden sonrası gösterilecek reklam kampanyası yok");
    expect(detail()).toBeNull();
    expect(q("[data-finance-long-term-method]")).not.toBeNull();
  });

  it("is linked from Getiri's verdict rule once it ships, with the selected campaign", async () => {
    await renderAt("/TES/finance/returns");
    await waitFor(() => expect(q("[data-finance-long-term-link]")).not.toBeNull());
    const link = q<HTMLAnchorElement>("[data-finance-long-term-link]");
    expect(n(link?.textContent)).toBe("60 günden sonrası");
    // The first row (an open stop card on an ad campaign) is selected on Getiri.
    expect(link?.getAttribute("href")).toBe("/TES/finance/returns/long-term?campaign=camp-abd");
    await click(link);
    await waitFor(() => expect(detail()?.getAttribute("data-finance-long-term-detail")).toBe("camp-abd"));
    expect(location).toBe("/TES/finance/returns/long-term?campaign=camp-abd");
  });

  it("carries Getiri's period, and no campaign for a row that is not an ad campaign", async () => {
    await renderAt("/TES/finance/returns?month=2026-10&campaign=roadmap-bf");
    await waitFor(() => expect(q("[data-finance-long-term-link]")).not.toBeNull());
    expect(q("[data-finance-long-term-link]")?.getAttribute("href")).toBe("/TES/finance/returns/long-term?month=2026-10");
  });

  it("keeps Getiri's verdict rule without the link while beyond 60 days is off", async () => {
    const access = returnsAccess();
    financeApi.access.mockResolvedValue(returnsAccess({ features: { ...access.features, longTerm: false } }));
    await renderAt("/TES/finance/returns?month=2026-10");
    await waitFor(() => expect(q("[data-finance-verdict-rule]")).not.toBeNull());
    expect(q("[data-finance-long-term-link]")).toBeNull();
  });

  it("reads in English", async () => {
    await i18n.changeLanguage("en");
    try {
      financeApi.longTermReturns.mockResolvedValue(
        sampleLongTermView({
          reads: [
            { sourceId: LONG_TERM_SOURCE_A, projectId: "project-a", state: "failed", code: "bad_request", failedAt: "2026-11-28T12:00:00.000Z", readAt: "2026-11-20T12:00:00.000Z" },
            { sourceId: LONG_TERM_SOURCE_B, projectId: "project-b", state: "ok", code: null, failedAt: null, readAt: "2026-11-28T12:00:00.000Z" },
          ],
        }),
      );
      await renderPage("/TES/finance/returns/long-term?campaign=camp-tr");
      await waitFor(() => expect(detail()?.getAttribute("data-finance-long-term-detail")).toBe("camp-tr"));
      expect([...(q("[data-finance-long-term-reads]")?.querySelectorAll("[data-finance-long-term-read]") ?? [])].map(words)).toEqual([
        "Adapty · Örnek uygulama A: could not be read. The latest try on Nov 28 failed. The provider did not accept the request. The 4–12 month values come from the last successful read on Nov 20.",
      ]);
      expect(n(q("[data-finance-expected]", row("camp-tr")!)?.textContent)).toBe("Expected to turn profitable");
      expect(words(q("[data-finance-long-term-story]"))).toBe(
        "The spend does not come back within 60 days, but by the forecast it does in month 4. In 12 months each $1 brings back $1.35.",
      );
      expect(words(q("[data-finance-long-term-method]"))).toContain("No forecast is made for a campaign with less than 6 months of history.");
      expect(words(q("[data-finance-long-term-expected]", row("camp-de")!))).toBe("No forecast Needs at least 6 months of history");
    } finally {
      await i18n.changeLanguage("tr");
    }
  });
});
