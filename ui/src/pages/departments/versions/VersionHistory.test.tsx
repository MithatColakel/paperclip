// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ProductVersionHistoryResponse, VersionHistoryRelease } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { VersionHistory } from "../VersionHistory";
import { defaultStoreLocale, isProjectId, isStorePlatform, moreUpcoming, releaseDay } from "./version-history-model";

const companyState = vi.hoisted(() => ({
  selectedCompanyId: "company-1" as string | null,
  companies: [{ id: "company-1", issuePrefix: "TES", name: "Test" }],
  setSelectedCompanyId: vi.fn(),
}));
const setBreadcrumbs = vi.hoisted(() => vi.fn());
const departmentsApi = vi.hoisted(() => ({ list: vi.fn(), decisionCenter: vi.fn() }));
const releasesApi = vi.hoisted(() => ({ versionHistory: vi.fn() }));

vi.mock("@/context/CompanyContext", () => ({ useCompany: () => companyState }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/api/departments", () => ({ departmentsApi }));
vi.mock("@/api/releases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/releases")>()),
  releasesApi,
}));
vi.mock("@/lib/router", async () => ({
  ...(await import("react-router-dom")),
  useActiveCompanyPrefix: () => "TES",
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROJECT_ID = "6a1f2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b";

function released(overrides: Partial<VersionHistoryRelease> & { id: string; label: string }): VersionHistoryRelease {
  return {
    title: `Alpha app ${overrides.label}`,
    versionLabel: `Alpha app iOS ${overrides.label}`,
    platform: "ios",
    status: "released",
    releasedAt: "2026-11-20T09:00:00.000Z",
    targetDate: null,
    summary: null,
    issueCount: 3,
    internalNote: null,
    storeNotes: [],
    ...overrides,
  };
}

function history(overrides: Partial<ProductVersionHistoryResponse> = {}): ProductVersionHistoryResponse {
  return {
    companyId: "company-1",
    project: { id: PROJECT_ID, name: "Alpha app", department: { id: "room-tech", key: "teknoloji", name: "Tech room", color: null } },
    released: [
      released({
        id: "r508",
        label: "5.0.8",
        internalNote: { body: "Ne değişti\n- Restore fixed. (TES-1)", updatedAt: "2026-11-20T08:00:00.000Z" },
        storeNotes: [
          { locale: "en-US", body: "Restore shows in full.", status: "approved", approvedAt: "2026-11-19T10:00:00.000Z" },
          { locale: "tr", body: "Restore tam görünüyor.", status: "approved", approvedAt: "2026-11-19T10:00:00.000Z" },
          { locale: "ar-SA", body: "يظهر زر الاستعادة.", status: "draft", approvedAt: null },
        ],
      }),
      released({ id: "r507", label: "5.0.7", releasedAt: "2026-10-01T09:00:00.000Z", issueCount: 1 }),
    ],
    releasedTotal: 2,
    upcoming: [
      {
        id: "r509",
        title: "Alpha app 5.0.9",
        label: "5.0.9",
        versionLabel: "Alpha app iOS 5.0.9",
        platform: "ios",
        status: "testing",
        targetDate: "2026-12-12",
        issueCounts: { total: 5, done: 2, open: 3 },
      },
    ],
    upcomingTotal: 3,
    ...overrides,
  };
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function waitFor(assertion: () => void) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 40; attempt += 1) {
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

async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
  });
}

let container: HTMLDivElement;
let root: Root;

async function renderPage(path = `/TES/roadmap/versions/${PROJECT_ID}`) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/:companyPrefix/roadmap/versions/:projectId" element={<VersionHistory />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

describe("version history helpers", () => {
  it("opens a release in the viewer's language, else Turkish, else the first one", () => {
    expect(defaultStoreLocale(["tr", "en-US"], "en")).toBe("en-US");
    expect(defaultStoreLocale(["ar-SA", "tr"], "en")).toBe("tr");
    expect(defaultStoreLocale(["ar-SA", "de-DE"], "en")).toBe("ar-SA");
    expect(defaultStoreLocale([], "tr")).toBeNull();
  });

  it("reads release days, the more-releases count and product ids", () => {
    expect(releaseDay({ releasedAt: "2026-11-20T09:00:00.000Z" }, "UTC")).toBe("2026-11-20");
    // The viewer's calendar day: late in the evening UTC is already the next day in Türkiye.
    expect(releaseDay({ releasedAt: "2026-11-20T22:30:00.000Z" }, "Europe/Istanbul")).toBe("2026-11-21");
    expect(releaseDay({ releasedAt: "2026-11-20T22:30:00.000Z" }, "UTC")).toBe("2026-11-20");
    expect(releaseDay({ releasedAt: "2026-11-20T02:00:00.000Z" }, "America/New_York")).toBe("2026-11-19");
    expect(releaseDay({ releasedAt: null })).toBeNull();
    expect(releaseDay({ releasedAt: "not a time" })).toBeNull();
    expect(isStorePlatform("ios")).toBe(true);
    expect(isStorePlatform("android")).toBe(true);
    expect(isStorePlatform("server")).toBe(false);
    expect(isStorePlatform("other")).toBe(false);
    expect(isStorePlatform(null)).toBe(false);
    expect(moreUpcoming(7, 5)).toBe(2);
    expect(moreUpcoming(2, 5)).toBe(0);
    expect(isProjectId(PROJECT_ID)).toBe(true);
    expect(isProjectId("alpha")).toBe(false);
  });
});

describe("VersionHistory", () => {
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 26, 10, 0));
    await i18n.changeLanguage("en");
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    departmentsApi.list.mockReset().mockResolvedValue({ companyId: "company-1", enabled: true, departments: [], categoryRoutes: {} });
    releasesApi.versionHistory.mockReset().mockResolvedValue(history());
    setBreadcrumbs.mockClear();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("shows the product, what is in the store and what comes next", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Alpha app"));
    expect(releasesApi.versionHistory).toHaveBeenCalledWith(PROJECT_ID);
    expect(setBreadcrumbs).toHaveBeenLastCalledWith([
      { label: "Roadmap", href: "/TES/roadmap" },
      { label: "Alpha app" },
      { label: "Version history" },
    ]);
    const header = container.querySelector("header")!;
    expect(header.textContent).toContain("Tech room");
    expect(header.textContent).toContain("In the store: Alpha app iOS 5.0.8");
    expect(header.textContent).toContain("Next: Alpha app iOS 5.0.9");
    expect(header.textContent).toContain("Testing");
    expect(header.textContent).toContain("2 released versions");

    const versions = [...container.querySelectorAll("ol > li article h3")].map((title) => title.textContent);
    expect(versions).toEqual(["Alpha app iOS 5.0.8", "Alpha app iOS 5.0.7"]);
    expect(container.querySelector('a[href="/TES/roadmap/r508"]')?.textContent).toBe("Alpha app iOS 5.0.8");
    expect(container.textContent).toContain("Released: November 20, 2026 · 3 tasks");

    const upcoming = container.querySelector('aside[aria-labelledby="versions-upcoming"]')!;
    expect(upcoming.textContent).toContain("Alpha app iOS 5.0.9");
    expect(upcoming.textContent).toContain("Target: Dec 12 · 2/5 tasks done");
    expect(upcoming.textContent).toContain("and 2 more releases on the roadmap");
  });

  it("shows each language's store text and keeps the internal note folded", async () => {
    await renderPage();
    await waitFor(() => expect(container.querySelector("ol")).not.toBeNull());
    const latest = container.querySelector("ol > li article")!;
    // The viewer's language opens first.
    expect(latest.querySelector('[lang="en-US"]')?.textContent).toBe("Restore shows in full.");
    const languageButtons = [...latest.querySelectorAll('[role="group"] button')];
    // Turkish and the common languages come first, in a steady order.
    expect(languageButtons.map((button) => button.textContent)).toEqual(["TR", "EN-US", "AR-SA"]);
    await click(languageButtons[2]!);
    const arabic = latest.querySelector('[lang="ar-SA"]')!;
    expect(arabic.getAttribute("dir")).toBe("rtl");
    expect(latest.textContent).toContain("Unapproved draft");

    const toggle = [...latest.querySelectorAll("button")].find((button) => button.textContent === "Show internal note")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(latest.textContent).not.toContain("Restore fixed.");
    await click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(latest.textContent).toContain("Restore fixed.");
    // The company's task identifiers are links.
    expect([...latest.querySelectorAll("a")].some((anchor) => anchor.getAttribute("href") === "/issues/TES-1")).toBe(true);

    const older = container.querySelectorAll("ol > li article")[1]!;
    expect(older.textContent).toContain("No store text was written.");
    expect(older.textContent).toContain("No internal note was written.");
  });

  it("says a server product is live, not in the store", async () => {
    releasesApi.versionHistory.mockResolvedValue(
      history({
        project: { id: PROJECT_ID, name: "VPN-Node", department: null },
        released: [released({ id: "n318", label: "3.1.8", versionLabel: "VPN-Node 3.1.8", platform: "server" })],
        releasedTotal: 1,
        upcoming: [],
        upcomingTotal: 0,
      }),
    );
    await renderPage();
    await waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("VPN-Node"));
    const header = container.querySelector("header")!;
    expect(header.textContent).toContain("Live: VPN-Node 3.1.8");
    expect(header.textContent).not.toContain("In the store");
  });

  it("says when nothing has been released yet", async () => {
    releasesApi.versionHistory.mockResolvedValue(history({ released: [], releasedTotal: 0, upcoming: [], upcomingTotal: 0 }));
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("No released version yet"));
    expect(container.textContent).toContain("When a release goes out, it shows here with its date and notes.");
    expect(container.textContent).toContain("No open release.");
  });

  it("treats an address that is not a product id as not found without asking the server", async () => {
    await renderPage("/TES/roadmap/versions/not-a-product");
    await waitFor(() => expect(container.textContent).toContain("Product not found"));
    expect(releasesApi.versionHistory).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("Try again");
  });

  it("does not retry a product the server does not know", async () => {
    releasesApi.versionHistory.mockRejectedValue(new ApiError("Ürün bulunamadı", 404, { error: "Ürün bulunamadı" }));
    await renderPage();
    await waitFor(() => expect(container.textContent).toContain("Product not found"));
    expect(releasesApi.versionHistory).toHaveBeenCalledTimes(1);
    expect(container.querySelector('a[href="/TES/roadmap"]')?.textContent).toBe("Back to the roadmap");
  });

  // Fork (UI tour A3): a product's versions open without rooms too, under a one-line band.
  it("opens without rooms under the one-line band", async () => {
    departmentsApi.list.mockResolvedValue({ companyId: "company-1", enabled: false, departments: [], categoryRoutes: {} });
    await renderPage();
    await waitFor(() =>
      expect(container.textContent).toContain("Once rooms are set up, decisions go to the right person for their type"),
    );
    expect(releasesApi.versionHistory).toHaveBeenCalled();
  });
});
