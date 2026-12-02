// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { businessDayStartUtc, localDay, type BusinessSourceView, type Project } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceSourcesPage } from "../../../pages/departments/finance/FinanceSourcesPage";
import { financeHomePath, financeTabPath, financeVisibleTabs } from "./finance-model";
import {
  SAMPLE_AS_OF,
  SAMPLE_MONTH,
  SAMPLE_TIME_ZONE,
  deviceView,
  financeAccess,
  sampleDays,
  setupView,
  sourceView,
} from "./finance-test-fixtures";

/**
 * Fork (finance): Kaynaklar (doc §11.1, draft FinansKaynaklar): every source with its status, day strip and actions,
 * the late and error banners, the tiles, adding a source and the empty and refused states.
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  sources: vi.fn(),
  disconnect: vi.fn(),
  enable: vi.fn(),
  createSource: vi.fn(),
  resend: vi.fn(),
  sourceSetup: vi.fn(),
  recheck: vi.fn(),
  archive: vi.fn(),
}));
const projectsApi = vi.hoisted(() => ({ list: vi.fn() }));
const openNewIssue = vi.hoisted(() => vi.fn());
const setBreadcrumbs = vi.hoisted(() => vi.fn());

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/api/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/projects")>()),
  projectsApi,
}));
vi.mock("@/context/DialogContext", () => ({ useDialogActions: () => ({ openNewIssue }) }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Örnek şirket" },
    companies: [{ id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" }],
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The server always sends `testedVersionMatches` (decision 9): null while no passing "Dene" is stored.
const SAVED_KEY = { configured: true, origin: "created" as const, latestVersion: 1, lastRotatedAt: null, testedVersionMatches: null };

/** Today 07:02 in the finance time zone ("bugün 07:02" whatever the hour of the test). */
function todayAt0702(): string {
  const today = localDay(new Date(), SAMPLE_TIME_ZONE);
  return new Date(businessDayStartUtc(today, SAMPLE_TIME_ZONE).getTime() + (7 * 60 + 2) * 60_000).toISOString();
}

function sampleSources(): BusinessSourceView[] {
  return [
    sourceView(
      { id: "adapty-a", name: "Adapty · Örnek uygulama A", service: "adapty", mode: "server_pull" },
      {
        secret: SAVED_KEY,
        coverage: { daysSoFar: 27, daysWithData: 27, missingDays: [] },
        lastSuccessAt: todayAt0702(),
        lastDataDay: SAMPLE_AS_OF,
      },
    ),
    sourceView(
      { id: "adapty-b", name: "Adapty · Örnek uygulama B", service: "adapty", mode: "server_pull" },
      { projectId: "project-b", projectName: "Örnek uygulama B", displayStatus: "setting_up", secret: SAVED_KEY },
    ),
    sourceView(
      { id: "apple-a", name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" },
      {
        displayStatus: "late",
        device: { agentId: "agent-a", agentName: "Örnek ajan A", deviceName: "Örnek Mac A", keyState: "active", keyFingerprint: null, lastCheck: null },
        coverage: { daysSoFar: 27, daysWithData: 25, missingDays: sampleDays(26, 27) },
        lastDataDay: "2026-11-25",
        // An old year keeps the arrival "25 Kas 05:08" (never "bugün" or "dün") whatever day the test runs.
        lastSuccessAt: "2020-11-25T02:08:00.000Z",
      },
    ),
    sourceView(
      { id: "apple-b", name: "Apple Ads · Örnek uygulama B", service: "apple_ads", mode: "device_push" },
      {
        projectId: "project-b",
        projectName: "Örnek uygulama B",
        displayStatus: "error",
        statusCode: "key_revoked",
        device: { agentId: "agent-b", agentName: "Örnek ajan B", deviceName: "Örnek Mac B", keyState: "revoked", keyFingerprint: null, lastCheck: null },
      },
    ),
    sourceView(
      { id: "adapty-c", name: "Adapty · Örnek uygulama C", service: "adapty", mode: "server_pull" },
      { projectId: "project-c", projectName: "Örnek uygulama C", displayStatus: "not_connected" },
    ),
    sourceView(
      { id: "manual-income", name: "Uygulama içi reklam geliri", service: "manual_income", mode: "manual" },
      { projectId: null, projectName: null, monthTotals: { entryCount: 1, usdCents: "113000.0000000" } },
    ),
    sourceView(
      { id: "manual-expenses", name: "Sunucu, araç ve abonelik giderleri", service: "manual_expenses", mode: "manual" },
      {
        projectId: null,
        projectName: null,
        monthTotals: { entryCount: 9, usdCents: "248000.0000000" },
        reminders: [
          { recurringKey: "servers:ornek-sunucu", vendor: "Örnek sunucu", category: "servers", lastEnteredDay: "2026-10-03" },
          { recurringKey: "tools:ornek-arac", vendor: "Örnek araç", category: "tools", lastEnteredDay: "2026-10-05" },
        ],
      },
    ),
    sourceView(
      { id: "paperclip-costs", name: "Yapay zekâ ve ajan maliyeti", service: "paperclip_costs", mode: "internal" },
      {
        projectId: null,
        projectName: null,
        coverage: { daysSoFar: 27, daysWithData: 27, missingDays: [] },
        monthTotals: { entryCount: 0, usdCents: "164000.0000000" },
      },
    ),
  ];
}

let sources: BusinessSourceView[] = [];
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

async function renderPage(entry = "/TES/finance/sources") {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/:companyPrefix/finance/sources" element={<FinanceSourcesPage />} />
            <Route path="*" element={<p>other page</p>} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

const card = (id: string) => container.querySelector<HTMLElement>(`[data-finance-source="${id}"]`);
const pill = (id: string) => card(id)?.querySelector("[data-finance-status]")?.textContent;
const statusLine = (id: string) => card(id)?.querySelector("[data-finance-status-line]")?.textContent ?? "";
const tile = (key: string) => container.querySelector(`[data-finance-tile="${key}"]`)?.textContent ?? "";
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined;
const linkIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("a") ?? [])].find((anchor) => anchor.textContent?.trim() === text) as HTMLAnchorElement | undefined;

