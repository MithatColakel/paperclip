// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUSINESS_FINANCE_FEATURES,
  businessMonthOfDay,
  localDay,
  type BusinessArea,
  type BusinessFinanceSettings,
  type BusinessSourceView,
  type Project,
} from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceSetupPage } from "../../../pages/departments/finance/FinanceSetupPage";
import { SAMPLE_AS_OF, SAMPLE_MONTH, SAMPLE_TIME_ZONE, financeAccess, sourceView } from "./finance-test-fixtures";
import { areaView, projectView, settingsView } from "./settings-test-fixtures";

/**
 * Fork (finance, phase 1b): Finans › Kurulum (doc §11.1, draft FinansKurulum; resolutions §11.4 #2, #24, #27–29). The
 * four steps (areas template, sources, this month's budget saved directly by the owner, the return target), the start
 * (`POST /enable`) and the way back off (`POST /disable`), with no "Geri al" and the phase-2 items left out.
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  settings: vi.fn(),
  updateSettings: vi.fn(),
  enable: vi.fn(),
  disable: vi.fn(),
  areas: vi.fn(),
  applyAreaTemplate: vi.fn(),
  sources: vi.fn(),
  setAreaBudget: vi.fn(),
  createSource: vi.fn(),
}));
const projectsApi = vi.hoisted(() => ({ list: vi.fn() }));
const setBreadcrumbs = vi.hoisted(() => vi.fn());

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/api/projects", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/api/projects")>()), projectsApi }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Örnek şirket" },
    companies: [{ id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" }],
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CURRENT_MONTH = businessMonthOfDay(localDay(new Date(), SAMPLE_TIME_ZONE));
const OFF_SETUP = { areas: false, sourcesConnected: 0, sourcesTotal: 0, sourcesWaiting: 0, budget: false, target: false };

let settings: BusinessFinanceSettings;
let areas: BusinessArea[];
let sources: BusinessSourceView[];
let container: HTMLDivElement;
let root: Root;

function templateAreas(): BusinessArea[] {
  return [
    areaView({ id: "t1", key: "apple-ads-ornek-uygulama-a", name: "Apple Ads · Örnek uygulama A", projectId: "project-a", projectName: "Örnek uygulama A" }),
    areaView({ id: "t2", key: "apple-ads-ornek-uygulama-b", name: "Apple Ads · Örnek uygulama B", projectId: "project-b", projectName: "Örnek uygulama B" }),
    areaView({ id: "t3", key: "kreatif-uretim", name: "Kreatif üretim", channel: "creative", projectId: null, projectName: null, returnMeasure: "not_measured" }),
    areaView({ id: "t4", key: "magaza-sayfasi-calismasi", name: "Mağaza sayfası çalışması", channel: "store_page", projectId: null, projectName: null, returnMeasure: "total_method" }),
    areaView({ id: "t5", key: "icerik-ve-influencer", name: "İçerik ve influencer", channel: "content", projectId: null, projectName: null, returnMeasure: "total_method" }),
  ];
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
        <MemoryRouter initialEntries={["/TES/finance/setup"]}>
          <Routes>
            <Route path="/:companyPrefix/finance/setup" element={<FinanceSetupPage />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

function setValue(element: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

const text = () => (container.textContent ?? "").replace(/\s+/g, " ");
const step = (key: string) => container.querySelector<HTMLElement>(`[data-finance-setup-step="${key}"]`);
const stepHeader = (key: string) => step(key)!.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
/** Opens a step unless it is open already (the current step opens by itself). */
async function openStep(key: string) {
  if (stepHeader(key).getAttribute("aria-expanded") !== "true") await act(async () => stepHeader(key).click());
  expect(stepHeader(key).getAttribute("aria-expanded")).toBe("true");
}
const buttonIn = (scope: ParentNode | null, label: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === label) as HTMLButtonElement | undefined;
const linkIn = (scope: ParentNode | null, label: string) =>
  [...(scope?.querySelectorAll("a") ?? [])].find((anchor) => anchor.textContent?.trim() === label) as HTMLAnchorElement | undefined;

