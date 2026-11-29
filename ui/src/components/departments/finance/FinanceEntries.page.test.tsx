// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessEntriesResponse, BusinessLedgerEntryView, BusinessSourceView, Project } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceEntriesPage } from "../../../pages/departments/finance/FinanceEntriesPage";
import { IDS, adaptyEntry, agentCostEntry, ledgerDetail, ledgerEntry, manualServerEntry, sampleAreas } from "./entries-test-fixtures";
import { SAMPLE_AS_OF, SAMPLE_MONTH, SAMPLE_TIME_ZONE, financeAccess, sourceView } from "./finance-test-fixtures";

/**
 * Fork (finance): Kayıtlar (doc §11.1, draft FinansKayitlar): the ledger with its filters, totals, pages and CSV
 * link, a row's panel (history, links, invoice), the virtual AI-cost rows, the voided rows and the refused states.
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  sources: vi.fn(),
  areas: vi.fn(),
  entries: vi.fn(),
  entry: vi.fn(),
  createEntry: vi.fn(),
  voidEntry: vi.fn(),
  fxRates: vi.fn(),
  setFxRates: vi.fn(),
  settings: vi.fn(),
  enable: vi.fn(),
}));
const projectsApi = vi.hoisted(() => ({ list: vi.fn() }));
const roadmapApi = vi.hoisted(() => ({ list: vi.fn() }));
const assetsApi = vi.hoisted(() => ({ uploadImage: vi.fn() }));
const setBreadcrumbs = vi.hoisted(() => vi.fn());

vi.mock("@/api/business-finance", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/business-finance")>();
  return { businessFinanceApi: { ...actual.businessFinanceApi, ...financeApi } };
});
vi.mock("@/api/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/projects")>()),
  projectsApi,
}));
vi.mock("@/api/roadmap", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/roadmap")>()),
  roadmapApi,
}));
vi.mock("@/api/assets", () => ({ assetsApi }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Örnek şirket" },
    companies: [{ id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" }],
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NBSP = " ";
const MINUS = "−";

function sampleSources(): BusinessSourceView[] {
  return [
    sourceView({ id: IDS.sourceAdapty, name: "Adapty · Örnek uygulama A", service: "adapty", mode: "server_pull" }),
    sourceView(
      { id: IDS.sourceApple, name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" },
      { displayStatus: "late", coverage: { daysSoFar: 27, daysWithData: 25, missingDays: ["2026-11-26", "2026-11-27"] } },
    ),
    sourceView(
      { id: IDS.sourceManualExpenses, name: "Sunucu, araç ve abonelik giderleri", service: "manual_expenses", mode: "manual" },
      {
        projectId: null,
        projectName: null,
        reminders: [{ recurringKey: "servers:ornek-sunucu", vendor: "Örnek sunucu", category: "servers", lastEnteredDay: "2026-10-25" }],
      },
    ),
    sourceView(
      { id: IDS.sourceManualIncome, name: "Uygulama içi reklam geliri", service: "manual_income", mode: "manual" },
      { projectId: null, projectName: null },
    ),
    sourceView(
      { id: IDS.sourceInternal, name: "Yapay zekâ ve ajan maliyeti", service: "paperclip_costs", mode: "internal" },
      { projectId: null, projectName: null },
    ),
  ];
}

function sampleRows(): BusinessLedgerEntryView[] {
  return [adaptyEntry(), ledgerEntry({ revision: 2 }), agentCostEntry(), manualServerEntry()];
}

function page(entries: BusinessLedgerEntryView[], overrides: Partial<BusinessEntriesResponse> = {}): BusinessEntriesResponse {
  return {
    month: SAMPLE_MONTH,
    from: "2026-11-01",
    to: SAMPLE_AS_OF,
    totals: { count: entries.length, incomeCents: "21270.0000000", expenseCents: "50850.0000000", estimatedCount: 1, voidedCount: 0 },
    entries,
    nextCursor: null,
    ...overrides,
  };
}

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

async function renderPage(entry = "/TES/finance/entries") {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/:companyPrefix/finance/entries" element={<FinanceEntriesPage />} />
            <Route path="*" element={<p>other page</p>} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

const row = (id: string) => container.querySelector<HTMLButtonElement>(`[data-entry-row="${id}"]`);
const panel = () => container.querySelector<HTMLElement>("[data-entry-panel]");
const summary = () => container.querySelector("[data-entries-summary]")?.textContent ?? "";
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined;
const linkIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("a") ?? [])].find((anchor) => anchor.textContent?.trim() === text) as HTMLAnchorElement | undefined;
const select = (label: string) => container.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
const lastQuery = () => financeApi.entries.mock.calls.at(-1)?.[1];

function chooseOption(element: HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("Finans › Kayıtlar", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.access.mockReset().mockResolvedValue(financeAccess());
    financeApi.sources.mockReset().mockImplementation(async () => ({
      month: SAMPLE_MONTH,
      asOfDay: SAMPLE_AS_OF,
      financeTimeZone: SAMPLE_TIME_ZONE,
      sources: sampleSources(),
    }));
    financeApi.areas.mockReset().mockResolvedValue({ areas: sampleAreas() });
    financeApi.entries.mockReset().mockImplementation(async () => page(sampleRows()));
    financeApi.entry.mockReset().mockImplementation(async (_companyId: string, id: string) => {
      const found = sampleRows().find((item) => item.id === id) ?? ledgerEntry({ id });
      return ledgerDetail(found);
    });
    financeApi.createEntry.mockReset();
    financeApi.voidEntry.mockReset();
    financeApi.fxRates.mockReset().mockResolvedValue({ rates: [] });
    financeApi.setFxRates.mockReset();
    financeApi.settings.mockReset();
    financeApi.enable.mockReset();
    projectsApi.list.mockReset().mockResolvedValue([
      { id: IDS.projectA, name: "Örnek uygulama A", archivedAt: null },
      { id: IDS.projectB, name: "Örnek uygulama B", archivedAt: null },
    ] as unknown as Project[]);
    roadmapApi.list.mockReset().mockResolvedValue({ companyId: "company-1", items: [], unassignedOpenTasks: [] });
    assetsApi.uploadImage.mockReset();
    setBreadcrumbs.mockReset();
    location = "";
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("shows the Kayıtlar tab, the totals of the whole filter and every row with its source and status", async () => {
    await renderPage();
    await waitFor(() => expect(row(IDS.entryApple)).not.toBeNull());

    expect(container.querySelector("h1")?.textContent).toBe("Finans");
    expect(container.textContent).toContain("Para defteri: giren ve çıkan her kayıt");
    const tab = container.querySelector('[data-finance-tab="entries"]');
    expect(tab?.getAttribute("aria-current")).toBe("page");
    expect(financeApi.entries).toHaveBeenCalledWith("company-1", {});

    expect(summary()).toContain("Kasım 2026: 4 kayıt");
    expect(summary()).toContain(`gelir 213${NBSP}$`);
    expect(summary()).toContain(`gider 509${NBSP}$`);
    expect(container.querySelector("[data-entries-estimated]")?.textContent).toBe("1 kayıt tahmini");
    expect(container.querySelector("[data-entries-shown]")?.textContent).toBe("En yeni 4 kayıt gösteriliyor");

    const apple = row(IDS.entryApple)!;
    expect(apple.getAttribute("aria-pressed")).toBe("false");
    expect(apple.querySelector("[data-entry-type]")?.textContent).toBe("Gider");
    expect(apple.querySelector("[data-entry-amount]")?.textContent).toBe(`${MINUS}38,20${NBSP}$`);
    expect(apple.textContent).toContain("Apple Ads · Örnek uygulama A");
    expect(apple.textContent).toContain("Körfez ülkeleri");
    expect(apple.textContent).toContain("cihaz gönderir · her sabah 05:00 UTC");
    expect(apple.textContent).toContain("düzeltildi");
    expect(apple.querySelector("[data-entry-status]")?.textContent).toBe("Tahmini");

    const adapty = row(IDS.entryAdapty)!;
    expect(adapty.querySelector("[data-entry-type]")?.textContent).toBe("Gelir");
    expect(adapty.querySelector("[data-entry-amount]")?.textContent).toBe(`+212,70${NBSP}$`);
    expect(adapty.textContent).toContain("Müşterilerin ödediği");
    expect(adapty.textContent).toContain("Yeni abonelik · reklamla");
    expect(adapty.textContent).toContain("Paperclip çeker · her sabah 07:00");

    const agent = row("agent-cost:2026-11-26")!;
    expect(agent.textContent).toContain("Yapay zekâ ve ajanlar");
    expect(agent.textContent).toContain("Ajan çalışmaları · günlük toplam");
    expect(agent.textContent).toContain("Paperclip (otomatik)");
    expect(agent.querySelector("[data-entry-status]")?.textContent).toBe("Kesin");

    const server = row(IDS.entryServer)!;
    expect(server.textContent).toContain("Sunucular");
    expect(server.textContent).toContain("Örnek sunucu · Kasım sunucu ücreti");
    expect(server.textContent).toContain("Elle · Sahip");
    expect(server.textContent).toContain("fatura bekliyor");
    expect(server.textContent).toContain("Ortak");

    // Nothing is selected until a row is picked; the ledger rule closes the page.
    expect(container.querySelector("[data-entries-no-selection]")?.textContent).toContain("Seçili kayıt yok");
    expect(container.textContent).toContain("Kayıtlar silinmez; düzeltme yeni bir kayıtla yapılır, eskisi görünür kalır.");
    expect(container.textContent).not.toContain("Değerler örnektir");
  });

  it("sends each filter to the server, keeps it in the address and exports the same filter as CSV", async () => {
    await renderPage();
    await waitFor(() => expect(row(IDS.entryApple)).not.toBeNull());

    const kinds = container.querySelector('[role="radiogroup"][aria-label="Tür"]');
    await act(async () => buttonIn(kinds, "Gider")!.click());
    await waitFor(() => expect(lastQuery()).toEqual({ direction: "expense" }));
    expect(location).toContain("kind=expense");

    await act(async () => chooseOption(select("Alan ya da kalem"), `area:${IDS.areaAppleA}`));
    await waitFor(() => expect(lastQuery()).toEqual({ direction: "expense", areaId: IDS.areaAppleA, includeAgentCost: "false" }));
    // Archived areas stay in the list for older rows.
    expect([...select("Alan ya da kalem").options].map((option) => option.textContent)).toContain("Eski alan (arşivde)");

    await act(async () => chooseOption(select("Alan ya da kalem"), "line:tools"));
    await act(async () => chooseOption(select("Ürün"), "shared"));
    await waitFor(() =>
      expect(lastQuery()).toEqual({ direction: "expense", category: "tools,subscriptions", projectId: "shared", includeAgentCost: "false" }),
    );

    const csv = container.querySelector<HTMLAnchorElement>("[data-entries-csv]")!;
    expect(csv.getAttribute("href")).toBe(
      "/api/companies/company-1/business-finance/entries?direction=expense&category=tools%2Csubscriptions&projectId=shared&includeAgentCost=false&format=csv",
    );
    expect(csv.hasAttribute("download")).toBe(true);

    await act(async () => chooseOption(select("Alan ya da kalem"), ""));
    await act(async () => buttonIn(kinds, "Tümü")!.click());
    await act(async () => chooseOption(select("Ürün"), ""));
    const sourceOptions = [...select("Kaynak").options].map((option) => option.textContent);
    expect(sourceOptions).toEqual([
      "Kaynak: tümü",
      "Adapty · Örnek uygulama A",
      "Apple Ads · Örnek uygulama A",
      "Elle girilen giderler",
      "Elle girilen gelirler",
      "Paperclip (otomatik)",
    ]);
    await act(async () => chooseOption(select("Kaynak"), IDS.sourceInternal));
    await waitFor(() => expect(lastQuery()).toEqual({ sourceId: IDS.sourceInternal }));
    await act(async () => chooseOption(select("Kaynak"), IDS.sourceApple));
    await waitFor(() => expect(lastQuery()).toEqual({ sourceId: IDS.sourceApple, includeAgentCost: "false" }));

    const estimated = container.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Yalnız tahmini olanlar"]')!;
    await act(async () => estimated.click());
    await waitFor(() => expect(lastQuery()).toEqual({ sourceId: IDS.sourceApple, estimatedOnly: "true", includeAgentCost: "false" }));
    expect(location).toContain("estimated=1");
    const voided = container.querySelector<HTMLButtonElement>('[role="switch"][aria-label="İptal edilenleri de göster"]')!;
    await act(async () => voided.click());
    await waitFor(() => expect(lastQuery()).toMatchObject({ includeVoided: "true" }));
  });

  it("reads the filters of a shared address", async () => {
    await renderPage(`/TES/finance/entries?month=2026-10&kind=income&product=${IDS.projectB}`);
    await waitFor(() => expect(financeApi.entries).toHaveBeenCalled());
    expect(lastQuery()).toEqual({ month: "2026-10", direction: "income", projectId: IDS.projectB, includeAgentCost: "false" });
    expect(financeApi.sources).toHaveBeenCalledWith("company-1", "2026-10");
  });

  it("lists only the rows priced with a last-known rate from the attention item's link, and lets the filter go (review 1b #16)", async () => {
    await renderPage("/TES/finance/entries?month=2026-10&fxEstimated=1");
    await waitFor(() => expect(financeApi.entries).toHaveBeenCalled());
    expect(lastQuery()).toEqual({ month: "2026-10", fxEstimatedOnly: "true", includeAgentCost: "false" });
    const toggle = container.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Yalnız son bilinen kurla çevrilenler"]');
    expect(toggle?.getAttribute("aria-checked")).toBe("true");
    await act(async () => toggle!.click());
    await waitFor(() => expect(lastQuery()).toEqual({ month: "2026-10" }));
    expect(location).not.toContain("fxEstimated");
    expect(container.querySelector("[data-entries-fx-estimated]")).toBeNull();
  });

  it("pages with the server's cursor and comes back to the newest rows", async () => {
    financeApi.entries.mockImplementation(async (_companyId: string, query: { cursor?: string }) =>
      query.cursor === "c-2"
        ? page([manualServerEntry(), agentCostEntry("2026-11-24")], { totals: { count: 5, incomeCents: "0.0000000", expenseCents: "0.0000000", estimatedCount: 0, voidedCount: 0 } })
        : page([adaptyEntry(), ledgerEntry(), agentCostEntry()], {
            nextCursor: "c-2",
            totals: { count: 5, incomeCents: "0.0000000", expenseCents: "0.0000000", estimatedCount: 0, voidedCount: 0 },
          }),
    );
    await renderPage();
    await waitFor(() => expect(row(IDS.entryApple)).not.toBeNull());
    const pages = container.querySelector('nav[aria-label="Sayfalar"]')!;
    expect(pages.textContent).toContain("5 kaydın en yenileri · sıralama: önce en yeni");
    expect(buttonIn(pages, "Daha yeni")?.disabled).toBe(true);

    await act(async () => buttonIn(pages, "Daha eski")!.click());
    await waitFor(() => expect(row(IDS.entryServer)).not.toBeNull());
    expect(lastQuery()).toEqual({ cursor: "c-2" });
    expect(container.querySelector("[data-entries-shown]")?.textContent).toBe("4–5. kayıtlar gösteriliyor");
    const second = container.querySelector('nav[aria-label="Sayfalar"]')!;
    expect(second.textContent).toContain("Sayfa 2 · toplam 5 kayıt");
    expect(buttonIn(second, "Daha eski")?.disabled).toBe(true);

    await act(async () => buttonIn(second, "Daha yeni")!.click());
    await waitFor(() => expect(row(IDS.entryApple)).not.toBeNull());
    expect(container.querySelector("[data-entries-shown]")?.textContent).toBe("En yeni 3 kayıt gösteriliyor");

    // Another filter starts again at the newest rows, never with the cursor of the old one.
    await act(async () => buttonIn(container.querySelector('nav[aria-label="Sayfalar"]'), "Daha eski")!.click());
    await waitFor(() => expect(row(IDS.entryServer)).not.toBeNull());
    await act(async () => buttonIn(container.querySelector('[role="radiogroup"][aria-label="Tür"]'), "Gider")!.click());
    await waitFor(() => expect(lastQuery()).toEqual({ direction: "expense" }));
    expect(financeApi.entries.mock.calls.map((call) => call[1])).not.toContainEqual({ direction: "expense", cursor: "c-2" });
    await waitFor(() => expect(container.querySelector("[data-entries-shown]")?.textContent).toBe("En yeni 3 kayıt gösteriliyor"));
  });

  it("opens a corrected source row's panel with its history, what it belongs to and where its figures come from", async () => {
    financeApi.entry.mockImplementation(async () =>
      ledgerDetail(ledgerEntry({ revision: 2 }), {
        history: [{ at: "2026-11-27T02:10:00.000Z", amountCents: "3690.0000000", usdCents: "3690.0000000", batchKey: "b1" }],
        links: {
          areaBudget: { month: "2026-11", planCents: "450000.0000000", spentCents: "418000.0000000" },
          pnlLine: { group: "marketing", label: "Pazarlama", monthCents: "642000.0000000" },
        },
      }),
    );
    await renderPage();
    await waitFor(() => expect(row(IDS.entryApple)).not.toBeNull());
    await act(async () => row(IDS.entryApple)!.click());
    await waitFor(() => expect(panel()?.querySelector("[data-entry-change]")).not.toBeNull());

    expect(location).toContain(`entry=${IDS.entryApple}`);
    expect(row(IDS.entryApple)?.getAttribute("aria-pressed")).toBe("true");
    expect(financeApi.entry).toHaveBeenCalledWith("company-1", IDS.entryApple);
    const box = panel()!;
    expect(box.querySelector("h2")?.textContent).toBe("Apple Ads · Örnek uygulama A · Körfez ülkeleri");
    expect(box.textContent).toContain("26 Kas · Reklam harcaması · Örnek uygulama A · AE · kaynak: Apple Ads · Örnek uygulama A");
    const change = box.querySelector("[data-entry-change]")!.textContent;
    expect(change).toContain(`İlk gelen değer${MINUS}36,90${NBSP}$`);
    expect(change).toContain(`Düzeltilmiş değer${MINUS}38,20${NBSP}$`);
    expect(change).toContain(`Fark 1,30${NBSP}$.`);
    expect(box.querySelector('[data-entry-history="point-0"]')?.textContent).toContain("İlk geldi");
    expect(box.querySelector('[data-entry-history="point-1"]')?.textContent).toContain("Düzeltildi");
    expect(box.textContent).toContain(`Raporlarda geçerli olan son değerdir: ${MINUS}38,20${NBSP}$.`);
    // The source is late: its missing days are named.
    expect(box.textContent).toContain("Bu kaynak gecikti: 26–27 Kas verisi henüz gelmedi");
    expect(box.textContent).toContain(`Kasım 2026 bütçesi 4.500${NBSP}$ · 4.180${NBSP}$ harcandı`);
    expect(box.textContent).toContain("Gider › Pazarlama");
    expect(box.textContent).toContain(`(Kasım 2026: 6.420${NBSP}$)`);
    const sourceLinks = [...box.querySelectorAll("a")].filter((anchor) => anchor.textContent?.trim() === "Apple Ads · Örnek uygulama A");
    expect(sourceLinks.map((anchor) => anchor.getAttribute("href"))).toContain("/TES/finance/sources");
    expect(linkIn(box, "Kaynaklar'da gör")?.getAttribute("href")).toBe("/TES/finance/sources");
    expect(box.textContent).toContain("Bu kayıt kaynaktan kendiliğinden geldi; fatura eki gerekmez.");
    expect(buttonIn(box, "Düzeltme kaydı ekle")).toBeDefined();
  });

  it("shows a virtual AI-cost row from the list alone: no detail request and nothing to correct", async () => {
    await renderPage();
    await waitFor(() => expect(row("agent-cost:2026-11-26")).not.toBeNull());
    await act(async () => row("agent-cost:2026-11-26")!.click());
    await waitFor(() => expect(panel()).not.toBeNull());
    const box = panel()!;
    expect(financeApi.entry).not.toHaveBeenCalled();
    expect(box.textContent).toContain("Kendiliğinden eklendi");
    expect(box.textContent).toContain("Paperclip, 26 Kas günündeki ajan çalışmalarının toplamını kendi kaydından okur");
    expect(linkIn(box, "Ajan maliyetini aç")?.getAttribute("href")).toBe("/TES/costs");
    expect(buttonIn(box, "Düzeltme kaydı ekle")).toBeUndefined();
    expect(box.textContent).toContain("Bu satır saklanmaz");
  });

  it("offers a typed row's missing invoice through a correction entry", async () => {
    await renderPage();
    await waitFor(() => expect(row(IDS.entryServer)).not.toBeNull());
    await act(async () => row(IDS.entryServer)!.click());
    await waitFor(() => expect(panel()?.textContent).toContain("Fatura eklenmedi"));
    const box = panel()!;
    expect(box.textContent).toContain("Elle girildi");
    expect(box.textContent).toContain("Sahip girdi.");
    expect(box.textContent).toContain("Fatura gelince");
    expect(box.textContent).toContain("Her ay tekrarlanan gider: her ayın 25'inde hatırlatılır.");
    expect(box.textContent).toContain("Pazarlama bütçesinden düşmez");
    await act(async () => buttonIn(box, "Fatura ekle")!.click());
    await waitFor(() => expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain("Düzeltme kaydı ekle"));
    expect(document.body.querySelector("[data-entry-original]")?.textContent).toContain(`25 Kas · Sunucular · ${MINUS}412,00${NBSP}$`);
  });

  it("shows a voided row with its reason and opens the row that replaced it", async () => {
    const voided = manualServerEntry({
      id: IDS.entryVoided,
      voidedAt: "2026-11-26T09:00:00.000Z",
      voidReason: "Tutar yanlış girildi",
      replacedByEntryId: IDS.entryReplacement,
    });
    const replacement = manualServerEntry({ id: IDS.entryReplacement, entryKind: "replacement", replacesEntryId: IDS.entryVoided, certainty: "final", effectiveCertainty: "final" });
    financeApi.entries.mockImplementation(async () => page([voided, replacement], { totals: { count: 1, incomeCents: "0.0000000", expenseCents: "41200.0000000", estimatedCount: 0, voidedCount: 1 } }));
    financeApi.entry.mockImplementation(async (_companyId: string, id: string) => ledgerDetail(id === IDS.entryVoided ? voided : replacement));
    await renderPage(`/TES/finance/entries?voided=1&entry=${IDS.entryVoided}`);
    await waitFor(() => expect(panel()?.querySelector("[data-entry-voided]")).not.toBeNull());
    await waitFor(() => expect(row(IDS.entryVoided)).not.toBeNull());
    expect(lastQuery()).toEqual({ includeVoided: "true" });
    expect(container.querySelector("[data-entries-voided]")?.textContent).toBe("1 kayıt iptal edildi");
    expect(row(IDS.entryVoided)?.querySelector("[data-entry-status]")?.textContent).toBe("İptal edildi");
    expect(row(IDS.entryReplacement)?.querySelector("[data-entry-type]")?.textContent).toBe("Düzeltme");
    const banner = panel()!.querySelector("[data-entry-voided]")!;
    expect(banner.textContent).toContain("Bu kayıt 26 Kas tarihinde iptal edildi; hiçbir toplamda sayılmaz.");
    expect(banner.textContent).toContain("Neden: Tutar yanlış girildi");
    expect(buttonIn(panel(), "Düzeltme kaydı ekle")).toBeUndefined();
    await act(async () => buttonIn(banner, "Yerine geçen kaydı aç")!.click());
    await waitFor(() => expect(location).toContain(`entry=${IDS.entryReplacement}`));
    await waitFor(() => expect(panel()?.getAttribute("data-entry-panel")).toBe(IDS.entryReplacement));
    expect(panel()?.textContent).toContain("Düzeltme kaydı olarak girildi");
  });

  it("says why the ledger, a row's details or the side lists could not be read, and retries", async () => {
    financeApi.entries.mockRejectedValueOnce(new ApiError("Owner", 403, { error: "Owner", code: "business_finance_owner_required" }));
    financeApi.sources.mockRejectedValue(new ApiError("Down", 500, { error: "Down" }));
    financeApi.entry.mockRejectedValue(new ApiError("Missing", 404, { error: "Missing", code: "not_found" }));
    await renderPage(`/TES/finance/entries?entry=${IDS.entryApple}`);
    await waitFor(() => expect(container.textContent).toContain("Kayıtlar açılamadı."));
    expect(container.textContent).toContain("Bunu yalnız şirketin sahibi yapabilir.");
    expect(container.textContent).toContain("Kaynak listesi okunamadı; dönem seçimi ve kaynak süzgeci eksik görünebilir. Neden: İstek tamamlanamadı (hata 500).");

    await act(async () => buttonIn(container, "Tekrar dene")!.click());
    await waitFor(() => expect(row(IDS.entryApple)).not.toBeNull());
    await waitFor(() => expect(panel()?.textContent).toContain("Kaydın ayrıntıları okunamadı: Aranan kayıt bulunamadı."));
  });

  it("empties to a clear-filters hint or to Gider gir, and opens the entry dialog from the address", async () => {
    financeApi.entries.mockImplementation(async () => page([], { totals: { count: 0, incomeCents: "0.0000000", expenseCents: "0.0000000", estimatedCount: 0, voidedCount: 0 } }));
    await renderPage("/TES/finance/entries?kind=corrections&estimated=1");
    await waitFor(() => expect(container.querySelector('[data-entries-empty="filtered"]')).not.toBeNull());
    expect(container.textContent).toContain("Bu süzgeçlere uyan kayıt yok");
    await act(async () => buttonIn(container.querySelector("[data-entries-empty]"), "Süzgeçleri temizle")!.click());
    await waitFor(() => expect(container.querySelector('[data-entries-empty="month"]')).not.toBeNull());
    expect(location).toBe("/TES/finance/entries");
    expect(container.textContent).toContain("Bu dönemde kayıt yok");

    await act(async () => buttonIn(container.querySelector("[data-entries-empty]"), "Gider gir")!.click());
    await waitFor(() => expect(document.body.querySelector('[role="dialog"]')).not.toBeNull());
    expect(location).toBe("/TES/finance/entries?new=expense");
    await act(async () => buttonIn(document.body.querySelector('[role="dialog"]'), "Vazgeç")!.click());
    await waitFor(() => expect(location).toBe("/TES/finance/entries"));
  });

  it("opens the income dialog from Kaynaklar's link and a reminder's expense prefilled", async () => {
    await renderPage("/TES/finance/entries?new=income");
    await waitFor(() => expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain("Gelir gir"));
    act(() => root.unmount());
    root = createRoot(container);
    document.body.innerHTML = "";
    document.body.appendChild(container);

    await renderPage("/TES/finance/entries?new=expense&recurringKey=servers:ornek-sunucu");
    await waitFor(() => {
      const dialog = document.body.querySelector('[role="dialog"]');
      expect(dialog?.querySelector<HTMLInputElement>('input[id$="-vendor"]')?.value).toBe("Örnek sunucu");
    });
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('[role="radio"][data-choice="servers"]')?.getAttribute("aria-checked")).toBe("true");
    expect(dialog.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("true");
  });

  it("tells an owner that Finance is off and still lists the ledger", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ enabled: false, counts: null }));
    await renderPage();
    await waitFor(() => expect(row(IDS.entryApple)).not.toBeNull());
    expect(container.querySelector("[data-finance-off]")?.textContent).toContain(
      "Kayıtları şimdiden görebilir ve elle girebilirsin.",
    );
  });
});
