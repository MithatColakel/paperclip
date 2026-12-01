// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessSourceView, Project } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceSourcesPage } from "../../../pages/departments/finance/FinanceSourcesPage";
import { SAMPLE_AS_OF, SAMPLE_MONTH, SAMPLE_TIME_ZONE, financeAccess, sourceView } from "./finance-test-fixtures";

/**
 * Fork (finance) AdMob/DigitalOcean (doc §8.10, §8.11): their cards on Kaynaklar. AdMob names its app and its Los Angeles
 * day boundary; DigitalOcean names its projects, the manual invoice it replaces, its UTC months, this month's estimate
 * (or that this month's amount comes with the invoice) and last month, and lets the owner change the projects and the
 * replaced invoice among the company's `servers:` keys. A Google sign-in Paperclip could not place lands here once.
 * Names and figures are made up; the API is mocked.
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  sources: vi.fn(),
  disconnect: vi.fn(),
  enable: vi.fn(),
  createSource: vi.fn(),
  updateSource: vi.fn(),
  resend: vi.fn(),
  sourceSetup: vi.fn(),
  recheck: vi.fn(),
}));
const projectsApi = vi.hoisted(() => ({ list: vi.fn() }));
const setBreadcrumbs = vi.hoisted(() => vi.fn());

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/api/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/projects")>()),
  projectsApi,
}));
vi.mock("@/context/DialogContext", () => ({ useDialogActions: () => ({ openNewIssue: vi.fn() }) }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Örnek şirket" },
    companies: [{ id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" }],
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SAVED_KEY = { configured: true, origin: "created" as const, latestVersion: 1, lastRotatedAt: null, testedVersionMatches: null };
const APP_ID = "ca-app-pub-1234567890123456~1234567890";

let sources: BusinessSourceView[] = [];
let container: HTMLDivElement;
let root: Root;
let search = "";

function SearchProbe() {
  search = useLocation().search;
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

async function renderPage(path = "/TES/finance/sources") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route
              path="/:companyPrefix/finance/sources"
              element={
                <>
                  <FinanceSourcesPage />
                  <SearchProbe />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await waitFor(() => expect(container.textContent).toContain("Rakamlar nereden geliyor"));
}

const card = (id: string) => container.querySelector<HTMLElement>(`[data-finance-source="${id}"]`);
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined;
/** The node's text with its pieces (cells, labels) read apart, spaces normalised. */
function words(node: Element | null | undefined): string {
  if (!node) return "";
  const parts: string[] = [];
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode.textContent?.trim();
    if (text) parts.push(text);
  }
  return parts.join(" ").replace(/\s+/g, " ");
}