function chooseOption(select: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  setter?.call(select, value);
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Finans › Kaynaklar", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    sources = sampleSources();
    financeApi.access.mockReset().mockResolvedValue(
      financeAccess({ counts: { areasOver: 0, sourcesNeedingAttention: 2, openStopCards: 0 } }),
    );
    financeApi.sources.mockReset().mockImplementation(async () => ({
      month: SAMPLE_MONTH,
      asOfDay: SAMPLE_AS_OF,
      financeTimeZone: SAMPLE_TIME_ZONE,
      sources,
    }));
    financeApi.disconnect.mockReset();
    financeApi.enable.mockReset();
    financeApi.createSource.mockReset();
    financeApi.resend.mockReset();
    financeApi.sourceSetup.mockReset();
    financeApi.recheck.mockReset();
    financeApi.archive.mockReset();
    projectsApi.list.mockReset().mockResolvedValue([
      { id: "project-a", name: "Örnek uygulama A", archivedAt: null },
      { id: "project-b", name: "Örnek uygulama B", archivedAt: null },
      { id: "project-c", name: "Örnek uygulama C", archivedAt: null },
      { id: "project-d", name: "Örnek uygulama D", archivedAt: null },
      { id: "project-old", name: "Eski ürün", archivedAt: "2026-01-01T00:00:00.000Z" },
    ] as unknown as Project[]);
    openNewIssue.mockReset();
    setBreadcrumbs.mockReset();
    location = "";
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("shows the header, the tiles and each source's status, strip and actions", async () => {
    await renderPage();
    await waitFor(() => expect(card("adapty-a")).not.toBeNull());

    // FinansBaslik: title, the tab's subtitle, the built tabs (Kaynaklar current, with its count), the period.
    expect(container.querySelector("h1")?.textContent).toBe("Finans");
    expect(container.textContent).toContain("Rakamlar nereden ve ne zaman geldi");
    expect(container.textContent).not.toContain("Değerler örnektir");
    const tabs = [...container.querySelectorAll("[data-finance-tab]")];
    // Fork (finance, phase 1b): every tab this build registers, not only Kaynaklar (finance-model.test.ts pins the rule).
    expect(tabs.map((tab) => tab.getAttribute("data-finance-tab"))).toEqual(financeVisibleTabs(financeAccess()));
    const sourcesTab = tabs.find((tab) => tab.getAttribute("data-finance-tab") === "sources");
    expect(sourcesTab?.getAttribute("aria-current")).toBe("page");
    expect(tabs.filter((tab) => tab.getAttribute("aria-current") === "page")).toHaveLength(1);
    expect(sourcesTab?.textContent).toContain("Kaynaklar2");
    expect(container.querySelector('button[aria-label="Dönem: Kasım 2026 · 1–27 Kas"]')).not.toBeNull();
    expect(setBreadcrumbs).toHaveBeenCalledWith([{ label: "Finans", href: financeHomePath(financeAccess()) }, { label: "Kaynaklar" }]);

    // The tiles: a late source still counts as connected.
    expect(tile("connected")).toContain("3");
    expect(tile("connected")).toContain("1 Paperclip çeker · 1 cihaz gönderir · 1 Paperclip'in kaydı");
    expect(tile("late")).toContain("Bağlı kaynaklardan biri: Apple Ads · Örnek uygulama A · 26–27 Kas eksik");
    expect(tile("off")).toContain("3");
    expect(tile("off")).toContain("Adapty · Örnek uygulama B (Kuruluyor)");
    expect(tile("off")).toContain("Apple Ads · Örnek uygulama B (Hata)");
    expect(tile("manual")).toContain("2");

    // Connected: the morning pull, the last data and the full strip; open or cut the connection.
    expect(pill("adapty-a")).toBe("Bağlı");
    expect(statusLine("adapty-a")).toContain("Her sabah 07:00 · son veri bugün 07:02 · 27/27 gün");
    expect(card("adapty-a")?.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Kasım 2026: 27 günün 27 günü tam");
    expect(linkIn(card("adapty-a"), "Bağlantıyı aç")?.getAttribute("href")).toBe("/TES/finance/sources/adapty-a/connect");
    expect(buttonIn(card("adapty-a"), "Bağlantıyı kes")).toBeDefined();

    // Setting up.
    expect(pill("adapty-b")).toBe("Kuruluyor");
    expect(statusLine("adapty-b")).toContain("Anahtar kaydedildi; denenip etkinleştirilmesi bekleniyor");

    // Late: missing days, the data day and arrival, the hollow cells and what happens next.
    expect(pill("apple-a")).toBe("Gecikti");
    expect(statusLine("apple-a")).toContain("26–27 Kas eksik · son veri günü 25 Kas · geldi 25 Kas 05:08");
    expect(card("apple-a")?.textContent).toContain("Cihaz gönderir · Örnek Mac A");
    expect(card("apple-a")?.textContent).toContain("Cihaz açılınca eksik günler kendiliğinden gönderilir.");
    expect(card("apple-a")?.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(
      "Kasım 2026: 27 günün 25 günü tam; 26–27 Kas eksik",
    );
    expect(card("apple-a")?.querySelectorAll('[data-day-state="missing"]')).toHaveLength(2);
    expect(linkIn(card("apple-a"), "Kurulumu aç")?.getAttribute("href")).toBe("/TES/finance/sources/apple-a/device-setup");
    expect(buttonIn(card("apple-a"), "Bağlantıyı kes")).toBeDefined();

    // Error: the code's text.
    expect(pill("apple-b")).toBe("Hata");
    expect(statusLine("apple-b")).toContain("Cihazın gönderme anahtarı iptal edildi; kurulumu yeniden yap.");

    // Not connected: "Bağla" opens the key flow; nothing to cut.
    expect(pill("adapty-c")).toBe("Bağlı değil");
    expect(linkIn(card("adapty-c"), "Bağla")?.getAttribute("href")).toBe("/TES/finance/sources/adapty-c/connect");
    expect(buttonIn(card("adapty-c"), "Bağlantıyı kes")).toBeUndefined();

    // Typed-in sources: reminders instead of a pill; Paperclip's own record is always up to date.
    expect(pill("manual-expenses")).toBeUndefined();
    expect(statusLine("manual-expenses")).toContain("2 fatura girilmedi (Örnek sunucu, Örnek araç)");
    expect(card("manual-expenses")?.textContent).toContain("Bu dönemde 9 kayıt var.");
    expect(statusLine("manual-income")).toContain("Ay sonunda bir kez");
    expect(card("manual-income")?.textContent).toContain("Bu dönem: 1.130 $.");
    expect(pill("paperclip-costs")).toBe("Bağlı");
    expect(statusLine("paperclip-costs")).toContain("Sürekli güncel · 27/27 gün");
    expect(card("paperclip-costs")?.textContent).toContain("Bu dönem: 1.640 $.");

    // The draft's phase-2 link stays out. Fork (finance, phase 3): the month-end comparison moved to Ay kapanışı
    // (§11.4 #21); with the month close on, Kaynaklar keeps its heading, links the close of the last month that ended and
    // draws no figure of its own.
    const close = container.querySelector("[data-finance-close-section]");
    expect(close?.textContent).toContain("Ay sonu karşılaştırması");
    expect(close?.querySelector("a")?.getAttribute("href")).toBe("/TES/finance/close/2026-10");
    expect(close?.textContent).not.toContain("$");
    expect(container.textContent).not.toContain("Getiri'de gör");
    expect(financeApi.sources).toHaveBeenCalledWith("company-1", null);
  });

  it("keeps the month-end comparison out while the month close has not shipped", async () => {
    // Fork (finance, phase 3): `features.monthClose` gates the section (§11.3), whatever the build's flag says.
    const access = financeAccess({ counts: { areasOver: 0, sourcesNeedingAttention: 2, openStopCards: 0 } });
    financeApi.access.mockResolvedValue({ ...access, features: { ...access.features, monthClose: false } });
    await renderPage();
    await waitFor(() => expect(card("adapty-a")).not.toBeNull());
    expect(container.querySelector("[data-finance-close-section]")).toBeNull();
    expect(container.textContent).not.toContain("Ay sonu karşılaştırması");
  });

  it("raises the late and error banners, and opens a task for the late source", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector('[data-finance-banner="late"]')).not.toBeNull());
    const late = container.querySelector<HTMLElement>('[data-finance-banner="late"]')!;
    expect(late.getAttribute("role")).toBe("status");
    expect(late.getAttribute("aria-label")).toBe("Geciken kaynak");
    // 1b polish: on a phone "Görev aç" sits under the text (a column), beside it from the small breakpoint up.
    expect(late.className.split(" ")).toEqual(expect.arrayContaining(["flex-col", "sm:flex-row"]));
    expect(late.className.split(" ")).not.toContain("flex-wrap");
    expect(late.querySelector("[data-finance-late-task]")?.className.split(" ")).toContain("self-start");
    expect(late.textContent).toContain("Bir kaynak gecikti: Apple Ads · Örnek uygulama A");
    const error = container.querySelector<HTMLElement>('[data-finance-banner="error"]')!;
    expect(error.textContent).toContain("Bir kaynakta hata var: Apple Ads · Örnek uygulama B");

    await act(async () => {
      buttonIn(late, "Görev aç")!.click();
    });
    expect(openNewIssue).toHaveBeenCalledTimes(1);
    const task = openNewIssue.mock.calls[0]![0] as { title: string; description: string; projectId?: string };
    expect(task.title).toBe("Finans: Apple Ads · Örnek uygulama A veri göndermiyor");
    expect(task.projectId).toBe("project-a");
    // Absolute days only: the task is read later.
    expect(task.description).toContain("Apple Ads · Örnek uygulama A: 26–27 Kas eksik · son veri günü 25 Kas.");
    expect(task.description).toContain("(Örnek Mac A)");
    expect(task.description).not.toContain("bugün");
  });

  it("disconnects in one step and reminds about the provider, without an undo", async () => {
    financeApi.disconnect.mockImplementation(async (_companyId: string, sourceId: string) => {
      sources = sources.map((source) =>
        source.id === sourceId ? { ...source, displayStatus: "not_connected", secret: null, coverage: null } : source,
      );
      return sources.find((source) => source.id === sourceId);
    });
    await renderPage();
    await waitFor(() => expect(card("adapty-a")).not.toBeNull());
    await act(async () => {
      buttonIn(card("adapty-a"), "Bağlantıyı kes")!.click();
    });
    await waitFor(() => expect(financeApi.disconnect).toHaveBeenCalledWith("company-1", "adapty-a", {}));
    await waitFor(() => expect(pill("adapty-a")).toBe("Bağlı değil"));
    expect(statusLine("adapty-a")).toContain("Bağlantı kesildi · çekim o an durdu");
    expect(card("adapty-a")?.textContent).toContain("Anahtarı sağlayıcıda iptal etmek senin işindir.");
    expect(card("adapty-a")?.textContent).not.toContain("Geri al");
    expect(linkIn(card("adapty-a"), "Bağla")).toBeDefined();
  });

  it("removes a source that takes no data after an inline confirmation; connected and manual ones offer no removal", async () => {
    financeApi.archive.mockImplementation(async (_companyId: string, sourceId: string) => {
      sources = sources.filter((source) => source.id !== sourceId);
      return undefined;
    });
    await renderPage();
    await waitFor(() => expect(card("adapty-c")).not.toBeNull());
    // Connected and manual cards have no "Kaynağı kaldır".
    expect(buttonIn(card("adapty-a"), "Kaynağı kaldır")).toBeUndefined();
    expect(buttonIn(card("manual-income"), "Kaynağı kaldır")).toBeUndefined();
    await act(async () => {
      buttonIn(card("adapty-c"), "Kaynağı kaldır")!.click();
    });
    expect(card("adapty-c")?.textContent).toContain("Kaynak listeden kalkar; geçmiş kayıtları silinmez.");
    expect(financeApi.archive).not.toHaveBeenCalled();
    await act(async () => {
      buttonIn(card("adapty-c"), "Evet, kaldır")!.click();
    });
    await waitFor(() => expect(financeApi.archive).toHaveBeenCalledWith("company-1", "adapty-c"));
    await waitFor(() => expect(card("adapty-c")).toBeNull());
  });

  it("warns ahead of a key's expiry and about a different day boundary", async () => {
    sources = [
      sourceView(
        { id: "adapty-a", name: "Adapty · Örnek uygulama A", service: "adapty", mode: "server_pull" },
        {
          displayStatus: "expiring",
          secret: SAVED_KEY,
          expiresAt: "2026-12-10T21:00:00.000Z",
          expiresInDays: 12,
          coverage: { daysSoFar: 27, daysWithData: 27, missingDays: [] },
          lastSuccessAt: todayAt0702(),
          lastDataDay: SAMPLE_AS_OF,
          providerLocks: { currency: "USD", timeZone: "America/Los_Angeles", timeZoneDiffersFromFinance: true },
        },
      ),
    ];
    await renderPage();
    await waitFor(() => expect(card("adapty-a")).not.toBeNull());
    expect(pill("adapty-a")).toBe("Süresi doluyor");
    expect(statusLine("adapty-a")).toContain("12 gün sonra süresi doluyor · Her sabah 07:00");
    expect(card("adapty-a")?.textContent).toContain("Anahtarın süresi 11 Ara tarihinde doluyor. Yeni anahtarı şimdiden gir.");
    expect(card("adapty-a")?.textContent).toContain(
      "Gün sınırı farklı: sağlayıcı hesabı America/Los_Angeles saat dilimini kullanıyor.",
    );
    expect(tile("connected")).toContain("1");
  });

  // Fork (finance) AppsFlyer (doc §8.9): the card names its app and says its days are UTC days, once.
  it("names an AppsFlyer source's app, its currency and its UTC day boundary", async () => {
    sources = [
      sourceView(
        { id: "appsflyer-a", name: "AppsFlyer · Örnek uygulama A", service: "appsflyer", mode: "server_pull" },
        {
          displayStatus: "connected",
          secret: SAVED_KEY,
          coverage: { daysSoFar: 27, daysWithData: 27, missingDays: [] },
          lastSuccessAt: todayAt0702(),
          lastDataDay: SAMPLE_AS_OF,
          providerLocks: { currency: "EUR", timeZone: "UTC", timeZoneDiffersFromFinance: true },
          providerApp: { appId: "id1000000001", appName: "Örnek uygulama A", currency: "EUR" },
        },
      ),
    ];
    await renderPage();
    await waitFor(() => expect(card("appsflyer-a")).not.toBeNull());
    const app = card("appsflyer-a")!.querySelector<HTMLElement>("[data-finance-provider-app]")!;
    expect(app.textContent).toContain("Uygulama kimliği: id1000000001");
    expect(app.textContent).toContain("Örnek uygulama A · EUR");
    expect(app.textContent).toContain("Gün sınırı: UTC");
    expect(card("appsflyer-a")?.textContent).toContain("AppsFlyer'ın saydığı kurulum, tıklama, gösterim ve maliyet; kâr-zarara girmez.");
    // The generic "Gün sınırı farklı" warning is not repeated on it.
    expect(card("appsflyer-a")?.textContent).not.toContain("Gün sınırı farklı");
  });

  it("reminds to remove the Apple Ads user after a device source is disconnected", async () => {
    financeApi.disconnect.mockImplementation(async (_companyId: string, sourceId: string) => {
      sources = sources.map((source) =>
        source.id === sourceId ? { ...source, displayStatus: "not_connected", device: null, coverage: null } : source,
      );
      return sources.find((source) => source.id === sourceId);
    });
    await renderPage();
    await waitFor(() => expect(card("apple-a")).not.toBeNull());
    await act(async () => {
      buttonIn(card("apple-a"), "Bağlantıyı kes")!.click();
    });
    await waitFor(() => expect(pill("apple-a")).toBe("Bağlı değil"));
    expect(statusLine("apple-a")).toContain("Bağlantı kesildi · gönderme anahtarı iptal edildi");
    expect(card("apple-a")?.textContent).toContain(
      "Apple Ads'te bu kaynağın API kullanıcısını kaldırmak senin işindir; kaldırılana dek cihazdaki anahtar Apple Ads'te geçerli kalır.",
    );
    expect(buttonIn(card("apple-a"), "Şu günden yeniden çek")).toBeUndefined();
  });

  it("offers Şu günden yeniden çek to the owner on connected and failed connections only", async () => {
    await renderPage();
    await waitFor(() => expect(card("adapty-a")).not.toBeNull());
    const offered = ["adapty-a", "adapty-b", "apple-a", "apple-b", "adapty-c", "manual-income", "manual-expenses", "paperclip-costs"].filter(
      (id) => buttonIn(card(id), "Şu günden yeniden çek") !== undefined,
    );
    // Connected (late included) and failed server-pull and device sources; nothing without a key or typed in by hand.
    expect(offered).toEqual(["adapty-a", "apple-a", "apple-b"]);
  });

  it("re-pulls a server source from a day: the month's first day by default, the day checked, then the server asked", async () => {
    financeApi.resend.mockImplementation(async (_companyId: string, sourceId: string) => sources.find((source) => source.id === sourceId));
    await renderPage();
    await waitFor(() => expect(card("adapty-a")).not.toBeNull());
    await act(async () => {
      buttonIn(card("adapty-a"), "Şu günden yeniden çek")!.click();
    });
    await waitFor(() => expect(document.body.querySelector('[role="dialog"]')).not.toBeNull());
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Şu günden yeniden çek");
    expect(dialog.textContent).toContain("Kaynak: Adapty · Örnek uygulama A");
    expect(dialog.textContent).toContain("Paperclip seçtiğin günden düne kadar her günü yeniden okur.");
    expect(dialog.textContent).toContain("Adapty geçmiş rakamları düzelttiyse");
    expect(dialog.textContent).toContain("eski değer kaydın geçmişinde kalır");
    const input = dialog.querySelector<HTMLInputElement>('input[type="date"]')!;
    expect(input.value).toBe("2026-11-01");
    expect(input.max).toBe(SAMPLE_AS_OF);
    expect(input.min).toBe("2025-10-24");
    expect(dialog.textContent).toContain("Seçtiğin gün ile dün (27 Kas) arasındaki her gün yeniden okunur.");
    const submit = buttonIn(dialog, "Yeniden çek")!;
    expect(submit.disabled).toBe(false);

    const problem = () => dialog.querySelector('[data-finance-resend-problem]')?.textContent ?? null;
    await act(async () => typeInto(input, "2026-11-28"));
    expect(problem()).toBe("Gün en geç dün (27 Kas) olabilir.");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(submit.disabled).toBe(true);
    await act(async () => typeInto(input, "2025-10-23"));
    expect(problem()).toBe("En çok 400 gün geriye gidilebilir; daha yakın bir gün seç.");
    expect(submit.disabled).toBe(true);
    await act(async () => typeInto(input, ""));
    expect(problem()).toBe("Bir gün seç.");
    expect(submit.disabled).toBe(true);
    expect(financeApi.resend).not.toHaveBeenCalled();

    await act(async () => typeInto(input, "2026-10-15"));
    expect(problem()).toBeNull();
    expect(submit.disabled).toBe(false);
    await act(async () => submit.click());
    await waitFor(() => expect(financeApi.resend).toHaveBeenCalledWith("company-1", "adapty-a", { from: "2026-10-15" }));
    await waitFor(() => expect(document.body.querySelector('[role="dialog"]')).toBeNull());
    expect(card("adapty-a")?.querySelector('[data-finance-resend="requested"]')?.textContent).toBe(
      "15 Eki gününden itibaren yeniden çekme istendi; sıradaki çekimde başlar.",
    );
  });

  it("re-sends a device source only within the days the device can send again", async () => {
    // This time the server's view carries the waiting re-read, so the card shows that instead of its own note.
    financeApi.resend.mockImplementation(async (_companyId: string, sourceId: string, body: { from: string }) => {
      sources = sources.map((source) =>
        source.id === sourceId ? { ...source, resend: { from: body.from, doneDays: 0, totalDays: 88 } } : source,
      );
      return sources.find((source) => source.id === sourceId);
    });
    await renderPage();
    await waitFor(() => expect(card("apple-a")).not.toBeNull());
    await act(async () => {
      buttonIn(card("apple-a"), "Şu günden yeniden çek")!.click();
    });
    await waitFor(() => expect(document.body.querySelector('[role="dialog"]')).not.toBeNull());
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain(
      "Cihaz sıradaki gönderiminde (her sabah 05:00 UTC) seçtiğin günden düne kadar her günü yeniden gönderir.",
    );
    expect(dialog.textContent).toContain("Ne zaman kullanılır: sağlayıcı geçmiş günlerin rakamlarını sonradan düzelttiyse.");
    const input = dialog.querySelector<HTMLInputElement>('input[type="date"]')!;
    expect(input.min).toBe("2026-09-01");
    await act(async () => typeInto(input, "2026-08-31"));
    expect(dialog.querySelector('[data-finance-resend-problem]')?.textContent).toBe(
      "Cihaz en çok son 88 günü yeniden gönderebilir; daha yakın bir gün seç.",
    );
    await act(async () => typeInto(input, "2026-09-01"));
    await act(async () => buttonIn(dialog, "Yeniden çek")!.click());
    await waitFor(() => expect(financeApi.resend).toHaveBeenCalledWith("company-1", "apple-a", { from: "2026-09-01" }));
    await waitFor(() =>
      expect(card("apple-a")?.querySelector('[data-finance-resend="progress"]')?.textContent).toBe(
        "Yeniden gönderme bekleniyor: 1 Eyl gününden itibaren; cihaz sıradaki gönderiminde başlar.",
      ),
    );
    expect(card("apple-a")?.querySelector('[data-finance-resend="requested"]')).toBeNull();
  });

  it("says a device re-send was asked when the card has no re-read state of its own yet", async () => {
    financeApi.resend.mockImplementation(async (_companyId: string, sourceId: string) => sources.find((source) => source.id === sourceId));
    await renderPage();
    await waitFor(() => expect(card("apple-b")).not.toBeNull());
    await act(async () => {
      buttonIn(card("apple-b"), "Şu günden yeniden çek")!.click();
    });
    await waitFor(() => expect(document.body.querySelector('[role="dialog"]')).not.toBeNull());
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    await act(async () => buttonIn(dialog, "Yeniden çek")!.click());
    await waitFor(() => expect(financeApi.resend).toHaveBeenCalledWith("company-1", "apple-b", { from: "2026-11-01" }));
    await waitFor(() =>
      expect(card("apple-b")?.querySelector('[data-finance-resend="requested"]')?.textContent).toBe(
        "1 Kas gününden itibaren yeniden gönderme istendi; cihaz sıradaki gönderiminde başlar.",
      ),
    );
  });

  it("shows a refused re-pull with its code's text and keeps the dialog open", async () => {
    financeApi.resend.mockRejectedValue(new ApiError("No", 409, { error: "No", code: "source_not_connected" }));
    await renderPage();
    await waitFor(() => expect(card("adapty-a")).not.toBeNull());
    await act(async () => {
      buttonIn(card("adapty-a"), "Şu günden yeniden çek")!.click();
    });
    await waitFor(() => expect(document.body.querySelector('[role="dialog"]')).not.toBeNull());
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    await act(async () => buttonIn(dialog, "Yeniden çek")!.click());
    await waitFor(() => expect(financeApi.resend).toHaveBeenCalledWith("company-1", "adapty-a", { from: "2026-11-01" }));
    await waitFor(() =>
      expect([...dialog.querySelectorAll('[role="alert"]')].map((node) => node.textContent)).toContain("Kaynak bağlı değil."),
    );
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    expect(card("adapty-a")?.querySelector("[data-finance-resend]")).toBeNull();
  });

  it("shows a re-read's progress on its card", async () => {
    sources = sources.map((source) =>
      source.id === "adapty-a"
        ? { ...source, resend: { from: "2026-10-01", doneDays: 20, totalDays: 58 } }
        : source.id === "apple-a"
          ? { ...source, resend: { from: "2026-11-10", doneDays: 0, totalDays: 18 } }
          : source.id === "apple-b"
            ? { ...source, displayStatus: "connected" as const, resend: null }
            : source,
    );
    sources.push(
      sourceView(
        { id: "adapty-q", name: "Adapty · Örnek uygulama Q", service: "adapty", mode: "server_pull" },
        { projectId: "project-q", projectName: "Örnek uygulama Q", secret: SAVED_KEY, resend: { from: "2026-11-02", doneDays: 0, totalDays: 26 } },
      ),
    );
    await renderPage();
    await waitFor(() => expect(card("adapty-a")).not.toBeNull());
    const progress = (id: string) => card(id)?.querySelector<HTMLElement>('[data-finance-resend="progress"]');
    expect(progress("adapty-a")?.getAttribute("role")).toBe("status");
    expect(progress("adapty-a")?.textContent).toBe("Yeniden çekiliyor (1 Eki gününden itibaren): 58 günün 20 günü tamam");
    expect(progress("adapty-q")?.textContent).toBe("Yeniden çekme sırada: 2 Kas gününden düne kadar.");
    expect(progress("apple-a")?.textContent).toBe(
      "Yeniden gönderme bekleniyor: 10 Kas gününden itibaren; cihaz sıradaki gönderiminde başlar.",
    );
    expect(card("apple-b")?.querySelector("[data-finance-resend]")).toBeNull();
  });

  it("names each source's own late limit in the late rule", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-late-rule]")).not.toBeNull());
    expect(container.querySelector("[data-finance-late-rule]")?.textContent).toBe(
      'Bir kaynaktan 36 saat veri gelmezse uyarı gelir ve kaynak bu sayfada "Gecikti" olarak görünür.',
    );

    act(() => root.unmount());
    root = createRoot(container);
    sources = sources.map((source) => (source.id === "apple-a" ? { ...source, lateAfterHours: 48 } : source));
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-late-rule]")).not.toBeNull());
    expect(container.querySelector("[data-finance-late-rule]")?.textContent).toBe(
      'Bir kaynaktan kendi süresi içinde veri gelmezse (kaynağa göre 36 ile 48 saat arası) uyarı gelir ve kaynak bu sayfada "Gecikti" olarak görünür.',
    );
  });

  it("links to Kayıtlar and Ayarlar once registered (phase 1b), to Kurulum only while off, and to no page the build lacks", async () => {
    // Fork (finance, phase 1b): registering Kayıtlar shows the 1a links that waited for it.
    expect(financeTabPath("entries")).toBe("/finance/entries");
    const settingsBuilt = financeTabPath("settings") !== null;
    for (const access of [financeAccess(), financeAccess({ enabled: false, counts: null })]) {
      financeApi.access.mockResolvedValue(access);
      await renderPage();
      await waitFor(() => expect(card("adapty-a")).not.toBeNull());
      // Kaynaklar's own links; the header's tab bar links to every tab the build registers (Bütçe since phase 1b).
      const hrefs = [...container.querySelectorAll("a:not([data-finance-tab])")].map((anchor) => anchor.getAttribute("href") ?? "");
      // Kurulum is linked from the off notice only ("Finans'ı kur", phase 1b).
      const setupLinked = access.enabled !== true;
      for (const missing of [...(settingsBuilt ? [] : ["/finance/settings"]), ...(setupLinked ? [] : ["/finance/setup"]), "/finance/overview", "/finance/budget", "/finance/companies"]) {
        expect(hrefs.filter((href) => href.includes(missing)), missing).toEqual([]);
      }
      expect(linkIn(container, "Kayıtları aç")?.getAttribute("href")).toBe("/TES/finance/entries");
      expect(linkIn(card("manual-income"), "Gelir gir")?.getAttribute("href")).toBe("/TES/finance/entries?new=income");
      expect(linkIn(card("manual-expenses"), "Gider gir")?.getAttribute("href")).toBe("/TES/finance/entries?new=expense");
      if (settingsBuilt) expect(linkIn(container, "Uyarı ayarlarını aç")?.getAttribute("href")).toBe("/TES/finance/settings");
      expect(container.querySelector("[data-finance-off-setup]")?.getAttribute("href") ?? null).toBe(setupLinked ? "/TES/finance/setup" : null);
      for (const text of [...(settingsBuilt ? [] : ["Uyarı ayarlarını aç"]), "Tüm şirketler"]) {
        expect(container.textContent, text).not.toContain(text);
      }
      act(() => root.unmount());
      root = createRoot(container);
    }
  });

  it("shows the action to owners only", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ role: "marketing_decider", tabs: ["sources"] }));
    await renderPage();
    await waitFor(() => expect(card("adapty-a")).not.toBeNull());
    expect(container.textContent).not.toContain("Şu günden yeniden çek");
    expect(container.textContent).not.toContain("Tekrar kontrol et");
  });

  it("re-checks a working device source from its card: asks the server for its setup, opens the task and says so (decision 12(a))", async () => {
    financeApi.sourceSetup.mockImplementation(async (_companyId: string, sourceId: string) => ({
      source: sources.find((source) => source.id === sourceId),
      setup: setupView("connected", ["done", "done", "done", "done", "done", "done", "done"]),
    }));
    financeApi.recheck.mockImplementation(async () => setupView("connected", ["done", "done", "done", "done", "done", "done", "done"]));
    await renderPage();
    await waitFor(() => expect(card("apple-a")).not.toBeNull());
    // Offered on the device source whose key works; not on one whose key was revoked, nor on server pulls.
    const offered = ["adapty-a", "adapty-b", "apple-a", "apple-b", "adapty-c"].filter(
      (id) => buttonIn(card(id), "Tekrar kontrol et") !== undefined,
    );
    expect(offered).toEqual(["apple-a"]);
    await act(async () => buttonIn(card("apple-a"), "Tekrar kontrol et")!.click());
    // No setup is open: the card names the source through the setup the server shows (review 1a #6: the one holding the
    // live key), and the server picks the setup it checks.
    await waitFor(() => expect(financeApi.sourceSetup).toHaveBeenCalledWith("company-1", "apple-a"));
    await waitFor(() => expect(financeApi.recheck).toHaveBeenCalledWith("company-1", "setup-1"));
    const asked = () => card("apple-a")?.querySelector('[data-finance-recheck="asked"]');
    // D8: the card shows the result itself (the device's last check), as the setup screen does.
    await waitFor(() =>
      expect(asked()?.textContent).toBe("Kontrol görevi açıldı; cihazın ajanı çalıştırınca sonuç bu kartta ve kurulum ekranında görünür."),
    );
    expect(asked()?.getAttribute("role")).toBe("status");
    expect(linkIn(card("apple-a"), "Kurulumu aç")?.getAttribute("href")).toBe("/TES/finance/sources/apple-a/device-setup");

    // The device's agent ran the check and it could not read Apple: the card's check changed, the note is done.
    sources = sources.map((source) => (source.id === "apple-a" ? { ...source, statusCode: "read_failed" } : source));
    await act(async () => {
      await client.invalidateQueries();
    });
    await waitFor(() => expect(asked()).toBeNull());
    expect(card("apple-a")?.textContent).toContain("Son kontrol Apple'ı okuyamadı; kaynak çalışmaya devam ediyor.");
  });

  it("shows a device source a failed check stopped, says what to fix and re-checks its open setup", async () => {
    sources = [
      sourceView(
        { id: "apple-s", name: "Apple Ads · Örnek uygulama S", service: "apple_ads", mode: "device_push" },
        {
          // The server moved it back to setting up with the check's code; its device key waits (pending).
          displayStatus: "setting_up",
          statusCode: "scope_too_broad",
          openSetupId: "setup-open",
          lastSuccessAt: "2020-11-24T02:08:00.000Z",
          device: deviceView({ keyState: "pending" }),
        },
      ),
      // Before its first data the same kind of failure is a setup that did not pass its check yet.
      sourceView(
        { id: "apple-t", name: "Apple Ads · Örnek uygulama T", service: "apple_ads", mode: "device_push" },
        {
          projectId: "project-t",
          displayStatus: "setting_up",
          statusCode: "account_count",
          openSetupId: "setup-t",
          device: deviceView({ keyState: "pending" }),
        },
      ),
    ];
    // Decision 2: the stopped source's open setup is read first; here it is the setup that activated the stopped key.
    financeApi.sourceSetup.mockImplementation(async (_companyId: string, sourceId: string) => ({
      source: sources.find((source) => source.id === sourceId),
      setup: setupView("active", ["done", "done", "done", "done", "done", "blocked", "waiting"], { id: "setup-open" }),
    }));
    financeApi.recheck.mockImplementation(async () => setupView("check_failed", ["done", "done", "done", "done", "done", "blocked"]));
    await renderPage();
    await waitFor(() => expect(card("apple-s")).not.toBeNull());
    expect(pill("apple-s")).toBe("Kuruluyor");
    expect(statusLine("apple-s")).toContain("Gönderim durdu · Apple'ın listesinde kullanıcının rolü görünmüyor: Apple Ads'te kullanıcıya bir API rolü ver ve tekrar kontrol et.");
    expect(card("apple-s")?.style.borderColor).toBe("var(--status-task-blocked)");
    expect(card("apple-s")?.textContent).toContain(
      "Apple Ads'te kullanıcının erişimini düzeltip Tekrar kontrol et; kontrol geçince gönderim yeniden başlar.",
    );
    expect(statusLine("apple-t")).toContain("Kontrol geçmedi · Anahtar beklenenden farklı sayıda hesap görüyor.");
    expect(card("apple-t")?.style.borderColor).toBe("");

    await waitFor(() => expect(buttonIn(card("apple-s"), "Tekrar kontrol et")).toBeDefined());
    await act(async () => buttonIn(card("apple-s"), "Tekrar kontrol et")!.click());
    // The open setup's id is on the card and its setup has activated its key (decision 2: not a re-setup).
    await waitFor(() => expect(financeApi.recheck).toHaveBeenCalledWith("company-1", "setup-open"));
    // Read for the stopped source only: a first setup's failed check has no earlier key to tell apart.
    expect(financeApi.sourceSetup).toHaveBeenCalledWith("company-1", "apple-s");
    expect(financeApi.sourceSetup).not.toHaveBeenCalledWith("company-1", "apple-t");
    expect(card("apple-s")?.querySelector("[data-finance-resetup]")).toBeNull();
  });

  it("shows a source a failed check stopped as Hata: Gönderim durdu, what to fix, when, and Tekrar kontrol et (D2, D8)", async () => {
    const lastCheck = { at: "2020-11-25T02:08:00.000Z", passed: false, code: "scope_too_broad" };
    sources = [
      sourceView(
        { id: "apple-s", name: "Apple Ads · Örnek uygulama S", service: "apple_ads", mode: "device_push" },
        // The server now shows a stopped key as Hata with the check's code; no setup is open.
        { displayStatus: "error", statusCode: "scope_too_broad", lastSuccessAt: "2020-11-24T02:08:00.000Z", device: deviceView({ keyState: "pending", lastCheck }) },
      ),
    ];
    financeApi.sourceSetup.mockImplementation(async () => ({ source: sources[0], setup: setupView("connected", []) }));
    financeApi.recheck.mockImplementation(async () => setupView("connected", []));
    await renderPage();
    await waitFor(() => expect(card("apple-s")).not.toBeNull());
    expect(pill("apple-s")).toBe("Hata");
    expect(statusLine("apple-s")).toContain("Gönderim durdu · Apple'ın listesinde kullanıcının rolü görünmüyor: Apple Ads'te kullanıcıya bir API rolü ver ve tekrar kontrol et.");
    expect(card("apple-s")?.textContent).toContain("Apple Ads'te kullanıcının erişimini düzeltip Tekrar kontrol et");
    expect(card("apple-s")?.querySelector("[data-finance-last-check-line]")?.textContent).toBe("Son kontrol: 25 Kas 05:08 · geçmedi");
    await act(async () => buttonIn(card("apple-s"), "Tekrar kontrol et")!.click());
    // No open setup: the setup the server shows names the source; the server picks the setup to check.
    await waitFor(() => expect(financeApi.recheck).toHaveBeenCalledWith("company-1", "setup-1"));
    expect(financeApi.sourceSetup).toHaveBeenCalledWith("company-1", "apple-s");
  });

  it("shows when the device last passed its check, and ends the asked note once a newer check arrives (D8)", async () => {
    const passedAt = (at: string) => ({ at, passed: true, code: null });
    sources = [
      sourceView(
        { id: "apple-a", name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" },
        { device: deviceView({ lastCheck: passedAt("2020-11-25T02:08:00.000Z") }), lastSuccessAt: todayAt0702(), lastDataDay: SAMPLE_AS_OF },
      ),
    ];
    financeApi.sourceSetup.mockImplementation(async () => ({ source: sources[0], setup: setupView("connected", []) }));
    financeApi.recheck.mockImplementation(async () => setupView("connected", []));
    await renderPage();
    const line = () => card("apple-a")?.querySelector("[data-finance-last-check-line]")?.textContent;
    await waitFor(() => expect(line()).toBe("Son kontrol: 25 Kas 05:08 · geçti"));
    await act(async () => buttonIn(card("apple-a"), "Tekrar kontrol et")!.click());
    await waitFor(() => expect(card("apple-a")?.querySelector('[data-finance-recheck="asked"]')).not.toBeNull());
    // The re-check passed on a healthy source: only its time changes, and that ends the note.
    sources = [{ ...sources[0]!, device: deviceView({ lastCheck: passedAt("2020-11-26T06:30:00.000Z") }) }];
    await act(async () => {
      await client.invalidateQueries();
    });
    await waitFor(() => expect(card("apple-a")?.querySelector('[data-finance-recheck="asked"]')).toBeNull());
    expect(line()).toBe("Son kontrol: 26 Kas 09:30 · geçti");
  });

  it("warns on a card when the last check could not read Apple, while the source keeps sending", async () => {
    sources = [
      sourceView(
        { id: "apple-a", name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" },
        {
          // A failed read on an active key: the source stays connected and carries the code for the warning.
          statusCode: "read_failed",
          device: deviceView(),
          coverage: { daysSoFar: 27, daysWithData: 27, missingDays: [] },
          lastSuccessAt: todayAt0702(),
          lastDataDay: SAMPLE_AS_OF,
        },
      ),
    ];
    await renderPage();
    await waitFor(() => expect(card("apple-a")).not.toBeNull());
    expect(pill("apple-a")).toBe("Bağlı");
    expect(statusLine("apple-a")).toContain("Her sabah 05:00 UTC · son veri bugün 07:02 · 27/27 gün");
    expect(card("apple-a")?.textContent).toContain("Son kontrol Apple'ı okuyamadı; kaynak çalışmaya devam ediyor.");
    expect(card("apple-a")?.style.borderColor).toBe("");
    expect(buttonIn(card("apple-a"), "Tekrar kontrol et")).toBeDefined();
  });

  it("shows a device re-read's progress chunk by chunk, with its bar", async () => {
    sources = sources.map((source) =>
      source.id === "apple-a" ? { ...source, resend: { from: "2026-10-01", doneDays: 31, totalDays: 58 } } : source,
    );
    await renderPage();
    await waitFor(() => expect(card("apple-a")).not.toBeNull());
    const progress = card("apple-a")?.querySelector<HTMLElement>('[data-finance-resend="progress"]');
    expect(progress?.textContent).toBe(
      "Yeniden gönderiliyor (1 Eki gününden itibaren): 58 günün 31 günü tamam; kalanını cihaz sıradaki gönderiminde yollar.",
    );
    expect(progress?.querySelector<HTMLElement>('[aria-hidden="true"] > div')?.style.width).toBe("53%");
  });

  it("says why a card's re-check could not open", async () => {
    financeApi.sourceSetup.mockResolvedValue({ source: sources[2], setup: setupView("connected", []) });
    financeApi.recheck.mockRejectedValue(new ApiError("Open", 409, { error: "Open", code: "device_recheck_open" }));
    await renderPage();
    await waitFor(() => expect(card("apple-a")).not.toBeNull());
    await act(async () => buttonIn(card("apple-a"), "Tekrar kontrol et")!.click());
    await waitFor(() =>
      expect(card("apple-a")?.querySelector('[role="alert"]')?.textContent).toBe(
        "Kontrol görevi zaten açık; cihazın ajanı çalıştırınca sonuç gelir.",
      ),
    );
    expect(card("apple-a")?.querySelector("[data-finance-recheck]")).toBeNull();

    // A source without any setup (never expected for a connected device source) is named, not swallowed.
    financeApi.sourceSetup.mockResolvedValue({ source: sources[2], setup: null });
    financeApi.recheck.mockClear();
    await act(async () => buttonIn(card("apple-a"), "Tekrar kontrol et")!.click());
    await waitFor(() =>
      expect(card("apple-a")?.querySelector('[role="alert"]')?.textContent).toBe(
        "Bu kaynağın kurulumu bulunamadı; kurulumu açıp yeniden başlat.",
      ),
    );
    expect(financeApi.recheck).not.toHaveBeenCalled();
  });

  it("shows a refused disconnect on its card", async () => {
    financeApi.disconnect.mockRejectedValue(new ApiError("No", 409, { error: "No", code: "source_wrong_mode" }));
    await renderPage();
    await waitFor(() => expect(card("adapty-a")).not.toBeNull());
    await act(async () => {
      buttonIn(card("adapty-a"), "Bağlantıyı kes")!.click();
    });
    await waitFor(() =>
      expect(card("adapty-a")?.querySelector('[role="alert"]')?.textContent).toBe("Bu işlem bu tür kaynakta yapılamaz."),
    );
  });

  it("adds a source for a product that has none and opens its flow", async () => {
    financeApi.createSource.mockResolvedValue(
      sourceView(
        { id: "adapty-d", name: "Adapty · Örnek uygulama D", service: "adapty", mode: "server_pull" },
        { projectId: "project-d", displayStatus: "not_connected" },
      ),
    );
    await renderPage();
    await waitFor(() => expect(card("adapty-a")).not.toBeNull());
    await act(async () => {
      buttonIn(container, "Kaynak ekle")!.click();
    });
    await waitFor(() => expect(document.body.querySelector('[role="dialog"]')).not.toBeNull());
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Her uygulamanın Adapty ve Apple Ads kaynağı ayrıdır");
    expect(dialog.querySelector('[role="radiogroup"]')).not.toBeNull();
    const adapty = [...dialog.querySelectorAll('[role="radio"]')].find((radio) => radio.textContent?.includes("Adapty"));
    expect(adapty?.getAttribute("aria-checked")).toBe("true");

    await waitFor(() => expect(dialog.querySelectorAll("option").length).toBeGreaterThan(1));
    const option = (value: string) => dialog.querySelector<HTMLOptionElement>(`option[value="${value}"]`)!;
    // One Adapty source per product: products that have one are listed but cannot be chosen; archived ones are not.
    expect(option("project-a").disabled).toBe(true);
    expect(option("project-a").textContent).toBe("Örnek uygulama A (zaten ekli)");
    expect(option("project-d").disabled).toBe(false);
    expect(dialog.querySelector('option[value="project-old"]')).toBeNull();

    // Apple Ads has its own set of taken products.
    const apple = [...dialog.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((radio) => radio.textContent?.includes("Apple Ads"))!;
    await act(async () => apple.click());
    expect(option("project-c").disabled).toBe(false);
    expect(option("project-b").disabled).toBe(true);
    const adaptyRadio = [...dialog.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((radio) => radio.textContent?.includes("Adapty"))!;
    await act(async () => adaptyRadio.click());

    const submit = buttonIn(dialog, "Ekle ve bağla")!;
    expect(submit.disabled).toBe(true);
    await act(async () => chooseOption(dialog.querySelector("select")!, "project-d"));
    expect(submit.disabled).toBe(false);
    await act(async () => submit.click());
    await waitFor(() => expect(financeApi.createSource).toHaveBeenCalledWith("company-1", { service: "adapty", projectId: "project-d" }));
    await waitFor(() => expect(location).toBe("/TES/finance/sources/adapty-d/connect"));
  });

  it("says why a source could not be added", async () => {
    financeApi.createSource.mockRejectedValue(new ApiError("Exists", 409, { error: "Exists", code: "source_exists" }));
    await renderPage();
    await waitFor(() => expect(card("adapty-a")).not.toBeNull());
    await act(async () => {
      buttonIn(container, "Kaynak ekle")!.click();
    });
    await waitFor(() => expect(document.body.querySelectorAll('[role="dialog"] option').length).toBeGreaterThan(1));
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    await act(async () => chooseOption(dialog.querySelector("select")!, "project-d"));
    await act(async () => buttonIn(dialog, "Ekle ve bağla")!.click());
    await waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("Bu ürün için bu kaynak zaten var."));
    expect(location).toBe("/TES/finance/sources");
  });

  it("says there is no source yet and offers to add one", async () => {
    sources = [];
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-empty]")).not.toBeNull());
    expect(container.textContent).toContain("Henüz kaynak yok");
    expect(container.querySelector('[data-finance-banner="late"]')).toBeNull();
    // 1b polish: the "Bağlı değil" tile says there is no source yet, never "Bütün kaynaklar bağlı".
    expect(container.querySelector('[data-finance-tile="off"]')?.textContent).toContain("Henüz kaynak eklenmedi");
    expect(container.textContent).not.toContain("Bütün kaynaklar bağlı");
    const empty = container.querySelector<HTMLElement>("[data-finance-empty]")!;
    await act(async () => {
      buttonIn(empty, "Kaynak ekle")!.click();
    });
    await waitFor(() => expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain("Kaynak ekle"));
  });

  it("sends the owner to Kurulum to turn the module on while it is off (phase 1b: no switch on Kaynaklar)", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ enabled: false, counts: null }));
    financeApi.enable.mockResolvedValue({});
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-off]")).not.toBeNull());
    const notice = container.querySelector<HTMLElement>("[data-finance-off]")!;
    expect(notice.getAttribute("role")).toBe("status");
    expect(notice.textContent).toContain("Finans bu şirkette kapalı");
    expect(linkIn(notice, "Finans'ı kur")?.getAttribute("href")).toBe("/TES/finance/setup");
    expect(buttonIn(notice, "Finans'ı aç")).toBeUndefined();
    expect(financeApi.enable).not.toHaveBeenCalled();
  });

  it("shows a failed load with its text and a retry", async () => {
    financeApi.sources.mockRejectedValue(new ApiError("Boom", 500, { error: "Boom" }));
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Kaynaklar yüklenemedi."));
    expect(container.textContent).toContain("İstek tamamlanamadı (hata 500).");
    expect(buttonIn(container, "Tekrar dene")).toBeDefined();
  });

  it("tells a member without Finans that they cannot see the page", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ role: "none", tabs: [], counts: null }));
    await renderPage();
    await waitFor(() => expect(container.querySelector('[data-finance-blocked="noAccess"]')).not.toBeNull());
    expect(container.textContent).toContain("Bu sayfayı görme iznin yok");
    expect(financeApi.sources).not.toHaveBeenCalled();
  });
});
