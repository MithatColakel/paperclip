// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../../../i18n";
import { FinanceReturnsPage } from "../../../pages/departments/finance/FinanceReturnsPage";
import { returnsAccess, sampleCampaigns, sampleReturnAreas, sampleReturnDetail, sampleReturnsView } from "./returns-test-fixtures";

/**
 * Fork (finance campaign panel and chat, owner 2026-12-03): Getiri's campaign opens in a sheet with its facts, the dated
 * curve and a window picker, the keywords tab, the chat with the campaign agent ("Hafızaya da ekle" saves the message to
 * the agent's knowledge) and the agent's knowledge; a paused agent keeps the message box closed and says why.
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  returns: vi.fn(),
  returnDetail: vi.fn(),
  campaigns: vi.fn(),
  areas: vi.fn(),
  updateCampaign: vi.fn(),
  openCampaignStop: vi.fn(),
  enable: vi.fn(),
  campaignChat: vi.fn(),
  openCampaignChat: vi.fn(),
  campaignKeywords: vi.fn(),
}));
const knowledgeApi = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn() }));
const issuesApiMock = vi.hoisted(() => ({ listComments: vi.fn(), addComment: vi.fn() }));
const setBreadcrumbs = vi.hoisted(() => vi.fn());

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/api/agentKnowledge", () => ({ agentKnowledgeApi: knowledgeApi }));
vi.mock("@/api/issues", () => ({ issuesApi: issuesApiMock }));
vi.mock("@/context/BreadcrumbContext", () => ({ useBreadcrumbs: () => ({ setBreadcrumbs }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Örnek şirket" },
    companies: [{ id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" }],
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom has no ResizeObserver; the message box's checkbox measures itself with one.
if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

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
const q = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const text = (selector: string) => (q(selector)?.textContent ?? "").replace(/\s+/g, " ").trim();
async function click(element: HTMLElement | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => {
    element!.click();
  });
  await settle();
}
async function typeInto(element: HTMLTextAreaElement | null, value: string) {
  expect(element).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(element, value);
    element!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const AGENT = { id: "agent-mm", name: "Marketing Manager", status: "idle", source: "setting" as const, roomName: null };
const ENTRY = {
  id: "entry-1", companyId: "company-1", agentId: "agent-mm", body: "ABD'de teklif 2 $'ı geçmesin.", subjectKind: "business_campaign" as const,
  subjectId: "camp-abd", subjectLabel: "ABD genel arama", source: "board" as const, pinned: true, sourceIssueId: null, sourceCommentId: null,
  createdByUserId: "user-1", createdByUserName: "Mithat", createdByAgentId: null, createdAt: "2026-11-20T09:00:00.000Z",
  updatedAt: "2026-11-20T09:00:00.000Z", archivedAt: null,
};

async function renderPage(entry = "/TES/finance/returns?campaign=camp-abd") {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/:companyPrefix/finance/returns" element={<FinanceReturnsPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

describe("Finans › Getiri: the campaign panel", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.access.mockReset().mockResolvedValue(returnsAccess());
    financeApi.returns.mockReset().mockResolvedValue(sampleReturnsView());
    financeApi.returnDetail.mockReset().mockImplementation(async (_companyId: string, campaignId: string, _month: unknown, window: { from: string; to: string } | null) => ({
      ...sampleReturnDetail(campaignId),
      campaign: { externalId: "1500000001", channel: "apple_ads", providerStatus: "ENABLED", countries: ["US"], firstSeenDay: "2026-06-01", lastSeenDay: "2026-11-27", startDay: "2026-06-01" },
      window: window ? { fromDay: window.from, throughDay: window.to, picked: true } : { fromDay: "2026-07-31", throughDay: "2026-11-27", picked: false },
      daily: [{ day: "2026-11-21", spendCents: "124000.0000000", taps: 590, installs: 300 }],
    }));
    financeApi.campaigns.mockReset().mockResolvedValue({ campaigns: sampleCampaigns() });
    financeApi.areas.mockReset().mockResolvedValue({ areas: sampleReturnAreas() });
    financeApi.campaignChat.mockReset().mockResolvedValue({ campaignId: "camp-abd", campaignName: "ABD genel arama", chatEnabled: true, agent: AGENT, issue: null, blocked: null });
    financeApi.openCampaignChat.mockReset().mockResolvedValue({
      campaignId: "camp-abd", campaignName: "ABD genel arama", chatEnabled: true, agent: AGENT,
      issue: { id: "issue-1", identifier: "TES-9", title: "Kampanya sohbeti: ABD genel arama", status: "in_review", conversationState: "waiting" }, blocked: null,
    });
    financeApi.campaignKeywords.mockReset().mockResolvedValue({
      campaignId: "camp-abd", window: { fromDay: "2026-07-31", throughDay: "2026-11-27" }, currencies: ["USD"], firstDay: "2026-11-01", lastDay: "2026-11-21",
      rows: [{
        keywordId: "kw-1", keyword: "vpn", matchType: "EXACT", adGroupId: "ag-1", adGroupName: "Genel", spendCents: "40000.0000000", impressions: 1500,
        taps: 150, installs: 50, costPerInstallCents: "800.0000000", conversionPercent: "33.3", spendSharePercent: "80.0", countries: ["US"],
      }],
    });
    knowledgeApi.list.mockReset().mockResolvedValue({ entries: [ENTRY], canWrite: true, activeCount: 1, inBriefCount: 1 });
    knowledgeApi.create.mockReset().mockResolvedValue({ ...ENTRY, id: "entry-2" });
    knowledgeApi.update.mockReset();
    issuesApiMock.listComments.mockReset().mockResolvedValue([]);
    issuesApiMock.addComment.mockReset().mockResolvedValue({ id: "comment-1", issueId: "issue-1", body: "ABD'de marka kelimelerini kapatma.", authorUserId: "user-1", authorAgentId: null });
    setBreadcrumbs.mockReset();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    client?.clear();
  });

  it("shows the campaign's facts, the dated curve and the window, and reads another window", async () => {
    await renderPage();
    await waitFor(() => expect(q('[data-finance-campaign-panel="camp-abd"]')).not.toBeNull());
    await waitFor(() => expect(q('[data-finance-panel-fact="externalId"]')?.textContent).toContain("1500000001"));
    expect(text('[data-finance-panel-fact="status"]')).toContain("Açık");
    expect(text('[data-finance-panel-fact="start"]')).toContain("ilk harcama günü");
    await waitFor(() => expect(q("[data-finance-curve-window]")).not.toBeNull());
    expect(text("[data-finance-curve-window]")).toContain("Kurulum günleri:");
    expect(text("[data-finance-curve-start]")).toContain("Kampanya başlangıcı:");
    expect(text("[data-finance-window-range]")).toContain("Varsayılan: son 120 gün");

    await click(q('[data-finance-window-preset="d30"]'));
    await waitFor(() => expect(financeApi.returnDetail).toHaveBeenCalledWith("company-1", "camp-abd", null, { from: "2026-10-29", to: "2026-11-27" }));

    await click(q('[data-finance-panel-tab="daily"]'));
    await waitFor(() => expect(q('[data-finance-campaign-day="2026-11-21"]')).not.toBeNull());
    await click(q('[data-finance-panel-tab="keywords"]'));
    await waitFor(() => expect(q('[data-finance-keyword="kw-1"]')).not.toBeNull());
    expect(text('[data-finance-keyword="kw-1"]')).toContain("vpn");
    expect(text('[data-finance-keyword="kw-1"]')).toContain("%");
  });

  it("chats with the campaign agent, saves the message to its knowledge and shows the knowledge", async () => {
    await renderPage();
    await waitFor(() => expect(q("[data-finance-chat-input]")).not.toBeNull());
    expect(text('[data-finance-campaign-chat] h3')).toContain("Marketing Manager");
    expect(text("[data-finance-chat-agent-source]")).toBe("Kampanya sorumlusu");
    await waitFor(() => expect(q('[data-finance-memory-entry="entry-1"]')).not.toBeNull());
    expect(text('[data-finance-memory-entry="entry-1"]')).toContain("ABD'de teklif 2 $'ı geçmesin.");
    expect(text('[data-finance-memory-entry="entry-1"]')).toContain("Mithat ekledi");
    expect(knowledgeApi.list).toHaveBeenCalledWith("agent-mm", { subjectKind: "business_campaign", subjectId: "camp-abd" });

    await typeInto(q<HTMLTextAreaElement>("[data-finance-chat-input]"), "ABD'de marka kelimelerini kapatma.");
    await click(q('[data-finance-campaign-chat] button[role="checkbox"]'));
    await click(q("[data-finance-chat-send]"));
    await waitFor(() => expect(issuesApiMock.addComment).toHaveBeenCalled());
    expect(financeApi.openCampaignChat).toHaveBeenCalledWith("company-1", "camp-abd");
    const [issueId, body, , , , clientRequestId] = issuesApiMock.addComment.mock.calls[0]!;
    expect([issueId, body]).toEqual(["issue-1", "ABD'de marka kelimelerini kapatma."]);
    expect(typeof clientRequestId).toBe("string");
    await waitFor(() => expect(knowledgeApi.create).toHaveBeenCalledWith("agent-mm", {
      body: "ABD'de marka kelimelerini kapatma.", subjectKind: "business_campaign", subjectId: "camp-abd", sourceIssueId: "issue-1", sourceCommentId: "comment-1",
    }));
  });

  it("keeps the box closed and says why while the campaign agent is paused", async () => {
    financeApi.campaignChat.mockResolvedValue({ campaignId: "camp-abd", campaignName: "ABD genel arama", chatEnabled: true, agent: { ...AGENT, status: "paused" }, issue: null, blocked: "agent_paused" });
    await renderPage();
    await waitFor(() => expect(q('[data-finance-chat-blocked="agent_paused"]')).not.toBeNull());
    expect(text('[data-finance-chat-blocked="agent_paused"]')).toContain("Marketing Manager duraklatılmış");
    expect(q<HTMLTextAreaElement>("[data-finance-chat-input]")?.disabled).toBe(true);
    expect(q<HTMLButtonElement>("[data-finance-chat-send]")?.disabled).toBe(true);
  });
});
