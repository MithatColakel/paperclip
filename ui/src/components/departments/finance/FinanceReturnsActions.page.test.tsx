// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceReturnsPage } from "../../../pages/departments/finance/FinanceReturnsPage";
import {
  RETURNS_DECIDER_ACCESS,
  returnsAccess,
  sampleCampaigns,
  sampleReturnAreas,
  sampleReturnDetail,
  sampleReturnsRows,
  sampleReturnsView,
} from "./returns-test-fixtures";
import type { ReturnsRow } from "./returns-model";

/**
 * Fork (finance, phase 2): what a person does on Getiri (doc §6.4, §10.4): opening the stop card of a losing ad campaign
 * and seeing its answer on the row, and the campaign mapping (the "Dikkat" mark, the area, the campaigns without an area),
 * each with its refusal shown in the code's words.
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
  // Fork (finance campaign panel, 2026-12-03): the panel's chat and keywords.
  campaignChat: vi.fn(),
  openCampaignChat: vi.fn(),
  campaignKeywords: vi.fn(),
}));
const setBreadcrumbs = vi.hoisted(() => vi.fn());

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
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

// Fork (finance campaign panel, 2026-12-03): no row opens by itself any more, so these tests of the selected campaign's
// stop card and mapping open ABD's panel unless they name another entry.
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

const n = (value: string | null | undefined) => (value ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
function words(element: Element | null | undefined): string {
  if (!element) return "";
  const parts: string[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) parts.push(node.textContent ?? "");
  return n(parts.join(" "));
}
// The campaign panel is a sheet portaled to the document's body, so every query reads the whole document.
const q = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);

async function click(element: HTMLElement | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => {
    element!.click();
  });
  await settle();
}

/** The sample view with ABD's row changed (its stop card). */
function viewWithAbd(change: Partial<ReturnsRow>) {
  return sampleReturnsView({ rows: sampleReturnsRows().map((row) => (row.id === "camp-abd" ? { ...row, ...change } : row)) });
}

