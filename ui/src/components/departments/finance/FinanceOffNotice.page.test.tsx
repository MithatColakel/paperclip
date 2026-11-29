// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessDeviceSetupView, BusinessSourceView } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { FinanceSourcesPage } from "../../../pages/departments/finance/FinanceSourcesPage";
import { SourceDeviceFlowPage } from "../../../pages/departments/finance/SourceDeviceFlowPage";
import { SourceKeyFlowPage } from "../../../pages/departments/finance/SourceKeyFlowPage";
import {
  SAMPLE_AS_OF,
  SAMPLE_MONTH,
  SAMPLE_TIME_ZONE,
  checkView,
  deviceView,
  financeAccess,
  setupView,
  sourceView,
} from "./finance-test-fixtures";

/**
 * Fork (finance, decision 10 of round 6): while Finance is off, owners see "Finans bu şirkette kapalı" on both setup
 * pages (as on Kaynaklar), and the key page refreshes no history fill, which cannot move while no pull runs; Kaynaklar
 * likewise refreshes no server re-read. Phase 1b: the notice leads to Kurulum ("Finans'ı kur"), which turns Finance on
 * (its own test covers the start and a refused one); here Finance is turned on elsewhere and the queries read again.
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  sources: vi.fn(),
  enable: vi.fn(),
  secretOptions: vi.fn(),
  connect: vi.fn(),
  test: vi.fn(),
  activate: vi.fn(),
  sourceSetup: vi.fn(),
  deviceCandidates: vi.fn(),
  startDeviceSetup: vi.fn(),
  providerDone: vi.fn(),
  recheck: vi.fn(),
  cancelSetup: vi.fn(),
  disconnect: vi.fn(),
}));
const setBreadcrumbs = vi.hoisted(() => vi.fn());

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/DialogContext", () => ({ useDialogActions: () => ({ openNewIssue: vi.fn() }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Örnek şirket" },
    companies: [{ id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" }],
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ADAPTY_B = { id: "adapty-b", name: "Adapty · Örnek uygulama B", service: "adapty", mode: "server_pull" } as const;
const APPLE_A = { id: "apple-a", name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" } as const;
const TESTED_KEY = { configured: true, origin: "created" as const, latestVersion: 1, lastRotatedAt: null, testedVersionMatches: true };

let sources: BusinessSourceView[];
let setup: BusinessDeviceSetupView | null;
let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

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

async function renderAt(entry: string) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/:companyPrefix/finance/sources" element={<FinanceSourcesPage />} />
            <Route path="/:companyPrefix/finance/sources/:sourceId/connect" element={<SourceKeyFlowPage />} />
            <Route path="/:companyPrefix/finance/sources/:sourceId/device-setup" element={<SourceDeviceFlowPage />} />
            <Route path="*" element={<p>other page</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

const notice = () => container.querySelector<HTMLElement>("[data-finance-off]");

/** The notice leads to Kurulum and switches nothing on itself (the phase-1a "Finans'ı aç" is gone). */
function expectSetupLink() {
  const link = notice()?.querySelector<HTMLAnchorElement>("[data-finance-off-setup]");
  expect(link?.textContent).toBe("Finans'ı kur");
  expect(link?.getAttribute("href")).toBe("/TES/finance/setup");
  expect(notice()?.querySelector("button")).toBeNull();
}

/** Finance turned on from Kurulum: the next access read says so, and every finance query is read again. */
async function turnFinanceOnElsewhere() {
  financeApi.access.mockResolvedValue(financeAccess());
  await act(async () => {
    await client.invalidateQueries({ queryKey: ["business-finance"] });
  });
}

