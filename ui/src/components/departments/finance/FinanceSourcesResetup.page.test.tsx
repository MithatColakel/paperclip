// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessDeviceSetupView, BusinessSourceView } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceSourcesPage } from "../../../pages/departments/finance/FinanceSourcesPage";
import { SAMPLE_AS_OF, SAMPLE_MONTH, SAMPLE_TIME_ZONE, deviceView, financeAccess, setupView, sourceView } from "./finance-test-fixtures";

/**
 * Fork (finance, decision 2 of round 6): during a re-setup (an open setup that has not activated its key, beside a key
 * of an earlier setup) a Kaynaklar card offers no "Tekrar kontrol et": once the new setup reported its keys the server
 * would check the new key, not the connection that still sends. The card says a new setup runs and links to the setup
 * page, where the new key is checked.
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
}));
const openNewIssue = vi.hoisted(() => vi.fn());
const setBreadcrumbs = vi.hoisted(() => vi.fn());

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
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

const KEEPS_SENDING =
  "Yeni bir kurulum sürüyor; yeni anahtarın kontrolü kurulum ekranında yapılır. Şu anki bağlantı, yeni anahtar kontrolü geçene dek göndermeye devam ediyor.";
const RESETUP = "Yeni bir kurulum sürüyor; yeni anahtarın kontrolü kurulum ekranında yapılır.";

let sources: BusinessSourceView[];
/** The open setup `GET /sources/:id/setup` returns, per source. */
let openSetups: Record<string, BusinessDeviceSetupView>;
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

