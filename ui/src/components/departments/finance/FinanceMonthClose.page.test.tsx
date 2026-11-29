// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessFinanceAccess, Project } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceMonthClosePage } from "../../../pages/departments/finance/FinanceMonthClosePage";
import { financeAccess } from "./finance-test-fixtures";
import {
  CLOSE_IDS,
  closeSources,
  closedMonthClose,
  laterCorrectionRows,
  readyMonthClose,
  sampleMonthClose,
} from "./close-test-fixtures";

/**
 * Fork (finance, phase 3): Ay kapanışı (doc §6.5, §11.1, draft FinansAyKapanisi): the checklist's states and actions
 * ("Eksik günleri iste", "Gider gir", "Girildi say"), the estimated-against-final list, "Ayı kapat" and "Yeniden aç"
 * with their confirmations and refusal codes, a closed month's corrections and summary, the phase gate and the errors.
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  monthClose: vi.fn(),
  closeMonth: vi.fn(),
  reopenMonth: vi.fn(),
  dismissMonthReminder: vi.fn(),
  sources: vi.fn(),
  resend: vi.fn(),
  entries: vi.fn(),
  areas: vi.fn(),
  settings: vi.fn(),
  fxRates: vi.fn(),
  createEntry: vi.fn(),
  enable: vi.fn(),
}));
const projectsApi = vi.hoisted(() => ({ list: vi.fn() }));
const roadmapApi = vi.hoisted(() => ({ list: vi.fn() }));
const setBreadcrumbs = vi.hoisted(() => vi.fn());

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/api/projects", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/api/projects")>()), projectsApi }));
vi.mock("@/api/roadmap", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/api/roadmap")>()), roadmapApi }));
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

async function renderPage(entry = "/TES/finance/close/2026-11") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/:companyPrefix/finance/close/:month" element={<FinanceMonthClosePage />} />
            <Route path="*" element={<p>other page</p>} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

const closeAccess = (overrides: Partial<BusinessFinanceAccess> = {}) =>
  financeAccess({ features: { ...financeAccess().features, monthClose: true }, ...overrides });

/** Text with the formatter's no-break spaces read as plain spaces ("1.240 $"). */
const n = (value: string | null | undefined) => (value ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
const q = <T extends Element = HTMLElement>(selector: string, scope: ParentNode = document.body) => scope.querySelector<T>(selector);
const textOf = (selector: string) => n(q(selector)?.textContent);
const row = (key: string) => q(`[data-finance-close-row="${key}"]`);
const buttonIn = (scope: ParentNode | null | undefined, label: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => n(button.textContent) === label) as HTMLButtonElement | undefined;
const dialog = () => q('[role="dialog"]');

async function click(element: HTMLElement | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => {
    element!.click();
  });
  await settle();
}