describe("Finans › kurulum ekranları, Finans kapalıyken", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    // A connected Adapty source whose history fill still runs, and a device source waiting for its first send.
    sources = [
      sourceView(ADAPTY_B, {
        projectId: "project-b",
        projectName: "Örnek uygulama B",
        secret: TESTED_KEY,
        backfill: { from: "2025-12-01", cursor: "2026-09-08", doneDays: 82, totalDays: 365 },
      }),
      sourceView(APPLE_A, { device: deviceView() }),
    ];
    setup = setupView("active", ["done", "done", "done", "done", "done", "done", "current"], {
      check: checkView(),
      deviceKey: { keyId: "key-1", fingerprint: "a".repeat(64), state: "active" },
    });
    financeApi.access.mockReset().mockResolvedValue(financeAccess({ enabled: false, counts: null }));
    financeApi.sources.mockReset().mockImplementation(async () => ({
      month: SAMPLE_MONTH,
      asOfDay: SAMPLE_AS_OF,
      financeTimeZone: SAMPLE_TIME_ZONE,
      sources,
    }));
    financeApi.sourceSetup.mockReset().mockImplementation(async (_companyId: string, sourceId: string) => ({
      source: sources.find((source) => source.id === sourceId),
      setup,
    }));
    financeApi.enable.mockReset();
    for (const fn of [
      financeApi.secretOptions,
      financeApi.connect,
      financeApi.test,
      financeApi.activate,
      financeApi.deviceCandidates,
      financeApi.startDeviceSetup,
      financeApi.providerDone,
      financeApi.recheck,
      financeApi.cancelSetup,
      financeApi.disconnect,
    ]) {
      fn.mockReset();
    }
    setBreadcrumbs.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("shows the notice on the key page, refreshes no history fill while Finance is off and follows it once on", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await renderAt("/TES/finance/sources/adapty-b/connect");
      await waitFor(() => expect(notice()).not.toBeNull());
      expect(notice()?.getAttribute("role")).toBe("status");
      expect(notice()?.textContent).toContain("Finans bu şirkette kapalı");
      expect(notice()?.textContent).toContain(
        "Anahtarı şimdiden kaydedip deneyebilirsin. Finans kapalıyken Paperclip rakam çekmez; geçmişi doldurma da Finans açılınca başlar.",
      );
      await waitFor(() => expect(container.querySelector("[data-finance-connected]")?.textContent).toContain("365 günün 82 günü tamam"));
      // No pull runs while Finance is off, so the fill cannot move: the card is not read again.
      const whileOff = financeApi.sources.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(31_000);
      });
      expect(financeApi.sources.mock.calls.length).toBe(whileOff);
      expectSetupLink();

      await turnFinanceOnElsewhere();
      await waitFor(() => expect(notice()).toBeNull());
      expect(financeApi.enable).not.toHaveBeenCalled();
      await settle();
      await settle();
      // Finance is on: the fill moves again and the page follows it every 15 seconds.
      const whileOn = financeApi.sources.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(16_000);
      });
      await waitFor(() => expect(financeApi.sources.mock.calls.length).toBeGreaterThan(whileOn));
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the notice on the device setup page, leading to Kurulum while the setup goes on", async () => {
    await renderAt("/TES/finance/sources/apple-a/device-setup");
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()?.textContent).toContain(
      "Kurulumu şimdiden tamamlayabilirsin; cihazın kontrolü de çalışır. Finans kapalıyken cihazın gönderdiği rakamlar kabul edilmez; Finans açılınca cihaz sıradaki gönderiminde eksik günleri de yollar.",
    );
    // The setup itself goes on while Finance is off.
    expect(container.querySelector('[data-finance-step="schedule"]')?.getAttribute("data-step-state")).toBe("current");

    expectSetupLink();
    await turnFinanceOnElsewhere();
    await waitFor(() => expect(notice()).toBeNull());
    expect(financeApi.enable).not.toHaveBeenCalled();
    expect(container.querySelector('[data-finance-step="schedule"]')).not.toBeNull();
  });

  it("refreshes no server re-read on Kaynaklar while Finance is off, and follows it once Finance is on", async () => {
    sources = [{ ...sources[0]!, backfill: null, resend: { from: "2026-11-01", doneDays: 10, totalDays: 26 } }];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await renderAt("/TES/finance/sources");
      await waitFor(() => expect(container.querySelector('[data-finance-resend="progress"]')).not.toBeNull());
      expect(notice()?.textContent).toContain("Kaynakları şimdiden bağlayabilirsin.");
      const whileOff = financeApi.sources.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(31_000);
      });
      expect(financeApi.sources.mock.calls.length).toBe(whileOff);
      expectSetupLink();

      await turnFinanceOnElsewhere();
      await waitFor(() => expect(notice()).toBeNull());
      await settle();
      await settle();
      const whileOn = financeApi.sources.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(16_000);
      });
      await waitFor(() => expect(financeApi.sources.mock.calls.length).toBeGreaterThan(whileOn));
    } finally {
      vi.useRealTimers();
    }
  });
});