describe("Finans › Kurulum", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    settings = settingsView({ enabledAt: null, setup: OFF_SETUP });
    areas = [];
    sources = [];
    financeApi.access.mockReset().mockImplementation(async () => financeAccess({ enabled: settings.enabledAt !== null, counts: null }));
    financeApi.settings.mockReset().mockImplementation(async () => settings);
    financeApi.updateSettings.mockReset();
    financeApi.enable.mockReset();
    financeApi.disable.mockReset();
    financeApi.areas.mockReset().mockImplementation(async () => ({ areas }));
    financeApi.applyAreaTemplate.mockReset();
    financeApi.sources.mockReset().mockImplementation(async () => ({ month: SAMPLE_MONTH, asOfDay: SAMPLE_AS_OF, financeTimeZone: SAMPLE_TIME_ZONE, sources }));
    financeApi.setAreaBudget.mockReset();
    financeApi.createSource.mockReset();
    projectsApi.list.mockReset().mockResolvedValue([projectView("project-b", "Örnek uygulama B"), projectView("project-a", "Örnek uygulama A")] as Project[]);
    setBreadcrumbs.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("opens on the first step with the progress, the template preview and no phase-2 items", async () => {
    // Phase 1's Kurulum, whatever the build's flag.
    financeApi.access.mockImplementation(async () =>
      financeAccess({ enabled: settings.enabledAt !== null, counts: null, features: { ...BUSINESS_FINANCE_FEATURES, returns: false } }),
    );
    await renderPage();
    await waitFor(() => expect(container.querySelector('[data-finance-setup-state="not-started"]')).not.toBeNull());
    expect(text()).toContain("Bu şirkette Finans henüz kurulmadı");
    // Phase 1b: the intro names the P&L and the budget; campaign returns come with phase 2.
    expect(text()).toContain("Kurulunca şirketin kâr-zararını ve pazarlama bütçesini burada görürsün.");
    expect(text()).not.toContain("her kampanyanın harcadığını");
    const bar = container.querySelector('[role="progressbar"]')!;
    // Fork (finance, owner request 2026-11-30): connecting a source is optional, so the sources step holds nothing up.
    expect(bar.getAttribute("aria-valuenow")).toBe("1");
    expect(bar.getAttribute("aria-valuemax")).toBe("4");
    expect(container.querySelector("[data-finance-setup-next]")?.textContent).toBe("Sıradaki: 1. adım · Alanları tanımla");
    expect(stepHeader("areas").getAttribute("aria-expanded")).toBe("true");
    expect(step("areas")?.getAttribute("data-step-state")).toBe("current");
    expect(stepHeader("sources").getAttribute("aria-expanded")).toBe("false");
    // The template's areas for the company's products, in the server's order.
    await waitFor(() => expect(container.querySelector("[data-finance-template-count]")?.textContent).toBe("5 alan açılacak"));
    const template = container.querySelector<HTMLElement>('[data-finance-template="app_company"]')!.textContent!.replace(/\s+/g, " ");
    expect(template).toContain("Apple Ads · Örnek uygulama A");
    expect(template).toContain("Kanal: Apple Ads · Ürün: Örnek uygulama B");
    expect(template).toContain("Ortak alan · bütün ürünler");
    expect(template.indexOf("Örnek uygulama A")).toBeLessThan(template.indexOf("Örnek uygulama B"));
    expect(linkIn(step("areas"), "Alanları kendim tanımlarım")?.getAttribute("href")).toBe("/TES/finance/settings");
    // The header marks Genel bakış with the Kurulum crumb, as the draft does.
    expect(setBreadcrumbs).toHaveBeenCalledWith([
      expect.objectContaining({ label: "Finans" }),
      expect.objectContaining({ label: "Genel bakış" }),
      { label: "Kurulum" },
    ]);
    // Phase 2 (§11.3): no Getiri sketch and no "… gün sonra" item; no "Geri al" anywhere (§11.4 #2).
    expect(container.querySelector('[data-finance-setup-page="returns"]')).toBeNull();
    expect(container.querySelector("[data-finance-setup-verdict-day]")).toBeNull();
    expect(text()).toContain("2 sayfa. Aşağıdakiler örnek çizimdir; rakam yoktur.");
    expect(text()).not.toContain("Geri al");
    expect(text()).not.toContain("hüküm için en az 30 gün");
    expect(linkIn(container, "Sonra")?.getAttribute("href")).toBe("/TES/building");
    expect(container.querySelector("[data-finance-setup-hint]")?.textContent).toBe(
      "1 / 4 adım tamam · eksik adımlar başlattıktan sonra da tamamlanır",
    );
  });

  it("says a failed read of the products in step 1", async () => {
    projectsApi.list.mockRejectedValue(new ApiError("Boom", 500, { error: "Boom" }));
    await renderPage();
    await waitFor(() => expect(step("areas")?.querySelector('[role="alert"]')?.textContent).toBe("Ürünler yüklenemedi: İstek tamamlanamadı (hata 500). Biraz sonra tekrar dene."));
  });

  it("applies the template with one request and says how many areas it opened", async () => {
    financeApi.applyAreaTemplate.mockImplementation(async () => {
      areas = templateAreas();
      settings = { ...settings, setup: { ...settings.setup, areas: true } };
      return { created: areas, skipped: [] };
    });
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-template-count]")?.textContent).toBe("5 alan açılacak"));
    await act(async () => buttonIn(step("areas"), "Şablonu uygula")!.click());
    await waitFor(() => expect(financeApi.applyAreaTemplate).toHaveBeenCalledWith("company-1", { template: "app_company" }));
    await waitFor(() => expect(step("areas")?.getAttribute("data-step-state")).toBe("done"));
    expect(step("areas")?.textContent).toContain("5 alan tanımlı");
    // The step the person worked in stays open and says what happened.
    expect(container.querySelector("[data-finance-template-applied]")?.textContent).toBe("Şablon uygulandı · 5 alan açıldı.");
    // The optional sources step is never the next one while no connection waits (owner request 2026-11-30).
    expect(container.querySelector("[data-finance-setup-next]")?.textContent).toBe("Sıradaki: 3. adım · Bu ayın bütçesini gir");
  });

  it("lists the sources with the way into each flow and describes the two flows", async () => {
    sources = [
      sourceView({ id: "adapty-a", name: "Adapty · Örnek uygulama A", service: "adapty", mode: "server_pull" }, { displayStatus: "not_connected" }),
      sourceView(
        { id: "apple-a", name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" },
        { displayStatus: "setting_up", device: { agentId: "agent-a", agentName: "Örnek ajan A", deviceName: "Örnek Mac A", keyState: "pending", keyFingerprint: null, lastCheck: null } },
      ),
    ];
    settings = { ...settings, setup: { ...OFF_SETUP, sourcesTotal: 2, sourcesWaiting: 1 } };
    await renderPage();
    await waitFor(() => expect(step("sources")).not.toBeNull());
    await act(async () => stepHeader("sources").click());
    await waitFor(() => expect(container.querySelector('[data-finance-setup-source="adapty-a"]')).not.toBeNull());
    expect(step("sources")?.textContent).toContain("0 / 2 kaynak bağlı");
    const adapty = container.querySelector<HTMLElement>('[data-finance-setup-source="adapty-a"]')!;
    expect(adapty.textContent).toContain("Bağlı değil");
    expect(linkIn(adapty, "Bağla")?.getAttribute("href")).toBe("/TES/finance/sources/adapty-a/connect");
    const apple = container.querySelector<HTMLElement>('[data-finance-setup-source="apple-a"]')!;
    expect(apple.textContent).toContain("Örnek Mac A gönderir · her sabah 05:00 UTC");
    expect(linkIn(apple, "Devam et")?.getAttribute("href")).toBe("/TES/finance/sources/apple-a/device-setup");
    // The default sources come with the start.
    expect(container.querySelector("[data-finance-setup-defaults]")).not.toBeNull();
    // §11.4 #24: the two flows instead of "ajana yetki ver, betiği kur".
    expect(step("sources")?.textContent).toContain("Anahtar girişi:");
    expect(step("sources")?.textContent).toContain("Cihazda kurulum:");
    expect(step("sources")?.textContent).not.toContain("betiği kur");
    await act(async () => buttonIn(step("sources"), "Kaynak ekle")!.click());
    await waitFor(() => expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain("Kaynak ekle"));
  });

  // Fork (finance, owner request 2026-11-30): "Projelerde zorunlu olmasın": no source, or one never connected, holds the
  // setup up; only a started connection that does not work yet makes the sources step the next one.
  it("keeps the sources step optional: no warning, no next step, until a connection was started", async () => {
    settings = { ...settings, setup: { ...OFF_SETUP, areas: true } };
    await renderPage();
    await waitFor(() => expect(step("sources")).not.toBeNull());
    expect(step("sources")?.getAttribute("data-step-state")).toBe("done");
    expect(step("sources")?.hasAttribute("data-step-optional")).toBe(true);
    expect(stepHeader("sources").textContent).toContain("İsteğe bağlı");
    expect(stepHeader("sources").textContent).not.toContain("Tamam");
    expect(container.querySelector("[data-finance-setup-next]")?.textContent).toBe("Sıradaki: 3. adım · Bu ayın bütçesini gir");
    await act(async () => stepHeader("sources").click());
    expect(container.querySelector("[data-finance-setup-no-source]")?.textContent).toContain("Bağlamak isteğe bağlı");

    // A saved key not tried yet waits for the owner: now it is the next step.
    act(() => root.unmount());
    root = createRoot(container);
    settings = { ...settings, setup: { ...OFF_SETUP, areas: true, sourcesTotal: 1, sourcesWaiting: 1 } };
    await renderPage();
    await waitFor(() => expect(step("sources")?.getAttribute("data-step-state")).toBe("current"));
    expect(step("sources")?.hasAttribute("data-step-optional")).toBe(false);
    expect(container.querySelector("[data-finance-setup-next]")?.textContent).toBe("Sıradaki: 2. adım · Kaynakları bağla");
  });

  it("saves this month's budget directly, only the areas that changed, and names a refused area", async () => {
    areas = [
      areaView({ id: "a1", key: "apple-ads-ornek-uygulama-a", name: "Apple Ads · Örnek uygulama A", status: "active", currentPlan: { amountCents: "450000.0000000", carriedOverFrom: null } }),
      areaView({ id: "a2", key: "kreatif-uretim", name: "Kreatif üretim", channel: "creative", projectId: null, projectName: null, sortOrder: 1 }),
      areaView({ id: "a3", key: "magaza", name: "Mağaza sayfası çalışması", channel: "store_page", projectId: null, projectName: null, sortOrder: 2 }),
    ];
    settings = { ...settings, setup: { ...OFF_SETUP, areas: true } };
    financeApi.setAreaBudget.mockImplementation(async (_companyId: string, areaId: string) => {
      if (areaId === "a3") throw new ApiError("Open", 409, { error: "Open", code: "budget_request_open" });
      return {};
    });
    await renderPage();
    await waitFor(() => expect(step("budget")).not.toBeNull());
    await openStep("budget");
    await waitFor(() => expect(container.querySelector('[data-finance-setup-budget="kreatif-uretim"]')).not.toBeNull());
    const input = (key: string) => container.querySelector<HTMLInputElement>(`[data-finance-setup-budget="${key}"] input`)!;
    expect(input("apple-ads-ornek-uygulama-a").value).toBe("4.500");
    await act(async () => setValue(input("kreatif-uretim"), "800"));
    await act(async () => setValue(input("magaza"), "300"));
    expect(container.querySelector("[data-finance-setup-budget-total]")?.textContent?.replace(/\s/g, " ")).toBe("5.600 $");
    await act(async () => buttonIn(step("budget"), "Bütçeyi kaydet")!.click());
    await waitFor(() => expect(financeApi.setAreaBudget).toHaveBeenCalledTimes(2));
    expect(financeApi.setAreaBudget).toHaveBeenCalledWith("company-1", "a2", CURRENT_MONTH, { amountCents: "80000.0000000" });
    expect(financeApi.setAreaBudget).toHaveBeenCalledWith("company-1", "a3", CURRENT_MONTH, { amountCents: "30000.0000000" });
    await waitFor(() =>
      expect(step("budget")?.textContent).toContain("Mağaza sayfası çalışması: Bu alan için açık bir bütçe isteği zaten var."),
    );
    // The owner's budget needs no card (§11.4 #28–29).
    expect(step("budget")?.textContent).toContain("Sahip olarak girdiğin bütçe hemen geçerli olur; kart açılmaz.");
    expect(text()).not.toContain("Bütçe kartını aç");
  });

  it("never calls an ad area without a product a shared area (polish after phase 1b)", async () => {
    areas = [
      areaView({ id: "a1", key: "apple-ads-ortak", name: "Apple Ads ortak", status: "active", projectId: null, projectName: null }),
      areaView({ id: "a2", key: "kreatif-uretim", name: "Kreatif üretim", channel: "creative", projectId: null, projectName: null, sortOrder: 1 }),
    ];
    settings = { ...settings, setup: { ...OFF_SETUP, areas: true } };
    await renderPage();
    await waitFor(() => expect(step("budget")).not.toBeNull());
    await openStep("budget");
    await waitFor(() => expect(container.querySelector('[data-finance-setup-budget="apple-ads-ortak"]')).not.toBeNull());
    const meta = (key: string) => container.querySelector(`[data-finance-setup-budget="${key}"]`)?.textContent ?? "";
    expect(meta("apple-ads-ortak")).toContain("Kanal: Apple Ads · ürün seçilmedi; reklam harcaması bu alana bağlanmaz");
    expect(meta("apple-ads-ortak")).not.toContain("bütün ürünler");
    expect(meta("kreatif-uretim")).toContain("Ortak alan · bütün ürünler");
    await act(async () => stepHeader("areas").click());
    await waitFor(() => expect(step("areas")?.textContent).toContain("Kanal: Apple Ads · ürün seçilmedi"));
  });

  it("asks for an amount the budget field can read and sends nothing until then", async () => {
    areas = [areaView({ id: "a2", key: "kreatif-uretim", name: "Kreatif üretim", channel: "creative", projectId: null, projectName: null })];
    settings = { ...settings, setup: { ...OFF_SETUP, areas: true } };
    await renderPage();
    await waitFor(() => expect(step("budget")).not.toBeNull());
    await openStep("budget");
    await waitFor(() => expect(container.querySelector('[data-finance-setup-budget="kreatif-uretim"] input')).not.toBeNull());
    await act(async () => setValue(container.querySelector<HTMLInputElement>('[data-finance-setup-budget="kreatif-uretim"] input')!, "8,0,0"));
    await act(async () => buttonIn(step("budget"), "Bütçeyi kaydet")!.click());
    expect(financeApi.setAreaBudget).not.toHaveBeenCalled();
    expect(step("budget")?.textContent).toContain("İşaretli tutarları düzelt.");
  });

  it("sends the budget step to step 1 while there is no area", async () => {
    await renderPage();
    await waitFor(() => expect(step("budget")).not.toBeNull());
    await act(async () => stepHeader("budget").click());
    expect(step("budget")?.textContent).toContain("Bütçe alan alan girilir. Önce 1. adımda alanları tanımla.");
    await act(async () => buttonIn(step("budget"), "1. adıma git")!.click());
    expect(stepHeader("areas").getAttribute("aria-expanded")).toBe("true");
    expect(stepHeader("budget").getAttribute("aria-expanded")).toBe("false");
  });

  it("saves the return target into the settings with targetConfirmed", async () => {
    financeApi.updateSettings.mockImplementation(async (_companyId: string, body: Record<string, unknown>) => {
      settings = {
        ...settings,
        verdictDays: (body.verdictDays as 45) ?? settings.verdictDays,
        verdictProfitableMin: (body.verdictProfitableMin as string) ?? settings.verdictProfitableMin,
        targetConfirmedAt: "2026-11-28T10:00:00.000Z",
        setup: { ...settings.setup, target: true },
      };
      return settings;
    });
    await renderPage();
    await waitFor(() => expect(step("target")).not.toBeNull());
    await act(async () => stepHeader("target").click());
    const target = step("target")!;
    expect(target.textContent?.replace(/\s+/g, " ")).toContain("Önerilen: 60 gün · 1,00 $");
    const ratio = target.querySelector<HTMLInputElement>("input")!;
    expect(ratio.value).toBe("1,00");
    await act(async () => setValue(ratio, "0"));
    expect(buttonIn(target, "Hedefi kaydet")?.disabled).toBe(true);
    await act(async () => setValue(ratio, "1,2"));
    await act(async () => target.querySelector<HTMLButtonElement>('[data-choice="45"]')!.click());
    expect(target.textContent?.replace(/\s+/g, " ")).toContain("Hedef: reklama harcanan her 1 $, 45 günde en az 1,20 $ geri getirsin.");
    await act(async () => buttonIn(target, "Hedefi kaydet")!.click());
    await waitFor(() =>
      expect(financeApi.updateSettings).toHaveBeenCalledWith("company-1", { verdictDays: 45, verdictProfitableMin: "1.2", targetConfirmed: true }),
    );
    await waitFor(() => expect(step("target")?.getAttribute("data-step-state")).toBe("done"));
    expect(step("target")?.querySelector("[data-finance-setup-target-saved]")?.textContent?.replace(/\s+/g, " ")).toBe(
      "Hedef kaydedildi · 45 gün · 1,20 $",
    );
  });

  it("starts the setup with POST /enable, saying a refusal first", async () => {
    financeApi.enable
      .mockRejectedValueOnce(new ApiError("Owner only", 403, { error: "Owner only", code: "business_finance_owner_required" }))
      .mockImplementationOnce(async () => {
        settings = { ...settings, enabledAt: "2026-11-28T10:00:00.000Z" };
        return settings;
      });
    await renderPage();
    await waitFor(() => expect(buttonIn(container, "Kurulumu başlat")).toBeDefined());
    await act(async () => buttonIn(container, "Kurulumu başlat")!.click());
    await waitFor(() =>
      expect(container.querySelector('[data-finance-setup-footer="not-started"] [role="alert"]')?.textContent).toBe(
        "Bunu yalnız şirketin sahibi yapabilir.",
      ),
    );
    await act(async () => buttonIn(container, "Kurulumu başlat")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-setup-state="started"]')).not.toBeNull());
    expect(financeApi.enable).toHaveBeenCalledTimes(2);
    expect(text()).toContain("Kurulum başladı");
    expect(text()).toContain("1 / 4 adım tamam. Eksik adımları bu sayfadan tamamlayabilirsin.");
    expect(linkIn(container, "Finans'ı aç")?.getAttribute("href")).toBe("/TES/finance/overview");
    expect(buttonIn(container, "Kurulumu başlat")).toBeUndefined();
  });

  it("turns Finance off only after a confirmation, keeping the data", async () => {
    settings = settingsView({ setup: { areas: true, sourcesConnected: 2, sourcesTotal: 2, sourcesWaiting: 0, budget: true, target: true } });
    financeApi.disable.mockImplementation(async () => {
      settings = { ...settings, enabledAt: null };
      return settings;
    });
    await renderPage();
    await waitFor(() => expect(container.querySelector('[data-finance-setup-state="started"]')).not.toBeNull());
    expect(text()).toContain("Dört adım da tamam. İlk rakamlar ertesi sabah gelir.");
    // Every step is done, so none is open.
    for (const key of ["areas", "sources", "budget", "target"]) expect(stepHeader(key).getAttribute("aria-expanded")).toBe("false");
    await act(async () => buttonIn(container, "Finans'ı kapat")!.click());
    expect(financeApi.disable).not.toHaveBeenCalled();
    const confirm = container.querySelector<HTMLElement>("[data-finance-setup-off-confirm]")!;
    expect(confirm.textContent).toContain("Alanlar, bütçeler, kayıtlar ve kaynaklar silinmez");
    await act(async () => buttonIn(confirm, "Kapat")!.click());
    await waitFor(() => expect(financeApi.disable).toHaveBeenCalledWith("company-1"));
    await waitFor(() => expect(container.querySelector('[data-finance-setup-state="not-started"]')).not.toBeNull());
  });

  it("sends a marketing decider to their own page and reads nothing", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ role: "marketing_decider", tabs: ["budget"] }));
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-where]")?.getAttribute("data-where")).toBe("/TES/finance/budget"));
    expect(financeApi.settings).not.toHaveBeenCalled();
  });
});