function type(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

function refusal(status: number, code: string) {
  return new ApiError(code, status, { error: code, code, details: { code } });
}

describe("Finans › Ay kapanışı", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    // "Now" is 4 December 2026, 12:00 in Istanbul (only the clock is fixed; timers run).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T09:00:00.000Z"));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    location = "";
    financeApi.access.mockReset().mockResolvedValue(closeAccess());
    financeApi.monthClose.mockReset().mockImplementation(async (_companyId: string, month: string) =>
      month === "2026-11" ? sampleMonthClose() : sampleMonthClose({ month, checklist: sampleMonthClose().checklist }),
    );
    financeApi.closeMonth.mockReset();
    financeApi.reopenMonth.mockReset();
    financeApi.dismissMonthReminder.mockReset();
    financeApi.sources.mockReset().mockResolvedValue(closeSources());
    financeApi.resend.mockReset();
    financeApi.entries.mockReset().mockResolvedValue({
      month: null,
      from: "2026-12-01",
      to: "2026-12-04",
      totals: { count: 4, incomeCents: "0", expenseCents: "0", estimatedCount: 0, voidedCount: 0 },
      entries: laterCorrectionRows(),
      nextCursor: null,
    });
    financeApi.areas.mockReset().mockResolvedValue({ areas: [] });
    financeApi.settings.mockReset().mockResolvedValue({ includeSalaries: false, includeFixedCosts: false });
    financeApi.fxRates.mockReset().mockResolvedValue({ rates: [] });
    financeApi.createEntry.mockReset();
    projectsApi.list.mockReset().mockResolvedValue([] as Project[]);
    roadmapApi.list.mockReset().mockResolvedValue({ companyId: "company-1", items: [], unassignedOpenTasks: [] });
    setBreadcrumbs.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  it("shows the four checks with their states, what is left and a closed door", async () => {
    await renderPage();
    await waitFor(() => expect(q("[data-finance-close-checklist]")).not.toBeNull());
    expect(financeApi.monthClose).toHaveBeenCalledWith("company-1", "2026-11");
    expect(textOf("[data-finance-close-heading] h2")).toBe("Kasım 2026 kapanışı");
    expect(textOf("[data-finance-close-status]")).toBe("Kasım 2026 · kapanmadı · 2/4 kontrol tamam");
    expect(setBreadcrumbs).toHaveBeenLastCalledWith([
      { label: "Finans", href: "/finance/overview" },
      { label: "Genel bakış", href: "/finance/overview" },
      { label: "Kasım 2026 kapanışı" },
    ]);

    const cards = [...document.body.querySelectorAll("[data-finance-close-check]")];
    expect(cards.map((card) => [card.getAttribute("data-finance-close-check"), card.getAttribute("data-state")])).toEqual([
      ["sources", "open"],
      ["invoices", "open"],
      ["storeReports", "done"],
      ["inAppAds", "done"],
    ]);
    expect(n(cards[0]!.querySelector("h3")?.textContent)).toBe("Kaynaklar tam mı?");
    expect(n(row(`source:${CLOSE_IDS.adaptyA}`)?.textContent)).toBe("Adapty · Örnek uygulama A30/30 günTamam");
    expect(row(`source:${CLOSE_IDS.appleB}`)?.getAttribute("data-state")).toBe("open");
    expect(n(row(`source:${CLOSE_IDS.appleB}`)?.textContent)).toContain("28/30 günEksik");
    expect(n(row("invoice:servers:ornek-sunucu")?.textContent)).toBe("Örnek sunucu2.140 $Girildi");
    expect(n(row("invoice:tools:ornek-arac")?.textContent)).toContain("Örnek araçBekliyor");
    expect(n(row(`store:${CLOSE_IDS.storeA}`)?.textContent)).toBe("Örnek uygulama Afark +%0,8Geldi");
    expect(n(row(`store:${CLOSE_IDS.storeB}`)?.textContent)).toBe("Örnek uygulama Bfark −%0,3Geldi");
    expect(n(row("in-app-ads")?.textContent)).toBe("Kesinleşti: 1.162 $ (tahmin 1.130 $)Tamam");

    const bar = q('[data-finance-close-bar="notReady"]');
    expect(n(bar?.textContent)).toContain("Kasım henüz kapatılamaz");
    expect(n(bar?.textContent)).toContain(
      "Kapatmak için kalan: Apple Ads · Örnek uygulama B kaynağının eksik 2 günü ve Örnek araç faturası.",
    );
    expect(buttonIn(bar, "Ayı kapat")?.disabled).toBe(true);
    expect(textOf("[data-finance-close-summary]")).toContain("Özet ay kapanınca kaydedilir.");
  });

  it("names the previous month's close when every check is done but the server says that month holds it, and waits for a running month", async () => {
    // Decision 7 of the phase-3 integration: the server's `closeBlocker` names the previous month; the page never guesses.
    financeApi.monthClose.mockResolvedValue(readyMonthClose({ ready: false, closeBlocker: "previous_month_open" }));
    await renderPage();
    await waitFor(() => expect(q('[data-finance-close-bar="notReady"]')).not.toBeNull());
    const bar = q('[data-finance-close-bar="notReady"]');
    expect(n(bar?.textContent)).toContain(
      "Kontrollerin hepsi tamam; kapatmak için önceki ayın da kapanmış olması gerekir. Ekim 2026 kapanışını aç",
    );
    expect(bar?.querySelector("a")?.getAttribute("href")).toBe("/TES/finance/close/2026-10");
    expect(buttonIn(bar, "Ayı kapat")?.disabled).toBe(true);

    // December is the running month: it fills, and closes only once it has ended.
    financeApi.monthClose.mockImplementation(async (_companyId: string, month: string) => readyMonthClose({ month, closeBlocker: "month_not_past" }));
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderPage("/TES/finance/close/2026-12");
    await waitFor(() => expect(q('[data-finance-close-bar="running"]')).not.toBeNull());
    expect(n(q('[data-finance-close-bar="running"]')?.textContent)).toContain("Aralık sürüyor");
    expect(n(q('[data-finance-close-bar="running"]')?.textContent)).toContain("Bir ay, bittikten sonra kapatılır. Kontrol listesi ay boyunca dolar.");
    expect(buttonIn(q('[data-finance-close-bar="running"]'), "Ayı kapat")?.disabled).toBe(true);
    expect(financeApi.sources).toHaveBeenLastCalledWith("company-1", "2026-12");
  });

  it("follows the server's blockers: the previous month holds a ready month, the closed next month holds a reopen", async () => {
    financeApi.monthClose.mockResolvedValue(readyMonthClose({ closeBlocker: "previous_month_open" }));
    await renderPage();
    await waitFor(() => expect(q('[data-finance-close-bar="notReady"]')).not.toBeNull());
    expect(n(q('[data-finance-close-bar="notReady"]')?.textContent)).toContain(
      "Kontrollerin hepsi tamam; kapatmak için önceki ayın da kapanmış olması gerekir. Ekim 2026 kapanışını aç",
    );
    expect(buttonIn(q('[data-finance-close-bar="notReady"]'), "Ayı kapat")?.disabled).toBe(true);

    // Something still open as well: both are said.
    financeApi.monthClose.mockResolvedValue(sampleMonthClose({ closeBlocker: "previous_month_open" }));
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderPage();
    await waitFor(() => expect(q('[data-finance-close-bar="notReady"]')).not.toBeNull());
    expect(n(q('[data-finance-close-bar="notReady"]')?.textContent)).toContain(
      "Örnek araç faturası. Önceki ayın da kapanmış olması gerekir. Ekim 2026 kapanışını aç",
    );

    // Not ready by the server while every row reads done: the bar says so instead of an empty list.
    financeApi.monthClose.mockResolvedValue(readyMonthClose({ ready: false, closeBlocker: "month_not_ready" }));
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderPage();
    await waitFor(() => expect(q('[data-finance-close-bar="notReady"]')).not.toBeNull());
    expect(n(q('[data-finance-close-bar="notReady"]')?.textContent)).toContain(
      "Ay henüz kapanışa hazır sayılmıyor; sayfayı yenileyip yeniden bak.",
    );

    // A closed month whose next month is closed: the server says so, and the next month is not read.
    financeApi.monthClose.mockResolvedValue(closedMonthClose({ reopenBlocker: "next_month_closed" }));
    financeApi.monthClose.mockClear();
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderPage();
    await waitFor(() => expect(q("[data-finance-close-reopen-blocked]")).not.toBeNull());
    expect(buttonIn(q('[data-finance-close-bar="closed"]'), "Yeniden aç")?.disabled).toBe(true);
    expect(financeApi.monthClose.mock.calls.map((call) => call[1])).toEqual(["2026-11"]);
  });

  it("lists estimated against final in the draft's order, waiting for a line its source has not reported", async () => {
    const close = sampleMonthClose();
    financeApi.monthClose.mockResolvedValue({
      ...close,
      diff: close.diff.map((line) => (line.line === "in_app_ads" ? { ...line, finalCents: null, diffCents: null } : line)),
    });
    await renderPage();
    await waitFor(() => expect(q("[data-finance-close-diff] tbody")).not.toBeNull());
    const lines = [...document.body.querySelectorAll("[data-finance-close-diff-line]")].map((line) =>
      [...line.querySelectorAll("th, td")].map((cell) => n(cell.textContent)),
    );
    expect(lines).toEqual([
      ["Abonelikten elinize geçen", "24.980 $", "25.140 $", "+160 $"],
      ["Uygulama içi reklam geliri", "1.130 $", "bekleniyor", "—"],
      ["Reklam harcaması", "6.420 $", "6.447 $", "+27 $"],
      ["Öbür giderler", "8.490 $", "8.490 $", "0 $"],
      ["Kâr", "11.200 $", "11.365 $", "+165 $"],
    ]);
    expect(n(q("[data-finance-close-diff] thead")?.textContent)).toBe("KalemTahminiKesinFark");
  });

  it("asks a source for its missing days from the first missing day, and shows the re-read once it runs", async () => {
    financeApi.resend.mockResolvedValue(closeSources().sources[3]);
    await renderPage();
    await waitFor(() => expect(buttonIn(row(`source:${CLOSE_IDS.appleB}`), "Eksik günleri iste")).toBeTruthy());
    expect(buttonIn(row(`source:${CLOSE_IDS.adaptyA}`), "Eksik günleri iste")).toBeUndefined();

    await click(buttonIn(row(`source:${CLOSE_IDS.appleB}`), "Eksik günleri iste"));
    await waitFor(() => expect(financeApi.resend).toHaveBeenCalledWith("company-1", CLOSE_IDS.appleB, { from: "2026-11-26" }));
    await waitFor(() =>
      expect(n(row(`source:${CLOSE_IDS.appleB}`)?.textContent)).toContain(
        "İstendi: cihaz sıradaki gönderiminde 26 Kas gününden düne kadar her günü yeniden gönderir.",
      ),
    );
    expect(buttonIn(row(`source:${CLOSE_IDS.appleB}`), "Eksik günleri iste")).toBeUndefined();

    // The server now carries the re-read: its progress replaces the note.
    const sources = closeSources();
    sources.sources[3] = { ...sources.sources[3]!, resend: { from: "2026-11-26", doneDays: 2, totalDays: 8 } };
    financeApi.sources.mockResolvedValue(sources);
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await renderPage();
    await waitFor(() => expect(n(row(`source:${CLOSE_IDS.appleB}`)?.textContent)).toContain("Yeniden okunuyor · 8 günün 2 günü tamam"));
  });

  it("says why a re-read was refused, and points a source that cannot read days to Kaynaklar", async () => {
    financeApi.resend.mockRejectedValue(refusal(409, "source_not_connected"));
    const sources = closeSources();
    sources.sources[0] = { ...sources.sources[0]!, displayStatus: "not_connected" };
    financeApi.sources.mockResolvedValue(sources);
    const close = sampleMonthClose();
    financeApi.monthClose.mockResolvedValue({
      ...close,
      checklist: {
        ...close.checklist,
        sources: close.checklist.sources.map((line) =>
          line.sourceId === CLOSE_IDS.adaptyA ? { ...line, daysWithData: 12, complete: false } : line,
        ),
      },
    });
    await renderPage();
    await waitFor(() => expect(row(`source:${CLOSE_IDS.adaptyA}`)?.querySelector("a")).toBeTruthy());
    expect(n(row(`source:${CLOSE_IDS.adaptyA}`)?.textContent)).toContain("Bu kaynak günleri yeniden okuyamıyor; durumunu Kaynaklar'da gör.");
    expect(row(`source:${CLOSE_IDS.adaptyA}`)?.querySelector("a")?.getAttribute("href")).toBe("/TES/finance/sources?month=2026-11");

    await click(buttonIn(row(`source:${CLOSE_IDS.appleB}`), "Eksik günleri iste"));
    await waitFor(() => expect(row(`source:${CLOSE_IDS.appleB}`)?.querySelector('[role="alert"]')).toBeTruthy());
    expect(n(row(`source:${CLOSE_IDS.appleB}`)?.querySelector('[role="alert"]')?.textContent)).toBe("Kaynak bağlı değil.");
    // The button stays, so the owner can ask again once the source is connected.
    expect(buttonIn(row(`source:${CLOSE_IDS.appleB}`), "Eksik günleri iste")).toBeTruthy();
  });

  it("counts a waiting invoice as entered with Girildi say, and says when that was refused", async () => {
    const dismissed = sampleMonthClose();
    dismissed.checklist.invoices[2] = { ...dismissed.checklist.invoices[2]!, dismissed: true };
    financeApi.dismissMonthReminder
      .mockRejectedValueOnce(refusal(404, "not_found"))
      .mockRejectedValueOnce(refusal(409, "month_closed"))
      .mockResolvedValueOnce(dismissed);
    await renderPage();
    await waitFor(() => expect(buttonIn(row("invoice:tools:ornek-arac"), "Girildi say")).toBeTruthy());

    await click(buttonIn(row("invoice:tools:ornek-arac"), "Girildi say"));
    await waitFor(() => expect(n(row("invoice:tools:ornek-arac")?.querySelector('[role="alert"]')?.textContent)).toBe("Aranan kayıt bulunamadı."));

    // Closed meanwhile: the code's text, and the month is read again.
    const reads = financeApi.monthClose.mock.calls.length;
    await click(buttonIn(row("invoice:tools:ornek-arac"), "Girildi say"));
    await waitFor(() => expect(n(row("invoice:tools:ornek-arac")?.querySelector('[role="alert"]')?.textContent)).toBe("Bu ay kapatıldı."));
    await waitFor(() => expect(financeApi.monthClose.mock.calls.length).toBeGreaterThan(reads));

    financeApi.monthClose.mockResolvedValue(dismissed);
    await click(buttonIn(row("invoice:tools:ornek-arac"), "Girildi say"));
    expect(financeApi.dismissMonthReminder).toHaveBeenLastCalledWith("company-1", "2026-11", "tools:ornek-arac");
    await waitFor(() => expect(textOf("[data-finance-close-notice]")).toBe("Örnek araç faturası bu ay için girildi sayıldı."));
    await waitFor(() => expect(n(row("invoice:tools:ornek-arac")?.textContent)).toBe("Örnek araçGirildi sayıldı"));
    expect(q('[data-finance-close-check="invoices"]')?.getAttribute("data-state")).toBe("done");
  });

  it("opens the expense dialog of a waiting invoice on the month's last day", async () => {
    await renderPage();
    await waitFor(() => expect(buttonIn(row("invoice:tools:ornek-arac"), "Gider gir")).toBeTruthy());
    await click(buttonIn(row("invoice:tools:ornek-arac"), "Gider gir"));
    await waitFor(() => expect(dialog()).not.toBeNull());
    expect(n(dialog()?.querySelector("h2")?.textContent)).toBe("Gider gir");
    expect(dialog()?.querySelector<HTMLInputElement>('input[type="date"]')?.value).toBe("2026-11-30");
    expect([...(dialog()?.querySelectorAll<HTMLInputElement>("input") ?? [])].some((input) => input.value === "Örnek araç")).toBe(true);
  });

  it("finalizes an estimated in-app ad income in Kayıtlar, or enters it when there is none", async () => {
    const close = sampleMonthClose();
    financeApi.monthClose.mockResolvedValue({
      ...close,
      checklist: { ...close.checklist, inAppAds: { final: false, estimatedCents: "113000.0000000", finalCents: null } },
    });
    await renderPage();
    await waitFor(() => expect(row("in-app-ads")?.querySelector("a")).toBeTruthy());
    expect(row("in-app-ads")?.getAttribute("data-state")).toBe("open");
    expect(n(row("in-app-ads")?.textContent)).toBe("Tahmini: 1.130 $. Kesin rakam girilince tamamlanır.BekliyorKayıtlarda kesinleştir");
    expect(row("in-app-ads")?.querySelector("a")?.getAttribute("href")).toBe(
      "/TES/finance/entries?month=2026-11&line=line%3Ain_app_ads&estimated=1",
    );
    expect(textOf("[data-finance-close-status]")).toBe("Kasım 2026 · kapanmadı · 1/4 kontrol tamam");

    financeApi.monthClose.mockResolvedValue({
      ...close,
      checklist: { ...close.checklist, inAppAds: { final: false, estimatedCents: "0.0000000", finalCents: null } },
    });
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderPage();
    await waitFor(() => expect(buttonIn(row("in-app-ads"), "Gelir gir")).toBeTruthy());
    expect(n(row("in-app-ads")?.textContent)).toContain("Bu ay için uygulama içi reklam geliri girilmedi.");
    await click(buttonIn(row("in-app-ads"), "Gelir gir"));
    await waitFor(() => expect(dialog()).not.toBeNull());
    expect(n(dialog()?.querySelector("h2")?.textContent)).toBe("Gelir gir");
    expect(dialog()?.querySelector<HTMLInputElement>('input[type="date"]')?.value).toBe("2026-11-30");
    expect(dialog()?.querySelector('[role="radio"][data-choice="in_app_ads"]')?.getAttribute("aria-checked")).toBe("true");
  });

  it("closes a ready month after its confirmation", async () => {
    financeApi.monthClose.mockResolvedValue(readyMonthClose());
    financeApi.closeMonth.mockResolvedValue(closedMonthClose());
    await renderPage();
    await waitFor(() => expect(q('[data-finance-close-bar="ready"]')).not.toBeNull());
    const bar = q('[data-finance-close-bar="ready"]');
    expect(n(bar?.textContent)).toContain("Kasım kapatılmaya hazır");
    expect(n(bar?.textContent)).toContain("Dört kontrol de tamam. Kapatınca Kasım rakamları kesinleşir.");

    await click(buttonIn(bar, "Ayı kapat"));
    await waitFor(() => expect(q('[data-finance-close-confirm="close"]')).not.toBeNull());
    expect(financeApi.closeMonth).not.toHaveBeenCalled();
    const confirm = q('[data-finance-close-confirm="close"]');
    expect(n(confirm?.textContent)).toContain("Kasım 2026 kapatılsın mı?");
    expect(n(confirm?.textContent)).toContain("Kapatınca Kasım rakamları kesinleşir");

    // After the close November reads closed; December, the running month, stays open.
    financeApi.monthClose.mockImplementation(async (_companyId: string, month: string) =>
      month === "2026-11" ? closedMonthClose() : sampleMonthClose({ month }),
    );
    await click(buttonIn(confirm, "Ayı kapat"));
    await waitFor(() => expect(financeApi.closeMonth).toHaveBeenCalledWith("company-1", "2026-11"));
    await waitFor(() => expect(q('[data-finance-close-bar="closed"]')).not.toBeNull());
    expect(q('[data-finance-close-confirm="close"]')).toBeNull();
    expect(textOf("[data-finance-close-notice]")).toBe("Kasım 2026 kapandı; rakamlar kesinleşti.");
    expect(textOf("[data-finance-close-status]")).toBe("Kasım 2026 · kapandı · 4/4 kontrol tamam");
    const closed = q('[data-finance-close-bar="closed"]');
    expect(n(closed?.textContent)).toContain("Kasım 2026 kapandı · rakamlar kesin");
    await waitFor(() =>
      expect(n(q('[data-finance-close-bar="closed"]')?.textContent)).toContain(
        'Sonradan gelen düzeltme Aralık ayına "geçmiş ay düzeltmesi" olarak yazılır; Kasım değişmez.',
      ),
    );
    expect(n(closed?.textContent)).toContain("Kapatan: Sahip · 2 Ara 12:15");
    // A closed month's checklist is the snapshot: no actions.
    expect(document.body.querySelectorAll("[data-finance-close-checklist] button").length).toBe(0);
  });

  it("offers no action on a closed month's snapshot, even on a row that reads open", async () => {
    financeApi.monthClose.mockImplementation(async (_companyId: string, month: string) =>
      month === "2026-11" ? closedMonthClose({ checklist: sampleMonthClose().checklist }) : sampleMonthClose({ month }),
    );
    await renderPage();
    await waitFor(() => expect(q('[data-finance-close-bar="closed"]')).not.toBeNull());
    expect(textOf("[data-finance-close-checklist] h2 + span")).toBe("Ay kapanırken kontrollerin durumu");
    expect(n(row("invoice:tools:ornek-arac")?.textContent)).toBe("Örnek araçBekliyor");
    expect(document.body.querySelectorAll("[data-finance-close-checklist] button").length).toBe(0);
    expect(n(row(`source:${CLOSE_IDS.appleB}`)?.textContent)).toBe("Apple Ads · Örnek uygulama B28/30 günEksik");
  });

  it("keeps a refused close in its dialog with the code's text and the month that blocks it", async () => {
    financeApi.monthClose.mockResolvedValue(readyMonthClose());
    financeApi.closeMonth
      .mockRejectedValueOnce(refusal(409, "previous_month_open"))
      .mockRejectedValueOnce(refusal(409, "month_not_ready"))
      .mockRejectedValueOnce(refusal(409, "month_closed"));
    await renderPage();
    await waitFor(() => expect(q('[data-finance-close-bar="ready"]')).not.toBeNull());
    await click(buttonIn(q('[data-finance-close-bar="ready"]'), "Ayı kapat"));
    await click(buttonIn(q('[data-finance-close-confirm="close"]'), "Ayı kapat"));
    await waitFor(() => expect(q('[data-finance-close-refusal="previous_month_open"]')).not.toBeNull());
    const refused = q('[data-finance-close-refusal="previous_month_open"]');
    expect(n(refused?.textContent)).toContain("Önce önceki ayı kapat.");
    expect(refused?.querySelector("a")?.getAttribute("href")).toBe("/TES/finance/close/2026-10");
    expect(n(refused?.querySelector("a")?.textContent)).toBe("Ekim 2026 kapanışını aç");

    // The list changed under the page: the code's text, and the month is read again.
    financeApi.monthClose.mockResolvedValue(sampleMonthClose());
    const reads = financeApi.monthClose.mock.calls.length;
    await click(buttonIn(q('[data-finance-close-confirm="close"]'), "Ayı kapat"));
    await waitFor(() => expect(q('[data-finance-close-refusal="month_not_ready"]')).not.toBeNull());
    expect(n(q('[data-finance-close-refusal="month_not_ready"]')?.textContent)).toBe("Ay kapanışa hazır değil.");
    await waitFor(() => expect(financeApi.monthClose.mock.calls.length).toBeGreaterThan(reads));

    // Closed meanwhile (another tab): the code's text, and the page reads the closed month.
    financeApi.monthClose.mockImplementation(async (_companyId: string, month: string) =>
      month === "2026-11" ? closedMonthClose() : sampleMonthClose({ month }),
    );
    await click(buttonIn(q('[data-finance-close-confirm="close"]'), "Ayı kapat"));
    await waitFor(() => expect(q('[data-finance-close-refusal="month_closed"]')).not.toBeNull());
    expect(n(q('[data-finance-close-refusal="month_closed"]')?.textContent)).toBe("Bu ay kapatıldı.");
    await waitFor(() => expect(q('[data-finance-close-bar="closed"]')).not.toBeNull());
  });

  it("reopens a closed month with a reason after its confirmation", async () => {
    financeApi.monthClose.mockImplementation(async (_companyId: string, month: string) =>
      month === "2026-11" ? closedMonthClose() : sampleMonthClose({ month }),
    );
    financeApi.reopenMonth.mockResolvedValue(readyMonthClose({ reopenedAt: "2026-12-04T07:30:00.000Z" }));
    await renderPage();
    await waitFor(() => expect(q('[data-finance-close-bar="closed"]')).not.toBeNull());
    await waitFor(() => expect(buttonIn(q('[data-finance-close-bar="closed"]'), "Yeniden aç")?.disabled).toBe(false));
    await click(buttonIn(q('[data-finance-close-bar="closed"]'), "Yeniden aç"));
    await waitFor(() => expect(q('[data-finance-close-confirm="reopen"]')).not.toBeNull());
    const confirm = q('[data-finance-close-confirm="reopen"]');
    expect(n(confirm?.textContent)).toContain("Kasım 2026 yeniden açılsın mı?");

    await click(buttonIn(confirm, "Yeniden aç"));
    expect(n(confirm?.querySelector('[role="alert"]')?.textContent)).toBe("Bir neden yaz.");
    expect(financeApi.reopenMonth).not.toHaveBeenCalled();

    await act(async () => type(confirm!.querySelector("textarea")!, "  Geç gelen fatura  "));
    financeApi.monthClose.mockResolvedValue(readyMonthClose({ reopenedAt: "2026-12-04T07:30:00.000Z" }));
    await click(buttonIn(confirm, "Yeniden aç"));
    await waitFor(() => expect(financeApi.reopenMonth).toHaveBeenCalledWith("company-1", "2026-11", { reason: "Geç gelen fatura" }));
    await waitFor(() => expect(q('[data-finance-close-bar="ready"]')).not.toBeNull());
    expect(textOf("[data-finance-close-notice]")).toBe("Kasım 2026 yeniden açıldı.");
    expect(textOf("[data-finance-close-reopened]")).toBe(
      "Bu ay bugün 10:30 yeniden açıldı. Kapanış düzeltmeleri kaldı; ay yeniden kapanınca yeniden hesaplanır.",
    );
  });

  it("refuses to reopen while the next month is closed, and says so when the server refuses", async () => {
    // Decision 7 of the phase-3 integration: the server's `reopenBlocker` says the next month is closed; it is not read.
    financeApi.monthClose.mockImplementation(async (_companyId: string, month: string) =>
      month === "2026-11" ? closedMonthClose({ reopenBlocker: "next_month_closed" }) : closedMonthClose({ month }),
    );
    await renderPage();
    await waitFor(() => expect(q("[data-finance-close-reopen-blocked]")).not.toBeNull());
    expect(financeApi.monthClose.mock.calls.map((call) => call[1])).toEqual(["2026-11"]);
    expect(buttonIn(q('[data-finance-close-bar="closed"]'), "Yeniden aç")?.disabled).toBe(true);
    expect(textOf("[data-finance-close-reopen-blocked]")).toBe(
      "Aralık 2026 kapalı; bu ayı yeniden açmak için önce onu yeniden aç. Aralık 2026 kapanışını aç",
    );
    expect(q("[data-finance-close-reopen-blocked] a")?.getAttribute("href")).toBe("/TES/finance/close/2026-12");
    expect(n(q('[data-finance-close-bar="closed"]')?.textContent)).toContain(
      'Sonradan gelen düzeltme, kapanmamış ilk aya "geçmiş ay düzeltmesi" olarak yazılır; Kasım değişmez.',
    );

    // The next month closed after the page read its blocker: the server's 409 says it in the dialog.
    financeApi.monthClose.mockImplementation(async (_companyId: string, month: string) =>
      month === "2026-11" ? closedMonthClose() : sampleMonthClose({ month }),
    );
    financeApi.reopenMonth.mockRejectedValue(refusal(409, "next_month_closed"));
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderPage();
    await waitFor(() => expect(buttonIn(q('[data-finance-close-bar="closed"]'), "Yeniden aç")?.disabled).toBe(false));
    await click(buttonIn(q('[data-finance-close-bar="closed"]'), "Yeniden aç"));
    await act(async () => type(q('[data-finance-close-confirm="reopen"] textarea')!, "Düzeltme"));
    await click(buttonIn(q('[data-finance-close-confirm="reopen"]'), "Yeniden aç"));
    await waitFor(() => expect(q('[data-finance-close-refusal="next_month_closed"]')).not.toBeNull());
    expect(n(q('[data-finance-close-refusal="next_month_closed"]')?.textContent)).toContain("Sonraki ay kapalı; önce onu yeniden aç.");
    expect(q('[data-finance-close-refusal="next_month_closed"] a')?.getAttribute("href")).toBe("/TES/finance/close/2026-12");
  });

  it("shows a closed month's later corrections, its saved summary and the correction dialog", async () => {
    financeApi.monthClose.mockImplementation(async (_companyId: string, month: string) =>
      month === "2026-11" ? closedMonthClose() : sampleMonthClose({ month }),
    );
    await renderPage();
    await waitFor(() => expect(document.body.querySelectorAll("[data-finance-close-later-row]").length).toBe(2));
    expect(financeApi.entries).toHaveBeenCalledWith("company-1", {
      from: "2026-12-01",
      to: "2026-12-04",
      corrections: "true",
      includeAgentCost: "false",
      limit: 100,
    });
    const rows = [...document.body.querySelectorAll("[data-finance-close-later-row]")];
    expect(rows.map((item) => item.getAttribute("data-finance-close-later-row"))).toEqual([CLOSE_IDS.laterExpense, CLOSE_IDS.laterIncome]);
    expect(n(rows[0]!.textContent)).toContain("1 Ara");
    expect(n(rows[0]!.textContent)).toContain("−12,00 $");
    expect(n(rows[1]!.textContent)).toContain("+5,00 $");
    expect(rows[0]!.querySelector("a")?.getAttribute("href")).toBe(
      `/TES/finance/entries?month=2026-12&kind=corrections&entry=${CLOSE_IDS.laterExpense}`,
    );
    expect(textOf("[data-finance-close-later-effect]")).toBe("Kâra toplam etkisi: −7,00 $");

    const summary = [...document.body.querySelectorAll("[data-finance-close-summary-line]")].map((line) => n(line.textContent));
    expect(summary).toEqual([
      "Gelir 26.302 $, gider 14.937 $, kâr 11.365 $ (Ekim 9.580 $).",
      "Pazarlama: 7.177 $ harcandı; 5 alandan 1 tanesi bütçesini aştı.",
      "Getiri: 4 Kârlı, 1 Sınırda, 1 Zararda, 2 Erken.",
      "Abone: ay başında 3.180, ay sonunda 3.412.",
    ]);
    expect(textOf("[data-finance-close-summary]")).toContain("Özet kapanışla birlikte kaydedildi.");

    await click(buttonIn(q("[data-finance-close-adjust]"), "Gider düzeltmesi gir"));
    await waitFor(() => expect(dialog()).not.toBeNull());
    expect(n(dialog()?.querySelector("h2")?.textContent)).toBe("Kasım 2026 için düzeltme");
    expect(q("[data-entry-adjusts-month]", dialog()!)?.getAttribute("data-entry-adjusts-month")).toBe("2026-11");
    expect(dialog()?.querySelector<HTMLInputElement>('input[type="date"]')?.value).toBe("2026-11-30");
  });

  it("says when a closed month's later corrections cannot be read", async () => {
    financeApi.monthClose.mockImplementation(async (_companyId: string, month: string) =>
      month === "2026-11" ? closedMonthClose({ reopenBlocker: null }) : sampleMonthClose({ month }),
    );
    financeApi.entries.mockRejectedValueOnce(refusal(500, "x"));
    await renderPage();
    await waitFor(() => expect(textOf("[data-finance-close-later]")).toContain("Sonradan gelen düzeltmeler okunamadı"));
    await click(buttonIn(q("[data-finance-close-later]"), "Tekrar dene"));
    await waitFor(() => expect(document.body.querySelectorAll("[data-finance-close-later-row]").length).toBe(2));

    // Without yesterday (`GET /sources` failed) the days to read are unknown: said the same way, retried there.
    financeApi.sources.mockRejectedValueOnce(refusal(500, "x"));
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderPage();
    await waitFor(() => expect(textOf("[data-finance-close-later]")).toContain("Sonradan gelen düzeltmeler okunamadı"));
    await click(buttonIn(q("[data-finance-close-later]"), "Tekrar dene"));
    await waitFor(() => expect(document.body.querySelectorAll("[data-finance-close-later-row]").length).toBe(2));
  });

  it("says what failed to load and offers a retry", async () => {
    financeApi.monthClose.mockRejectedValueOnce(refusal(403, "business_finance_owner_required")).mockResolvedValue(sampleMonthClose());
    await renderPage();
    await waitFor(() => expect(n(document.body.textContent)).toContain("Ay kapanışı okunamadı"));
    expect(n(document.body.textContent)).toContain("Bunu yalnız şirketin sahibi yapabilir.");
    await click(buttonIn(document.body, "Tekrar dene"));
    await waitFor(() => expect(q("[data-finance-close-checklist]")).not.toBeNull());

    // The sources' state is read separately: without it a missing day says so and offers a retry.
    financeApi.sources.mockRejectedValue(refusal(500, "x"));
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderPage();
    await waitFor(() => expect(n(q('[data-finance-close-check="sources"]')?.textContent)).toContain("Kaynakların durumu okunamadı"));
    expect(buttonIn(q('[data-finance-close-check="sources"]'), "Tekrar dene")).toBeTruthy();
    expect(buttonIn(q('[data-finance-close-check="sources"]'), "Eksik günleri iste")).toBeUndefined();
  });

  it("stays hidden until monthClose is on, and explains an address without a month or a month not started", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ features: { ...financeAccess().features, monthClose: false } }));
    await renderPage();
    await waitFor(() => expect(location).toBe("/TES/finance/overview"));
    expect(financeApi.monthClose).not.toHaveBeenCalled();

    financeApi.access.mockResolvedValue(closeAccess());
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderPage("/TES/finance/close/kasim");
    await waitFor(() => expect(n(document.body.textContent)).toContain("Bu adres bir ay göstermiyor"));
    expect(financeApi.monthClose).not.toHaveBeenCalled();

    await act(async () => root.unmount());
    root = createRoot(container);
    await renderPage("/TES/finance/close/2027-01");
    await waitFor(() => expect(n(document.body.textContent)).toContain("Ocak 2027 henüz başlamadı"));
  });

  it("sends a marketing decider to their own page", async () => {
    financeApi.access.mockResolvedValue(
      closeAccess({ role: "marketing_decider", tabs: ["budget", "returns"] }),
    );
    await renderPage();
    await waitFor(() => expect(location).toBe("/TES/finance/budget"));
    expect(financeApi.monthClose).not.toHaveBeenCalled();
  });
});