async function renderPage() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/TES/finance/sources"]}>
          <Routes>
            <Route path="/:companyPrefix/finance/sources" element={<FinanceSourcesPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

const card = (id: string) => container.querySelector<HTMLElement>(`[data-finance-source="${id}"]`);
const statusLine = (id: string) => card(id)?.querySelector("[data-finance-status-line]")?.textContent ?? "";
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined;

describe("Finans › Kaynaklar, yeniden kurulum sürerken", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    sources = [
      // A working device source whose re-setup reported its new keys.
      sourceView(
        { id: "apple-a", name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" },
        { device: deviceView(), openSetupId: "setup-a2", lastSuccessAt: "2020-11-25T02:08:00.000Z", lastDataDay: "2026-11-24" },
      ),
      // A source a failed re-check stopped (Hata, D2), with a re-setup still waiting for its device.
      sourceView(
        { id: "apple-s", name: "Apple Ads · Örnek uygulama S", service: "apple_ads", mode: "device_push" },
        {
          projectId: "project-s",
          projectName: "Örnek uygulama S",
          displayStatus: "error",
          statusCode: "scope_too_broad",
          openSetupId: "setup-s2",
          lastSuccessAt: "2020-11-24T02:08:00.000Z",
          device: deviceView({ keyState: "pending" }),
        },
      ),
    ];
    openSetups = {
      "apple-a": setupView("keys_reported", ["done", "done", "done", "current"], { id: "setup-a2" }),
      "apple-s": setupView("task_queued", ["done", "current"], { id: "setup-s2" }),
    };
    financeApi.access.mockReset().mockResolvedValue(financeAccess());
    financeApi.sources.mockReset().mockImplementation(async () => ({
      month: SAMPLE_MONTH,
      asOfDay: SAMPLE_AS_OF,
      financeTimeZone: SAMPLE_TIME_ZONE,
      sources,
    }));
    financeApi.sourceSetup.mockReset().mockImplementation(async (_companyId: string, sourceId: string) => ({
      source: sources.find((source) => source.id === sourceId),
      setup: openSetups[sourceId] ?? null,
    }));
    financeApi.recheck.mockReset().mockImplementation(async (_companyId: string, setupId: string) => ({ ...openSetups["apple-a"]!, id: setupId }));
    for (const fn of [financeApi.disconnect, financeApi.enable, financeApi.createSource, financeApi.resend]) fn.mockReset();
    openNewIssue.mockReset();
    setBreadcrumbs.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("offers no Tekrar kontrol et during a re-setup and links to the setup page, where the new key is checked", async () => {
    await renderPage();
    const note = (id: string) => card(id)?.querySelector<HTMLElement>("[data-finance-resetup]") ?? null;
    await waitFor(() => expect(note("apple-a")).not.toBeNull());
    await waitFor(() => expect(note("apple-s")).not.toBeNull());
    // The working key keeps sending meanwhile; the stopped one does not.
    expect(note("apple-a")?.getAttribute("role")).toBe("status");
    expect(note("apple-a")?.textContent).toBe(`${KEEPS_SENDING} Kurulum ekranını aç`);
    expect(note("apple-a")?.querySelector("a")?.getAttribute("href")).toBe("/TES/finance/sources/apple-a/device-setup");
    expect(note("apple-s")?.textContent).toBe(`${RESETUP} Kurulum ekranını aç`);
    expect(note("apple-s")?.querySelector("a")?.getAttribute("href")).toBe("/TES/finance/sources/apple-s/device-setup");
    for (const id of ["apple-a", "apple-s"]) expect(buttonIn(card(id), "Tekrar kontrol et"), id).toBeUndefined();
    // The card still says what it said: working, or stopped with what to fix.
    expect(card("apple-a")?.querySelector("[data-finance-status]")?.textContent).toBe("Bağlı");
    expect(statusLine("apple-s")).toContain("Gönderim durdu · Apple'ın listesinde kullanıcının rolü görünmüyor: Apple Ads'te kullanıcıya bir API rolü ver ve tekrar kontrol et.");
    expect(financeApi.sourceSetup).toHaveBeenCalledWith("company-1", "apple-a");
    expect(financeApi.sourceSetup).toHaveBeenCalledWith("company-1", "apple-s");
    expect(financeApi.recheck).not.toHaveBeenCalled();

    // The new key passed its check (the setup activated): the card checks the connection again from here.
    openSetups = { ...openSetups, "apple-a": setupView("active", ["done", "done", "done", "done", "done", "done", "current"], { id: "setup-a2" }) };
    await act(async () => {
      await client.invalidateQueries();
    });
    await waitFor(() => expect(buttonIn(card("apple-a"), "Tekrar kontrol et")).toBeDefined());
    expect(note("apple-a")).toBeNull();
    await act(async () => buttonIn(card("apple-a"), "Tekrar kontrol et")!.click());
    await waitFor(() => expect(financeApi.recheck).toHaveBeenCalledWith("company-1", "setup-a2"));
    // The stopped source's re-setup still runs.
    expect(note("apple-s")).not.toBeNull();
    expect(buttonIn(card("apple-s"), "Tekrar kontrol et")).toBeUndefined();
  });

  it("says when the open setup could not be read, and offers nothing until it can", async () => {
    financeApi.sourceSetup.mockRejectedValue(new ApiError("Boom", 500, { error: "Boom" }));
    await renderPage();
    await waitFor(() =>
      expect(card("apple-a")?.querySelector('[role="alert"]')?.textContent).toBe(
        "Kurulumun durumu okunamadı: İstek tamamlanamadı (hata 500). Biraz sonra tekrar dene.",
      ),
    );
    expect(buttonIn(card("apple-a"), "Tekrar kontrol et")).toBeUndefined();
    expect(card("apple-a")?.querySelector("[data-finance-resetup]")).toBeNull();
    expect(financeApi.recheck).not.toHaveBeenCalled();
  });

  it("reads no setup for a viewer who cannot re-check", async () => {
    financeApi.access.mockResolvedValue(financeAccess({ role: "marketing_decider", tabs: ["sources"] }));
    await renderPage();
    await waitFor(() => expect(card("apple-a")).not.toBeNull());
    await settle();
    expect(financeApi.sourceSetup).not.toHaveBeenCalled();
    expect(card("apple-a")?.querySelector("[data-finance-resetup]")).toBeNull();
  });
});