function setValue(element: HTMLSelectElement | HTMLTextAreaElement, value: string) {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

function digitaloceanSource(overrides: Partial<NonNullable<BusinessSourceView["digitalocean"]>> = {}): BusinessSourceView {
  return sourceView(
    { id: "do-1", name: "DigitalOcean · Ortak", service: "digitalocean", mode: "server_pull" },
    {
      projectId: null,
      projectName: null,
      secret: SAVED_KEY,
      providerLocks: { currency: "USD", timeZone: "UTC", timeZoneDiffersFromFinance: true },
      digitalocean: {
        projectNames: ["Örnek proje A", "Örnek proje B"],
        replacesRecurringKey: "servers:digitalocean",
        estimateAvailable: true,
        invoicedMonth: "2026-10",
        currentMonth: { month: "2026-11", usdCents: "1240.0000000" },
        previousMonth: { month: "2026-10", usdCents: "3980.0000000" },
        ...overrides,
      },
    },
  );
}

const MANUAL = sourceView(
  { id: "manual-expenses", name: "Sunucu, araç ve abonelik giderleri", service: "manual_expenses", mode: "manual" },
  {
    projectId: null,
    projectName: null,
    reminders: [
      { recurringKey: "servers:ornek-bulut", vendor: "Örnek Bulut", category: "servers", lastEnteredDay: "2026-10-03" },
      { recurringKey: "tools:ornek-arac", vendor: "Örnek araç", category: "tools", lastEnteredDay: "2026-10-05" },
    ],
  },
);

describe("Finans › Kaynaklar › AdMob and DigitalOcean", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    search = "";
    for (const mock of Object.values(financeApi)) mock.mockReset();
    financeApi.access.mockResolvedValue(financeAccess());
    financeApi.sources.mockImplementation(async () => ({ month: SAMPLE_MONTH, asOfDay: SAMPLE_AS_OF, financeTimeZone: SAMPLE_TIME_ZONE, sources }));
    projectsApi.list.mockReset().mockResolvedValue([{ id: "project-a", name: "Örnek uygulama A", archivedAt: null }] as unknown as Project[]);
    sources = [];
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("names an AdMob source's app, its currency and its Los Angeles day boundary, once", async () => {
    sources = [
      sourceView(
        { id: "admob-a", name: "AdMob · Örnek uygulama A", service: "admob", mode: "server_pull" },
        {
          secret: SAVED_KEY,
          providerLocks: { currency: "EUR", timeZone: "America/Los_Angeles", timeZoneDiffersFromFinance: true },
          providerApp: { appId: APP_ID, appName: "Örnek uygulama A", currency: "EUR" },
        },
      ),
    ];
    await renderPage();
    await waitFor(() => expect(card("admob-a")).not.toBeNull());
    const app = card("admob-a")!.querySelector<HTMLElement>("[data-finance-provider-app]")!;
    expect(app.textContent).toContain(`Uygulama kimliği: ${APP_ID}`);
    expect(app.textContent).toContain("Örnek uygulama A · EUR");
    expect(app.textContent).toContain("Gün sınırı: Los Angeles");
    expect(card("admob-a")?.textContent).toContain("Uygulamanın AdMob reklam geliri, Los Angeles günlerine göre");
    // The generic "Gün sınırı farklı" warning is not repeated on it.
    expect(card("admob-a")?.textContent).not.toContain("Gün sınırı farklı");
  });

  it("asks an AdMob source in Hata to connect with Google again, and says where its access is taken back", async () => {
    sources = [
      sourceView(
        { id: "admob-a", name: "AdMob · Örnek uygulama A", service: "admob", mode: "server_pull" },
        { displayStatus: "error", statusCode: "auth_rejected", secret: SAVED_KEY, providerApp: { appId: APP_ID, appName: null, currency: null } },
      ),
    ];
    financeApi.disconnect.mockImplementation(async () => {
      sources = sources.map((source) => ({ ...source, displayStatus: "not_connected", secret: null, statusCode: null }));
      return sources[0];
    });
    await renderPage();
    await waitFor(() => expect(card("admob-a")).not.toBeNull());
    expect(card("admob-a")?.querySelector("[data-finance-status-line]")?.textContent).toContain("Google'a yeniden bağlan.");
    await act(async () => buttonIn(card("admob-a"), "Bağlantıyı kes")!.click());
    await waitFor(() => expect(card("admob-a")?.textContent).toContain("Google hesabının güvenlik sayfasından bu istemcinin iznini kaldır."));
  });

  it("names a DigitalOcean source's projects, the invoice it replaces, its UTC months and amounts", async () => {
    sources = [digitaloceanSource(), MANUAL];
    await renderPage();
    await waitFor(() => expect(card("do-1")).not.toBeNull());
    const block = card("do-1")!.querySelector<HTMLElement>("[data-finance-do]")!;
    expect([...block.querySelectorAll("[data-finance-do-line]")].map(words)).toEqual([
      "DigitalOcean projeleri: Örnek proje A, Örnek proje B",
      "Yerini aldığı fatura: Sunucular · digitalocean",
      "Ay sınırı: UTC",
      "Kasım 2026 (tahmin): 12,40 $",
      "Ekim 2026 (fatura): 39,80 $",
    ]);
    expect(card("do-1")?.textContent).toContain("Seçilen DigitalOcean projelerinin sunucu gideri");
    expect(card("do-1")?.textContent).not.toContain("Gün sınırı farklı");

    // Without the daily preview, this month's amount comes only with the invoice.
    act(() => root.unmount());
    root = createRoot(container);
    sources = [digitaloceanSource({ estimateAvailable: false, replacesRecurringKey: null }), MANUAL];
    await renderPage();
    await waitFor(() => expect(card("do-1")).not.toBeNull());
    const lines = [...card("do-1")!.querySelectorAll("[data-finance-do-line]")].map(words);
    expect(lines).toContain("Kasım 2026: bu ayın tutarı yalnız faturayla gelir.");
    expect(lines).toContain("Yerini aldığı fatura: yok");
  });

  it("lets the owner change the projects and the replaced invoice among the company's server keys", async () => {
    sources = [digitaloceanSource(), MANUAL];
    financeApi.updateSource.mockImplementation(async (_companyId: string, _sourceId: string, body: { projectNames?: string[]; replacesRecurringKey?: string | null }) => {
      sources = sources.map((source) =>
        source.id === "do-1"
          ? {
              ...source,
              digitalocean: {
                ...source.digitalocean!,
                ...(body.projectNames ? { projectNames: body.projectNames } : {}),
                ...(body.replacesRecurringKey !== undefined ? { replacesRecurringKey: body.replacesRecurringKey } : {}),
              },
            }
          : source,
      );
      return sources[0];
    });
    await renderPage();
    await waitFor(() => expect(card("do-1")).not.toBeNull());
    await act(async () => buttonIn(card("do-1"), "Projeleri ve faturayı değiştir")!.click());
    const form = card("do-1")!.querySelector<HTMLElement>("[data-finance-do-edit]")!;
    const names = form.querySelector<HTMLTextAreaElement>("textarea")!;
    const replaces = form.querySelector<HTMLSelectElement>("select")!;
    expect(names.value).toBe("Örnek proje A\nÖrnek proje B");
    expect([...replaces.options].map((option) => [option.value, option.textContent])).toEqual([
      ["servers:digitalocean", "Sunucular · digitalocean"],
      ["servers:ornek-bulut", "Sunucular · Örnek Bulut"],
      ["", "Hiçbiri"],
    ]);
    expect(replaces.value).toBe("servers:digitalocean");
    // New names pause a working source until Dene and activation; its months are read again with them.
    expect(form.textContent).toContain("Proje adlarını değiştirmek kaynağı durdurur ve Dene'yi sıfırlar");
    expect(form.textContent).toContain("geçmiş aylar yeni adlarla baştan okunur");

    // Only the invoice changed: only it is sent, so the stored "Dene" stays.
    await act(async () => setValue(replaces, "servers:ornek-bulut"));
    await act(async () => buttonIn(form, "Kaydet")!.click());
    await waitFor(() => expect(financeApi.updateSource).toHaveBeenCalledWith("company-1", "do-1", { replacesRecurringKey: "servers:ornek-bulut" }));
    await waitFor(() => expect(card("do-1")?.querySelector("[data-finance-do-edit]")).toBeNull());
    await waitFor(() => expect(words(card("do-1")?.querySelector('[data-finance-do-line="replaces"]'))).toBe("Yerini aldığı fatura: Sunucular · Örnek Bulut"));

    // The names: a wrong list is said at once and cannot be saved; then the new names are sent.
    await act(async () => buttonIn(card("do-1"), "Projeleri ve faturayı değiştir")!.click());
    const again = card("do-1")!.querySelector<HTMLElement>("[data-finance-do-edit]")!;
    await act(async () => setValue(again.querySelector("textarea")!, "Örnek\tproje"));
    expect(again.querySelector('[role="alert"]')?.textContent).toBe(
      "Proje adında sekme ya da görünmeyen bir işaret var; adı DigitalOcean'dan yeniden kopyala.",
    );
    expect(buttonIn(again, "Kaydet")?.disabled).toBe(true);
    await act(async () => setValue(again.querySelector("textarea")!, "Örnek proje C"));
    await act(async () => buttonIn(again, "Kaydet")!.click());
    await waitFor(() => expect(financeApi.updateSource).toHaveBeenLastCalledWith("company-1", "do-1", { projectNames: ["Örnek proje C"] }));
    await waitFor(() => expect(words(card("do-1")?.querySelector('[data-finance-do-line="projects"]'))).toBe("DigitalOcean projeleri: Örnek proje C"));
  });

  it("keeps a refused change open with the code's text", async () => {
    sources = [digitaloceanSource(), MANUAL];
    financeApi.updateSource.mockRejectedValue(new ApiError("Wrong", 409, { error: "Wrong", code: "source_wrong_mode" }));
    await renderPage();
    await waitFor(() => expect(card("do-1")).not.toBeNull());
    await act(async () => buttonIn(card("do-1"), "Projeleri ve faturayı değiştir")!.click());
    const form = card("do-1")!.querySelector<HTMLElement>("[data-finance-do-edit]")!;
    await act(async () => setValue(form.querySelector("select")!, ""));
    await act(async () => buttonIn(form, "Kaydet")!.click());
    await waitFor(() => expect(form.querySelector('[role="alert"]')?.textContent).toBe("Bu işlem bu tür kaynakta yapılamaz."));
    expect(financeApi.updateSource).toHaveBeenCalledWith("company-1", "do-1", { replacesRecurringKey: null });
    expect(container.querySelector('[data-finance-source="do-1"] [data-finance-do-edit]')).not.toBeNull();
  });

  it("says once that a Google sign-in could not be placed, and drops it from the address", async () => {
    await renderPage("/TES/finance/sources?google=state_invalid&month=2026-11");
    await waitFor(() => expect(container.querySelector('[data-finance-google="state_invalid"]')).not.toBeNull());
    const notice = container.querySelector<HTMLElement>('[data-finance-google="state_invalid"]')!;
    expect(notice.getAttribute("role")).toBe("alert");
    expect(notice.textContent).toContain("Bu Google girişi tanınmadı: kullanılmış ya da 10 dakikadan eski.");
    await waitFor(() => expect(search).toBe("?month=2026-11"));
    expect(container.querySelector('[data-finance-google="state_invalid"]')).not.toBeNull();
  });
});
