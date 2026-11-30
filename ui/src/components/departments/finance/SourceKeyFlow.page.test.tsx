// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessSecretOption, BusinessSourceView } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { SourceKeyFlowPage } from "../../../pages/departments/finance/SourceKeyFlowPage";
import { financeHomePath } from "./finance-model";
import { SAMPLE_AS_OF, SAMPLE_MONTH, SAMPLE_TIME_ZONE, financeAccess, sourceView } from "./finance-test-fixtures";

/**
 * Fork (finance): Anahtar girişi (doc §7.3, draft FinansKaynakAnahtar): the steps text, the key (a new value that is
 * kept nowhere, or a vault entry no one else uses), "Dene" and "Geçmişi doldur".
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  sources: vi.fn(),
  secretOptions: vi.fn(),
  connect: vi.fn(),
  test: vi.fn(),
  activate: vi.fn(),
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

const KEY_VALUE = "ornek-anahtar-0001";
const ADAPTY_B = { id: "adapty-b", name: "Adapty · Örnek uygulama B", service: "adapty", mode: "server_pull" } as const;
// The server always sends `testedVersionMatches` (decision 9): null while no passing "Dene" is stored, true while the
// stored pass read the key's current vault version.
const SAVED_KEY = { configured: true, origin: "created" as const, latestVersion: 1, lastRotatedAt: null, testedVersionMatches: null };
const TESTED_KEY = { ...SAVED_KEY, testedVersionMatches: true };

function secretOption(overrides: Partial<BusinessSecretOption>): BusinessSecretOption {
  return {
    secretId: "secret-x",
    name: "ORNEK_ADAPTY_KEY",
    key: "ORNEK_ADAPTY_KEY",
    latestVersion: 1,
    lastRotatedAt: null,
    createdAt: "2026-11-08T09:00:00.000Z",
    designatedForFinance: false,
    usedByAgents: 0,
    usedElsewhere: 0,
    selectable: true,
    reason: null,
    ...overrides,
  };
}

let source: BusinessSourceView;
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

async function renderPage(sourceId = "adapty-b") {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/TES/finance/sources/${sourceId}/connect`]}>
          <Routes>
            <Route path="/:companyPrefix/finance/sources/:sourceId/connect" element={<SourceKeyFlowPage />} />
            <Route path="*" element={<p>other page</p>} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

const step = (key: string) => container.querySelector<HTMLElement>(`[data-finance-step="${key}"]`);
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined;
const radio = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])].find((button) => button.textContent?.includes(text));

function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Finans › Anahtar girişi", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    source = sourceView(ADAPTY_B, { projectId: "project-b", projectName: "Örnek uygulama B", displayStatus: "not_connected" });
    financeApi.access.mockReset().mockResolvedValue(financeAccess());
    financeApi.sources.mockReset().mockImplementation(async () => ({
      month: SAMPLE_MONTH,
      asOfDay: SAMPLE_AS_OF,
      financeTimeZone: SAMPLE_TIME_ZONE,
      sources: [source],
    }));
    financeApi.secretOptions.mockReset().mockResolvedValue({
      options: [secretOption({ secretId: "secret-agent", selectable: false, reason: "bound_to_agent", usedByAgents: 2 })],
    });
    financeApi.connect.mockReset().mockImplementation(async () => {
      source = { ...source, displayStatus: "setting_up", secret: SAVED_KEY };
      return source;
    });
    financeApi.test.mockReset().mockResolvedValue({
      ok: true,
      day: "2026-11-26",
      customersPaidCents: "84200.0000000",
      proceedsCents: "71570.0000000",
      netCents: "62800.0000000",
    });
    financeApi.activate.mockReset().mockImplementation(async () => {
      source = {
        ...source,
        displayStatus: "connected",
        backfill: { from: "2025-12-01", cursor: "2026-09-08", doneDays: 82, totalDays: 365 },
      };
      return source;
    });
    setBreadcrumbs.mockReset();
    location = "";
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("walks the four steps: saves a new key it keeps nowhere, tests it and fills the history", async () => {
    await renderPage();
    await waitFor(() => expect(step("steps")?.getAttribute("aria-current")).toBe("step"));
    expect(container.querySelector("h2")?.textContent).toBe("Adapty · Örnek uygulama B bağlantısı");
    expect(container.querySelector("[data-finance-status]")?.textContent).toBe("Bağlı değil");
    expect(container.textContent).toContain("Yol: Paperclip çeker · Akış: Anahtar girişi");
    expect(step("steps")?.textContent).toContain(
      "Adapty panelinde Örnek uygulama B için ayarları (App settings) aç ve API keys bölümüne geç.",
    );
    expect(step("steps")?.textContent).toContain("Finans için ayrı bir anahtar oluştur");
    expect(setBreadcrumbs).toHaveBeenLastCalledWith([
      // Fork (finance, phase 1b): "Finans" opens the person's first page of this build.
      { label: "Finans", href: financeHomePath(financeAccess()) },
      { label: "Kaynaklar", href: "/finance/sources" },
      { label: "Adapty · Örnek uygulama B" },
    ]);
    expect(buttonIn(container, "Geri")?.disabled).toBe(true);

    await act(async () => buttonIn(container, "Devam")!.click());
    await waitFor(() => expect(step("key")?.getAttribute("aria-current")).toBe("step"));
    expect(step("steps")?.textContent).toContain("3 adım okundu");
    await waitFor(() => expect(financeApi.secretOptions).toHaveBeenCalledWith("company-1", "adapty-b"));

    // A vault key bound to an agent is shown but cannot be picked (plan §8.9 rules 3–4); a new key is the default.
    await waitFor(() => expect(radio(step("key"), "Yeni anahtar yaz")?.getAttribute("aria-checked")).toBe("true"));
    await act(async () => radio(step("key"), "Kasada kayıtlı değeri kullan")!.click());
    const bound = radio(step("key"), "ORNEK_ADAPTY_KEY")!;
    expect(bound.getAttribute("aria-disabled")).toBe("true");
    expect(bound.textContent).toContain("Ajana bağlı — Finans için ayrı anahtar aç");
    expect(buttonIn(container, "Kaydet ve devam et")?.disabled).toBe(true);
    await act(async () => radio(step("key"), "Yeni anahtar yaz")!.click());

    expect(step("key")?.textContent).toContain("Europe/Istanbul (Finans'ın saat dilimi)");
    const input = step("key")!.querySelector<HTMLInputElement>('input[type="password"]')!;
    expect(input.getAttribute("autocomplete")).toBe("off");
    await act(async () => typeInto(input, KEY_VALUE));
    expect(buttonIn(container, "Kaydet ve devam et")?.disabled).toBe(false);
    await act(async () => buttonIn(container, "Kaydet ve devam et")!.click());

    await waitFor(() =>
      expect(financeApi.connect).toHaveBeenCalledWith("company-1", "adapty-b", { credentials: { value: KEY_VALUE }, expiresAt: null }),
    );
    // The field is cleared at once and the value is kept nowhere: not on the page, not in the query or mutation cache.
    expect(input.value).toBe("");
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    expect(container.textContent).not.toContain(KEY_VALUE);
    expect(JSON.stringify(client.getQueryCache().getAll().map((query) => query.state))).not.toContain(KEY_VALUE);
    expect(JSON.stringify(client.getMutationCache().getAll().map((mutation) => mutation.state))).not.toContain(KEY_VALUE);
    expect(step("key")?.textContent).toContain("Yeni anahtar kaydedildi");
    await waitFor(() => expect(container.querySelector("[data-finance-status]")?.textContent).toBe("Kuruluyor"));

    // Dene: one small read with yesterday's three figures.
    expect(buttonIn(container, "Devam")?.disabled).toBe(true);
    await act(async () => buttonIn(step("test"), "Dene")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-test="ok"]')).not.toBeNull());
    const ok = container.querySelector<HTMLElement>('[data-finance-test="ok"]')!;
    expect(ok.getAttribute("role")).toBe("status");
    expect(ok.textContent).toContain("Bağlantı çalışıyor");
    expect(ok.textContent).toContain("Dün (26 Kas)");
    expect(ok.textContent).toContain("Müşterilerin ödediği842 $");
    expect(ok.textContent).toContain("Mağaza payı düşülünce716 $");
    expect(ok.textContent).toContain("Elinize geçen628 $");
    expect(ok.textContent).toContain("Yalnız analiz okuma uçları kullanıldı.");

    // Geçmişi doldur: six months suggested; twelve chosen. Each choice names the months it fills.
    await act(async () => buttonIn(container, "Devam")!.click());
    await waitFor(() => expect(step("backfill")?.getAttribute("aria-current")).toBe("step"));
    expect(radio(step("backfill"), "Son 6 ay (öneri): Haziran–Kasım 2026")?.getAttribute("aria-checked")).toBe("true");
    expect(radio(step("backfill"), "Son 12 ay: Aralık 2025 – Kasım 2026")).toBeDefined();
    expect(radio(step("backfill"), "Yalnız Kasım 2026")).toBeDefined();
    await act(async () => radio(step("backfill"), "Son 12 ay")!.click());
    await act(async () => buttonIn(container, "Bağla ve doldurmaya başla")!.click());
    await waitFor(() => expect(financeApi.activate).toHaveBeenCalledWith("company-1", "adapty-b", { backfill: "12m" }));
    await waitFor(() => expect(container.querySelector("[data-finance-connected]")).not.toBeNull());
    await waitFor(() =>
      expect(container.querySelector("[data-finance-connected]")?.textContent).toContain(
        "Geçmiş dolduruluyor: 365 günün 82 günü tamam",
      ),
    );
    expect(container.querySelector("[data-finance-connected]")?.textContent).toContain("Bağlı · her sabah 07:00 çekilir");
    expect(buttonIn(container, "Geri")).toBeUndefined();
    const back = [...container.querySelectorAll("a")].filter((anchor) => anchor.textContent?.trim() === "Kaynaklara dön");
    expect(back.map((anchor) => anchor.getAttribute("href"))).toContain("/TES/finance/sources");
  });

  it("names any product naturally in the steps, a name ending in 'uygulaması' too (1b polish)", async () => {
    source = { ...source, projectName: "Örnek uygulaması" };
    await renderPage();
    await waitFor(() => expect(step("steps")?.getAttribute("aria-current")).toBe("step"));
    const steps = step("steps")?.textContent ?? "";
    expect(steps).toContain("Adapty panelinde Örnek uygulaması için ayarları (App settings) aç ve API keys bölümüne geç.");
    expect(steps).not.toContain("uygulaması uygulaması");
    act(() => root.unmount());
    root = createRoot(container);
    await i18n.changeLanguage("en");
    try {
      source = { ...source, projectName: "Example app" };
      await renderPage();
      await waitFor(() => expect(step("steps")?.getAttribute("aria-current")).toBe("step"));
      expect(step("steps")?.textContent).toContain("open the settings (App settings) for Example app and go to API keys.");
      expect(step("steps")?.textContent).not.toContain("app app");
    } finally {
      await i18n.changeLanguage("tr");
    }
  });

  it("forgets a typed key when its option or its step is left", async () => {
    await renderPage();
    await waitFor(() => expect(step("steps")).not.toBeNull());
    await act(async () => buttonIn(container, "Devam")!.click());
    await waitFor(() => expect(step("key")?.querySelector('input[type="password"]')).not.toBeNull());
    await act(async () => typeInto(step("key")!.querySelector<HTMLInputElement>('input[type="password"]')!, KEY_VALUE));
    expect(buttonIn(container, "Kaydet ve devam et")?.disabled).toBe(false);
    await act(async () => radio(step("key"), "Kasada kayıtlı değeri kullan")!.click());
    await act(async () => radio(step("key"), "Yeni anahtar yaz")!.click());
    expect(step("key")?.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe("");
    expect(buttonIn(container, "Kaydet ve devam et")?.disabled).toBe(true);

    await act(async () => typeInto(step("key")!.querySelector<HTMLInputElement>('input[type="password"]')!, KEY_VALUE));
    await act(async () => buttonIn(container, "Geri")!.click());
    await act(async () => buttonIn(container, "Devam")!.click());
    expect(buttonIn(container, "Kaydet ve devam et")?.disabled).toBe(true);
    expect(financeApi.connect).not.toHaveBeenCalled();
  });

  it("shows a failed Dene with the code's text and keeps Devam closed", async () => {
    source = { ...source, displayStatus: "setting_up", secret: SAVED_KEY };
    financeApi.test.mockResolvedValue({ ok: false, code: "auth_rejected", message: "Rejected" });
    await renderPage();
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    expect(step("steps")?.textContent).toContain("3 adım okundu");
    expect(step("key")?.textContent).toContain("Yeni anahtar kaydedildi");
    await act(async () => buttonIn(step("test"), "Dene")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-test="failed"]')).not.toBeNull());
    const failed = container.querySelector<HTMLElement>('[data-finance-test="failed"]')!;
    expect(failed.getAttribute("role")).toBe("alert");
    expect(failed.textContent).toContain("Bağlantı çalışmadı");
    expect(failed.textContent).toContain("Sağlayıcı anahtarı reddetti. Anahtarı kontrol edip yeniden gir.");
    expect(buttonIn(container, "Devam")?.disabled).toBe(true);
  });

  it("shows a refused Dene request (rate limit) where it happened", async () => {
    source = { ...source, displayStatus: "setting_up", secret: SAVED_KEY };
    financeApi.test.mockRejectedValue(new ApiError("Too many", 429, { error: "Too many" }));
    await renderPage();
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    await act(async () => buttonIn(step("test"), "Dene")!.click());
    await waitFor(() => expect(step("test")?.querySelector('[role="alert"]')?.textContent).toContain("Bir dakika bekleyip tekrar dene."));
  });

  it("picks a vault key no one else uses, with an expiry date in the finance time zone", async () => {
    financeApi.secretOptions.mockResolvedValue({
      options: [
        secretOption({ secretId: "secret-agent", name: "AJAN_ANAHTARI", selectable: false, reason: "bound_to_agent" }),
        secretOption({ secretId: "secret-free", name: "FINANS_ADAPTY_B" }),
      ],
    });
    await renderPage();
    await waitFor(() => expect(step("steps")).not.toBeNull());
    await act(async () => buttonIn(container, "Devam")!.click());
    await waitFor(() => expect(financeApi.secretOptions).toHaveBeenCalled());
    // Review 1a #4: a new key is the default; the vault is used only by an explicit pick, entry included.
    await waitFor(() => expect(radio(step("key"), "Yeni anahtar yaz")?.getAttribute("aria-checked")).toBe("true"));
    await act(async () => radio(step("key"), "Kasada kayıtlı değeri kullan")!.click());
    const free = radio(step("key"), "FINANS_ADAPTY_B")!;
    expect(free.getAttribute("aria-checked")).toBe("false");
    expect(step("key")?.querySelector("[data-finance-vault-pick]")?.textContent).toBe("Kullanacağın kaydı seç; hiçbiri kendiliğinden seçilmez.");
    expect(buttonIn(container, "Kaydet ve devam et")?.disabled).toBe(true);
    await act(async () => free.click());
    expect(free.getAttribute("aria-checked")).toBe("true");
    expect(step("key")?.querySelector("[data-finance-vault-pick]")).toBeNull();
    expect(free.textContent).toContain("Değer gösterilmez · 8 Kas tarihinde kaydedildi");

    const expiry = step("key")!.querySelector<HTMLInputElement>('input[type="date"]')!;
    await act(async () => typeInto(expiry, "2020-01-31"));
    expect(step("key")?.textContent).toContain("Bitiş tarihi bugünden sonra olmalı.");
    expect(buttonIn(container, "Kaydet ve devam et")?.disabled).toBe(true);
    await act(async () => typeInto(expiry, "2030-01-31"));
    expect(buttonIn(container, "Kaydet ve devam et")?.disabled).toBe(false);
    await act(async () => buttonIn(container, "Kaydet ve devam et")!.click());
    await waitFor(() =>
      expect(financeApi.connect).toHaveBeenCalledWith("company-1", "adapty-b", {
        secretId: "secret-free",
        expiresAt: "2030-01-30T21:00:00.000Z",
      }),
    );
    // The summary names the entry the owner picked, so "Dene" reads a key they can see they chose.
    await waitFor(() => expect(step("key")?.textContent).toContain("Kasadaki kayıt seçildi: FINANS_ADAPTY_B"));
  });

  it("never preselects a vault entry, not even a key Finance created (review 1a #4)", async () => {
    financeApi.secretOptions.mockResolvedValue({
      options: [
        secretOption({ secretId: "secret-other", name: "AAA_BASKA_ANAHTAR" }),
        secretOption({ secretId: "secret-finance", name: "FINANS_ADAPTY_B", designatedForFinance: true }),
      ],
    });
    await renderPage();
    await waitFor(() => expect(step("steps")).not.toBeNull());
    await act(async () => buttonIn(container, "Devam")!.click());
    await waitFor(() => expect(financeApi.secretOptions).toHaveBeenCalled());
    await waitFor(() => expect(step("key")?.querySelector('input[type="password"]')).not.toBeNull());
    expect(radio(step("key"), "Yeni anahtar yaz")?.getAttribute("aria-checked")).toBe("true");
    expect(buttonIn(container, "Kaydet ve devam et")?.disabled).toBe(true);
    await act(async () => radio(step("key"), "Kasada kayıtlı değeri kullan")!.click());
    for (const name of ["AAA_BASKA_ANAHTAR", "FINANS_ADAPTY_B"]) {
      expect(radio(step("key"), name)?.getAttribute("aria-checked"), name).toBe("false");
    }
    expect(buttonIn(container, "Kaydet ve devam et")?.disabled).toBe(true);
    await act(async () => buttonIn(container, "Kaydet ve devam et")!.click());
    expect(financeApi.connect).not.toHaveBeenCalled();
    expect(financeApi.test).not.toHaveBeenCalled();
  });

  it("labels the history choices from yesterday's month, also on the 1st (review 1a #13)", async () => {
    // asOfDay 30 Nov = 1 Dec in the finance time zone: the server fills from November back.
    financeApi.sources.mockImplementation(async () => ({
      month: "2026-12",
      asOfDay: "2026-11-30",
      financeTimeZone: SAMPLE_TIME_ZONE,
      sources: [source],
    }));
    source = { ...source, displayStatus: "setting_up", secret: TESTED_KEY, lastTestOkAt: "2020-11-25T02:08:00.000Z" };
    await renderPage();
    await waitFor(() => expect(step("backfill")?.getAttribute("aria-current")).toBe("step"));
    const labels = [...step("backfill")!.querySelectorAll('[role="radio"]')].map((node) => node.textContent);
    expect(labels).toEqual(["Son 6 ay (öneri): Haziran–Kasım 2026", "Son 12 ay: Aralık 2025 – Kasım 2026", "Yalnız Kasım 2026"]);
  });

  it("asks for Dene again when the key was rotated on the vault page after its test (D7)", async () => {
    // The server still holds the pass of the key's earlier version.
    source = {
      ...source,
      displayStatus: "setting_up",
      secret: { ...SAVED_KEY, latestVersion: 2, testedVersionMatches: false },
      lastTestOkAt: "2020-11-25T02:08:00.000Z",
    };
    await renderPage();
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    expect(step("test")?.querySelector('[data-finance-test="held"]')).toBeNull();
    const stale = step("test")?.querySelector<HTMLElement>('[data-finance-test="stale"]');
    expect(stale?.getAttribute("role")).toBe("status");
    expect(stale?.textContent).toBe("Anahtar Dene'den sonra değişti; yeniden dene.");
    expect(buttonIn(container, "Devam")?.disabled).toBe(true);
    await act(async () => buttonIn(step("test"), "Dene")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-test="ok"]')).not.toBeNull());
    expect(step("test")?.querySelector('[data-finance-test="stale"]')).toBeNull();
    expect(buttonIn(container, "Devam")?.disabled).toBe(false);
  });

  it("says why a key could not be saved", async () => {
    financeApi.connect.mockRejectedValue(
      new ApiError("Shared", 409, { error: "Shared", code: "business_finance_secret_shared" }),
    );
    await renderPage();
    await waitFor(() => expect(step("steps")).not.toBeNull());
    await act(async () => buttonIn(container, "Devam")!.click());
    await waitFor(() => expect(step("key")?.querySelector('input[type="password"]')).not.toBeNull());
    await act(async () => typeInto(step("key")!.querySelector<HTMLInputElement>('input[type="password"]')!, KEY_VALUE));
    await act(async () => buttonIn(container, "Kaydet ve devam et")!.click());
    await waitFor(() =>
      expect(step("key")?.querySelector('[role="alert"]')?.textContent).toBe(
        "Bu anahtar bir ajana ya da başka bir işe bağlı; Finans için ayrı bir anahtar aç.",
      ),
    );
    expect(step("key")?.getAttribute("aria-current")).toBe("step");
    expect(container.textContent).not.toContain(KEY_VALUE);
  });

  it("goes back to Dene when the server holds no passing test for the current key", async () => {
    source = { ...source, displayStatus: "setting_up", secret: SAVED_KEY };
    financeApi.activate.mockRejectedValue(new ApiError("Not tested", 409, { error: "Not tested", code: "source_not_tested" }));
    await renderPage();
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    await act(async () => buttonIn(step("test"), "Dene")!.click());
    await waitFor(() => expect(buttonIn(container, "Devam")?.disabled).toBe(false));
    await act(async () => buttonIn(container, "Devam")!.click());
    await act(async () => buttonIn(container, "Bağla ve doldurmaya başla")!.click());
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    // The screen held a passing Dene, so the stored pass stopped counting: the key changed after it (here, while
    // Dene read, the pass was not stored).
    expect(step("test")?.querySelector('[role="alert"]')?.textContent).toBe("Anahtar Dene'den sonra değişti; yeniden dene.");
    expect(buttonIn(container, "Devam")?.disabled).toBe(true);
  });

  it("says the key changed after Dene when it was rotated on the vault page after a held test", async () => {
    // The server holds a pass of the key's earlier version (an old year keeps the time "25 Kas 05:08").
    source = { ...source, displayStatus: "setting_up", secret: TESTED_KEY, lastTestOkAt: "2020-11-25T02:08:00.000Z" };
    financeApi.activate.mockRejectedValue(new ApiError("Not tested", 409, { error: "Not tested", code: "source_not_tested" }));
    await renderPage();
    await waitFor(() => expect(step("backfill")?.getAttribute("aria-current")).toBe("step"));
    await act(async () => buttonIn(container, "Bağla ve doldurmaya başla")!.click());
    await waitFor(() => expect(financeApi.activate).toHaveBeenCalledWith("company-1", "adapty-b", { backfill: "6m" }));
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    expect(step("test")?.querySelector('[role="alert"]')?.textContent).toBe("Anahtar Dene'den sonra değişti; yeniden dene.");
    // The held pass is no longer offered: a new Dene is needed before Devam.
    expect(step("test")?.querySelector('[data-finance-test="held"]')).toBeNull();
    expect(buttonIn(container, "Devam")?.disabled).toBe(true);
    expect(step("backfill")?.querySelector('[role="alert"]')).toBeNull();
  });

  it("sends the owner back to the key step with the reason when activation refuses the key itself", async () => {
    // The vault key was archived after its test: activation refuses it (409 secret_missing, reason inactive).
    source = { ...source, displayStatus: "setting_up", secret: TESTED_KEY, lastTestOkAt: "2020-11-25T02:08:00.000Z" };
    financeApi.secretOptions.mockResolvedValue({ options: [secretOption({ secretId: "secret-finance", designatedForFinance: true })] });
    financeApi.activate.mockRejectedValue(
      new ApiError("Missing", 409, { error: "Missing", code: "secret_missing", details: { reason: "inactive" } }),
    );
    financeApi.connect.mockImplementation(async () => {
      source = { ...source, lastTestOkAt: null, secret: SAVED_KEY };
      return source;
    });
    await renderPage();
    await waitFor(() => expect(step("backfill")?.getAttribute("aria-current")).toBe("step"));
    await act(async () => buttonIn(container, "Bağla ve doldurmaya başla")!.click());
    await waitFor(() => expect(step("key")?.getAttribute("aria-current")).toBe("step"));
    const refused = () => step("key")?.querySelector("[data-finance-key-refused] [role='alert']")?.textContent;
    expect(refused()).toBe("Kasadaki anahtar etkin değil; anahtarı yeniden gir.");
    // A key is chosen again: a new key by default, no vault entry preselected; "Geçmişi doldur" says nothing more.
    await waitFor(() => expect(radio(step("key"), "Yeni anahtar yaz")?.getAttribute("aria-checked")).toBe("true"));
    expect(step("backfill")?.querySelector('[role="alert"]')).toBeNull();
    expect(step("test")?.getAttribute("data-step-state")).toBe("waiting");

    // A new key saved: the refusal is over and the new key is tested.
    await act(async () => typeInto(step("key")!.querySelector<HTMLInputElement>('input[type="password"]')!, KEY_VALUE));
    await act(async () => buttonIn(container, "Kaydet ve devam et")!.click());
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    expect(container.querySelector("[data-finance-key-refused]")).toBeNull();
    expect(step("test")?.querySelector('[data-finance-test="held"]')).toBeNull();
    expect(buttonIn(container, "Devam")?.disabled).toBe(true);
  });

  it("names an unbound or shared key in the key step too", async () => {
    for (const [code, text] of [
      ["binding_missing", "Anahtar bu kaynağa bağlı değil; anahtarı yeniden kaydet."],
      ["business_finance_secret_shared", "Bu anahtar bir ajana ya da başka bir işe bağlı; Finans için ayrı bir anahtar aç."],
    ] as const) {
      act(() => root.unmount());
      root = createRoot(container);
      source = sourceView(ADAPTY_B, { displayStatus: "setting_up", secret: TESTED_KEY, lastTestOkAt: "2020-11-25T02:08:00.000Z" });
      financeApi.activate.mockReset().mockRejectedValue(new ApiError("No", 409, { error: "No", code }));
      await renderPage();
      await waitFor(() => expect(step("backfill")?.getAttribute("aria-current")).toBe("step"));
      await act(async () => buttonIn(container, "Bağla ve doldurmaya başla")!.click());
      await waitFor(() => expect(step("key")?.getAttribute("aria-current"), code).toBe("step"));
      expect(step("key")?.querySelector("[data-finance-key-refused] [role='alert']")?.textContent, code).toBe(text);
    }
  });

  it("opens on Geçmişi doldur when the server already holds a passing Dene (after a reload)", async () => {
    // An old year keeps the time "25 Kas 05:08" whatever day the test runs.
    source = { ...source, displayStatus: "setting_up", secret: TESTED_KEY, lastTestOkAt: "2020-11-25T02:08:00.000Z" };
    financeApi.activate.mockResolvedValue({ ...source, displayStatus: "connected" });
    await renderPage();
    await waitFor(() => expect(step("backfill")?.getAttribute("aria-current")).toBe("step"));
    expect(step("test")?.getAttribute("data-step-state")).toBe("done");
    expect(step("test")?.textContent).toContain("Bağlantı çalışıyor");
    expect(financeApi.test).not.toHaveBeenCalled();
    // Back on Dene, the held test is named and Devam stays open without a new read.
    await act(async () => buttonIn(container, "Geri")!.click());
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    expect(step("test")?.querySelector('[data-finance-test="held"]')?.textContent).toBe("Bu anahtar denendi ve çalıştı (25 Kas 05:08).");
    expect(buttonIn(container, "Devam")?.disabled).toBe(false);
    await act(async () => buttonIn(container, "Devam")!.click());
    await act(async () => buttonIn(container, "Bağla ve doldurmaya başla")!.click());
    await waitFor(() => expect(financeApi.activate).toHaveBeenCalledWith("company-1", "adapty-b", { backfill: "6m" }));
  });

  it("asks for a new Dene once a new key is saved, even when the old key had passed", async () => {
    source = { ...source, displayStatus: "setting_up", secret: TESTED_KEY, lastTestOkAt: "2020-11-25T02:08:00.000Z" };
    financeApi.connect.mockImplementation(async () => {
      // A saved key clears the stored pass (and with it the tested-version flag).
      source = { ...source, lastTestOkAt: null, secret: SAVED_KEY };
      return source;
    });
    await renderPage();
    await waitFor(() => expect(step("backfill")?.getAttribute("aria-current")).toBe("step"));
    await act(async () => buttonIn(container, "Geri")!.click());
    await act(async () => buttonIn(container, "Geri")!.click());
    await waitFor(() => expect(step("key")?.getAttribute("aria-current")).toBe("step"));
    await act(async () => radio(step("key"), "Yeni anahtar yaz")!.click());
    const input = step("key")!.querySelector<HTMLInputElement>('input[type="password"]')!;
    await act(async () => typeInto(input, KEY_VALUE));
    await act(async () => buttonIn(container, "Kaydet ve devam et")!.click());
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    expect(step("test")?.querySelector('[data-finance-test="held"]')).toBeNull();
    expect(buttonIn(container, "Devam")?.disabled).toBe(true);
  });

  it("opens a connected source on its live state and lets the owner replace the key", async () => {
    source = {
      ...source,
      displayStatus: "connected",
      secret: SAVED_KEY,
      backfill: { from: "2026-06-01", cursor: "2026-06-01", doneDays: 183, totalDays: 183 },
    };
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-connected]")).not.toBeNull());
    expect(container.querySelector("[data-finance-connected]")?.textContent).toContain("Geçmiş dolduruldu: 183 gün");
    expect([...container.querySelectorAll("[data-step-state]")].map((node) => node.getAttribute("data-step-state"))).toEqual([
      "done",
      "done",
      "done",
      "done",
    ]);
    await act(async () => buttonIn(container, "Anahtarı değiştir")!.click());
    await waitFor(() => expect(step("key")?.getAttribute("aria-current")).toBe("step"));
  });

  it("heads a source in Hata with the status and its reason, never Bağlı (review 1a #10)", async () => {
    source = { ...source, displayStatus: "error", statusCode: "auth_rejected", message: "Rejected", secret: SAVED_KEY };
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-connected]")).not.toBeNull());
    const panel = container.querySelector<HTMLElement>("[data-finance-connected]")!;
    expect(panel.getAttribute("data-finance-connected")).toBe("error");
    expect(panel.textContent).toContain("Hata");
    expect(panel.textContent).toContain("Sağlayıcı anahtarı reddetti. Anahtarı kontrol edip yeniden gir.");
    expect(panel.textContent).not.toContain("Bağlı · her sabah");
    expect(container.querySelector("[data-finance-status]")?.textContent).toBe("Hata");
  });

  it("sends a device source to its device setup", async () => {
    source = sourceView({ id: "apple-a", name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" });
    await renderPage("apple-a");
    await waitFor(() => expect(location).toBe("/TES/finance/sources/apple-a/device-setup"));
  });

  // Fork (finance) AppsFlyer (doc §8.9): an admin's token for Finance, "Dene" as the first real contact, UTC days.
  it("walks an AppsFlyer source: the admin's token, Dene's app and UTC counts, and only the names of an odd answer", async () => {
    source = sourceView(
      { id: "appsflyer-a", name: "AppsFlyer · Örnek uygulama A", service: "appsflyer", mode: "server_pull" },
      { projectId: "project-a", projectName: "Örnek uygulama A", displayStatus: "not_connected", providerApp: { appId: "id1000000001", appName: null, currency: null } },
    );
    financeApi.test.mockResolvedValueOnce({
      ok: false,
      code: "response_shape",
      message: "Sağlayıcının yanıtı beklenen biçimde değil.",
      seen: { part: "report", names: ["Date", "Media Source", "Installs"] },
    }).mockResolvedValueOnce({
      ok: true, kind: "attribution", day: "2026-11-26", appId: "id1000000001", appName: "Örnek uygulama A", currency: "EUR",
      installs: 120, clicks: 470, impressions: 20000, costCents: "25760.0000000",
    });
    await renderPage("appsflyer-a");
    await waitFor(() => expect(step("steps")?.getAttribute("aria-current")).toBe("step"));
    // Step 1: the admin creates "Paperclip Finans" in Security Center and hands it over outside Paperclip, never to an agent.
    const steps = step("steps")?.textContent ?? "";
    expect(steps).toContain("Security Center'da \"Paperclip Finans\" adıyla");
    expect(steps).toContain("Anahtar hiçbir ajana verilmez");
    expect(steps).toContain("API IP izin listesi");
    expect(steps).toContain("Tek anahtar iki uygulamaya da yeter");
    expect(container.textContent).toContain("Her sabah 07:00 · günler UTC");
    expect(container.textContent).toContain("ROI360");
    await act(async () => buttonIn(container, "Devam")!.click());
    await waitFor(() => expect(step("key")?.getAttribute("aria-current")).toBe("step"));
    expect(step("steps")?.textContent).toContain("5 adım okundu");
    expect(step("key")?.textContent).toContain("UTC (AppsFlyer'ın gün sınırı)");
    await act(async () => typeInto(step("key")!.querySelector<HTMLInputElement>('input[type="password"]')!, KEY_VALUE));
    await act(async () => buttonIn(container, "Kaydet ve devam et")!.click());
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    expect(step("test")?.textContent).toContain("AppsFlyer bir uygulama için dakikada bir deneme kabul eder.");

    await act(async () => buttonIn(step("test"), "Dene")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-test="failed"]')).not.toBeNull());
    const seen = container.querySelector<HTMLElement>('[data-finance-test-seen="report"]')!;
    expect([...seen.querySelectorAll("li")].map((item) => item.textContent)).toEqual(["Date", "Media Source", "Installs"]);
    expect(seen.textContent).toContain("hiçbir değer gösterilmez");

    await act(async () => buttonIn(step("test"), "Dene")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-test-kind="attribution"]')).not.toBeNull());
    const ok = container.querySelector<HTMLElement>('[data-finance-test-kind="attribution"]')!;
    expect(ok.textContent).toContain("Dün (26 Kas, UTC)");
    expect(ok.textContent).toContain("Örnek uygulama A (id1000000001)");
    expect(ok.textContent).toContain("kâr-zarara girmez");
    expect(ok.textContent).toMatch(/257,60\sEUR/);
    expect(buttonIn(container, "Devam")?.disabled).toBe(false);
  });

  it("says when the source does not exist", async () => {
    await renderPage("missing-source");
    await waitFor(() => expect(container.textContent).toContain("Kaynak bulunamadı"));
  });
});
