// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessFinanceCompaniesSummary } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceCompaniesPage } from "../../../pages/departments/finance/FinanceCompaniesPage";
import { sampleCompanies, usd } from "./overview-test-fixtures";

/**
 * Fork (finance): Tüm şirketler (doc §11.1, §6.3.7, draft FinansSirketler): the totals of the companies the person
 * owns, one row and one card per company (a loss drawn downwards, a company still to set up with "Kurulumu başlat"),
 * the ways into each company, the month in the address, an empty list, and a refused read.
 */

const financeApi = vi.hoisted(() => ({ companiesSummary: vi.fn() }));
const setBreadcrumbs = vi.hoisted(() => vi.fn());

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Örnek şirket" },
    companies: [
      { id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" },
      { id: "company-2", issuePrefix: "IKI", name: "İkinci örnek şirket", status: "active" },
    ],
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let summary: BusinessFinanceCompaniesSummary;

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

async function renderPage(entry = "/TES/finance/companies") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/:companyPrefix/finance/companies" element={<FinanceCompaniesPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

/** Text with the no-break space between an amount and "$" (doc §3.3) read as a plain space. */
const content = (node: Node | null | undefined) => (node?.textContent ?? "").replace(/ /g, " ");
const row = (id: string) => container.querySelector<HTMLElement>(`[data-finance-company-row="${id}"]`);
const card = (id: string) => container.querySelector<HTMLElement>(`[data-finance-company-card="${id}"]`);
const tile = (key: string) => content(container.querySelector(`[data-finance-tile="${key}"]`));
const linkIn = (scope: ParentNode | null, label: string) =>
  [...(scope?.querySelectorAll("a") ?? [])].find((anchor) => anchor.textContent?.trim() === label) as HTMLAnchorElement | undefined;

describe("Finans › Tüm şirketler", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    // Only the clock's date is fixed: the period label is read against "today" (28 Nov 2026).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-28T09:00:00.000Z"));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    summary = sampleCompanies();
    financeApi.companiesSummary.mockReset().mockImplementation(async () => summary);
    setBreadcrumbs.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  it("adds up the companies the person owns, and names the one still to set up", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector('[data-finance-tile="income"]')).not.toBeNull());
    expect(financeApi.companiesSummary).toHaveBeenCalledWith(null);
    expect(container.querySelector("h1")?.textContent).toBe("Tüm şirketler: kâr-zarar özeti");
    expect(content(container)).toContain("Sahibi olduğun şirketler · Kasım 2026 · 1–27 Kas");
    expect(content(container)).toContain("Yalnız sahip görür");
    expect(setBreadcrumbs).toHaveBeenCalledWith([{ label: "Finans", href: "/finance" }, { label: "Tüm şirketler" }]);

    expect(tile("income")).toContain("32.950 $");
    expect(tile("income")).toContain("İkinci örnek şirket 6.840 $ + Örnek şirket 26.110 $");
    expect(tile("expense")).toContain("24.230 $");
    expect(tile("profit")).toContain("Toplam kâr");
    expect(tile("profit")).toContain("8.720 $");
    expect(tile("profit")).toContain("İkinci örnek şirket −2.480 $ zarar · Örnek şirket 11.200 $ kâr");
    expect(tile("waiting")).toContain("Bekleyen para kararı");
    expect(tile("waiting")).toContain("İkinci örnek şirket 1 · Örnek şirket 3");
    expect(content(container.querySelector("[data-finance-totals-note]"))).toBe(
      "Toplamlara Finans kurulu 2 şirket girer. Üçüncü örnek şirket kurulunca eklenir.",
    );
    for (const gone of ["Değerler örnektir", "Üyesi olduğun", "Reklamın getirisi", "Kârlı", "Erken"]) {
      expect(content(container), gone).not.toContain(gone);
    }
  });

  // Phase-2 integration: the column follows what the server sends (the summary without `adReturn30` draws none above).
  it("adds the ad return column once the server sends each company's 30-day return", async () => {
    summary = {
      ...summary,
      companies: summary.companies.map((company) =>
        company.companyId === "company-1"
          ? { ...company, adReturn30: "1.0500000" }
          : company.companyId === "company-2"
            ? { ...company, adReturn30: null }
            : company,
      ),
    };
    await renderPage();
    await waitFor(() => expect(row("company-1")).not.toBeNull());
    expect(content(container)).toContain("Reklamın getirisi (30 günde her 1 $)");
    expect(content(row("company-1"))).toContain("1,05 $");
    // A company without a 30-day value yet reads a dash, not 0.
    expect(content(row("company-2"))).not.toContain("0,00 $");
    // Review 2 #22: the note describes the figure as measured (§4.4): spend at least 30 days old, read at day 30, never
    // "the last 30 days' spend".
    expect(content(container)).toContain(
      "Reklamın getirisi: reklama harcanan her 1 $'ın ilk 30 günde getirdiği gelir. Yalnız en az 30 gün önce yapılan harcamalar sayılır (son 120 günden); son 30 günün harcaması henüz girmez.",
    );
    expect(content(container)).not.toContain("son 30 günde reklama harcanan");
  });

  // Phase-2 integration: the cards carry the same return with the month's verdict counts (draft FinansSirketler).
  it("puts the ad return and the month's verdict counts on each company card", async () => {
    summary = {
      ...summary,
      companies: summary.companies.map((company) =>
        company.companyId === "company-1"
          ? { ...company, adReturn30: "1.0500000", verdictCounts: { profitable: 3, borderline: 1, losing: 1, early: 0 } }
          : company.companyId === "company-2"
            ? { ...company, adReturn30: null, verdictCounts: { profitable: 0, borderline: 0, losing: 0, early: 2 } }
            : company,
      ),
    };
    await renderPage();
    const line = (companyId: string) =>
      container.querySelector(`[data-finance-company-card="${companyId}"] [data-finance-company-line="ad-return"]`);
    await waitFor(() => expect(line("company-1")).not.toBeNull());
    expect(content(line("company-1"))).toContain("Reklamın getirisi (30 günde her 1 $)");
    expect(content(line("company-1"))).toContain("1,05 $");
    const pills = [...(line("company-1")?.querySelectorAll("[data-finance-verdict-count]") ?? [])].map((pill) => content(pill));
    // Zero counts are left out, in the verdict order.
    expect(pills).toEqual(["3 Kârlı", "1 Sınırda", "1 Zararda"]);
    expect(content(line("company-1"))).toContain("Kampanya hükümleri; ayrıntısı şirketin Getiri sayfasında");
    // No 30-day value yet: a dash and why, with the early campaigns.
    expect(content(line("company-2"))).toContain("—");
    expect(content(line("company-2"))).toContain("30 günlük ölçüm henüz yok");
    expect(content(line("company-2")?.querySelector('[data-finance-verdict-count="early"]'))).toBe("2 Erken");
    // A company with Finans off has no such line.
    expect(container.querySelector('[data-finance-company-card="company-3"] [data-finance-company-line="ad-return"]')).toBeNull();
  });

  it("lists one row per company with its figures, decisions, data health and the way in", async () => {
    await renderPage();
    await waitFor(() => expect(row("company-2")).not.toBeNull());
    const rows = [...container.querySelectorAll("[data-finance-company-row]")].map((entry) => entry.getAttribute("data-finance-company-row"));
    expect(rows).toEqual(["company-2", "company-1", "company-3", "total"]);
    expect(content(container)).toContain("3 şirket · Finans kurulu: 2");

    const second = content(row("company-2"));
    expect(second).toContain("İkinci örnek şirket");
    expect(second).toContain("6.840 $");
    expect(second).toContain("9.320 $");
    expect(second).toContain("−2.480 $");
    expect(second).toContain("zarar");
    expect(second).toContain("−%36");
    expect(second).toContain("5.100 $");
    expect(row("company-2")?.querySelector("[data-finance-health]")?.textContent).toBe("Güncel");
    expect(row("company-2")?.querySelector('a[aria-label="İkinci örnek şirket: 1 bekleyen karar, kararları aç"]')?.getAttribute("href")).toBe("/IKI/decision-center");
    expect(row("company-2")?.querySelector('a[aria-label="İkinci örnek şirket Finans sayfasını aç"]')?.getAttribute("href")).toBe("/IKI/finance/overview");

    const own = content(row("company-1"));
    expect(own).toContain("Bu şirket");
    expect(own).toContain("11.200 $");
    expect(own).toContain("kâr");
    expect(row("company-1")?.querySelector("[data-finance-health]")?.textContent).toBe("1 kaynak gecikti");
    expect(row("company-1")?.querySelector('a[aria-label="Örnek şirket Finans sayfasını aç"]')?.getAttribute("href")).toBe("/TES/finance/overview");

    expect(content(row("company-3"))).toContain("Bu şirkette Finans kurulmadı.");
    expect(linkIn(row("company-3"), "Kurulumu başlat")?.getAttribute("href")).toMatch(/^\/UCU\/finance(\/setup)?$/);
    const total = content(row("total"));
    expect(total).toContain("Toplam (2 şirket)");
    expect(total).toContain("32.950 $");
    expect(total).toContain("24.230 $");
    expect(total).toContain("8.720 $");
  });

  it("highlights the current company's card first and another one when its row is picked", async () => {
    await renderPage();
    await waitFor(() => expect(card("company-1")).not.toBeNull());
    const pick = (name: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${name} kartını öne çıkar"]`)!;
    expect(pick("Örnek şirket").getAttribute("aria-pressed")).toBe("true");
    expect(card("company-1")?.getAttribute("data-finance-highlighted")).toBe("true");
    await act(async () => pick("İkinci örnek şirket").click());
    expect(pick("İkinci örnek şirket").getAttribute("aria-pressed")).toBe("true");
    expect(pick("Örnek şirket").getAttribute("aria-pressed")).toBe("false");
    expect(card("company-2")?.getAttribute("data-finance-highlighted")).toBe("true");
    expect(card("company-1")?.getAttribute("data-finance-highlighted")).toBe("false");
  });

  it("draws each company's six months on one scale: profit up, loss down", async () => {
    await renderPage();
    await waitFor(() => expect(card("company-1")).not.toBeNull());
    expect(content(container)).toContain("Aylık kâr / zarar, bin $ · Haziran–Kasım 2026 · grafikler aynı ölçekte");

    const own = card("company-1")!;
    expect(own.querySelector("[data-finance-trend]")?.textContent).toBe("Kâr artıyor");
    const chart = own.querySelector('[role="img"]')!;
    expect(chart.getAttribute("data-finance-chart")).toBe("up");
    expect(chart.getAttribute("aria-label")).toContain("Örnek şirket, son 6 ayın kârı ve zararı: Haziran 2026 5,1 bin dolar");
    expect(chart.getAttribute("aria-label")).toContain("Kasım 2026 11,2 bin dolar");
    // Decision 9: the caption sets the running month against the same days of October (§11.4 #51), with its change.
    const caption = own.querySelector("[data-finance-company-caption]");
    expect(content(caption)).toContain("Kasım kârı 11.200 $. Ekim ayında aynı gün 9.580 $ idi.");
    expect(caption?.querySelector("[data-finance-change]")?.textContent).toBe("+%17");
    expect(content(caption)).toContain("Altı ayda 5,1 bin $ → 11,2 bin $.");
    expect(content(caption)).not.toContain("Ekim: 9.600 $");
    expect(content(own)).toContain("Bu ayın bütçesi 9.100 $ · ay sonu tahmini 8.097 $");
    expect(linkIn(own, "Kararları aç")?.getAttribute("href")).toBe("/TES/decision-center");
    expect(linkIn(own, "Kaynakları aç")?.getAttribute("href")).toBe("/TES/finance/sources");
    expect(linkIn(own, "Finans'ı aç")?.getAttribute("href")).toBe("/TES/finance/overview");

    const second = card("company-2")!;
    expect(second.querySelector("[data-finance-trend]")?.textContent).toBe("Zarar küçülüyor");
    expect(second.querySelector('[role="img"]')?.getAttribute("data-finance-chart")).toBe("down");
    expect(content(second)).toContain("Çubuklar sıfır çizgisinden aşağı iner; kısaldıkça zarar küçülür.");
    expect(content(second)).toContain("Kasım zararı −2.480 $.");
    expect(content(second)).toContain("Bu ay için onaylı bütçe yok");
    expect(content(second)).toContain("Geciken kaynak yok");
    expect(linkIn(second, "Bu şirkete geç")?.getAttribute("href")).toBe("/IKI/finance/overview");

    const setup = card("company-3")!;
    expect(setup.getAttribute("data-finance-company-state")).toBe("setup");
    expect(content(setup)).toContain("Kurulmadı");
    expect(content(setup)).toContain("Grafik henüz yok");
    expect([...setup.querySelectorAll("li")].map((item) => content(item).trim())).toEqual([
      "1Alanları tanımla",
      "2Kaynakları bağla",
      "3Bu ayın bütçesini gir",
      "4Getiri hedefini seç",
    ]);
    expect(content(setup)).toContain("İlk rakamlar ertesi sabah gelir.");
    expect(content(setup)).not.toContain("30 gün");
    expect(linkIn(setup, "Kurulumu başlat")?.getAttribute("href")).toMatch(/^\/UCU\/finance(\/setup)?$/);

    expect(content(container.querySelector("[data-finance-partial]"))).toBe("Kasım 27 günlük (1–27 Kas); ay bitince kesinleşir.");
    expect(content(container)).toContain("burada yalnız sahibi olduğun şirketler toplanır.");
  });

  it("sets a closed month against the whole previous month, and a month without a comparison against the chart", async () => {
    const base = sampleCompanies();
    summary = {
      ...base,
      companies: base.companies.map((company) =>
        company.companyId === "company-1"
          ? { ...company, pnl: { ...company.pnl!, partial: false }, comparison: { ...company.comparison!, previousProfitCents: usd(9600) } }
          : company.companyId === "company-2"
            ? { ...company, comparison: null }
            : company,
      ),
    };
    await renderPage();
    await waitFor(() => expect(card("company-1")).not.toBeNull());
    const own = card("company-1")!.querySelector("[data-finance-company-caption]");
    expect(content(own)).toContain("Kasım kârı 11.200 $. Ekim ayında 9.600 $ idi.");
    expect(content(own)).not.toContain("aynı gün");
    // No comparison (a month without a day): October's whole profit from the six months, and no change pill.
    const second = card("company-2")!.querySelector("[data-finance-company-caption]");
    expect(content(second)).toContain("Kasım zararı −2.480 $. Ekim: −2.700 $.");
    expect(second?.querySelector("[data-finance-change]")).toBeNull();
  });

  it("keeps a company with Finance on as set up when its month has no complete day yet (review 1b #7)", async () => {
    // The 1st of December: the server leaves `pnl` (and the budget's `marketing`) out of every row with Finance on.
    vi.setSystemTime(new Date("2026-12-01T09:00:00.000Z"));
    const base = sampleCompanies();
    const months = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];
    summary = {
      month: "2026-12",
      companies: base.companies.map((company) => {
        if (!company.enabled) return company;
        const profits = company.companyId === "company-1" ? [6300, 7400, 8400, 9600, 11200, 0] : [-3600, -3200, -3000, -2700, -2480, 0];
        return {
          companyId: company.companyId,
          name: company.name,
          issuePrefix: company.issuePrefix,
          enabled: true,
          waitingMoneyDecisions: company.companyId === "company-1" ? 2 : 0,
          dataHealth: company.companyId === "company-1" ? { lateSources: 0, errorSources: 1 } : { lateSources: 0, errorSources: 0 },
          sixMonths: profits.map((value, index) => ({ month: months[index]!, profitCents: usd(value) })),
          comparison: null,
        };
      }),
      totals: { incomeCents: "0", expenseCents: "0", profitCents: "0", waitingMoneyDecisions: 2, companyCount: 3, enabledCount: 2 },
    };
    await renderPage();
    await waitFor(() => expect(card("company-1")).not.toBeNull());

    const own = card("company-1")!;
    expect(own.getAttribute("data-finance-company-state")).toBe("no-day");
    expect(content(own)).not.toContain("Kurulmadı");
    expect(linkIn(own, "Kurulumu başlat")).toBeUndefined();
    expect(own.querySelector('[role="img"]')).not.toBeNull();
    expect(content(own.querySelector("[data-finance-company-caption]"))).toContain(
      "Aralık ayının ilk günü henüz bitmedi; ilk rakamlar ertesi gün gelir. Kasım: 11.200 $.",
    );
    expect(content(own)).toContain("Ayın ilk günü bitince görünür");
    // The waiting money decisions and the failing source stay on the card.
    expect(linkIn(own, "Kararları aç")?.getAttribute("href")).toBe("/TES/decision-center");
    expect(own.querySelector("[data-finance-health]")?.textContent).toBe("1 kaynakta hata");
    expect(linkIn(own, "Finans'ı aç")?.getAttribute("href")).toBe("/TES/finance/overview");
    expect(card("company-2")?.getAttribute("data-finance-company-state")).toBe("no-day");
    expect(card("company-3")?.getAttribute("data-finance-company-state")).toBe("setup");

    // The table row: dashes for the figures, never "Bu şirkette Finans kurulmadı".
    expect(row("company-1")?.getAttribute("data-finance-company-state")).toBe("no-day");
    expect(content(row("company-1"))).toContain("ilk gün bitmedi");
    expect(content(row("company-1"))).not.toContain("Bu şirkette Finans kurulmadı.");
    expect(row("company-1")?.querySelector('a[aria-label="Örnek şirket: 2 bekleyen karar, kararları aç"]')?.getAttribute("href")).toBe("/TES/decision-center");
    expect(content(row("company-3"))).toContain("Bu şirkette Finans kurulmadı.");

    // The waiting tile names the companies it counts; the note says why the money totals are empty.
    expect(tile("waiting")).toContain("İkinci örnek şirket 0 · Örnek şirket 2");
    expect(content(container.querySelector("[data-finance-totals-note]"))).toBe(
      "Toplamlara Finans kurulu 2 şirket girer. İkinci örnek şirket, Örnek şirket için ayın ilk günü henüz bitmedi; rakamları ertesi gün gelir. Üçüncü örnek şirket kurulunca eklenir.",
    );
  });

  it("reads the month in the address", async () => {
    summary = {
      ...sampleCompanies(),
      month: "2026-10",
      companies: sampleCompanies().companies.map((company) =>
        company.pnl ? { ...company, pnl: { ...company.pnl, partial: false, throughDay: "2026-10-31" } } : company,
      ),
    };
    await renderPage("/TES/finance/companies?month=2026-10");
    await waitFor(() => expect(row("company-1")).not.toBeNull());
    expect(financeApi.companiesSummary).toHaveBeenCalledWith("2026-10");
    expect(content(container)).toContain("Sahibi olduğun şirketler · Ekim 2026");
    expect(container.querySelector("[data-finance-partial]")).toBeNull();
  });

  it("says when the person owns no company", async () => {
    summary = { month: "2026-11", companies: [], totals: { incomeCents: "0", expenseCents: "0", profitCents: "0", waitingMoneyDecisions: 0, companyCount: 0, enabledCount: 0 } };
    await renderPage();
    await waitFor(() => expect(container.querySelector('[data-finance-companies="empty"]')).not.toBeNull());
    expect(content(container)).toContain("Sahibi olduğun şirket yok");
    expect(container.querySelector("[data-finance-company-row]")).toBeNull();
  });

  it("shows a refused read with its code's text and reads again on retry", async () => {
    financeApi.companiesSummary.mockRejectedValue(new ApiError("Board only", 403, { error: "Board only", code: "business_finance_forbidden" }));
    await renderPage();
    await waitFor(() => expect(content(container)).toContain("Şirketlerin özeti yüklenemedi."));
    expect(content(container)).toContain("Finans'ta bunu yapma iznin yok.");
    financeApi.companiesSummary.mockImplementation(async () => summary);
    const retry = [...container.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Tekrar dene")!;
    await act(async () => retry.click());
    await waitFor(() => expect(row("company-1")).not.toBeNull());
  });
});
