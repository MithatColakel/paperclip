// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessCashScenario } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceCashPage } from "../../../pages/departments/finance/FinanceCashPage";
import { FINANCE_PHONE_MEDIA_QUERY } from "./overview-model";
import { CASH_NOW, cashAccess, cashSettings, cashView, dollars } from "./cash-test-fixtures";

/**
 * Fork (finance, phase 3): Nakit (doc §6.5, §11.1, draft FinansKasa): the tiles, the money expected in by day and out by
 * schedule with its totals and the month-end formula, the payout table with its building month, the weekly balances
 * with the low point and its text alternative, the two scenarios with the other side's amounts, the month switch, a
 * balance below zero, estimated payouts, the view's own fields trusted (decision 7), the month close link's gate, the
 * phone layout, the tab's phase gate and the refusals.
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  settings: vi.fn(),
  cash: vi.fn(),
  setCashBalance: vi.fn(),
  updateSettings: vi.fn(),
  enable: vi.fn(),
}));
const setBreadcrumbs = vi.hoisted(() => vi.fn());
const media = vi.hoisted(() => ({ phone: false }));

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

async function renderPage(entry = "/TES/finance/cash") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/:companyPrefix/finance/cash" element={<FinanceCashPage />} />
            <Route path="*" element={<p>other page</p>} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

/** Text with the formatter's no-break spaces read as plain spaces ("18.400 $"). */
const n = (value: string | null | undefined) => (value ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
/** The text of every text node, joined with spaces, whitespace collapsed. */
function words(element: Element | null | undefined): string {
  if (!element) return "";
  const parts: string[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) parts.push(node.textContent ?? "");
  return n(parts.join(" "));
}
const q = <T extends Element = HTMLElement>(selector: string) => container.querySelector<T>(selector);
const all = (selector: string) => [...container.querySelectorAll<HTMLElement>(selector)];
const tile = (key: string) => words(q(`[data-finance-tile="${key}"]`));
const button = (label: string) => all("button").find((candidate) => n(candidate.textContent) === label) as HTMLButtonElement | undefined;

async function click(element: HTMLElement | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => {
    element!.click();
  });
  await settle();
}

function scenarioCalls(scenario: BusinessCashScenario) {
  return financeApi.cash.mock.calls.filter((call) => call[2] === scenario);
}