describe("Finans › Getiri: stop cards and campaign mapping", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.access.mockReset().mockResolvedValue(returnsAccess());
    financeApi.returns.mockReset().mockResolvedValue(viewWithAbd({ decision: null }));
    financeApi.returnDetail.mockReset().mockImplementation(async (_companyId: string, campaignId: string) => sampleReturnDetail(campaignId));
    financeApi.campaigns.mockReset().mockResolvedValue({ campaigns: sampleCampaigns() });
    financeApi.areas.mockReset().mockResolvedValue({ areas: sampleReturnAreas() });
    financeApi.updateCampaign.mockReset();
    financeApi.openCampaignStop.mockReset();
    financeApi.enable.mockReset();
    financeApi.campaignChat.mockReset().mockImplementation(async (_companyId: string, campaignId: string) => ({
      campaignId, campaignName: campaignId, chatEnabled: true, agent: null, issue: null, blocked: "no_agent",
    }));
    financeApi.openCampaignChat.mockReset();
    financeApi.campaignKeywords.mockReset().mockImplementation(async (_companyId: string, campaignId: string) => ({
      campaignId, window: { fromDay: "2026-10-29", throughDay: "2026-11-27" }, currencies: [], firstDay: null, lastDay: null, rows: [],
    }));
    setBreadcrumbs.mockReset();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    client?.clear();
  });

  it("opens the stop card of a losing ad campaign and points to it", async () => {
    financeApi.openCampaignStop.mockResolvedValue({ link: { id: "link-new", interactionId: "int-new" }, issue: { id: "issue-1", identifier: "TES-7" } });
    await renderPage();
    await waitFor(() => expect(q('[data-finance-open-stop="camp-abd"]')).not.toBeNull());
    expect(words(q('[data-finance-side="stop"]'))).toContain("Bu kampanya zararda");
    expect(words(q('[data-finance-returns-row="camp-abd"] [data-finance-advice]'))).toBe("Durdur Durdurma kartı açılabilir");
    const reads = financeApi.returns.mock.calls.length;
    await click(q('[data-finance-open-stop="camp-abd"]'));
    await waitFor(() => expect(q('[data-finance-notice="ok"]')).not.toBeNull());
    expect(financeApi.openCampaignStop).toHaveBeenCalledWith("company-1", { campaignId: "camp-abd" });
    expect(words(q('[data-finance-notice="ok"]'))).toContain("ABD genel arama için durdurma kartı açıldı; pazarlama karar verenleri cevap verecek.");
    expect(q('[data-finance-notice="ok"] a')?.getAttribute("href")).toBe("/TES/decision-center/interaction/int-new");
    // Getiri is read again, so the row shows the open card.
    await waitFor(() => expect(financeApi.returns.mock.calls.length).toBeGreaterThan(reads));
  });

  it("shows a refused stop card with the code's words", async () => {
    financeApi.openCampaignStop.mockRejectedValue(new ApiError("too soon", 409, { error: "Too soon", code: "stop_card_too_soon" }));
    await renderPage();
    await waitFor(() => expect(q('[data-finance-open-stop="camp-abd"]')).not.toBeNull());
    await click(q('[data-finance-open-stop="camp-abd"]'));
    await waitFor(() => expect(q('[data-finance-side="stop"] [role="alert"]')).not.toBeNull());
    // Review 2 #3: the refusal gives its real reason, the wait after "Devam et".
    expect(words(q('[data-finance-side="stop"] [role="alert"]'))).toBe(
      "Kart açılamadı. Bu kampanyada devam kararının 14 günlük bekleme süresi sürüyor; yeni kart süre bitince açılabilir.",
    );
  });

  it("names the day the wait ends when the refusal carries it", async () => {
    financeApi.openCampaignStop.mockRejectedValue(
      new ApiError("too soon", 409, { error: "Too soon", code: "stop_card_too_soon", details: { reopenAfter: "2099-12-12T12:00:00.000Z" } }),
    );
    await renderPage();
    await waitFor(() => expect(q('[data-finance-open-stop="camp-abd"]')).not.toBeNull());
    await click(q('[data-finance-open-stop="camp-abd"]'));
    await waitFor(() => expect(q('[data-finance-side="stop"] [role="alert"]')).not.toBeNull());
    expect(words(q('[data-finance-side="stop"] [role="alert"]'))).toMatch(
      /^Kart açılamadı\. Devam kararı 1[123] Ara tarihine dek geçerli; yeni kart o gün açılabilir\.$/,
    );
  });

  // Review 2 decision C: the wait shows its end day, and no stop card is offered until it ends.
  it("during the wait after 'Devam et' shows its end day and offers no stop card", async () => {
    financeApi.returns.mockResolvedValue(
      viewWithAbd({ decision: { linkId: "link-1", interactionId: "int-1", state: "rejected", answer: "keep", reopenAfter: "2099-12-12T12:00:00.000Z" } }),
    );
    await renderPage();
    await waitFor(() => expect(q('[data-finance-side="decision-kept"]')).not.toBeNull());
    expect(words(q('[data-finance-side="decision-kept"] [data-finance-decision-text]'))).toMatch(
      /^Kampanya yayında kalır; 1[123] Ara tarihinde yeniden ölçülür\. Yeni durdurma kartı o gün açılabilir\.$/,
    );
    expect(words(q('[data-finance-returns-row="camp-abd"] [data-finance-advice]'))).toMatch(/^Devam 1[123] Ara tarihine dek; o gün yeniden ölçülür$/);
    expect(words(q('[data-finance-side="advice-kept"]'))).toMatch(/1[123] Ara tarihine dek yayında kalır/);
    expect(words(q('[data-finance-detail="camp-abd"]'))).not.toContain("14 gün sonra");
    expect(q("[data-finance-open-stop]")).toBeNull();
  });

  it("once the wait after 'Devam et' ended reads the row by its verdict again and offers the stop card", async () => {
    financeApi.returns.mockResolvedValue(
      viewWithAbd({ decision: { linkId: "link-1", interactionId: "int-1", state: "rejected", answer: "keep", reopenAfter: "2020-01-15T12:00:00.000Z" } }),
    );
    await renderPage();
    await waitFor(() => expect(q('[data-finance-open-stop="camp-abd"]')).not.toBeNull());
    expect(q('[data-finance-side="decision-kept"]')).toBeNull();
    expect(q('[data-finance-returns-row="camp-abd"] [data-finance-decision]')).toBeNull();
    expect(words(q('[data-finance-returns-row="camp-abd"] [data-finance-advice]'))).toBe("Durdur Durdurma kartı açılabilir");
  });

  // Review 2 #18: with stop cards off in Ayarlar nothing says a card can be opened.
  it("says stop cards are off instead of offering one", async () => {
    financeApi.access.mockResolvedValue(returnsAccess({ can: { ...returnsAccess().can, openStopCard: false } }));
    await renderPage();
    await waitFor(() => expect(q('[data-finance-detail="camp-abd"]')).not.toBeNull());
    expect(words(q('[data-finance-returns-row="camp-abd"] [data-finance-advice]'))).toBe("Gözden geçir Durdurma kartları kapalı");
    expect(words(q('[data-finance-side="advice-stopCardsOff"]'))).toContain("Durdurma kartları Ayarlar'da kapalı; kampanyayı reklam panelinde gözden geçir.");
    expect(words(q('[data-finance-detail="camp-abd"]'))).not.toContain("Durdurma kartı pazarlama karar verenlerine gider");
    expect(words(q('[data-finance-rule="losing"]'))).toContain("Durdurma kartları Ayarlar'da kapalı");
    expect(words(q('[data-finance-rule="losing"]'))).not.toContain("açılabilir");
  });

  it("gives borderline work without ads no bid to lower", async () => {
    financeApi.returns.mockResolvedValue(
      sampleReturnsView({
        rows: sampleReturnsRows().map((row) => (row.id === "area-store-a" ? { ...row, verdict: "borderline" as const, verdictFrom: null, flatRatio: "0.8800" } : row)),
      }),
    );
    await renderPage("/TES/finance/returns?campaign=area-store-a");
    await waitFor(() => expect(q('[data-finance-detail="area-store-a"]')).not.toBeNull());
    expect(words(q('[data-finance-returns-row="area-store-a"] [data-finance-advice]'))).toBe("İzle Hedefin biraz altında");
    expect(words(q('[data-finance-side="advice-watchWork"]'))).toContain("Bu iş hedefin biraz altında: her 1 $ için 0,88 $ geri geliyor.");
    expect(words(q('[data-finance-detail="area-store-a"]'))).not.toContain("Teklif");
  });

  it("offers no stop card to a viewer the server does not allow", async () => {
    financeApi.access.mockResolvedValue(returnsAccess({ can: { ...returnsAccess().can, openStopCard: false } }));
    await renderPage();
    await waitFor(() => expect(q('[data-finance-detail="camp-abd"]')).not.toBeNull());
    expect(q("[data-finance-open-stop]")).toBeNull();
  });

  it("shows a stopped campaign as 'Durduruldu (karar)' with its verdict still on the row", async () => {
    financeApi.returns.mockResolvedValue(viewWithAbd({ decision: { linkId: "link-1", interactionId: "int-1", state: "approved", answer: "stop" } }));
    await renderPage();
    await waitFor(() => expect(q('[data-finance-side="decision-stopped"]')).not.toBeNull());
    const row = q('[data-finance-returns-row="camp-abd"]');
    expect(row?.querySelector('[data-finance-verdict="losing"]')).not.toBeNull();
    expect(words(row?.querySelector('[data-finance-decision="stopped"]'))).toBe("Durduruldu (karar)");
    expect(words(row?.querySelector("[data-finance-advice]"))).toBe("Panelde durdur Durdur kararı verildi");
    expect(words(q('[data-finance-side="decision-stopped"]'))).toContain("Paperclip panelde hiçbir şeyi değiştirmez");
    expect(q("[data-finance-open-stop]")).toBeNull();
  });

  it("after 'Devam et' says it is measured again in 14 days and lets a new card be asked for", async () => {
    financeApi.returns.mockResolvedValue(viewWithAbd({ decision: { linkId: "link-1", interactionId: "int-1", state: "rejected", answer: "keep" } }));
    await renderPage();
    await waitFor(() => expect(q('[data-finance-side="decision-kept"]')).not.toBeNull());
    expect(words(q('[data-finance-side="decision-kept"]'))).toContain("14 gün sonra yeniden ölçülür");
    expect(words(q('[data-finance-returns-row="camp-abd"] [data-finance-advice]'))).toBe("Devam 14 gün sonra yeniden ölçülür");
    expect(q('[data-finance-open-stop="camp-abd"]')).not.toBeNull();
  });

  it("sets the 'Dikkat' mark and shows the area the campaign's spend counts in", async () => {
    financeApi.updateCampaign.mockImplementation(async (_companyId: string, campaignId: string, body: object) => ({
      ...sampleCampaigns().find((campaign) => campaign.id === campaignId)!,
      ...body,
    }));
    await renderPage();
    await waitFor(() => expect(q('[data-finance-campaign-settings="camp-abd"] [role="switch"]')).not.toBeNull());
    const settings = q('[data-finance-campaign-settings="camp-abd"]');
    const toggle = settings?.querySelector<HTMLButtonElement>('[role="switch"]');
    expect(toggle?.getAttribute("aria-checked")).toBe("false");
    await click(toggle);
    await waitFor(() => expect(financeApi.updateCampaign).toHaveBeenCalledWith("company-1", "camp-abd", { brandSearch: true }));
    await waitFor(() => expect(words(settings?.querySelector('[role="status"]'))).toBe("Dikkat işareti kaydedildi."));
    // Read-only: the area its spend reaches (one live area per channel and product, so there is nothing to pick).
    await waitFor(() => expect(words(settings?.querySelector('[data-finance-campaign-area="mapped"]'))).toBe("Harcamanın sayıldığı alan Apple Ads · Örnek uygulama A"));
    expect(settings?.querySelector("select")).toBeNull();
  });

  it("says when a campaign's spend reaches no area and who adds one", async () => {
    financeApi.campaigns.mockResolvedValue({
      campaigns: sampleCampaigns().map((campaign) => (campaign.id === "camp-abd" ? { ...campaign, resolvedAreaId: null } : campaign)),
    });
    await renderPage();
    await waitFor(() => expect(q('[data-finance-campaign-area="none"]')).not.toBeNull());
    expect(words(q('[data-finance-campaign-area="none"]'))).toContain("Hiçbir alana gitmiyor: bu kanal ve ürün için açık bir alan yok.");
    expect(q('[data-finance-campaign-area="none"] [data-finance-area-hint="owner"]')?.getAttribute("href")).toBe("/TES/finance/settings");
  });

  it("shows a refused mapping with the code's words", async () => {
    financeApi.updateCampaign.mockRejectedValue(new ApiError("mismatch", 422, { error: "Mismatch", code: "area_channel_mismatch" }));
    await renderPage();
    await waitFor(() => expect(q('[data-finance-campaign-settings="camp-abd"] [role="switch"]')).not.toBeNull());
    await click(q('[data-finance-campaign-settings="camp-abd"] [role="switch"]'));
    await waitFor(() => expect(q('[data-finance-campaign-settings="camp-abd"] [role="alert"]')).not.toBeNull());
    expect(words(q('[data-finance-campaign-settings="camp-abd"] [role="alert"]'))).toBe("Kaydedilemedi. Alanın kanalı bu kayıtla uyuşmuyor.");
  });

  it("lists the campaigns whose spend reaches no area with the way to one", async () => {
    await renderPage();
    await waitFor(() => expect(q('[data-finance-unmapped="camp-new"]')).not.toBeNull());
    expect(words(q('[data-finance-unmapped="camp-new"]'))).toBe("Yeni kampanya Apple Ads · bu ay 55 $");
    const list = q("[data-finance-unmapped-list]");
    expect(words(list)).toContain("1 kampanyanın harcaması hiçbir alana gitmiyor");
    expect(list?.querySelectorAll("[data-finance-unmapped]")).toHaveLength(1);
    expect(list?.querySelector('[data-finance-area-hint="owner"]')?.getAttribute("href")).toBe("/TES/finance/settings");
    expect(financeApi.updateCampaign).not.toHaveBeenCalled();
  });

  it("scrolls to the campaigns without an area for `?mapping=1`", async () => {
    const scrolled = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrolled;
    try {
      await renderPage("/TES/finance/returns?mapping=1");
      await waitFor(() => expect(q("[data-finance-unmapped-list]")).not.toBeNull());
      await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  // Phase-2 integration: the "ad spend not tied to an area" attention item links to `?mapping=1`; with every campaign
  // reaching an area, the link still lands on a note that says where the rest of that spend goes.
  it("lands `?mapping=1` on a note when no campaign is left without an area", async () => {
    financeApi.campaigns.mockResolvedValue({
      campaigns: sampleCampaigns().map((campaign) => ({ ...campaign, resolvedAreaId: campaign.resolvedAreaId ?? "area-a" })),
    });
    const scrolled = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrolled;
    try {
      await renderPage("/TES/finance/returns?mapping=1");
      await waitFor(() => expect(q('[data-finance-unmapped-list="empty"]')).not.toBeNull());
      expect(words(q('[data-finance-unmapped-list="empty"]'))).toContain("Şu an bir alana bağlı olmayan kampanya yok.");
      expect(q('[data-finance-unmapped-list="empty"] [data-finance-area-hint="owner"]')?.getAttribute("href")).toBe("/TES/finance/settings");
      expect(q("[data-finance-unmapped]")).toBeNull();
      await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
    // Without `?mapping=1`, nothing shows while every campaign reaches an area.
    await act(async () => root.unmount());
    root = createRoot(container);
    await renderPage();
    await waitFor(() => expect(q('[data-finance-detail="camp-abd"]')).not.toBeNull());
    expect(q("[data-finance-unmapped-list]")).toBeNull();
  });

  it("marketing deciders map too; a viewer without the right gets no mapping and reads no campaigns", async () => {
    financeApi.access.mockResolvedValue(RETURNS_DECIDER_ACCESS);
    await renderPage();
    await waitFor(() => expect(q('[data-finance-campaign-settings="camp-abd"] [role="switch"]')).not.toBeNull());
    await waitFor(() => expect(q("[data-finance-unmapped-list]")).not.toBeNull());
    // A marketing decider is told that the owner adds areas (Ayarlar is the owner's).
    expect(words(q('[data-finance-unmapped-list] [data-finance-area-hint="other"]'))).toBe("Alanı şirketin sahibi Ayarlar'dan açar.");
    await act(async () => root.unmount());
    root = createRoot(container);

    financeApi.campaigns.mockClear();
    financeApi.access.mockResolvedValue(returnsAccess({ can: { ...returnsAccess().can, mapCampaigns: false } }));
    await renderPage();
    await waitFor(() => expect(q('[data-finance-detail="camp-abd"]')).not.toBeNull());
    expect(q("[data-finance-campaign-settings]")).toBeNull();
    expect(q("[data-finance-unmapped-list]")).toBeNull();
    expect(financeApi.campaigns).not.toHaveBeenCalled();
  });
});
