// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BUSINESS_FINANCE_FEATURES, type BusinessFinanceSummary } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceOverviewPage } from "../../../pages/departments/finance/FinanceOverviewPage";
import { FinanceIndex } from "../../../pages/departments/finance/FinanceRoute";
import { financeHomePath, financeMenuTarget, financeVisibleTabs } from "./finance-model";
import { financeAccess, SAMPLE_AS_OF } from "./finance-test-fixtures";
import { emptyForecastView, sampleForecastView } from "./forecast-test-fixtures";
import { OVERRUN_CARD, emptySummary, sampleSummary, usd } from "./overview-test-fixtures";

/**
 * Fork (finance): Genel bakış at desktop width (doc §11.1, draft FinansGenel): the tiles against the same days of
 * October, the breakdown with its estimated and final marks, six months, freshness, subscriber movement with "Geri
 * dönen ve diğer", products, attention items and the note; an empty month, the gross basis, a refused read, the
 * module off, and the header's "Tüm şirketler" link for owners of several companies.
 */

// Fork (finance) plan 2026-12-04 Faz 3: `forecastReturns` feeds the "Reklam kârı (tahmini)" block.
const financeApi = vi.hoisted(() => ({ access: vi.fn(), summary: vi.fn(), budgets: vi.fn(), enable: vi.fn(), forecastReturns: vi.fn() }));
const boardAccess = vi.hoisted(() => ({ getCurrentBoardAccess: vi.fn() }));
const setBreadcrumbs = vi.hoisted(() => vi.fn());
const companyState = vi.hoisted(() => ({
  companies: [{ id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" }] as Array<Record<string, unknown>>,
}));

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/api/departments", () => ({ departmentsApi: { decisionCenter: vi.fn() } }));
vi.mock("@/api/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/access")>()),
  accessApi: boardAccess,
}));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Örnek şirket" },
    companies: companyState.companies,
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let summary: BusinessFinanceSummary;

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
            <Route path="*" element={<p>other page</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

const block = (name: string) => container.querySelector<HTMLElement>(`[data-finance-block="${name}"]`);
/** Text with the no-break space between an amount and "$" (doc §3.3) read as a plain space. */
const content = (node: Node | null | undefined) => (node?.textContent ?? "").replace(/\u00a0/g, " ");
const text = (selector: string, scope: ParentNode = container) => content(scope.querySelector(selector));
const linkIn = (scope: ParentNode | null, label: string) =>
  [...(scope?.querySelectorAll("a") ?? [])].find((anchor) => anchor.textContent?.trim() === label) as HTMLAnchorElement | undefined;

describe("Finans › Genel bakış", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    summary = sampleSummary();
    companyState.companies = [{ id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" }];
    financeApi.access.mockReset().mockResolvedValue(financeAccess());
    financeApi.summary.mockReset().mockImplementation(async () => summary);
    financeApi.budgets.mockReset();
    financeApi.enable.mockReset();
    financeApi.forecastReturns.mockReset().mockResolvedValue(sampleForecastView());
    boardAccess.getCurrentBoardAccess.mockReset();
    setBreadcrumbs.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("shows the tiles against the same days of October and the breakdown line by line", async () => {
    await renderPage();
    await waitFor(() => expect(block("breakdown")).not.toBeNull());
    expect(financeApi.summary).toHaveBeenCalledWith("company-1", null);

    // FinansBaslik: the overview tab is the current one; the draft-only pill is gone.
    expect(container.querySelector('[data-finance-tab="overview"]')?.getAttribute("aria-current")).toBe("page");
    expect(content(container)).not.toContain("Değerler örnektir");
    expect(setBreadcrumbs).toHaveBeenCalledWith([{ label: "Finans", href: "/finance/overview" }, { label: "Genel bakış" }]);
    expect(container.querySelector('button[aria-label="Dönem: Kasım 2026 · 1–27 Kas"]')).not.toBeNull();

    const income = text('[data-finance-tile="income"]');
    expect(income).toContain("Gelir (elinize geçen)");
    expect(income).toContain("26.110 $");
    expect(income).toContain("Ekim ayının aynı gününe göre");
    expect(income).toContain("+%11");
    expect(text('[data-finance-tile="expense"]')).toContain("14.910 $");
    expect(text('[data-finance-tile="expense"]')).toContain("+%7");
    const profit = text('[data-finance-tile="profit"]');
    expect(profit).toContain("Kâr (şirket vergisi öncesi)");
    expect(profit).toContain("11.200 $");
    expect(profit).toContain("Ekim ayında aynı gün 9.580 $ idi");
    expect(profit).toContain("+%17");
    expect(text('[data-finance-tile="margin"]')).toContain("%43");
    expect(text('[data-finance-tile="margin"]')).toContain("Her 100 $ gelirin 43 $'ı kalıyor");

    const breakdown = block("breakdown")!;
    expect(breakdown.textContent).toContain("1–27 Kas");
    const line = (key: string) => text(`[data-finance-income="${key}"]`, breakdown);
    expect(line("customersPaid")).toContain("Abonelik satışları (müşterilerin ödediği)");
    expect(line("customersPaid")).toContain("33.600 $");
    expect(line("storeTax")).toContain("−2.400 $");
    expect(line("refunds")).toContain("−740 $");
    expect(line("storeCommission")).toContain("−5.480 $");
    expect(line("subscriptionNet")).toContain("Abonelikten elinize geçen");
    expect(line("subscriptionNet")).toContain("24.980 $");
    expect(line("newSubscriptions")).toContain("%37");
    expect(line("newSubscriptions")).toContain("9.240 $");
    expect(line("renewals")).toContain("%63");
    expect(line("renewals")).toContain("15.740 $");
    expect(text('[data-finance-total="income"]', breakdown)).toContain("26.110 $");
    const expense = (id: string) => text(`[data-finance-expense="${id}"]`, breakdown);
    expect(expense("group:marketing")).toContain("Pazarlama");
    expect(expense("group:marketing")).toContain("%48");
    expect(expense("group:marketing")).toContain("7.150 $");
    expect(expense("ad_spend:area-apple-a")).toContain("Apple Ads · Örnek uygulama A");
    expect(expense("ad_spend:area-apple-a")).toContain("4.180 $");
    expect(expense("creative")).toContain("Kreatif üretim");
    expect(expense("group:servers")).toContain("%33");
    expect(expense("group:ai_agents")).toContain("Paperclip kendi kaydından ekler");
    expect(expense("group:ai_agents")).toContain("1.640 $");
    expect(expense("group:tools")).toContain("%8");
    expect(text('[data-finance-total="expense"]', breakdown)).toContain("14.910 $");
    expect(text('[data-finance-total="profit"]', breakdown)).toContain("11.200 $");
    expect(text('[data-finance-total="profit"]', breakdown)).toContain("şirketin kendi vergisi düşülmeden");
  });

  it("marks in-app ad income estimated until the month closes, or final", async () => {
    await renderPage();
    await waitFor(() => expect(block("breakdown")).not.toBeNull());
    const inApp = container.querySelector('[data-finance-income="inAppAds"]')!;
    expect(content(inApp)).toContain("1.130 $");
    expect(inApp.querySelector('[data-finance-certainty="estimated"]')?.textContent).toBe("Tahmini · ay sonunda kesinleşir");
    expect(content(block("note"))).toContain("Adapty'den ve reklam panelinden gelen günlük rakamlar ay kapanana dek tahminidir.");
    // The month still running reads "(ilk 27 gün)" in the six months.
    expect(text("[data-finance-month-detail]")).toContain("Kasım 2026 (ilk 27 gün)");

    act(() => root.unmount());
    root = createRoot(container);
    summary = sampleSummary({ inAppAdsEstimated: false });
    await renderPage();
    await waitFor(() => expect(block("breakdown")).not.toBeNull());
    const final = container.querySelector('[data-finance-income="inAppAds"] [data-finance-certainty]');
    expect(final?.getAttribute("data-finance-certainty")).toBe("final");
    expect(final?.textContent).toBe("Kesin");
  });

  it("draws six months, and the picked month's figures below", async () => {
    await renderPage();
    await waitFor(() => expect(block("six-months")).not.toBeNull());
    const months = [...container.querySelectorAll<HTMLButtonElement>("[data-finance-month]")];
    expect(months.map((button) => button.getAttribute("data-finance-month"))).toEqual([
      "2026-06",
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
    ]);
    expect(months[5]?.getAttribute("aria-pressed")).toBe("true");
    expect(months[0]?.getAttribute("aria-label")).toBe("Haziran 2026: gelir 17,2 bin dolar, gider 12,1 bin dolar, kâr 5,1 bin dolar");
    expect(content(months[5])).toContain("11,2");
    await act(async () => months[0]!.click());
    expect(months[0]?.getAttribute("aria-pressed")).toBe("true");
    expect(text("[data-finance-month-detail]")).toBe("Haziran 2026Gelir 17,2 bin $ · gider 12,1 bin $ · kâr 5,1 bin $");
  });

  it("says how fresh each source is, with the six statuses and Girilmedi for a missing invoice", async () => {
    await renderPage();
    await waitFor(() => expect(block("freshness")).not.toBeNull());
    const row = (id: string) => container.querySelector(`[data-finance-freshness="${id}"]`);
    const pill = (id: string) => row(id)?.querySelector("[data-finance-status]");
    expect(content(row("adapty-a"))).toContain("Son veri bugün 07:02");
    expect(pill("adapty-a")?.textContent).toBe("Bağlı");
    expect(content(row("apple-b"))).toContain("2 gün eksik; son veri günü 25 Kas");
    expect(pill("apple-b")?.textContent).toBe("Gecikti");
    expect(content(row("manual-expenses"))).toContain("2 fatura girilmedi (Örnek sunucu, Örnek araç)");
    expect(pill("manual-expenses")?.getAttribute("data-finance-status")).toBe("not_entered");
    expect(pill("manual-expenses")?.textContent).toBe("Girilmedi");
    expect(content(row("manual-income"))).toContain("Elle girilir; bekleyen fatura yok");
    expect(pill("manual-income")?.textContent).toBe("Bağlı");
    expect(content(row("paperclip-costs"))).toContain("Paperclip'in kendi kaydı, otomatik");
    // An older server sends no way: the row reads by its dates only.
    expect(content(row("older"))).toContain("Henüz veri gelmedi");
    expect(pill("older")?.textContent).toBe("Kuruluyor");
    expect(linkIn(block("freshness"), "Kaynakları aç")?.getAttribute("href")).toBe("/TES/finance/sources");
  });

  it("marks the whole month estimated until it is closed, and final once closed", async () => {
    await renderPage();
    await waitFor(() => expect(block("breakdown")).not.toBeNull());
    const mark = () => block("breakdown")?.querySelector("[data-finance-month-certainty]");
    expect(mark()?.getAttribute("data-finance-month-certainty")).toBe("estimated");
    expect(mark()?.textContent).toBe("Tahmini · ay kapanınca kesinleşir");

    act(() => root.unmount());
    root = createRoot(container);
    summary = { ...sampleSummary(), certainty: "final" };
    await renderPage();
    await waitFor(() => expect(block("breakdown")).not.toBeNull());
    expect(mark()?.getAttribute("data-finance-month-certainty")).toBe("final");
    expect(mark()?.textContent).toBe("Kesin · ay kapandı");

    // The mark is the server's (decision 9: always sent), never guessed from the month: a past month that is over but
    // not closed (the month close is phase 3) stays estimated (H7).
    act(() => root.unmount());
    root = createRoot(container);
    summary = { ...sampleSummary(), month: "2026-10", partial: false, certainty: "estimated" };
    await renderPage("/TES/finance/overview?month=2026-10");
    await waitFor(() => expect(block("breakdown")).not.toBeNull());
    expect(mark()?.getAttribute("data-finance-month-certainty")).toBe("estimated");
    expect(mark()?.textContent).toBe("Tahmini · ay kapanınca kesinleşir");
  });

  it("sends an owner from the Finans root to Genel bakış", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/TES/finance"]}>
            <Routes>
              <Route path="/:companyPrefix/finance" element={<FinanceIndex />} />
              <Route path="/:companyPrefix/finance/overview" element={<FinanceOverviewPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await waitFor(() => expect(block("breakdown")).not.toBeNull());
    expect(financeHomePath(financeAccess())).toBe("/finance/overview");
    expect(financeMenuTarget(financeAccess())).toBe("/finance/overview");
    expect(financeVisibleTabs(financeAccess())[0]).toBe("overview");
  });

  it("shows the subscriber movement with its returning-and-other line, and new income against marketing", async () => {
    // Phase 1's paragraph (no Getiri link yet), whatever the build's flag.
    financeApi.access.mockResolvedValue(financeAccess({ features: { ...BUSINESS_FINANCE_FEATURES, returns: false } }));
    await renderPage();
    await waitFor(() => expect(block("subscribers")).not.toBeNull());
    const tile = (key: string) => text(`[data-finance-subscribers="${key}"]`);
    expect(tile("start")).toContain("3.180");
    expect(tile("start")).toContain("Örnek uygulama A 2.230 · Örnek uygulama B 950");
    expect(tile("gained")).toContain("+1.040");
    expect(tile("gained")).toContain("Reklamla 446 · reklamsız 594");
    expect(tile("lost")).toContain("−850");
    expect(tile("lost")).toContain("ay başındakilere oranı %27");
    expect(tile("returning")).toContain("Geri dönen ve diğer");
    expect(tile("returning")).toContain("+30");
    expect(tile("returning")).toContain("Örnek uygulama A +50 · Örnek uygulama B −20");
    expect(tile("end")).toContain("Bugün");
    expect(tile("end")).toContain("3.400");
    expect(tile("end")).toContain("Ay başına göre +220 (+%7)");
    expect(content(block("subscribers"))).toContain("Ay başı + gelen − ayrılan + geri dönen ve diğer = bugün");
    expect(text("[data-finance-total-picture]")).toBe(
      "Yeni abonelerden bu ay 9.240 $ geldi; pazarlamaya 7.150 $ harcandı. Yeni abone kazanımı kendi parasını çıkarıyor: harcanan her 1 $ için 1,29 $.",
    );
    // Getiri is phase 2: no link to it yet.
    expect(content(block("subscribers"))).not.toContain("Getiri");
  });

  it("says when the subscriber counts are missing and when new subscribers do not pay for themselves", async () => {
    summary = { ...sampleSummary(), subscribers: null, totalPicture: { ...sampleSummary().totalPicture, ratio: "0.8000" } };
    await renderPage();
    await waitFor(() => expect(block("subscribers")).not.toBeNull());
    expect(text('[data-finance-subscribers="none"]')).toContain("Abone sayıları için veri yok");
    expect(text("[data-finance-total-picture]")).toContain("kendi parasını çıkarmıyor: harcanan her 1 $ için 0,80 $");
  });

  it("lists each product's contribution, the shared costs and the total", async () => {
    await renderPage();
    await waitFor(() => expect(block("products")).not.toBeNull());
    const product = (id: string) => text(`[data-finance-product="${id}"]`);
    expect(product("project-a")).toContain("Örnek uygulama A");
    expect(product("project-a")).toContain("17.900 $");
    expect(product("project-a")).toContain("4.680 $");
    expect(product("project-a")).toContain("Reklam 4.180 · kreatif 380 · mağaza sayfası 120");
    expect(product("project-a")).toContain("13.220 $");
    expect(product("project-a")).toContain("%69");
    expect(product("project-b")).toContain("Reklam 2.240 · kreatif 230");
    expect(product("shared")).toContain("Ortak giderler");
    expect(product("shared")).toContain("Sunucular 4.960 · yapay zekâ 1.640 · araçlar 1.160");
    expect(product("shared")).toContain("−7.760 $");
    expect(product("total")).toContain("26.110 $");
    expect(product("total")).toContain("14.910 $");
    expect(product("total")).toContain("11.200 $");
  });

  it("lists what needs attention with one action each, hiding phase-2 items and outside links", async () => {
    // Phase 1's list (phase-2 kinds hidden), whatever the build's flag.
    financeApi.access.mockResolvedValue(financeAccess({ features: { ...BUSINESS_FINANCE_FEATURES, returns: false } }));
    await renderPage();
    await waitFor(() => expect(block("attention")).not.toBeNull());
    const items = [...container.querySelectorAll<HTMLElement>("[data-finance-attention]")];
    expect(items.map((item) => item.getAttribute("data-finance-attention"))).toEqual([
      "budget_overrun",
      "source_late",
      "missing_invoice",
      "fx_estimated",
    ]);
    expect(content(items[0])).toContain("Bütçe ve para");
    expect(content(items[0])).toContain("Apple Ads · Örnek uygulama A bütçesi 30 Kas tarihinde dolacak");
    expect(content(items[0])).toContain("4.500 $'ın 4.180 $'ı harcandı; ay sonu tahmini 4.640 $. Kart sende: 140 $ ek ver ya da tavanı koru.");
    expect(linkIn(items[0]!, "Kartı aç")?.getAttribute("href")).toBe(`/TES/decision-center/interaction/${OVERRUN_CARD}`);
    expect(content(items[1])).toContain("Veri");
    // Decision 11: worded by the screen from the item's values; the server's Turkish text is only the fallback.
    expect(content(items[1])).toContain("Son veri günü 25 Kas; sonraki günlerin rakamları eksik, gerçek tutar biraz farklı olabilir.");
    expect(content(items[1])).not.toContain("Reklam harcaması 25 Kas değeriyle duruyor");
    expect(linkIn(items[1]!, "Kaynakları aç")?.getAttribute("href")).toBe("/TES/finance/sources");
    expect(content(items[2])).toContain("Sunucular · son kayıt 25 Eki.");
    expect(content(items[2])).not.toContain("Geçen ay 2.140 $ girilmişti.");
    // The current month's ledger links carry no month (Kayıtlar opens on the current month).
    expect(linkIn(items[2]!, "Gider gir")?.getAttribute("href")).toBe(
      "/TES/finance/entries?new=expense&recurringKey=servers%3Aornek-sunucu",
    );
    // An item without values keeps the server's words; an outside address is never followed: no action.
    expect(content(items[3])).toContain("Bir kur eksik");
    expect(items[3]?.querySelector("a")).toBeNull();
    expect(content(container)).not.toContain("Örnek kampanya zararda");
    expect(content(container)).not.toContain("Getiri'de aç");
  });

  it("words what needs attention in English from each item's values", async () => {
    await i18n.changeLanguage("en");
    try {
      financeApi.access.mockResolvedValue(financeAccess({ features: { ...BUSINESS_FINANCE_FEATURES, returns: false } }));
      await renderPage();
      await waitFor(() => expect(block("attention")).not.toBeNull());
      const items = [...container.querySelectorAll<HTMLElement>("[data-finance-attention]")];
      expect(content(items[0])).toContain("Apple Ads · Örnek uygulama A: the budget runs out on Nov 30");
      expect(content(items[0])).toContain("$4,180 of $4,500 spent; month-end forecast $4,640. The card is yours: give $140 more or keep the cap.");
      expect(linkIn(items[0]!, "Open the card")).toBeDefined();
      expect(content(items[1])).toContain("Apple Ads · Örnek uygulama B has sent no data for 2 days");
      expect(content(items[2])).toContain("Örnek sunucu: invoice not entered");
      expect(content(items[2])).toContain("Servers · last entry Oct 25.");
      expect(linkIn(items[2]!, "Enter an expense")?.getAttribute("href")).toBe("/TES/finance/entries?new=expense&recurringKey=servers%3Aornek-sunucu");
      for (const turkish of ["gündür veri göndermedi", "faturası girilmedi", "Kart sende"]) expect(content(block("attention"))).not.toContain(turkish);
    } finally {
      await i18n.changeLanguage("tr");
    }
  });

  it("opens a past month's ledger links on that month, the estimated rows with their own action", async () => {
    const [, , , invoice] = sampleSummary().attention;
    summary = {
      ...sampleSummary(),
      month: "2026-10",
      partial: false,
      attention: [
        invoice!,
        {
          kind: "fx_estimated",
          severity: "normal",
          title: "3 kayıt son bilinen kurla çevrildi",
          detail: "Sunucunun metni",
          link: { path: "/finance/entries?estimated=1" },
          params: { entryCount: 3 },
        },
      ],
    };
    await renderPage("/TES/finance/overview?month=2026-10");
    await waitFor(() => expect(block("attention")).not.toBeNull());
    const items = [...container.querySelectorAll<HTMLElement>("[data-finance-attention]")];
    expect(linkIn(items[0]!, "Gider gir")?.getAttribute("href")).toBe(
      "/TES/finance/entries?new=expense&recurringKey=servers%3Aornek-sunucu&month=2026-10",
    );
    // Decision 7: the estimated rows open on Kayıtlar filtered to them, worded "Tahmini kayıtları gör".
    expect(content(items[1])).toContain("3 kayıt son bilinen kurla çevrildi");
    expect(content(items[1])).toContain("Günün kurunu Ayarlar › Kurlar'dan girince yeniden hesaplanır.");
    expect(linkIn(items[1]!, "Tahmini kayıtları gör")?.getAttribute("href")).toBe("/TES/finance/entries?estimated=1&month=2026-10");
  });

  it("closes with what the screen is, without the draft's phase-3 links", async () => {
    await renderPage();
    await waitFor(() => expect(block("note")).not.toBeNull());
    const note = content(block("note"));
    expect(note).toContain("Yönetim için kâr-zarar özetidir; muhasebe kaydı değildir.");
    expect(note).toContain("Gelir, mağazanın kestiği vergi ve payı düşüldükten sonraki tutardır");
    expect(note).toContain("Maaşlar dahil değildir.");
    expect(note).toContain("Diğer sabit giderler dahil değildir.");
    expect(note).toContain("Bu sayfayı yalnız sahip görür.");
    expect(note).not.toContain("Aşama 3");
    expect(note).not.toContain("nakit");
  });

  it("links the note to the cash view once Nakit ships, as a real page instead of the draft's phase-3 sentence", async () => {
    // Fork (finance, phase 3): the owner's server tabs list Nakit and `features.cash` is on (the build's flag).
    financeApi.access.mockResolvedValue(financeAccess({ tabs: ["overview", "budget", "returns", "cash", "entries", "sources", "settings"] }));
    await renderPage();
    await waitFor(() => expect(block("note")?.querySelector("[data-finance-cash-link]") ?? null).not.toBeNull());
    const link = block("note")!.querySelector<HTMLAnchorElement>("[data-finance-cash-link]")!;
    expect(content(link)).toBe("Nakit görünümünü aç");
    expect(link.getAttribute("href")).toBe("/TES/finance/cash");
    expect(content(block("note"))).not.toContain("Aşama 3");
  });

  it("keeps the cash link out while Nakit has not shipped or its tab is not the viewer's", async () => {
    const tabs = ["overview", "budget", "returns", "cash", "entries", "sources", "settings"] as const;
    const base = financeAccess({ tabs: [...tabs] });
    financeApi.access.mockResolvedValue({ ...base, features: { ...base.features, cash: false } });
    await renderPage();
    await waitFor(() => expect(block("note")).not.toBeNull());
    expect(block("note")?.querySelector("[data-finance-cash-link]")).toBeNull();
  });

  it("says why an empty month is empty and still shows freshness and attention", async () => {
    summary = emptySummary();
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-empty]")).not.toBeNull());
    const empty = container.querySelector("[data-finance-empty]")!;
    expect(empty.getAttribute("data-finance-empty")).toBe("noData");
    expect(content(empty)).toContain("Bu dönem için rakam yok");
    expect(content(empty)).toContain("Kaynaklar bağlanınca ilk rakamlar ertesi sabah gelir.");
    expect(linkIn(empty, "Kaynakları aç")?.getAttribute("href")).toBe("/TES/finance/sources");
    expect(container.querySelector('[data-finance-tile="income"]')).toBeNull();
    expect(block("breakdown")).toBeNull();
    expect(content(block("freshness"))).toContain("Henüz bağlı kaynak yok.");
    expect(content(block("attention"))).toContain("Şu an dikkat isteyen bir şey yok.");
  });

  it("tells a month that has not started from one whose first day is not over", async () => {
    summary = emptySummary({ month: "2027-02", partial: false });
    await renderPage("/TES/finance/overview?month=2027-02");
    await waitFor(() => expect(container.querySelector("[data-finance-empty]")).not.toBeNull());
    expect(financeApi.summary).toHaveBeenCalledWith("company-1", "2027-02");
    expect(container.querySelector("[data-finance-empty]")?.getAttribute("data-finance-empty")).toBe("future");
    expect(content(container)).toContain("Bu ay henüz başlamadı.");

    act(() => root.unmount());
    root = createRoot(container);
    summary = emptySummary({ month: "2026-12", asOfDay: "2026-11-30" });
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-empty]")).not.toBeNull());
    expect(container.querySelector("[data-finance-empty]")?.getAttribute("data-finance-empty")).toBe("notStarted");
  });

  it("warns on the gross basis and names the gross income", async () => {
    summary = sampleSummary({ basis: "gross" });
    await renderPage();
    await waitFor(() => expect(block("breakdown")).not.toBeNull());
    expect(text("[data-finance-gross]")).toBe("Brüt satış seçili: kâr ve getiri olduğundan yüksek görünür.");
    expect(text('[data-finance-tile="income"]')).toContain("Gelir (brüt satış)");
    expect(text('[data-finance-income="subscriptionGross"]')).toContain("33.600 $");
    expect(text('[data-finance-income="storeTax"]')).toContain("Brüt satışta toplamdan düşülmez");
    expect(text('[data-finance-income="subscriptionNetInfo"]')).toContain("24.980 $");
    expect(content(block("note"))).toContain("Brüt satış seçili: gelir");
  });

  it("shows a refused read with its code's text and reads again on retry", async () => {
    financeApi.summary.mockRejectedValue(
      new ApiError("Owner required", 403, { error: "Owner required", code: "business_finance_owner_required" }),
    );
    await renderPage();
    await waitFor(() => expect(content(container)).toContain("Genel bakış yüklenemedi."));
    expect(content(container)).toContain("Bunu yalnız şirketin sahibi yapabilir.");
    const retry = [...container.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Tekrar dene")!;
    financeApi.summary.mockImplementation(async () => summary);
    await act(async () => retry.click());
    await waitFor(() => expect(block("breakdown")).not.toBeNull());
    expect(financeApi.summary).toHaveBeenCalledTimes(2);
  });

  it("offers an owner Finans'ı aç while the module is off", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ enabled: false, counts: null }));
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-off]")).not.toBeNull());
    expect(container.querySelector("[data-finance-off]")?.textContent).toContain("Finans kapalıyken Paperclip rakam çekmez");
    // Review 1b #24: figures pulled before stay on the page, so the notice no longer says only manual entries show.
    expect(container.querySelector("[data-finance-off]")?.textContent).toContain("Daha önce gelen rakamlar bu sayfada kalır");
    expect(container.querySelector("[data-finance-off]")?.textContent).not.toContain("yalnız elle girilen kayıtlar ve ajan maliyeti görünür");
  });

  it("explains to a member without Finans that the page is not theirs", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ role: "none", tabs: [], counts: null }));
    await renderPage();
    await waitFor(() => expect(container.querySelector('[data-finance-blocked="noAccess"]')).not.toBeNull());
    expect(financeApi.summary).not.toHaveBeenCalled();
  });

  it("links an owner of several companies to Tüm şirketler, and nobody else", async () => {
    // One live company: no board read at all.
    await renderPage();
    await waitFor(() => expect(block("breakdown")).not.toBeNull());
    expect(container.querySelector("[data-finance-all-companies]")).toBeNull();
    expect(boardAccess.getCurrentBoardAccess).not.toHaveBeenCalled();

    act(() => root.unmount());
    root = createRoot(container);
    companyState.companies = [
      { id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" },
      { id: "company-2", issuePrefix: "IKI", name: "İkinci örnek şirket", status: "active" },
    ];
    boardAccess.getCurrentBoardAccess.mockResolvedValue({
      userId: "user-owner",
      source: "session",
      memberships: [
        { companyId: "company-1", membershipRole: "owner", status: "active" },
        { companyId: "company-2", membershipRole: "owner", status: "active" },
      ],
    });
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-all-companies]")).not.toBeNull());
    const link = container.querySelector<HTMLAnchorElement>("[data-finance-all-companies]")!;
    expect(link.getAttribute("href")).toBe("/TES/finance/companies");
    expect(link.textContent).toBe("Tüm şirketler");

    act(() => root.unmount());
    root = createRoot(container);
    boardAccess.getCurrentBoardAccess.mockResolvedValue({
      userId: "user-owner",
      source: "session",
      memberships: [
        { companyId: "company-1", membershipRole: "owner", status: "active" },
        { companyId: "company-2", membershipRole: "admin", status: "active" },
      ],
    });
    await renderPage();
    await waitFor(() => expect(block("breakdown")).not.toBeNull());
    await settle();
    expect(container.querySelector("[data-finance-all-companies]")).toBeNull();
  });

  it("reads the summary of the month in the address", async () => {
    const october = sampleSummary();
    summary = { ...october, month: "2026-10", asOfDay: SAMPLE_AS_OF, partial: false, comparison: { ...october.comparison!, previousMonth: "2026-09" } };
    await renderPage("/TES/finance/overview?month=2026-10");
    await waitFor(() => expect(block("breakdown")).not.toBeNull());
    expect(financeApi.summary).toHaveBeenCalledWith("company-1", "2026-10");
    // A past month compares with the whole month before it.
    expect(text('[data-finance-tile="income"]')).toContain("Eylül ayına göre");
  });

  it("does not judge the spend when no revenue source delivered the month's data (polish after phase 1b)", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ features: { ...BUSINESS_FINANCE_FEATURES, returns: false } }));
    const empty = emptySummary();
    summary = {
      ...empty,
      pnl: { ...empty.pnl, expense: { ...empty.pnl.expense, totalCents: usd(7150) } },
      totalPicture: { ratio: "0.0000", adRatio: "0.0000", newIncomeCents: "0", marketingSpendCents: usd(7150), adSpendCents: usd(6420) },
    };
    await renderPage();
    await waitFor(() => expect(block("subscribers")).not.toBeNull());
    expect(text('[data-finance-subscribers="none"]')).toContain("Abone sayıları için veri yok");
    expect(text("[data-finance-total-picture]")).toBe(
      "Yeni abonelerden bu ay 0 $ geldi; pazarlamaya 7.150 $ harcandı. Abonelik geliri için bu ay henüz veri gelmedi; harcamanın kendini çıkarıp çıkarmadığı söylenemez.",
    );
    expect(text("[data-finance-total-picture]")).not.toContain("kendi parasını");
  });

  it("words every tile's comparison by one rule when the previous month had nothing to compare (polish after phase 1b)", async () => {
    const sample = sampleSummary();
    summary = {
      ...sample,
      comparison: { ...sample.comparison!, incomeChangePercent: null, expenseChangePercent: null, profitChangePercent: null, previousProfitCents: "0.0000000" },
    };
    await renderPage();
    await waitFor(() => expect(container.querySelector('[data-finance-tile="profit"]')).not.toBeNull());
    for (const tile of ["income", "expense", "profit"]) {
      expect(text(`[data-finance-tile="${tile}"]`), tile).toContain("Ekim ayında karşılaştıracak rakam yok");
      expect(container.querySelector(`[data-finance-tile="${tile}"] [data-finance-change]`), tile).toBeNull();
    }
    expect(text('[data-finance-tile="profit"]')).not.toContain("0 $ idi");
  });

  // Fork (finance) plan 2026-12-04 Faz 3: "Reklam kârı (tahmini)", what this month's ad spend brings in a year.
  it("shows what this month's ad spend brings in a year, each figure an estimate", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-ad-profit-figures]")).not.toBeNull());
    expect(financeApi.forecastReturns).toHaveBeenCalledWith("company-1", null);
    const profit = block("ad-profit")!;
    expect(content(profit.querySelector("h2"))).toBe("Reklam kârı (tahmini)");
    expect(text("[data-finance-ad-profit-sub]")).toBe("Kasım ayının reklam harcaması 1 yılda ne getirir?");
    const figure = (kind: string) =>
      [...(profit.querySelector(`[data-finance-ad-profit="${kind}"]`)?.querySelectorAll("dt, dd") ?? [])].map((node) => content(node)).join(" ");
    expect(figure("spend")).toBe("Reklam harcaması 6.420 $");
    expect(figure("installs")).toBe("Kurulum 4.800 CPI 1,34 $");
    expect(figure("value")).toBe("1 yılda kurulum başına değer 1,52 $ tahmini");
    expect(figure("roas")).toBe("1 yıl ROAS %114 tahmini");
    expect(figure("revenue")).toBe("Beklenen gelir (1 yıl) 7.296 $ tahmini");
    expect(figure("profit")).toBe("Beklenen kâr (1 yıl) +876 $ tahmini");
    expect(figure("breakEven")).toBe("Başa baş günü 290. gün tahmini");
    expect(text("[data-finance-ad-profit-covered]")).toBe("Kurulum, değer, gelir, kâr ve ROAS yalnız tahmini olan kampanyalardan: harcamanın %82 kadarı. Kalan harcama bu rakamlara girmedi; sıfır sayılmadı.");
    expect(content(profit)).toContain("şirketin kâr satırı değişmez");
    expect(profit.querySelector("[data-finance-ad-profit-open]")?.getAttribute("href")).toBe("/TES/finance/returns/forecast");
  });

  it("reads the forecast of the month in the address and says nothing of the share once all of the spend is forecast", async () => {
    const base = sampleForecastView();
    financeApi.forecastReturns.mockResolvedValue({ ...base, adProfit: { ...base.adProfit, coveredPercent: 100 } });
    const october = sampleSummary();
    summary = { ...october, month: "2026-10", partial: false, comparison: { ...october.comparison!, previousMonth: "2026-09" } };
    await renderPage("/TES/finance/overview?month=2026-10");
    await waitFor(() => expect(container.querySelector("[data-finance-ad-profit-figures]")).not.toBeNull());
    expect(financeApi.forecastReturns).toHaveBeenCalledWith("company-1", "2026-10");
    expect(container.querySelector("[data-finance-ad-profit-covered]")).toBeNull();
    expect(block("ad-profit")?.querySelector("[data-finance-ad-profit-open]")?.getAttribute("href")).toBe("/TES/finance/returns/forecast?month=2026-10");
  });

  it("stays out quietly without ad spend, and reads nothing before Getiri ships", async () => {
    // The month shows no ad spend: no read, no block.
    summary = { ...sampleSummary(), totalPicture: { ratio: null, adRatio: null, newIncomeCents: "0", marketingSpendCents: "0", adSpendCents: "0" } };
    await renderPage();
    await waitFor(() => expect(block("breakdown")).not.toBeNull());
    await settle();
    expect(financeApi.forecastReturns).not.toHaveBeenCalled();
    expect(block("ad-profit")).toBeNull();

    // Ad spend, but no campaign spent: the read says nothing to forecast.
    await act(async () => root.unmount());
    root = createRoot(container);
    summary = sampleSummary();
    financeApi.forecastReturns.mockResolvedValue(emptyForecastView());
    await renderPage();
    await waitFor(() => expect(financeApi.forecastReturns).toHaveBeenCalled());
    await waitFor(() => expect(block("ad-profit")).toBeNull());
    expect(container.querySelector("[data-finance-ad-profit-error]")).toBeNull();

    // Getiri not shipped: no read.
    await act(async () => root.unmount());
    root = createRoot(container);
    financeApi.forecastReturns.mockClear();
    financeApi.access.mockResolvedValue(financeAccess({ features: { ...BUSINESS_FINANCE_FEATURES, returns: false } }));
    await renderPage();
    await waitFor(() => expect(block("breakdown")).not.toBeNull());
    await settle();
    expect(financeApi.forecastReturns).not.toHaveBeenCalled();
    expect(block("ad-profit")).toBeNull();
  });

  it("says when the ad profit cannot be read, and reads it again on retry", async () => {
    financeApi.forecastReturns.mockRejectedValueOnce(new ApiError("Server", 500, { error: "Internal error" }));
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-ad-profit-error]")).not.toBeNull());
    expect(text("[data-finance-ad-profit-error]")).toContain("Reklam kârı okunamadı: İstek tamamlanamadı (hata 500).");
    const retry = [...block("ad-profit")!.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Tekrar dene")!;
    await act(async () => retry.click());
    await waitFor(() => expect(container.querySelector("[data-finance-ad-profit-figures]")).not.toBeNull());
  });
});

