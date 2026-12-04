// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUSINESS_FINANCE_FEATURES,
  businessMonthOfDay,
  formatMonthName,
  localDay,
  type Agent,
  type BusinessArea,
  type BusinessFinanceSettings,
  type BusinessFinanceSettingsUpdate,
  type DepartmentsResponse,
  type Project,
} from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceSettingsPage } from "../../../pages/departments/finance/FinanceSettingsPage";
import { SAMPLE_TIME_ZONE, financeAccess } from "./finance-test-fixtures";
import { areaView, projectView, settingsView } from "./settings-test-fixtures";
import { sampleReturnsView } from "./history-test-fixtures";

/**
 * Fork (finance, phase 1b): Finans › Ayarlar (doc §11.1, draft FinansAyarlar; resolutions §11.4 #9, #10, #48). The
 * areas with their own writes, the settings form saved with one "Kaydet" (only changed fields), the authorized agents,
 * the device kit pin, the exchange rates, the phase-2 items left out and the owner-only gate.
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  settings: vi.fn(),
  updateSettings: vi.fn(),
  areas: vi.fn(),
  createArea: vi.fn(),
  updateArea: vi.fn(),
  archiveArea: vi.fn(),
  deleteArea: vi.fn(),
  fxRates: vi.fn(),
  setFxRates: vi.fn(),
  // Fork (finance, phase 2): this month's verdict counts (`GET /returns`), read once returns ship.
  returns: vi.fn(),
}));
const projectsApi = vi.hoisted(() => ({ list: vi.fn() }));
const departmentsApi = vi.hoisted(() => ({ list: vi.fn() }));
const agentsApi = vi.hoisted(() => ({ list: vi.fn() }));
const setBreadcrumbs = vi.hoisted(() => vi.fn());

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/api/projects", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/api/projects")>()), projectsApi }));
vi.mock("@/api/departments", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/api/departments")>()), departmentsApi }));
vi.mock("@/api/agents", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/api/agents")>()), agentsApi }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Örnek şirket" },
    companies: [{ id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" }],
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHA = "C0FFEE".padEnd(64, "a");
const MONTH_NAME = formatMonthName(businessMonthOfDay(localDay(new Date(), SAMPLE_TIME_ZONE)), "tr");

let settings: BusinessFinanceSettings;
let areas: BusinessArea[];
let container: HTMLDivElement;
let root: Root;

function rooms(): DepartmentsResponse {
  return {
    companyId: "company-1",
    enabled: true,
    categoryRoutes: { marketing: "room-m" },
    departments: [
      { id: "room-m", name: "Pazarlama odası", sortOrder: 1, archivedAt: null, members: [
        { userId: "u1", name: "Karar veren A", role: "decider" },
        { userId: "u2", name: "Karar veren B", role: "decider" },
      ] },
      { id: "room-k", name: "Kreatif oda", sortOrder: 2, archivedAt: null, members: [{ userId: "u3", name: "Kreatif lider", role: "decider" }] },
    ],
  } as unknown as DepartmentsResponse;
}

function agents(): Agent[] {
  return [
    { id: "agent-a", name: "Örnek ajan A", title: "Büyüme analisti", status: "active" },
    { id: "agent-b", name: "Örnek ajan B", title: null, status: "idle" },
    { id: "agent-x", name: "Kapanmış ajan", title: null, status: "terminated" },
  ] as unknown as Agent[];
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

function Where() {
  return <p data-where={useLocation().pathname}>other page</p>;
}

async function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/TES/finance/settings"]}>
          <Routes>
            <Route path="/:companyPrefix/finance/settings" element={<FinanceSettingsPage />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

function setValue(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

const text = () => (container.textContent ?? "").replace(/\s+/g, " ");
const section = (name: string) => container.querySelector<HTMLElement>(`[data-finance-settings-section="${name}"]`);
const field = (name: string) => container.querySelector<HTMLInputElement>(`[data-finance-setting="${name}"]`)!;
const buttonIn = (scope: ParentNode | null, label: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === label) as HTMLButtonElement | undefined;
const areaRow = (key: string) => container.querySelector<HTMLElement>(`[data-finance-area="${key}"]`);
const footer = () => container.querySelector<HTMLElement>("[data-finance-settings-footer]");

async function save() {
  await act(async () => buttonIn(footer(), "Kaydet")!.click());
}

describe("Finans › Ayarlar", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    settings = settingsView({ setup: { areas: true, sourcesConnected: 1, sourcesTotal: 2, sourcesWaiting: 1, budget: true, target: false } });
    areas = [
      areaView({
        id: "area-a",
        key: "apple-ads-ornek-uygulama-a",
        name: "Apple Ads · Örnek uygulama A",
        status: "active",
        sortOrder: 0,
        currentPlan: { amountCents: "450000.0000000", carriedOverFrom: null },
      }),
      areaView({
        id: "area-k",
        key: "kreatif-uretim",
        name: "Kreatif üretim",
        channel: "creative",
        projectId: null,
        projectName: null,
        returnMeasure: "not_measured",
        departmentId: "room-k",
        status: "active",
        sortOrder: 1,
        currentPlan: { amountCents: "80000.0000000", carriedOverFrom: "2026-10" },
      }),
      areaView({ id: "area-t", key: "tiktok-deneme", name: "TikTok deneme", channel: "tiktok", returnTargetRatio: "1.2000", sortOrder: 2 }),
      areaView({ id: "area-old", key: "eski-alan", name: "Eski alan", status: "archived", archivedAt: "2026-10-01T00:00:00.000Z", sortOrder: 3 }),
    ];
    financeApi.access.mockReset().mockResolvedValue(financeAccess());
    financeApi.settings.mockReset().mockImplementation(async () => settings);
    financeApi.updateSettings.mockReset().mockImplementation(async (_companyId: string, body: BusinessFinanceSettingsUpdate) => {
      settings = { ...settings, ...(body as Partial<BusinessFinanceSettings>) };
      return settings;
    });
    financeApi.areas.mockReset().mockImplementation(async () => ({ areas }));
    financeApi.createArea.mockReset();
    financeApi.updateArea.mockReset();
    financeApi.archiveArea.mockReset();
    financeApi.deleteArea.mockReset();
    financeApi.fxRates.mockReset().mockResolvedValue({ rates: [] });
    financeApi.returns.mockReset().mockResolvedValue(sampleReturnsView());
    financeApi.setFxRates.mockReset();
    projectsApi.list.mockReset().mockResolvedValue([projectView("project-a", "Örnek uygulama A"), projectView("project-b", "Örnek uygulama B")] as Project[]);
    departmentsApi.list.mockReset().mockResolvedValue(rooms());
    agentsApi.list.mockReset().mockResolvedValue(agents());
    setBreadcrumbs.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("draws every section of the draft, with USD read-only and the phase-2 items left out", async () => {
    // Phase 1's state, whatever the build's flag: returns not shipped yet.
    financeApi.access.mockResolvedValue(financeAccess({ features: { ...BUSINESS_FINANCE_FEATURES, returns: false } }));
    await renderPage();
    await waitFor(() => expect(section("kit")).not.toBeNull());
    for (const heading of [
      "Alanlar",
      "Getiri hedefi ve hüküm",
      "Kâr-zarara giren giderler",
      "Kim görür",
      "Para birimi ve gelir tanımı",
      "Uyarılar",
      "Cihaz aracı: sürüm ve SHA-256",
      "Kurlar",
    ]) {
      expect([...container.querySelectorAll("h2")].map((h) => h.textContent)).toContain(heading);
    }
    expect(container.querySelector('[data-finance-tab="settings"]')?.getAttribute("aria-current")).toBe("page");
    // The reporting currency is shown, never chosen (§11.4 #10).
    expect(section("money")?.querySelector("[data-finance-currency]")?.textContent).toContain("ABD doları ($)");
    expect(section("money")?.querySelector("select")).toBeNull();
    expect(field("timeZone").value).toBe("Europe/Istanbul");
    // Phase 2 (§11.3): no verdict counts, no Getiri link, no stop-card switch, no Getiri column.
    expect(text()).not.toContain("Getiri'de gör");
    expect(text()).not.toMatch(/\d Kârlı ·/);
    expect(text()).not.toContain("durdurma kartı");
    expect(section("alerts")?.querySelectorAll('[role="switch"]')).toHaveLength(3);
    expect(section("viewers")?.textContent).not.toContain("Getiri");
    // Only salaries and other fixed costs switch; the others always count (AI cost read from Paperclip's records).
    expect(section("costs")?.querySelectorAll('[data-finance-cost="switch"]')).toHaveLength(2);
    expect(section("costs")?.querySelectorAll('[data-finance-cost="fixed"][aria-disabled="true"][aria-checked="true"]')).toHaveLength(5);
    expect(section("costs")?.textContent).toContain("Paperclip kendi kaydından okur");
    // The rule reads Erken until the measurement age (the owner's rule: no verdict before day 60).
    const verdict = (key: string) => section("target")?.querySelector(`[data-finance-verdict="${key}"]`)?.textContent?.replace(/\s+/g, " ");
    expect(verdict("early")).toContain("Kampanya 60 günü doldurmadıysa ya da toplam harcaması 200 $ altındaysa");
    expect(verdict("borderline")).toContain("60 günde 0,80 $ ile 1,00 $ arası geri geldiyse.");
  });

  it("lists the areas with their plan, deciders, target and status, archived ones on request", async () => {
    await renderPage();
    await waitFor(() => expect(areaRow("apple-ads-ornek-uygulama-a")).not.toBeNull());
    const apple = areaRow("apple-ads-ornek-uygulama-a")!.textContent!.replace(/\s+/g, " ");
    expect(apple).toContain(`${MONTH_NAME} bütçesi 4.500 $`);
    expect(apple).toContain("Bütçe: şirket sahibi");
    expect(apple).toContain("Pazarlama: Karar veren A veya Karar veren B");
    expect(apple).toContain("60 günde 1,00 $");
    expect(apple).toContain("Etkin");
    const creative = areaRow("kreatif-uretim")!.textContent!.replace(/\s+/g, " ");
    expect(creative).toContain("önceki ayın bütçesi");
    expect(creative).toContain("Pazarlama: Kreatif lider");
    expect(creative).toContain("Ayrı ölçülmez");
    expect(creative).toContain("Bütün ürünler");
    const tiktok = areaRow("tiktok-deneme")!.textContent!.replace(/\s+/g, " ");
    expect(tiktok).toContain("60 günde 1,20 $");
    expect(tiktok).toContain("bu alana özel hedef");
    expect(tiktok).toContain("Taslak");
    expect(container.querySelector("[data-finance-area-count]")?.textContent).toBe("2 alan · 1 taslak");
    expect(areaRow("eski-alan")).toBeNull();
    await act(async () => buttonIn(container, "Arşivlenmiş alanı göster (1)")!.click());
    expect(areaRow("eski-alan")?.textContent).toContain("Arşivlendi");
    // An archived area offers nothing.
    expect(areaRow("eski-alan")?.querySelectorAll("button")).toHaveLength(0);
  });

  it("adds a draft area with a cleaned name and refuses an empty one before any request", async () => {
    financeApi.createArea.mockImplementation(async (_companyId: string, body: { name: string }) =>
      areaView({ id: "area-new", key: "tiktok-ornek", name: body.name, channel: "tiktok" }),
    );
    await renderPage();
    await waitFor(() => expect(areaRow("apple-ads-ornek-uygulama-a")).not.toBeNull());
    await act(async () => buttonIn(container, "Alan ekle")!.click());
    const form = container.querySelector<HTMLElement>('[data-finance-area-form="add"]')!;
    await act(async () => buttonIn(form, "Taslak olarak ekle")!.click());
    expect(form.textContent).toContain("Alan adı yaz.");
    expect(financeApi.createArea).not.toHaveBeenCalled();
    const [name] = form.querySelectorAll<HTMLInputElement>("input");
    const [channel, product] = form.querySelectorAll<HTMLSelectElement>("select");
    // A zero-width space and runs of spaces are cleaned the way the server stores the name.
    await act(async () => setValue(name!, "  TikTok \u200b·   Örnek  "));
    await act(async () => setValue(channel!, "tiktok"));
    await act(async () => setValue(product!, "project-b"));
    await act(async () => buttonIn(form, "Taslak olarak ekle")!.click());
    await waitFor(() =>
      expect(financeApi.createArea).toHaveBeenCalledWith("company-1", { name: "TikTok · Örnek", channel: "tiktok", projectId: "project-b" }),
    );
    await waitFor(() => expect(container.querySelector("[data-finance-area-notice]")?.textContent).toBe("TikTok · Örnek taslak olarak eklendi."));
    expect(container.querySelector('[data-finance-area-form="add"]')).toBeNull();
  });

  it("deletes a draft and archives an active area only after a confirmation, and says a refusal", async () => {
    financeApi.deleteArea.mockResolvedValue(undefined);
    financeApi.archiveArea.mockRejectedValue(
      new ApiError("Open request", 409, { error: "Open request", code: "area_has_open_request" }),
    );
    await renderPage();
    await waitFor(() => expect(areaRow("tiktok-deneme")).not.toBeNull());
    expect(buttonIn(areaRow("tiktok-deneme"), "Sil")).toBeDefined();
    expect(buttonIn(areaRow("tiktok-deneme"), "Arşivle")).toBeUndefined();
    await act(async () => buttonIn(areaRow("tiktok-deneme"), "Sil")!.click());
    expect(financeApi.deleteArea).not.toHaveBeenCalled();
    const confirm = container.querySelector<HTMLElement>('[data-finance-area-confirm="delete"]')!;
    expect(confirm.textContent).toContain("TikTok deneme silinsin mi? Taslak bütçeleri de silinir. Bu geri alınmaz.");
    await act(async () => buttonIn(confirm, "Sil")!.click());
    await waitFor(() => expect(financeApi.deleteArea).toHaveBeenCalledWith("company-1", "area-t"));
    await waitFor(() => expect(container.querySelector("[data-finance-area-notice]")?.textContent).toBe("TikTok deneme silindi."));

    await act(async () => buttonIn(areaRow("apple-ads-ornek-uygulama-a"), "Arşivle")!.click());
    const archive = container.querySelector<HTMLElement>('[data-finance-area-confirm="archive"]')!;
    await act(async () => buttonIn(archive, "Arşivle")!.click());
    await waitFor(() => expect(financeApi.archiveArea).toHaveBeenCalledWith("company-1", "area-a"));
    await waitFor(() =>
      expect(text()).toContain("Bu alanda cevap bekleyen bir bütçe isteği var; önce kartı cevapla, sonra arşivle."),
    );
  });

  it("says why a draft area could not be deleted, by the server's reason", async () => {
    financeApi.deleteArea.mockRejectedValue(
      new ApiError("In use", 409, { error: "In use", code: "area_in_use", details: { reason: "decision_links" } }),
    );
    await renderPage();
    await waitFor(() => expect(areaRow("tiktok-deneme")).not.toBeNull());
    await act(async () => buttonIn(areaRow("tiktok-deneme"), "Sil")!.click());
    await act(async () => buttonIn(container.querySelector('[data-finance-area-confirm="delete"]'), "Sil")!.click());
    await waitFor(() => expect(text()).toContain("Bu alan için bir karar kartı açıldı; silinemez. İstersen arşivle."));
    expect(text()).not.toContain("Bu alanın kaydı ya da onaylanmış bütçesi var");
  });

  it("says a second live area for one channel and product is refused (decision 5)", async () => {
    financeApi.createArea.mockRejectedValue(
      new ApiError("Taken", 409, { error: "Taken", code: "area_channel_product_taken" }),
    );
    await renderPage();
    await waitFor(() => expect(areaRow("apple-ads-ornek-uygulama-a")).not.toBeNull());
    await act(async () => buttonIn(container, "Alan ekle")!.click());
    const form = container.querySelector<HTMLElement>('[data-finance-area-form="add"]')!;
    const [name] = form.querySelectorAll<HTMLInputElement>("input");
    const [, product] = form.querySelectorAll<HTMLSelectElement>("select");
    await act(async () => setValue(name!, "Apple Ads · ikinci"));
    await act(async () => setValue(product!, "project-a"));
    await act(async () => buttonIn(form, "Taslak olarak ekle")!.click());
    await waitFor(() => expect(financeApi.createArea).toHaveBeenCalled());
    await waitFor(() =>
      expect(text()).toContain(
        "Bu kanal ve ürün için etkin bir alan zaten var; aynı yere ikinci alan açılmaz. Var olan alanı düzenle ya da önce onu arşivle.",
      ),
    );
  });

  it("links to Kurulum while a setup step is open, and not once all four are done (decision 10)", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-setup-reminder]")).not.toBeNull());
    const reminder = container.querySelector<HTMLElement>("[data-finance-setup-reminder]")!;
    // Areas and budget are done; one of two sources is connected and no target is saved: the sources come next.
    expect(reminder.getAttribute("data-finance-setup-reminder")).toBe("sources");
    expect(reminder.textContent?.replace(/\s+/g, " ")).toContain("Kurulum tamamlanmadı · 2 / 4 adım tamam");
    expect(reminder.textContent?.replace(/\s+/g, " ")).toContain("Sıradaki: 2. adım · Kaynakları bağla.");
    const link = [...reminder.querySelectorAll("a")].find((anchor) => anchor.textContent?.trim() === "Kurulumu aç");
    expect(link?.getAttribute("href")).toBe("/TES/finance/setup");

    act(() => root.unmount());
    root = createRoot(container);
    settings = settingsView({ setup: { areas: true, sourcesConnected: 2, sourcesTotal: 2, sourcesWaiting: 0, budget: true, target: true } });
    await renderPage();
    await waitFor(() => expect(section("kit")).not.toBeNull());
    expect(container.querySelector("[data-finance-setup-reminder]")).toBeNull();
    expect(text()).not.toContain("Kurulumu aç");
  });

  it("edits an area: its room and own target, sending only what changed", async () => {
    financeApi.updateArea.mockImplementation(async () => ({ ...areas[0]!, departmentId: "room-k", returnTargetRatio: "1.3000" }));
    await renderPage();
    await waitFor(() => expect(areaRow("apple-ads-ornek-uygulama-a")).not.toBeNull());
    await act(async () => buttonIn(areaRow("apple-ads-ornek-uygulama-a"), "Düzenle")!.click());
    const form = container.querySelector<HTMLElement>('[data-finance-area-form="edit"]')!;
    const selects = form.querySelectorAll<HTMLSelectElement>("select");
    const room = selects[2]!;
    expect(room.options[0]?.textContent).toBe("Pazarlama kararlarını veren oda (Pazarlama odası)");
    const target = form.querySelectorAll<HTMLInputElement>("input")[1]!;
    expect(target.placeholder).toBe("1,00");
    await act(async () => setValue(room, "room-k"));
    await act(async () => setValue(target, "1,3"));
    await act(async () => buttonIn(form, "Kaydet")!.click());
    await waitFor(() =>
      expect(financeApi.updateArea).toHaveBeenCalledWith("company-1", "area-a", { departmentId: "room-k", returnTargetRatio: "1.3" }),
    );
  });

  it("saves only the changed settings with one Kaydet, and says it saved", async () => {
    await renderPage();
    await waitFor(() => expect(section("costs")).not.toBeNull());
    expect(buttonIn(footer(), "Kaydet")?.disabled).toBe(true);
    const salaries = [...section("costs")!.querySelectorAll<HTMLButtonElement>('[data-finance-cost="switch"]')][0]!;
    await act(async () => salaries.click());
    expect(salaries.getAttribute("aria-checked")).toBe("true");
    expect(section("costs")?.querySelector("[data-finance-cost-note]")?.textContent).toContain("Seçim değişti.");
    const overrun = container.querySelector<HTMLElement>('[data-finance-alert="overrun"] [role="switch"]') as HTMLButtonElement;
    await act(async () => overrun.click());
    await act(async () => setValue(field("budgetWarnPercent"), "90"));
    await act(async () => setValue(field("earlySpend"), "250"));
    expect(footer()?.textContent).toContain("Kaydedilmemiş değişiklik var");
    await save();
    await waitFor(() =>
      expect(financeApi.updateSettings).toHaveBeenCalledWith("company-1", {
        includeSalaries: true,
        earlySpendMinCents: "25000.0000000",
        budgetWarnPercent: 90,
        overrunCardsEnabled: false,
      }),
    );
    await waitFor(() => expect(footer()?.querySelector("[data-finance-settings-status]")?.textContent).toBe("Ayarlar kaydedildi"));
    expect(buttonIn(footer(), "Kaydet")?.disabled).toBe(true);
  });

  it("keeps a wrong value from being sent and says what to fix; Vazgeç brings the saved values back", async () => {
    await renderPage();
    await waitFor(() => expect(section("target")).not.toBeNull());
    await act(async () => setValue(field("borderlineMin"), "1,20"));
    await act(async () => setValue(field("timeZone"), "Mars/Olympus"));
    await save();
    expect(financeApi.updateSettings).not.toHaveBeenCalled();
    expect(section("target")?.textContent).toContain("Sınırda alt sınırı, Kârlı eşiğinden küçük olmalı.");
    expect(field("borderlineMin").getAttribute("aria-invalid")).toBe("true");
    expect(section("money")?.textContent).toContain("Geçerli bir saat dilimi yaz, örneğin Europe/Istanbul.");
    expect(footer()?.textContent).toContain("Kaydedilemedi: işaretli alanları düzelt.");
    await act(async () => buttonIn(footer(), "Vazgeç")!.click());
    expect(field("borderlineMin").value).toBe("0,80");
    expect(field("timeZone").value).toBe("Europe/Istanbul");
    expect(footer()?.textContent).not.toContain("Kaydedilemedi");
  });

  it("shows a refused save with its code's text", async () => {
    financeApi.updateSettings.mockRejectedValue(new ApiError("Bad", 422, { error: "Bad", code: "invalid_time_zone" }));
    await renderPage();
    await waitFor(() => expect(section("money")).not.toBeNull());
    await act(async () => setValue(field("timeZone"), "America/New_York"));
    await save();
    await waitFor(() => expect(footer()?.querySelector('[role="alert"]')?.textContent).toBe("Saat dilimi geçersiz."));
  });

  it("pins the device kit (the hash lower-cased) and clears the pin with empty fields", async () => {
    await renderPage();
    await waitFor(() => expect(section("kit")).not.toBeNull());
    await act(async () => setValue(field("deviceKitVersion"), "1.2.3"));
    await act(async () => setValue(field("deviceKitSha256"), "abc"));
    await save();
    expect(section("kit")?.textContent).toContain("SHA-256, 64 karakterlik onaltılık bir değerdir (0-9 ve a-f).");
    await act(async () => setValue(field("deviceKitSha256"), SHA));
    await save();
    await waitFor(() =>
      expect(financeApi.updateSettings).toHaveBeenLastCalledWith("company-1", { deviceKitVersion: "1.2.3", deviceKitSha256: SHA.toLowerCase() }),
    );
    await waitFor(() => expect(field("deviceKitSha256").value).toBe(SHA.toLowerCase()));
    await act(async () => setValue(field("deviceKitVersion"), ""));
    await act(async () => setValue(field("deviceKitSha256"), ""));
    await save();
    await waitFor(() =>
      expect(financeApi.updateSettings).toHaveBeenLastCalledWith("company-1", { deviceKitVersion: null, deviceKitSha256: null }),
    );
  });

  it("adds and removes authorized agents, never a terminated one, and names them in Kim görür", async () => {
    settings = settingsView({ agentReaderIds: ["agent-x"], agentReaders: [{ id: "agent-x", name: "Kapanmış ajan", status: "terminated" }] });
    await renderPage();
    await waitFor(() => expect(container.querySelector('[data-finance-reader="agent-x"]')).not.toBeNull());
    const readers = container.querySelector<HTMLElement>("[data-finance-agent-readers]")!;
    expect(readers.textContent).toContain("Bu ajan artık çalışmıyor; kaydetmeden önce listeden çıkar.");
    await waitFor(() => expect(readers.querySelectorAll("option").length).toBe(3));
    const options = [...readers.querySelectorAll("option")].map((option) => option.textContent);
    expect(options).toEqual(["Ajan seç", "Örnek ajan A · Büyüme analisti", "Örnek ajan B"]);
    await act(async () => setValue(readers.querySelector("select")!, "agent-a"));
    await act(async () => buttonIn(readers, "Ekle")!.click());
    const remove = readers.querySelector<HTMLButtonElement>('[aria-label="Kapanmış ajan yetkisini kaldır"]')!;
    await act(async () => remove.click());
    expect(section("viewers")?.querySelector('[data-finance-viewer="reader"]')?.textContent).toContain("Örnek ajan A");
    expect(section("viewers")?.querySelector('[data-finance-viewer="decider"]')?.textContent).toContain("Karar veren A veya Karar veren B");
    await save();
    await waitFor(() => expect(financeApi.updateSettings).toHaveBeenCalledWith("company-1", { agentReaderIds: ["agent-a"] }));
  });

  it("says a failed read of the products or the rooms instead of leaving them out", async () => {
    projectsApi.list.mockRejectedValue(new ApiError("Boom", 500, { error: "Boom" }));
    departmentsApi.list.mockRejectedValue(new ApiError("Boom", 500, { error: "Boom" }));
    await renderPage();
    await waitFor(() => expect(text()).toContain("Ürünler yüklenemedi: İstek tamamlanamadı (hata 500)."));
    expect(text()).toContain("Odalar yüklenemedi; karar verenler eksik görünebilir: İstek tamamlanamadı (hata 500).");
  });

  it("embeds the exchange rates with the finance time zone", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-fx-rates-editor]")).not.toBeNull());
    await waitFor(() => expect(financeApi.fxRates).toHaveBeenCalled());
    const query = financeApi.fxRates.mock.calls[0]![1] as { from: string; to: string };
    expect(query.to).toBe(localDay(new Date(), SAMPLE_TIME_ZONE));
  });

  it("sends a marketing decider to their own page and reads nothing", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ role: "marketing_decider", tabs: ["budget"] }));
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-where]")?.getAttribute("data-where")).toBe("/TES/finance/budget"));
    expect(financeApi.settings).not.toHaveBeenCalled();
    expect(financeApi.areas).not.toHaveBeenCalled();
  });

  it("works while Finance is off, with the notice leading to Kurulum", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ enabled: false, counts: null }));
    settings = settingsView({ enabledAt: null });
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-off]")).not.toBeNull());
    const notice = container.querySelector<HTMLElement>("[data-finance-off]")!;
    expect(notice.textContent).toContain("Ayarları şimdiden değiştirebilirsin");
    expect(notice.querySelector("[data-finance-off-setup]")?.getAttribute("href")).toBe("/TES/finance/setup");
    expect(notice.querySelector("button")).toBeNull();
    await waitFor(() => expect(areaRow("apple-ads-ornek-uygulama-a")).not.toBeNull());
  });

  it("shows the phase-2 items once returns ship: the month's verdict counts, the stop-card switch and the Getiri column", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ features: { ...BUSINESS_FINANCE_FEATURES, returns: true } }));
    await renderPage();
    await waitFor(() => expect(section("target")?.querySelector("[data-finance-verdict-counts-text]")).toBeTruthy());
    expect(financeApi.returns).toHaveBeenCalledWith("company-1", null);
    expect(section("target")?.querySelector("[data-finance-verdict-counts-text]")?.textContent).toBe(
      "Kasım ayında bu kuralla: 3 Kârlı · 1 Sınırda · 1 Zararda · 3 Erken",
    );
    expect(section("target")?.querySelector("[data-finance-verdict-counts-dirty]")).toBeNull();
    expect(section("viewers")?.textContent).toContain("Getiri");
    // The counts follow the saved rule: a change being typed says so.
    await act(async () => setValue(field("profitableMin"), "1,20"));
    expect(section("target")?.querySelector("[data-finance-verdict-counts-dirty]")?.textContent).toContain("kaydedince yeni kurala göre sayılır");
    await act(async () => setValue(field("profitableMin"), "1,00"));
    expect(section("target")?.querySelector("[data-finance-verdict-counts-dirty]")).toBeNull();

    const alerts = section("alerts")!;
    expect(alerts.querySelectorAll('[role="switch"]')).toHaveLength(4);
    const stop = alerts.querySelector('[data-finance-alert="stopCard"]')!;
    expect(stop.textContent).toContain("Zararda görünen kampanya için durdurma kartı öner");
    expect(stop.textContent).toContain("Paperclip reklam panelinde hiçbir şeyi durdurmaz.");
    const toggle = stop.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await act(async () => toggle.click());
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    await save();
    await waitFor(() => expect(financeApi.updateSettings).toHaveBeenCalledWith("company-1", { stopCardSuggestionsEnabled: false }));
  });

  it("says when this month's verdicts cannot be read", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ features: { ...BUSINESS_FINANCE_FEATURES, returns: true } }));
    financeApi.returns.mockRejectedValue(new ApiError("Server", 500, { error: "Internal error" }));
    await renderPage();
    await waitFor(() => expect(section("target")?.querySelector('[data-finance-verdict-counts] [role="alert"]')).toBeTruthy());
    expect(section("target")?.textContent).toContain("Bu ayın hükümleri okunamadı: İstek tamamlanamadı (hata 500).");
  });

  it("reads no verdicts before returns ship", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ features: { ...BUSINESS_FINANCE_FEATURES, returns: false } }));
    await renderPage();
    await waitFor(() => expect(section("kit")).not.toBeNull());
    expect(financeApi.returns).not.toHaveBeenCalled();
    expect(container.querySelector("[data-finance-verdict-counts]")).toBeNull();
  });

  it("asks an ad area for a product, never offering 'Bütün ürünler' for it, and marks an old ad area without one", async () => {
    areas = [...areas, areaView({ id: "area-old-ad", key: "apple-ads-ortak", name: "Apple Ads ortak", projectId: null, projectName: null, sortOrder: 5 })];
    financeApi.createArea.mockImplementation(async (_companyId: string, body: { name: string }) =>
      areaView({ id: "area-new", key: "apple-ads-yeni", name: body.name }),
    );
    await renderPage();
    await waitFor(() => expect(areaRow("apple-ads-ortak")).not.toBeNull());
    const old = areaRow("apple-ads-ortak")!.querySelector("[data-finance-area-no-product]");
    expect(old?.textContent).toBe("Ürün seçilmediReklam harcaması bu alana bağlanmaz; Düzenle'den bir ürün seç.");
    // A shared creative area keeps "Bütün ürünler".
    expect(areaRow("kreatif-uretim")?.textContent).toContain("Bütün ürünler");

    await act(async () => buttonIn(container, "Alan ekle")!.click());
    const form = container.querySelector<HTMLElement>('[data-finance-area-form="add"]')!;
    const [name] = form.querySelectorAll<HTMLInputElement>("input");
    const [channel, product] = form.querySelectorAll<HTMLSelectElement>("select");
    const options = () => [...product!.options].map((option) => `${option.value}|${option.textContent}|${option.disabled ? "off" : "on"}`);
    expect(channel!.value).toBe("apple_ads");
    expect(options()).toEqual(["|Ürün seç|off", "project-a|Örnek uygulama A|on", "project-b|Örnek uygulama B|on"]);
    expect(form.textContent).toContain("bu kanalda \"Bütün ürünler\" seçilemez");
    await act(async () => setValue(name!, "Apple Ads · Yeni"));
    await act(async () => buttonIn(form, "Taslak olarak ekle")!.click());
    expect(financeApi.createArea).not.toHaveBeenCalled();
    expect(form.textContent).toContain("Reklam kanalı bir ürüne bağlanır: bir ürün seç.");
    expect(product!.getAttribute("aria-invalid")).toBe("true");
    // A creative area may be shared by every product again.
    await act(async () => setValue(channel!, "creative"));
    expect(options()[0]).toBe("|Bütün ürünler|on");
    await act(async () => setValue(channel!, "apple_ads"));
    await act(async () => setValue(product!, "project-b"));
    expect(options()).toEqual(["project-a|Örnek uygulama A|on", "project-b|Örnek uygulama B|on"]);
    await act(async () => buttonIn(form, "Taslak olarak ekle")!.click());
    await waitFor(() =>
      expect(financeApi.createArea).toHaveBeenCalledWith("company-1", { name: "Apple Ads · Yeni", channel: "apple_ads", projectId: "project-b" }),
    );
  });

  // Fork (finance) plan 2026-12-04 Faz 3 (K2, K8): the 1-year forecast's target and thresholds.
  it("saves the 1-year target ROAS as a ratio and the keep and stop thresholds as whole percents", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ features: { ...BUSINESS_FINANCE_FEATURES, returns: true } }));
    await renderPage();
    await waitFor(() => expect(section("target")?.querySelector("[data-finance-forecast-settings]")).toBeTruthy());
    const block = section("target")!.querySelector<HTMLElement>("[data-finance-forecast-settings]")!;
    const line = () => block.querySelector("[data-finance-forecast-settings-line]")?.textContent;
    expect(block.querySelector("h3")?.textContent).toBe("1 yıllık tahmin");
    expect(block.textContent).toContain("Model kararı, 60 günlük kararın yerine geçmez.");
    expect(block.textContent).toContain("1 yıllık hedef ROAS");
    expect(block.textContent).toContain("Sürdürme eşiği (%)");
    expect(block.textContent).toContain("Kapatma eşiği (%)");
    expect(field("forecastTargetPercent").value).toBe("130");
    expect(field("forecastKeepPercent").value).toBe("70");
    expect(field("forecastStopPercent").value).toBe("30");
    expect(line()).toBe("Hedef: 1 yılda %130 · sürdür ≥ %70 · kapat < %30");

    await act(async () => setValue(field("forecastTargetPercent"), "150"));
    await act(async () => setValue(field("forecastKeepPercent"), "75"));
    expect(line()).toBe("Hedef: 1 yılda %150 · sürdür ≥ %75 · kapat < %30");
    await save();
    await waitFor(() => expect(financeApi.updateSettings).toHaveBeenCalledWith("company-1", { forecastTargetRatio: "1.5000", forecastKeepPercent: 75 }));
    await waitFor(() => expect(footer()?.querySelector("[data-finance-settings-status]")?.textContent).toBe("Ayarlar kaydedildi"));
    expect(field("forecastTargetPercent").value).toBe("150");

    // A target with decimals keeps them (132,5 → 1.3250); the 60-day rule is not touched.
    await act(async () => setValue(field("forecastTargetPercent"), "132,5"));
    await save();
    await waitFor(() => expect(financeApi.updateSettings).toHaveBeenLastCalledWith("company-1", { forecastTargetRatio: "1.3250" }));
  });

  it("keeps a forecast value that does not fit from being sent, and shows the server's refusal with its text", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ features: { ...BUSINESS_FINANCE_FEATURES, returns: true } }));
    await renderPage();
    await waitFor(() => expect(section("target")?.querySelector("[data-finance-forecast-settings]")).toBeTruthy());
    await act(async () => setValue(field("forecastTargetPercent"), "90"));
    await act(async () => setValue(field("forecastStopPercent"), "70"));
    await save();
    expect(financeApi.updateSettings).not.toHaveBeenCalled();
    expect(section("target")?.textContent).toContain("100 ile 1000 arasında bir değer yaz, örneğin 130.");
    expect(section("target")?.textContent).toContain("Kapatma eşiği, sürdürme eşiğinden küçük olmalı.");
    expect(field("forecastTargetPercent").getAttribute("aria-invalid")).toBe("true");
    expect(field("forecastStopPercent").getAttribute("aria-invalid")).toBe("true");
    expect(footer()?.textContent).toContain("Kaydedilemedi: işaretli alanları düzelt.");
    await act(async () => buttonIn(footer(), "Vazgeç")!.click());
    expect(field("forecastTargetPercent").value).toBe("130");

    // The server checks the merged values (another tab may have saved meanwhile): 422 with its own text.
    financeApi.updateSettings.mockRejectedValue(new ApiError("Invalid", 422, { error: "Invalid", code: "forecast_thresholds_invalid" }));
    await act(async () => setValue(field("forecastStopPercent"), "40"));
    await save();
    await waitFor(() =>
      expect(footer()?.querySelector('[role="alert"]')?.textContent).toBe(
        "1 yıllık hedef %100 ile %1000 arasında olmalı; kapatma eşiği de sürdürme eşiğinden küçük olmalı.",
      ),
    );
    expect(financeApi.updateSettings).toHaveBeenCalledWith("company-1", { forecastStopPercent: 40 });
  });

  it("leaves the forecast fields out before returns ship", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ features: { ...BUSINESS_FINANCE_FEATURES, returns: false } }));
    await renderPage();
    await waitFor(() => expect(section("target")).not.toBeNull());
    expect(section("target")?.querySelector("[data-finance-forecast-settings]")).toBeNull();
  });
});

