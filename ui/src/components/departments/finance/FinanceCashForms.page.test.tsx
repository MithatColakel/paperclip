// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessCashScenario } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceCashPage } from "../../../pages/departments/finance/FinanceCashPage";
import { CASH_NOW, cashAccess, cashSettings, cashView, dollars } from "./cash-test-fixtures";

/**
 * Fork (finance, phase 3): Nakit's forms (doc §6.5, §2.3.1): the bank balance (`PUT /cash/balance`) from the tile and
 * as the first step when none is typed (409 `cash_balance_missing`), with its checks, its saved notice and its
 * refusals; a month that ends before the typed balance's day; the payout days (`PUT /settings { cashSettings }`) with
 * their ranges; and a settings read that fails.
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  settings: vi.fn(),
  cash: vi.fn(),
  setCashBalance: vi.fn(),
  updateSettings: vi.fn(),
  enable: vi.fn(),
}));

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }) }));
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
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

const n = (value: string | null | undefined) => (value ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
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
const buttonIn = (scope: ParentNode | null, label: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((candidate) => n(candidate.textContent) === label) as HTMLButtonElement | undefined;
const alerts = (scope: ParentNode | null) => [...(scope?.querySelectorAll("[role='alert']") ?? [])].map((alert) => n(alert.textContent));

async function click(element: HTMLElement | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => {
    element!.click();
  });
  await settle();
}

async function typeInto(element: HTMLInputElement | null, value: string) {
  expect(element).toBeTruthy();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
  await act(async () => {
    element!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const viewFor = async (_companyId: string, _month: string | null, scenario: BusinessCashScenario) => cashView(scenario);

describe("Finans › Nakit forms", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("tr");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(CASH_NOW));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.access.mockReset().mockResolvedValue(cashAccess());
    financeApi.settings.mockReset().mockResolvedValue(cashSettings());
    financeApi.cash.mockReset().mockImplementation(viewFor);
    financeApi.setCashBalance.mockReset();
    financeApi.updateSettings.mockReset();
    financeApi.enable.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it("updates the bank balance from the tile: the checks, the saved notice and the view read again", async () => {
    await renderPage();
    await waitFor(() => expect(q("[data-finance-cash-update]")).not.toBeNull());
    const toggle = q<HTMLButtonElement>("[data-finance-cash-update]")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const section = q("[data-finance-cash-balance]");
    expect(section?.id).toBe(toggle.getAttribute("aria-controls"));
    expect(words(section?.querySelector("h2"))).toBe("Banka bakiyesi");
    const amount = q<HTMLInputElement>("[data-finance-cash-amount]")!;
    const day = q<HTMLInputElement>("[data-finance-cash-day]")!;
    expect(document.activeElement).toBe(amount);
    expect(day.value).toBe("2026-12-01");
    expect(day.max).toBe("2026-12-01");
    expect(words(section)).toContain("Örnek: 18.400,50. Hesap eksideyse başına eksi koy.");

    // Nothing typed, then the other language's format, then a future day: each is refused on the screen.
    await click(q("[data-finance-cash-balance-save]"));
    expect(alerts(section)).toEqual(["Tutarı yaz."]);
    expect(amount.getAttribute("aria-invalid")).toBe("true");
    await typeInto(amount, "18,400.50");
    await click(q("[data-finance-cash-balance-save]"));
    expect(alerts(section)).toEqual(["Tutarı 18.400,50 gibi yaz."]);
    await typeInto(amount, "-1.250,50");
    await typeInto(day, "2026-12-02");
    await click(q("[data-finance-cash-balance-save]"));
    expect(alerts(section)).toEqual(["Bugünden sonraki bir gün seçilemez."]);
    // The server keeps balances of the last 400 days only (`businessCashBalanceRange`).
    expect(day.min).toBe("2025-10-27");
    await typeInto(day, "2025-10-26");
    await click(q("[data-finance-cash-balance-save]"));
    expect(alerts(section)).toEqual(["En fazla 400 gün öncesinin bakiyesi girilebilir."]);
    expect(financeApi.setCashBalance).not.toHaveBeenCalled();

    const typed = { cents: "-125050.0000000", day: "2026-11-30" };
    financeApi.setCashBalance.mockResolvedValue(cashSettings({ cashBalanceCents: typed.cents, cashBalanceDay: typed.day }));
    financeApi.cash.mockImplementation(async (_companyId: string, _month: string | null, scenario: BusinessCashScenario) =>
      cashView(scenario, { openingBalance: typed, enteredBalance: typed }),
    );
    const readsBefore = financeApi.cash.mock.calls.length;
    await typeInto(day, "2026-11-30");
    await click(q("[data-finance-cash-balance-save]"));
    expect(financeApi.setCashBalance).toHaveBeenCalledWith("company-1", { amountCents: "-125050.0000000", day: "2026-11-30" });
    await waitFor(() => expect(words(q("[data-finance-notice]"))).toBe("Bakiye kaydedildi: −1.250,50 $ · 30 Kasım"));
    expect(q("[data-finance-cash-balance]")).toBeNull();
    // The view is read again, and the tile names the typed balance (whole dollars, below zero in the danger tone).
    await waitFor(() => expect(financeApi.cash.mock.calls.length).toBe(readsBefore + 1));
    await waitFor(() => expect(tile("balance")).toBe("Bakiye −1.251 $ 30 Kasım · elle girildi Bakiyeyi güncelle"));
    expect(q("[data-finance-tile='balance']")?.className).toContain("status-chip");

    await click(q("[data-finance-notice] button[aria-label='Kapat']"));
    expect(q("[data-finance-notice]")).toBeNull();
  });

  it("closes the balance form on Vazgeç without saving, and keeps it open with the code's text when refused", async () => {
    await renderPage();
    await waitFor(() => expect(q("[data-finance-cash-update]")).not.toBeNull());
    await click(q("[data-finance-cash-update]"));
    await click(buttonIn(q("[data-finance-cash-balance]"), "Vazgeç"));
    expect(q("[data-finance-cash-balance]")).toBeNull();
    expect(financeApi.setCashBalance).not.toHaveBeenCalled();

    financeApi.setCashBalance.mockRejectedValue(new ApiError("Validation error", 400, { error: "Validation error" }));
    await click(q("[data-finance-cash-update]"));
    await typeInto(q<HTMLInputElement>("[data-finance-cash-amount]"), "18.400");
    await click(q("[data-finance-cash-balance-save]"));
    await waitFor(() => expect(alerts(q("[data-finance-cash-balance]"))).toEqual(["Gönderilen bilgilerden bazıları geçersiz."]));
    expect(q("[data-finance-notice]")).toBeNull();
    // Typing again clears the refusal.
    await typeInto(q<HTMLInputElement>("[data-finance-cash-amount]"), "18.500");
    expect(alerts(q("[data-finance-cash-balance]"))).toEqual([]);
  });

  it("names the days the server allows when it refuses the balance's day (decision 6), and a bad body by its code", async () => {
    financeApi.setCashBalance.mockRejectedValueOnce(
      new ApiError("Day out of range", 400, {
        error: "Day out of range",
        code: "cash_balance_day_out_of_range",
        details: { field: "day", min: "2025-10-27", max: "2026-12-01" },
      }),
    );
    await renderPage();
    await waitFor(() => expect(q("[data-finance-cash-update]")).not.toBeNull());
    await click(q("[data-finance-cash-update]"));
    await typeInto(q<HTMLInputElement>("[data-finance-cash-amount]"), "18.400");
    await click(q("[data-finance-cash-balance-save]"));
    await waitFor(() =>
      expect(alerts(q("[data-finance-cash-balance]"))).toEqual(["Bakiyenin günü 27 Eki 2025 – 1 Ara 2026 aralığında olmalı."]),
    );

    // Without the days the code's own text says what is wrong; a body the route's schema refuses has its code too.
    financeApi.setCashBalance.mockRejectedValueOnce(new ApiError("Day out of range", 400, { error: "Day out of range", code: "cash_balance_day_out_of_range" }));
    await click(q("[data-finance-cash-balance-save]"));
    await waitFor(() =>
      expect(alerts(q("[data-finance-cash-balance]"))).toEqual([
        "Bakiyenin günü izin verilen aralıkta değil: bugünden sonraki ya da çok eski bir gün girilemez.",
      ]),
    );
    financeApi.setCashBalance.mockRejectedValueOnce(new ApiError("Invalid body", 400, { error: "Invalid body", code: "invalid_body", details: { issues: [] } }));
    await click(q("[data-finance-cash-balance-save]"));
    await waitFor(() => expect(alerts(q("[data-finance-cash-balance]"))).toEqual(["Gönderilen bilgilerden bazıları bu işlem için geçersiz."]));
  });

  it("asks for the bank balance first when none is typed, then shows the view", async () => {
    financeApi.cash.mockRejectedValue(new ApiError("Önce banka bakiyesini gir.", 409, { error: "Önce banka bakiyesini gir.", code: "cash_balance_missing", details: { code: "cash_balance_missing" } }));
    await renderPage();
    await waitFor(() => expect(q("[data-finance-cash-missing]")).not.toBeNull());
    const missing = q("[data-finance-cash-missing]")!;
    expect(words(missing.querySelector("h2"))).toBe("Önce banka bakiyesini gir");
    expect(words(missing)).toContain("Paperclip bankaya bağlanmaz; tutarı bankanın uygulamasından bakıp sen yazarsın.");
    // The first step has nothing to cancel, and nothing else is drawn or read meanwhile.
    expect(buttonIn(missing, "Vazgeç")).toBeUndefined();
    expect(q("[data-finance-tile]")).toBeNull();
    expect(financeApi.cash).toHaveBeenCalledTimes(1);
    expect(financeApi.cash).toHaveBeenCalledWith("company-1", null, "approved");

    financeApi.setCashBalance.mockResolvedValue(cashSettings());
    financeApi.cash.mockImplementation(viewFor);
    await typeInto(q<HTMLInputElement>("[data-finance-cash-amount]"), "18.400");
    await click(q("[data-finance-cash-balance-save]"));
    expect(financeApi.setCashBalance).toHaveBeenCalledWith("company-1", { amountCents: dollars(18400), day: "2026-12-01" });
    await waitFor(() => expect(q("[data-finance-tile='end']")).not.toBeNull());
    expect(q("[data-finance-cash-missing]")).toBeNull();
    expect(words(q("[data-finance-notice]"))).toBe("Bakiye kaydedildi: 18.400,00 $ · 1 Aralık");
    expect(tile("balance")).toBe("Bugünkü bakiye 18.400 $ 1 Aralık · elle girildi Bakiyeyi güncelle");
  });

  it("says when the month ends before the typed balance's day, and goes back to this month", async () => {
    financeApi.cash.mockImplementation(async (_companyId: string, month: string | null, scenario: BusinessCashScenario) => {
      if (month === "2026-10") {
        throw new ApiError("Bakiye bu aydan sonraki bir güne girildi", 409, {
          error: "Bakiye bu aydan sonraki bir güne girildi",
          code: "cash_balance_missing",
          details: { reason: "balance_after_month", balanceDay: "2026-12-01" },
        });
      }
      return cashView(scenario);
    });
    await renderPage("/TES/finance/cash?month=2026-10");
    await waitFor(() => expect(q("[data-finance-cash-after]")).not.toBeNull());
    expect(words(q("[data-finance-cash-after]"))).toBe(
      "Bakiye bu aydan sonraki bir güne girildi Nakit görünümü 1 Aralık tarihinden başlar; bu ay o günden önce bitiyor. Bu aya dön",
    );
    // Not the first-balance form: a balance exists.
    expect(q("[data-finance-cash-missing]")).toBeNull();
    await click(buttonIn(q("[data-finance-cash-after]"), "Bu aya dön"));
    await waitFor(() => expect(q("[data-finance-tile='end']")).not.toBeNull());
    expect(financeApi.cash).toHaveBeenLastCalledWith("company-1", null, "approved");
  });

  it("swaps a shown month for the same note once a newer balance's day lies after it (decision 6)", async () => {
    // October opens from a balance typed on 15 October; the owner then types today's balance from its tile.
    const october = { cents: dollars(16000), day: "2026-10-15" };
    let balanceDay = october.day;
    financeApi.cash.mockImplementation(async (_companyId: string, month: string | null, scenario: BusinessCashScenario) => {
      if (month === "2026-10" && balanceDay > "2026-10-31") {
        throw new ApiError("Bakiye bu aydan sonraki bir güne girildi", 409, {
          error: "Bakiye bu aydan sonraki bir güne girildi",
          code: "cash_balance_missing",
          details: { reason: "balance_after_month", balanceDay },
        });
      }
      return cashView(scenario, { month: "2026-10", openingBalance: october, enteredBalance: october });
    });
    financeApi.setCashBalance.mockImplementation(async (_companyId: string, body: { amountCents: string; day: string }) => {
      balanceDay = body.day;
      return cashSettings({ cashBalanceCents: body.amountCents, cashBalanceDay: body.day });
    });
    await renderPage("/TES/finance/cash?month=2026-10");
    await waitFor(() => expect(tile("balance")).toContain("15 Ekim · elle girildi"));
    await click(q("[data-finance-cash-update]"));
    await typeInto(q<HTMLInputElement>("[data-finance-cash-amount]"), "18.400");
    await click(q("[data-finance-cash-balance-save]"));
    expect(financeApi.setCashBalance).toHaveBeenCalledWith("company-1", { amountCents: "1840000.0000000", day: "2026-12-01" });
    // The view is read again and October is refused: the view built on the old balance gives way to the note.
    await waitFor(() => expect(q("[data-finance-cash-after]")).not.toBeNull());
    expect(q("[data-finance-tile]")).toBeNull();
    expect(words(q("[data-finance-cash-after]"))).toContain("Nakit görünümü 1 Aralık tarihinden başlar; bu ay o günden önce bitiyor.");
  });

  it("reads and writes the amount in English too", async () => {
    await i18n.changeLanguage("en");
    financeApi.cash.mockRejectedValueOnce(new ApiError("Missing", 409, { error: "Missing", code: "cash_balance_missing" }));
    financeApi.setCashBalance.mockResolvedValue(cashSettings());
    await renderPage();
    await waitFor(() => expect(q("[data-finance-cash-missing]")).not.toBeNull());
    expect(words(q("[data-finance-cash-missing] h2"))).toBe("Enter the bank balance first");
    expect(words(q("[data-finance-cash-missing]"))).toContain("For example 18,400.50. Put a minus in front if the account is overdrawn.");
    await typeInto(q<HTMLInputElement>("[data-finance-cash-amount]"), "18,400.50");
    await click(q("[data-finance-cash-balance-save]"));
    expect(financeApi.setCashBalance).toHaveBeenCalledWith("company-1", { amountCents: "1840050.0000000", day: "2026-12-01" });
    await waitFor(() => expect(tile("end")).toBe("Expected balance at month end $25,040 $21,840 if the proposal is approved"));
    expect(words(q("[data-finance-notice]"))).toBe("Balance saved: $18,400.50 · December 1");
  });

  it("shows the payout days in force and saves all three, each checked against its range", async () => {
    financeApi.settings.mockResolvedValue(cashSettings({ cashSettings: { storePayoutLagDays: 30, inAppAdsPayoutMonthsLater: 1, inAppAdsPayoutDay: 15 } }));
    await renderPage();
    await waitFor(() => expect(q("[data-finance-cash-lags]")).not.toBeNull());
    expect(words(q("[data-finance-cash-lags]"))).toBe(
      "Mağaza bir ayın gelirini ay bittikten 30 gün sonra öder. Uygulama içi reklam geliri 1 ay sonra, ayın 15. günü yatar. Reklam harcaması ise harcandığı günlerde karttan çekilir.",
    );
    await click(q("[data-finance-cash-lags-edit]"));
    const form = q("[data-finance-cash-lags-form]")!;
    const field = (key: string) => q<HTMLInputElement>(`[data-finance-cash-lag="${key}"]`)!;
    expect([field("storePayoutLagDays").value, field("inAppAdsPayoutMonthsLater").value, field("inAppAdsPayoutDay").value]).toEqual(["30", "1", "15"]);
    expect(document.activeElement).toBe(field("storePayoutLagDays"));
    // Fork (finance) AdMob (owner decision 2026-12-01): the ad network's default is one month later.
    expect(words(form)).toContain("Varsayılan: mağaza 34 gün sonra; reklam ağı 1 ay sonra, ayın 21. günü.");

    await typeInto(field("storePayoutLagDays"), "45");
    await typeInto(field("inAppAdsPayoutDay"), "40");
    await click(q("[data-finance-cash-lags-save]"));
    expect(alerts(form)).toEqual(["1 ile 31 arasında bir tam sayı yaz."]);
    expect(field("inAppAdsPayoutDay").getAttribute("aria-invalid")).toBe("true");
    expect(financeApi.updateSettings).not.toHaveBeenCalled();

    const next = cashSettings({ cashSettings: { storePayoutLagDays: 45, inAppAdsPayoutMonthsLater: 1, inAppAdsPayoutDay: 15 } });
    financeApi.updateSettings.mockResolvedValue(next);
    const readsBefore = financeApi.cash.mock.calls.length;
    await typeInto(field("inAppAdsPayoutDay"), "15");
    await click(q("[data-finance-cash-lags-save]"));
    expect(financeApi.updateSettings).toHaveBeenCalledWith("company-1", {
      cashSettings: { storePayoutLagDays: 45, inAppAdsPayoutMonthsLater: 1, inAppAdsPayoutDay: 15 },
    });
    await waitFor(() => expect(q("[data-finance-cash-lags-saved]")).not.toBeNull());
    expect(words(q("[data-finance-cash-lags-saved]"))).toBe("Ödeme günleri kaydedildi.");
    expect(q("[data-finance-cash-lags-form]")).toBeNull();
    expect(words(q("[data-finance-cash-lags]"))).toContain("ay bittikten 45 gün sonra öder.");
    // The view is read again with the new days.
    await waitFor(() => expect(financeApi.cash.mock.calls.length).toBe(readsBefore + 1));
  });

  it("words an ad network that pays in the same month, and keeps a refused save open with the code's text", async () => {
    financeApi.settings.mockResolvedValue(cashSettings({ cashSettings: { inAppAdsPayoutMonthsLater: 0 } }));
    financeApi.updateSettings.mockRejectedValue(new ApiError("Yetki", 403, { error: "Yetki", code: "business_finance_owner_required" }));
    await renderPage();
    await waitFor(() => expect(q("[data-finance-cash-lags]")).not.toBeNull());
    expect(words(q("[data-finance-cash-lags]"))).toContain("Uygulama içi reklam geliri aynı ay, ayın 21. günü yatar.");
    await click(q("[data-finance-cash-lags-edit]"));
    await click(q("[data-finance-cash-lags-save]"));
    // The stored object had one field: the other two go back with their defaults, all three together.
    expect(financeApi.updateSettings).toHaveBeenCalledWith("company-1", {
      cashSettings: { storePayoutLagDays: 34, inAppAdsPayoutMonthsLater: 0, inAppAdsPayoutDay: 21 },
    });
    await waitFor(() => expect(alerts(q("[data-finance-cash-lags-form]"))).toEqual(["Bunu yalnız şirketin sahibi yapabilir."]));
    expect(q("[data-finance-cash-lags-saved]")).toBeNull();
    await click(buttonIn(q("[data-finance-cash-lags-form]"), "Vazgeç"));
    expect(q("[data-finance-cash-lags-form]")).toBeNull();
    expect(q("[data-finance-cash-lags-edit]")).not.toBeNull();
  });

  it("says when the settings cannot be read: no payout days to edit, a retry, and the balance form still works", async () => {
    financeApi.settings.mockRejectedValueOnce(new ApiError("Sunucu", 500, { error: "Sunucu" }));
    await renderPage();
    await waitFor(() => expect(q("[data-finance-cash-lags-failed]")).not.toBeNull());
    expect(words(q("[data-finance-cash-lags-failed]"))).toBe(
      "Ödeme günleri okunamadı: İstek tamamlanamadı (hata 500). Biraz sonra tekrar dene. Tekrar dene",
    );
    expect(q("[data-finance-cash-lags-edit]")).toBeNull();
    // The view itself names the typed balance, so the tile does not need the settings.
    expect(tile("balance")).toBe("Bugünkü bakiye 18.400 $ 1 Aralık · elle girildi Bakiyeyi güncelle");
    await click(q("[data-finance-cash-update]"));
    expect(q("[data-finance-cash-balance-form]")).not.toBeNull();

    await click(buttonIn(q("[data-finance-cash-lags-failed]"), "Tekrar dene"));
    await waitFor(() => expect(q("[data-finance-cash-lags]")).not.toBeNull());
    expect(q("[data-finance-cash-lags-edit]")).not.toBeNull();
    expect(words(q("[data-finance-cash-lags]"))).toContain("ay bittikten 34 gün sonra öder.");
  });
});
