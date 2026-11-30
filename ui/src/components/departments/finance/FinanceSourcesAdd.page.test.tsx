// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { FinanceSourcesPage } from "../../../pages/departments/finance/FinanceSourcesPage";
import { SAMPLE_AS_OF, SAMPLE_MONTH, SAMPLE_TIME_ZONE, financeAccess, sourceView } from "./finance-test-fixtures";

/**
 * Fork (finance, owner request 2026-11-30): Kaynaklar opened with `?add=<service>` (an optional connection's "Bağla" in
 * the marketing room, an approved request that has no source yet) opens "Kaynak ekle" on that service, with its "Nasıl
 * bağlanır?" guide, once; a service Finans cannot add opens nothing (doc §7.7).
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

let container: HTMLDivElement;
let root: Root;
let search = "";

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

function SearchProbe() {
  search = useLocation().search;
  return null;
}

async function renderPage(path: string) {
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

const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');

describe("Finans › Kaynaklar, ?add=", () => {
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
    financeApi.sources.mockResolvedValue({ month: SAMPLE_MONTH, asOfDay: SAMPLE_AS_OF, financeTimeZone: SAMPLE_TIME_ZONE, sources: [] });
    projectsApi.list.mockReset().mockResolvedValue([{ id: "project-a", name: "Örnek uygulama A", archivedAt: null }] as unknown as Project[]);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("opens Kaynak ekle on the named service with its guide, once", async () => {
    await renderPage("/TES/finance/sources?add=appsflyer&month=2026-11");
    await waitFor(() => expect(dialog()).not.toBeNull());
    const checked = dialog()!.querySelector('[role="radio"][aria-checked="true"]');
    expect(checked?.textContent).toContain("AppsFlyer");
    expect(dialog()!.querySelector("[data-connection-guide]")?.getAttribute("data-connection-guide")).toBe("appsflyer");
    expect(dialog()!.querySelector("[data-finance-app-id]")).not.toBeNull();
    // The address drops `add` (and keeps the month), so closing the dialog keeps it closed.
    await waitFor(() => expect(search).toBe("?month=2026-11"));
    const close = [...dialog()!.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Vazgeç")!;
    await act(async () => close.click());
    await waitFor(() => expect(dialog()).toBeNull());
    await settle();
    expect(dialog()).toBeNull();
    expect(financeApi.createSource).not.toHaveBeenCalled();
  });

  it("opens nothing for a service Finans cannot add", async () => {
    await renderPage("/TES/finance/sources?add=meta_ads");
    await settle();
    expect(dialog()).toBeNull();
  });

  // Connecting is optional: a source nobody connected raises no banner, no coloured count and no alert.
  it("raises no warning for a source never connected", async () => {
    financeApi.sources.mockResolvedValue({
      month: SAMPLE_MONTH,
      asOfDay: SAMPLE_AS_OF,
      financeTimeZone: SAMPLE_TIME_ZONE,
      sources: [sourceView({ id: "af-a", name: "AppsFlyer · Örnek uygulama A", service: "appsflyer", mode: "server_pull" }, { displayStatus: "not_connected" })],
    });
    await renderPage("/TES/finance/sources");
    await waitFor(() => expect(container.querySelector('[data-finance-source="af-a"]')).not.toBeNull());
    expect(container.querySelector("[data-finance-banner]")).toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector('[data-finance-source="af-a"] [data-finance-status="not_connected"]')?.textContent).toBe("Bağlı değil");
    const offTile = container.querySelector<HTMLElement>('[data-finance-tile="off"]')!;
    expect(offTile.textContent).toContain("AppsFlyer · Örnek uygulama A");
    expect([...offTile.querySelectorAll<HTMLElement>("span")].some((span) => span.style.color !== "")).toBe(false);
  });
});