describe("Finans › Nakit", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(CASH_NOW));
    media.phone = false;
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
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    location = "";
    financeApi.access.mockReset().mockResolvedValue(cashAccess());
    financeApi.settings.mockReset().mockResolvedValue(cashSettings());
    financeApi.cash.mockReset().mockImplementation(async (_companyId: string, _month: string | null, scenario: BusinessCashScenario) => cashView(scenario));
    financeApi.setCashBalance.mockReset();
    financeApi.updateSettings.mockReset();
    financeApi.enable.mockReset();
    setBreadcrumbs.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    delete (window as { matchMedia?: unknown }).matchMedia;
    vi.useRealTimers();
  });

  it("shows the tiles: today's balance, the month's money in and out, and the month end against the proposal", async () => {
    await renderPage();
    await waitFor(() => expect(q("[data-finance-tile='end']")).not.toBeNull());
    expect(words(q("[data-finance-cash-title]"))).toBe("Nakit: Aralık 2026");
    expect(tile("balance")).toBe("Bugünkü bakiye 18.400 $ 1 Aralık · elle girildi Bakiyeyi güncelle");
    expect(tile("inflow")).toBe("Aralık ayında girecek 23.500 $ Ekim ayının abonelik geliri 4 Aralık tarihinde yatar");
    expect(tile("outflow")).toBe("Aralık ayında çıkacak 16.860 $ Onaylı bütçeyle");
    expect(tile("end")).toBe("Ay sonu beklenen bakiye 25.040 $ Öneri onaylanırsa 21.840 $");
    // The tab is in the header, between Getiri and Kayıtlar, and the breadcrumb names it.
    expect(all("[data-finance-tab]").map((tab) => tab.getAttribute("data-finance-tab"))).toEqual([
      "overview",
      "budget",
      "returns",
      "cash",
      "entries",
      "sources",
      "settings",
    ]);
    expect(q("[data-finance-tab='cash']")?.getAttribute("aria-current")).toBe("page");
    expect(setBreadcrumbs).toHaveBeenLastCalledWith([{ label: "Finans", href: "/finance/overview" }, { label: "Nakit" }]);
    // One read: the view carries the other scenario's month end, marketing and total out.
    expect(financeApi.cash).toHaveBeenCalledWith("company-1", null, "approved");
    expect(financeApi.cash).toHaveBeenCalledTimes(1);
    // The draft-only "Aşama 3 · taslak" pill is not drawn.
    expect(container.textContent).not.toContain("taslak");
  });

  it("lists the money in by day and out by schedule, with the totals and the month-end formula", async () => {
    await renderPage();
    await waitFor(() => expect(all("[data-finance-cash-other]").length).toBeGreaterThan(0));
    expect(q("[data-finance-cash-flow='table']")).not.toBeNull();
    expect(all("[data-finance-cash-line='in']").map(words)).toEqual([
      "Ekim abonelik geliri +22.480 $ 4 Aralık",
      "Ekim reklam geliri +1.020 $ 21 Aralık",
    ]);
    expect(all("[data-finance-cash-line='out']").map(words)).toEqual([
      "Pazarlama bütçesi Öneri onaylanırsa 12.300 $ −9.100 $ Ay içinde, her güne yayılır",
      "Sunucular Kasım ayındaki gibi −4.960 $ Ayın 1'i ve 15'i",
      "Yapay zekâ ve ajanlar Kasım ayındaki gibi −1.640 $ Ay sonu",
      "Araçlar ve abonelikler Kasım ayındaki gibi −1.160 $ Ay içinde, her güne yayılır",
    ]);
    expect(words(q("[data-finance-cash-total='in']"))).toBe("Toplam giriş 23.500 $");
    expect(words(q("[data-finance-cash-total='out']"))).toBe("Toplam çıkış Öneri onaylanırsa 20.060 $ 16.860 $");
    expect(words(q("[data-finance-cash-end]"))).toBe("Ay sonu bakiye 18.400 $ bakiye + 23.500 $ giriş − 16.860 $ çıkış 25.040 $");
    expect(words(q("[data-finance-cash-flow-section] h2"))).toBe("Aralık: giriş ve çıkış");
  });

  it("shows when each month's income is paid, final or estimated, and the current month still building up", async () => {
    await renderPage();
    await waitFor(() => expect(q("[data-finance-cash-lags]")).not.toBeNull());
    expect(all("[data-finance-cash-payout]").map(words)).toEqual([
      "Ekim 2026 22.480 $ abonelik + 1.020 $ reklam 4 Aralık (mağaza) · 21 Aralık (reklam ağı) Kesin",
      "Kasım 2026 24.980 $ abonelik + 1.130 $ reklam 3 Ocak (mağaza) · 21 Ocak (reklam ağı) Tahmini",
      "Aralık 2026 Henüz oluşuyor Tahmin: 24.980 $ abonelik + 1.130 $ reklam (Kasım ayına göre) 3 Şubat (mağaza) · 21 Şubat (reklam ağı) —",
    ]);
    expect(q("[data-finance-cash-payout='2026-10'] [data-finance-cash-certainty]")?.getAttribute("data-finance-cash-certainty")).toBe("final");
    expect(q("[data-finance-cash-payout='2026-12'] [data-finance-cash-certainty]")).toBeNull();
    expect(words(q("[data-finance-cash-lags]"))).toBe(
      "Mağaza bir ayın gelirini ay bittikten 34 gün sonra öder. Uygulama içi reklam geliri 2 ay sonra, ayın 21. günü yatar. Reklam harcaması ise harcandığı günlerde karttan çekilir.",
    );
    // The module serves every company: the store is never called "Apple".
    expect(container.textContent).not.toContain("Apple");
  });

  it("draws the weekly balances with the low point, as a picture with a text alternative", async () => {
    await renderPage();
    await waitFor(() => expect(q("[data-finance-cash-chart]")).not.toBeNull());
    const chart = q("[data-finance-cash-chart]")!;
    expect(chart.getAttribute("role")).toBe("img");
    expect(chart.getAttribute("data-finance-cash-chart")).toBe("up");
    expect(n(chart.getAttribute("aria-label"))).toBe(
      "Onaylı bütçeyle, her haftanın sonunda bakiye: 1. hafta, 7 Ara: 36.060 $; 2. hafta, 14 Ara: 33.720 $; 3. hafta, 21 Ara: 29.920 $; 4. hafta, 31 Ara: 25.040 $. En düşük: 3 Aralık, 14.920 $ (sonraki giriş 4 Aralık tarihinde)",
    );
    expect(all("[data-finance-cash-week]").map((week) => week.getAttribute("data-finance-cash-week"))).toEqual(["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-31"]);
    expect(q("[data-finance-cash-low-line]")?.getAttribute("style")).toContain("bottom: 41.4%");
    expect(words(q("[data-finance-cash-low]"))).toBe("En düşük: 3 Aralık, 14.920 $ (sonraki giriş 4 Aralık tarihinde)");
    expect(words(q("[data-finance-cash-effect]"))).toBe(
      "Bütçe artışının nakde etkisi Aralık önerisi onaylanırsa ay sonu bakiye 25.040 $ yerine 21.840 $ olur. Bu ek harcamanın geliri en erken 3 Şubat tarihinde yatar.",
    );
    expect(q("[data-finance-cash-effect]")?.getAttribute("role")).toBe("note");
  });

  it("switches to the proposal and back: the address, the lines and the other side's amounts follow", async () => {
    await renderPage();
    await waitFor(() => expect(button("Aralık önerisi onaylanırsa")).toBeTruthy());
    expect(button("Onaylı bütçeyle")?.getAttribute("aria-pressed")).toBe("true");
    expect(q("[data-finance-cash-scenarios]")?.getAttribute("aria-label")).toBe("Hangi bütçeyle hesaplansın");

    await click(button("Aralık önerisi onaylanırsa"));
    expect(location).toBe("/TES/finance/cash?scenario=proposal");
    // The switch answers at once; the view follows when the proposal is read.
    expect(button("Aralık önerisi onaylanırsa")?.getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(tile("end")).toBe("Ay sonu beklenen bakiye 21.840 $ Onaylı bütçeyle 25.040 $"));
    expect(financeApi.cash).toHaveBeenLastCalledWith("company-1", null, "proposal");
    expect(q("[data-finance-cash-content]")?.getAttribute("aria-busy")).toBeNull();
    expect(tile("outflow")).toBe("Aralık ayında çıkacak 20.060 $ Aralık önerisi onaylanırsa");
    await waitFor(() => expect(all("[data-finance-cash-other]").length).toBe(2));
    expect(words(all("[data-finance-cash-line='out']")[0])).toBe("Pazarlama bütçesi Onaylı bütçeyle 9.100 $ −12.300 $ Ay içinde, her güne yayılır");
    // The proposal's notes are drawn in the warning tone.
    expect(all("[data-finance-cash-other]")[0]!.getAttribute("style")).toContain("--status-task-icon-todo");
    expect(words(q("[data-finance-cash-end]"))).toBe("Ay sonu bakiye 18.400 $ bakiye + 23.500 $ giriş − 20.060 $ çıkış 21.840 $");
    expect(n(q("[data-finance-cash-chart]")?.getAttribute("aria-label"))).toContain("Aralık önerisi onaylanırsa, her haftanın sonunda bakiye: 1. hafta, 7 Ara: 35.330 $");
    expect(words(q("[data-finance-cash-low]"))).toBe("En düşük: 3 Aralık, 14.610 $ (sonraki giriş 4 Aralık tarihinde)");

    await click(button("Onaylı bütçeyle"));
    expect(location).toBe("/TES/finance/cash");
    await waitFor(() => expect(tile("end")).toBe("Ay sonu beklenen bakiye 25.040 $ Öneri onaylanırsa 21.840 $"));
    expect(scenarioCalls("proposal").length).toBeGreaterThan(0);
  });

  it("keeps the view shown before, dimmed and busy, while the picked scenario loads", async () => {
    await renderPage();
    await waitFor(() => expect(tile("end")).toBe("Ay sonu beklenen bakiye 25.040 $ Öneri onaylanırsa 21.840 $"));
    let answer: (view: ReturnType<typeof cashView>) => void = () => undefined;
    financeApi.cash.mockImplementation(
      (_companyId: string, _month: string | null, scenario: BusinessCashScenario) =>
        scenario === "proposal" ? new Promise((resolve) => (answer = resolve)) : Promise.resolve(cashView(scenario)),
    );
    await click(button("Aralık önerisi onaylanırsa"));
    // Still the approved view, marked as loading; the switch already shows the pick.
    expect(tile("end")).toBe("Ay sonu beklenen bakiye 25.040 $ Öneri onaylanırsa 21.840 $");
    expect(q("[data-finance-cash-content]")?.getAttribute("aria-busy")).toBe("true");
    expect(q("[data-finance-cash-content]")?.className).toContain("opacity-60");
    expect(button("Aralık önerisi onaylanırsa")?.getAttribute("aria-pressed")).toBe("true");
    expect(q("[data-slot='skeleton']")).toBeNull();
    await act(async () => answer(cashView("proposal")));
    await waitFor(() => expect(tile("end")).toBe("Ay sonu beklenen bakiye 21.840 $ Onaylı bütçeyle 25.040 $"));
    expect(q("[data-finance-cash-content]")?.getAttribute("aria-busy")).toBeNull();
  });

  it("says the proposal changes nothing when both scenarios end alike, and shows no effect note", async () => {
    financeApi.cash.mockImplementation(async (_companyId: string, _month: string | null, scenario: BusinessCashScenario) =>
      cashView(scenario, {
        outflows: cashView("approved").outflows,
        outflowTotalCents: dollars(16860),
        monthEndBalanceCents: dollars(25040),
        otherScenarioMonthEndCents: dollars(25040),
        otherScenarioMarketingCents: dollars(9100),
        otherScenarioOutflowTotalCents: dollars(16860),
      }),
    );
    await renderPage();
    await waitFor(() => expect(tile("end")).toBe("Ay sonu beklenen bakiye 25.040 $ Bütçe önerisi bu tutarı değiştirmiyor"));
    expect(all("[data-finance-cash-other]")).toEqual([]);
    expect(q("[data-finance-cash-effect]")).toBeNull();
  });

  it("offers this month and the two after it; another month is read and kept in the address", async () => {
    await renderPage();
    await waitFor(() => expect(q("[data-finance-cash-months]")).not.toBeNull());
    expect(all("[data-finance-cash-month]").map(words)).toEqual(["Aralık 2026 bu ay", "Ocak 2027", "Şubat 2027"]);
    expect(q("[data-finance-cash-month='2026-12']")?.getAttribute("aria-pressed")).toBe("true");

    financeApi.cash.mockImplementation(async (_companyId: string, month: string | null, scenario: BusinessCashScenario) =>
      cashView(scenario, { month: month ?? "2026-12" }),
    );
    await click(q("[data-finance-cash-month='2027-01']"));
    expect(location).toBe("/TES/finance/cash?month=2027-01");
    await waitFor(() => expect(financeApi.cash).toHaveBeenCalledWith("company-1", "2027-01", "approved"));
    await waitFor(() => expect(words(q("[data-finance-cash-title]"))).toBe("Nakit: Ocak 2027"));
    expect(q("[data-finance-cash-month='2027-01']")?.getAttribute("aria-pressed")).toBe("true");

    // Back to this month: the address drops the month (the server's default).
    await click(q("[data-finance-cash-month='2026-12']"));
    expect(location).toBe("/TES/finance/cash");
  });

  it("hangs a balance below zero down from the zero line and says the account goes negative", async () => {
    financeApi.cash.mockImplementation(async (_companyId: string, _month: string | null, scenario: BusinessCashScenario) =>
      cashView(scenario, {
        // Typed on 28 November: December opens on its first day with the projected balance.
        enteredBalance: { cents: dollars(1000), day: "2026-11-28" },
        openingBalance: { cents: dollars(800), day: "2026-12-01" },
        weeks: [
          { endDay: "2026-12-07", balanceCents: dollars(-2500) },
          { endDay: "2026-12-14", balanceCents: dollars(500) },
        ],
        lowPoint: { day: "2026-12-03", balanceCents: dollars(-4000) },
        monthEndBalanceCents: dollars(-1200),
      }),
    );
    await renderPage();
    await waitFor(() => expect(q("[data-finance-cash-chart]")).not.toBeNull());
    expect(q("[data-finance-cash-chart]")?.getAttribute("data-finance-cash-chart")).toBe("split");
    expect(q("[data-finance-cash-low]")?.getAttribute("data-finance-cash-low")).toBe("negative");
    expect(words(q("[data-finance-cash-low]"))).toBe("En düşük: 3 Aralık, −4.000 $ (sonraki giriş 4 Aralık tarihinde) Bakiye eksiye düşüyor.");
    expect(q("[data-finance-cash-low-line]")?.getAttribute("data-finance-cash-low-line")).toBe("top");
    // The month end below zero is a danger tile; the opening balance is the projected one, not the typed one.
    expect(q("[data-finance-tile='end']")?.className).toContain("status-chip");
    expect(tile("balance")).toBe("Ay başı bakiyesi 800 $ 1 Aralık itibarıyla, tahmini Bakiyeyi güncelle");
  });

  it("links the month close from the note only while that feature is on", async () => {
    await renderPage();
    await waitFor(() => expect(q("[data-finance-cash-note]")).not.toBeNull());
    expect(words(q("[data-finance-cash-note]"))).toBe(
      "Bu ekran ne, ne değil Banka bakiyesi elle girilir; Paperclip bankaya bağlanmaz. Tarihler tahmindir; ay kapanınca kesinleşir.",
    );
    expect(q("[data-finance-cash-close-link]")).toBeNull();

    act(() => root.unmount());
    root = createRoot(container);
    const base = cashAccess();
    financeApi.access.mockResolvedValue(cashAccess({ features: { ...base.features, monthClose: true } }));
    await renderPage();
    await waitFor(() => expect(q("[data-finance-cash-close-link]")).not.toBeNull());
    // The month before the current one: its payouts read "Tahmini" until it is closed.
    expect(q("[data-finance-cash-close-link]")?.getAttribute("href")).toBe("/TES/finance/close/2026-11");
    expect(words(q("[data-finance-cash-close-link]"))).toBe("Ay kapanışını aç");
  });

  it("lays the page out as lists on a phone", async () => {
    media.phone = true;
    await renderPage();
    await waitFor(() => expect(q("[data-finance-cash-flow='list']")).not.toBeNull());
    expect(q("[data-finance-page='cash']")?.getAttribute("data-finance-layout")).toBe("phone");
    expect(container.querySelector("table")).toBeNull();
    expect(all("[data-finance-cash-payout-list] [data-finance-cash-payout]").map((row) => row.getAttribute("data-finance-cash-payout"))).toEqual([
      "2026-10",
      "2026-11",
      "2026-12",
    ]);
    expect(words(q("[data-finance-cash-payout='2026-12']"))).toBe(
      "Aralık 2026 — Henüz oluşuyor Tahmin: 24.980 $ abonelik + 1.130 $ reklam (Kasım ayına göre) 3 Şubat (mağaza) · 21 Şubat (reklam ağı)",
    );
    expect(all("[data-finance-cash-line='in']").map(words)).toEqual(["Ekim abonelik geliri +22.480 $ 4 Aralık", "Ekim reklam geliri +1.020 $ 21 Aralık"]);
    await waitFor(() => expect(words(all("[data-finance-cash-line='out']")[0])).toBe("Pazarlama bütçesi −9.100 $ Ay içinde, her güne yayılır Öneri onaylanırsa 12.300 $"));
    expect(words(q("[data-finance-cash-end]"))).toBe("Ay sonu bakiye 25.040 $ 18.400 $ bakiye + 23.500 $ giriş − 16.860 $ çıkış");
    // The tiles and the weekly picture stay.
    expect(all("[data-finance-tile]")).toHaveLength(4);
    expect(q("[data-finance-cash-chart]")).not.toBeNull();
  });

  it("keeps the tab hidden and sends the owner to their first page while the cash feature is off", async () => {
    const base = cashAccess();
    financeApi.access.mockResolvedValue(cashAccess({ features: { ...base.features, cash: false } }));
    await renderPage();
    await waitFor(() => expect(location).toBe("/TES/finance/overview"));
    expect(container.textContent).toContain("other page");
    expect(financeApi.cash).not.toHaveBeenCalled();
  });

  it("tells an owner Finance is off, and still shows the view", async () => {
    financeApi.access.mockResolvedValue(cashAccess({ enabled: false }));
    await renderPage();
    await waitFor(() => expect(q("[data-finance-off]")).not.toBeNull());
    expect(words(q("[data-finance-off]"))).toContain("Finans kapalıyken Paperclip rakam çekmez; nakit görünümü eldeki kayıtlarla hesaplanır.");
    await waitFor(() => expect(q("[data-finance-tile='end']")).not.toBeNull());
  });

  it("shows a failed read with the code's text and a retry", async () => {
    financeApi.cash.mockRejectedValueOnce(new ApiError("Yetki yok", 403, { error: "Yetki yok", code: "business_finance_owner_required" }));
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Nakit görünümü okunamadı"));
    expect(container.textContent).toContain("Bunu yalnız şirketin sahibi yapabilir.");
    expect(container.textContent).not.toContain("Yetki yok");
    expect(financeApi.cash).toHaveBeenCalledTimes(1);
    await click(button("Tekrar dene"));
    await waitFor(() => expect(q("[data-finance-tile='end']")).not.toBeNull());
  });

  it("marks a payout of a month that has not ended as estimated from the last complete month", async () => {
    financeApi.cash.mockImplementation(async (_companyId: string, _month: string | null, scenario: BusinessCashScenario) =>
      cashView(scenario, {
        month: "2027-02",
        openingBalance: { cents: dollars(30000), day: "2027-02-01" },
        inflows: [
          { label: "subscription", kind: "subscription", sourceMonth: "2026-12", cents: dollars(24980), day: "2027-02-03", certainty: "estimated", projected: true },
        ],
      }),
    );
    await renderPage("/TES/finance/cash?month=2027-02");
    await waitFor(() => expect(all("[data-finance-cash-line='in']")).toHaveLength(1));
    expect(financeApi.cash).toHaveBeenCalledWith("company-1", "2027-02", "approved");
    expect(words(all("[data-finance-cash-line='in']")[0])).toBe("Aralık abonelik geliri Ay bitmedi; Kasım ayının rakamıyla tahmin +24.980 $ 3 Şubat");
    expect(tile("balance")).toBe("Ay başı bakiyesi 30.000 $ 1 Şubat itibarıyla, tahmini Bakiyeyi güncelle");
    expect(q("[data-finance-cash-month='2027-02']")?.getAttribute("aria-pressed")).toBe("true");
  });

  it("trusts the view's own fields: lines named from kind and income month, the server's totals and marks (decision 7)", async () => {
    financeApi.cash.mockImplementation(async (_companyId: string, _month: string | null, scenario: BusinessCashScenario) => {
      const full = cashView(scenario);
      return {
        ...full,
        // The income month comes from the inflow itself, even where the payout table pays another month that day.
        inflows: full.inflows.map((inflow) => ({ ...inflow, sourceMonth: "2026-09" })),
        // The server's totals win over the sums of the lines (23.500 $ in, 16.860 $ out).
        inflowTotalCents: dollars(23600),
        outflowTotalCents: dollars(16900),
        // The server's mark decides: December is not marked here, so it does not read "Henüz oluşuyor".
        payoutTable: full.payoutTable.map((row) => ({ ...row, projected: false })),
      };
    });
    // The balance tile reads the view's own `enteredBalance`, not the settings.
    financeApi.settings.mockRejectedValue(new ApiError("Server", 500, { error: "Server" }));
    await renderPage();
    await waitFor(() => expect(all("[data-finance-cash-line='in']")).toHaveLength(2));
    expect(all("[data-finance-cash-line='in']").map(words)).toEqual([
      "Eylül abonelik geliri +22.480 $ 4 Aralık",
      "Eylül reklam geliri +1.020 $ 21 Aralık",
    ]);
    expect(words(q("[data-finance-cash-total='in']"))).toBe("Toplam giriş 23.600 $");
    // The other side's total out is always sent too, so it shows under the server's own total.
    expect(words(q("[data-finance-cash-total='out']"))).toBe("Toplam çıkış Öneri onaylanırsa 20.060 $ 16.900 $");
    expect(words(q("[data-finance-cash-payout='2026-12']"))).not.toContain("Henüz oluşuyor");
    expect(q("[data-finance-cash-estimate]")).toBeNull();
    expect(tile("balance")).toBe("Bugünkü bakiye 18.400 $ 1 Aralık · elle girildi Bakiyeyi güncelle");
    expect(tile("end")).toBe("Ay sonu beklenen bakiye 25.040 $ Öneri onaylanırsa 21.840 $");
  });
});
