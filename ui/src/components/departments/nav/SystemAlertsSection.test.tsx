// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttentionItem } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { alertAge, stuckWorkAlerts, SystemAlertsSection } from "./SystemAlertsSection";

/**
 * Fork (UX list A4): the old Decisions page's stuck-work alerts on Ajanların
 * işleri, for owners and admins only, without the approvals and questions the
 * Karar merkezi answers.
 */

const mocks = vi.hoisted(() => ({
  attention: vi.fn(),
  access: vi.fn(),
  departments: vi.fn(),
}));

vi.mock("@/api/attention", () => ({ attentionApi: { list: mocks.attention } }));
vi.mock("@/api/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/access")>()),
  accessApi: { getCurrentBoardAccess: mocks.access },
}));
vi.mock("@/api/departments", () => ({ departmentsApi: { list: mocks.departments } }));
vi.mock("@/lib/router", () => ({
  Link: ({ to, children, className }: { to: string; children: ReactNode; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = "2026-11-27T12:00:00.000Z";

function item(id: string, sourceKind: string, extra: Record<string, unknown> = {}): AttentionItem {
  return {
    id,
    sourceKind,
    subject: { title: `Uyarı ${id}`, href: `/issues/${id}`, status: "open", metadata: null },
    relatedIssue: null,
    whyNow: "",
    activityAt: "2026-11-27T11:00:00.000Z",
    dismissal: null,
    resolverAudience: null,
    ...extra,
  } as unknown as AttentionItem;
}

const FEED_ITEMS = [
  item("run", "failed_run"),
  // A pending approval is answered in the Karar merkezi.
  item("approval", "approval", { subject: { title: "Onay", href: "/approvals/a", status: "pending", metadata: null } }),
  // A question asked of a person, too.
  item("question", "issue_thread_interaction", {
    subject: { title: "Soru", href: "/issues/q", status: "open", metadata: { kind: "request_confirmation" } },
  }),
  item("blocked", "blocker_attention"),
  // Dismissed alerts stay off the list.
  item("old", "budget_alert", { dismissal: { isActive: true } }),
];

function feed(items: AttentionItem[], nextCursor: string | null = null) {
  return { companyId: "company-1", generatedAt: NOW, totalCount: items.length, deskBadgeCount: 0, nextCursor, countsBySourceKind: {}, items };
}

function setRole(role: "owner" | "member") {
  mocks.access.mockResolvedValue({
    user: null,
    userId: `${role}-1`,
    isInstanceAdmin: false,
    companyIds: ["company-1"],
    memberships: [{ companyId: "company-1", membershipRole: role, status: "active" }],
    source: "session",
    keyId: null,
  });
}

function setRooms(enabled: boolean) {
  mocks.departments.mockResolvedValue({ companyId: "company-1", enabled, departments: [], categoryRoutes: {} });
}

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function render() {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <SystemAlertsSection companyId="company-1" />
      </QueryClientProvider>,
    );
  });
}

async function until(check: () => void) {
  await act(async () => {
    await vi.waitFor(check);
  });
}

const section = () => container.querySelector('[data-testid="system-alerts-section"]');
const seeAll = () => container.querySelector<HTMLAnchorElement>('a[href="/decisions"]');

beforeAll(async () => {
  await i18n.changeLanguage("tr");
});

beforeEach(() => {
  mocks.attention.mockReset();
  mocks.access.mockReset();
  mocks.departments.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  container.remove();
});

describe("stuckWorkAlerts", () => {
  it("keeps the stuck work and leaves out approvals, questions and dismissed alerts", () => {
    expect(stuckWorkAlerts(FEED_ITEMS).map((entry) => entry.id)).toEqual(["run", "blocked"]);
  });
});

describe("alertAge", () => {
  it("says how long ago in the viewer's language", () => {
    const now = Date.parse(NOW);
    expect(alertAge("2026-11-27T11:55:00.000Z", now, "en")).toBe("5 minutes ago");
    expect(alertAge("2026-11-27T09:00:00.000Z", now, "en")).toBe("3 hours ago");
    expect(alertAge("2026-11-24T12:00:00.000Z", now, "tr")).toBe("3 gün önce");
    expect(alertAge("not a date", now, "tr")).toBe("");
  });
});

describe("SystemAlertsSection", () => {
  it("shows an owner the stuck work, with the full page's count while the company has rooms", async () => {
    setRole("owner");
    setRooms(true);
    mocks.attention.mockResolvedValue(feed(FEED_ITEMS));
    await render();
    await until(() => expect(seeAll()?.textContent).toBe("Hepsini gör (2)"));
    const rows = [...section()!.querySelectorAll("li")].map((row) => row.textContent);
    expect(rows).toEqual(["Hata veren çalışma · 1 saat önceUyarı run", "Engelli iş · 1 saat önceUyarı blocked"]);
    expect(section()!.querySelector('a[href="/issues/run"]')?.textContent).toBe("Uyarı run");
    expect(section()!.querySelector("h2")?.textContent).toBe("Sistem uyarıları2");
  });

  it("drops the count without rooms, where the full page also lists approvals and questions", async () => {
    setRole("owner");
    setRooms(false);
    mocks.attention.mockResolvedValue(feed(FEED_ITEMS));
    await render();
    await until(() => expect(seeAll()?.textContent).toBe("Hepsini gör"));
    expect(section()!.querySelectorAll("li")).toHaveLength(2);
  });

  it("drops the count when the feed has more pages", async () => {
    setRole("owner");
    setRooms(true);
    mocks.attention.mockResolvedValue(feed(FEED_ITEMS, "cursor-2"));
    await render();
    await until(() => expect(section()?.querySelectorAll("li")).toHaveLength(2));
    expect(seeAll()?.textContent).toBe("Hepsini gör");
  });

  it("says when nothing is stuck", async () => {
    setRole("owner");
    setRooms(true);
    mocks.attention.mockResolvedValue(feed([item("approval", "approval", { subject: { status: "pending" } })]));
    await render();
    await until(() => expect(section()?.textContent).toContain("Şu an uyarı yok."));
    expect(seeAll()).toBeNull();
  });

  it("shows nothing to a member and does not read the feed", async () => {
    setRole("member");
    setRooms(true);
    await render();
    await until(() => expect(mocks.access).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });
    expect(section()).toBeNull();
    expect(mocks.attention).not.toHaveBeenCalled();
  });

  it("explains a failed read and tries again", async () => {
    setRole("owner");
    setRooms(true);
    mocks.attention.mockRejectedValueOnce(new Error("down")).mockResolvedValue(feed(FEED_ITEMS));
    await render();
    await until(() => expect(section()?.textContent).toContain("Uyarılar şu an yüklenemedi."));
    const retry = [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Yeniden dene")!;
    await act(async () => retry.click());
    await until(() => expect(section()?.querySelectorAll("li")).toHaveLength(2));
    expect(mocks.attention).toHaveBeenCalledTimes(2);
  });
});
