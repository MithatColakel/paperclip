// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessFinanceAccess } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { CampaignMoneyTab } from "./CampaignMoneyTab";
import { financeAccess } from "./finance-test-fixtures";
import { CAMPAIGN_ITEM_ID, campaignMoney } from "./money-tabs-test-fixtures";

/**
 * Fork (finance, phase 2): "Kampanya bütçesi" on a campaign's "Para" tab (doc §4.9, §6.4, §10.2, draft FinansKampanya):
 * the budget's state and its open request card, the owner's direct approval, the marketing decider's request card and
 * draft, and the refusals with the code's text.
 */

const financeApi = vi.hoisted(() => ({
  campaignMoney: vi.fn(),
  setCampaignMoneySettings: vi.fn(),
  sources: vi.fn(),
  setCampaignBudget: vi.fn(),
  requestBudget: vi.fn(),
  saveBudgetDraft: vi.fn(),
}));

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Örnek şirket" },
    companies: [{ id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" }],
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DRAFT_ID = "6c1f7a52-3b9e-4d2a-8f61-0e4b5d7c9a13";
const OWNER = financeAccess();
const DECIDER = financeAccess({
  role: "marketing_decider",
  tabs: ["budget", "returns"],
  can: { ...financeAccess().can, setBudget: false, openOverrunCard: false },
});

let container: HTMLDivElement;
let root: Root;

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

async function renderTab(access: BusinessFinanceAccess) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/TES/roadmap/${CAMPAIGN_ITEM_ID}?tab=money`]}>
          <Routes>
            <Route
              path="/:companyPrefix/roadmap/:itemId"
              element={<CampaignMoneyTab companyId="company-1" itemId={CAMPAIGN_ITEM_ID} access={access} />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await waitFor(() => expect(panel()).toBeTruthy());
}

const n = (value: string | null | undefined) => (value ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
const panel = () => container.querySelector<HTMLElement>('[data-finance-block="campaign-budget"]');
const textOf = (selector: string) => n(panel()?.querySelector(selector)?.textContent);
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => n(button.textContent) === text) as HTMLButtonElement | undefined;
const linkIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("a") ?? [])].find((anchor) => n(anchor.textContent) === text) as HTMLAnchorElement | undefined;

async function click(element: Element | null | undefined) {
  expect(element, "missing element").toBeTruthy();
  await act(async () => {
    (element as HTMLElement).click();
  });
}

async function typeInto(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
  await act(async () => {
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function field(label: string): HTMLInputElement | HTMLTextAreaElement {
  const element = [...(panel()?.querySelectorAll("label") ?? [])].find((candidate) => n(candidate.textContent) === label);
  expect(element, `missing field ${label}`).toBeTruthy();
  return panel()!.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[id="${element!.getAttribute("for")}"]`)!;
}

describe("Kampanya › Para › Kampanya bütçesi", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    for (const mock of Object.values(financeApi)) mock.mockReset();
    financeApi.campaignMoney.mockResolvedValue(campaignMoney());
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("shows the approved budget and lets the owner change it directly, without a card", async () => {
    financeApi.setCampaignBudget.mockResolvedValue({ id: "budget-new", amountCents: "75000.0000000", status: "approved" });
    await renderTab(OWNER);
    expect(panel()?.getAttribute("data-finance-campaign-budget")).toBe("approved");
    expect(textOf("[data-finance-budget-pill]")).toBe("Onaylı");
    expect(textOf("[data-finance-budget-state]")).toBe("Onaylı bütçe 600 $. 18 Kas tarihinde onaylandı (Sahip).");
    expect(textOf('[data-finance-budget-mode="set"]')).toContain("kart açılmaz");
    expect(buttonIn(panel(), "Bütçe iste")).toBeUndefined();

    await click(buttonIn(panel(), "Bütçeyi değiştir"));
    // The same amount without a note changes nothing, so it is not sent.
    await typeInto(field("Yeni bütçe"), "600");
    await click(buttonIn(panel(), "Bütçeyi kaydet"));
    expect(n(panel()?.querySelector('[role="alert"]')?.textContent)).toBe("Bu tutar zaten onaylı bütçe.");
    expect(financeApi.setCampaignBudget).not.toHaveBeenCalled();

    await typeInto(field("Yeni bütçe"), "750");
    await typeInto(field("Not (isteğe bağlı)"), "Video işleri arttı");
    await click(buttonIn(panel(), "Bütçeyi kaydet"));
    await waitFor(() => expect(financeApi.setCampaignBudget).toHaveBeenCalledTimes(1));
    expect(financeApi.setCampaignBudget).toHaveBeenCalledWith("company-1", CAMPAIGN_ITEM_ID, { amountCents: "75000.0000000", note: "Video işleri arttı" });
    expect(financeApi.requestBudget).not.toHaveBeenCalled();
    await waitFor(() => expect(textOf('[data-finance-budget-done="set"]')).toBe("Bütçe kaydedildi: 750 $. Hemen geçerli."));
    // The tab reads the campaign's money again.
    await waitFor(() => expect(financeApi.campaignMoney).toHaveBeenCalledTimes(2));
  });

  it("offers no new budget while a request card waits, and links to that card", async () => {
    financeApi.campaignMoney.mockResolvedValue(
      campaignMoney({ pendingDecisions: [{ linkId: "link-request", kind: "budget_request", interactionId: "int-request" }] }),
    );
    await renderTab(OWNER);
    // Review 2 #20: the owner decides the card, so the line speaks to the owner.
    expect(textOf("[data-finance-budget-request]")).toContain("Yeni bir bütçe isteği senin onayını bekliyor.");
    expect(linkIn(panel(), "İstek kartını aç")?.getAttribute("href")).toBe("/TES/decision-center/interaction/int-request");
    expect(textOf("[data-finance-budget-blocked]")).toBe(
      "Açık bir bütçe isteği var. Bütçeyi değiştirmek için önce kartı Karar merkezinde cevapla.",
    );
    expect(buttonIn(panel(), "Bütçeyi değiştir")).toBeUndefined();
  });

  it("shows the owner's refusal with the campaign's words", async () => {
    financeApi.setCampaignBudget.mockRejectedValue(
      new ApiError("Open request", 409, { error: "Open request", code: "budget_request_open" }),
    );
    await renderTab(OWNER);
    await click(buttonIn(panel(), "Bütçeyi değiştir"));
    await typeInto(field("Yeni bütçe"), "900");
    await click(buttonIn(panel(), "Bütçeyi kaydet"));
    await waitFor(() =>
      expect(n(panel()?.textContent)).toContain("Bu kampanya için açık bir bütçe isteği zaten var; önce kartı Karar merkezinde cevapla."),
    );
    // The form stays open with what was typed.
    expect((field("Yeni bütçe") as HTMLInputElement).value).toBe("900");
  });

  // Review 2 #20 (doc §11.3): a marketing decider cannot answer the owners' card, so the texts never tell them to.
  it("words the waiting request and an open-request refusal for a marketing decider", async () => {
    financeApi.campaignMoney.mockResolvedValue(campaignMoney({ budget: { ...campaignMoney().budget!, status: "requested", decidedAt: null, decidedByName: null } }));
    await renderTab(DECIDER);
    expect(textOf("[data-finance-budget-state]")).toBe("600 $ tutarındaki istek şirketin sahibinin onayını bekliyor.");

    await act(async () => root.unmount());
    root = createRoot(container);
    financeApi.campaignMoney.mockResolvedValue(campaignMoney());
    financeApi.requestBudget.mockRejectedValue(new ApiError("Open request", 409, { error: "Open request", code: "budget_request_open" }));
    await renderTab(DECIDER);
    await click(buttonIn(panel(), "Bütçe iste"));
    await typeInto(field("İstenen bütçe"), "900");
    await typeInto(field("Neden"), "Hazırlık uzadı");
    await click(buttonIn(panel(), "Karar kartını aç"));
    await waitFor(() =>
      expect(n(panel()?.textContent)).toContain("Bu kampanya için açık bir bütçe isteği zaten var; kart cevaplanınca yeni istek açılabilir."),
    );
    expect(n(panel()?.textContent)).not.toContain("önce kartı");
  });

  it("tells the owner a waiting request waits for them", async () => {
    financeApi.campaignMoney.mockResolvedValue(campaignMoney({ budget: { ...campaignMoney().budget!, status: "requested", decidedAt: null, decidedByName: null } }));
    await renderTab(OWNER);
    expect(textOf("[data-finance-budget-state]")).toBe("600 $ tutarındaki istek senin onayını bekliyor.");
  });

  // Review 2 #21: every budget write answers 404 for an archived campaign, so nothing is offered.
  it("shows an archived campaign's budget read only, with the reason", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={[`/TES/roadmap/${CAMPAIGN_ITEM_ID}?tab=money`]}>
            <Routes>
              <Route
                path="/:companyPrefix/roadmap/:itemId"
                element={<CampaignMoneyTab companyId="company-1" itemId={CAMPAIGN_ITEM_ID} access={OWNER} archived />}
              />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await waitFor(() => expect(panel()).toBeTruthy());
    expect(textOf("[data-finance-budget-state]")).toBe("Onaylı bütçe 600 $. 18 Kas tarihinde onaylandı (Sahip).");
    expect(textOf("[data-finance-budget-archived]")).toBe("Kampanya arşivlendi: bütçesi değiştirilemez, istenemez ve taslağı kaydedilemez.");
    expect(panel()?.querySelectorAll("button")).toHaveLength(0);
    expect(panel()?.querySelector("[data-finance-budget-mode]")).toBeNull();
  });

  it("lets a marketing decider ask the owners with a card for a campaign that has no budget", async () => {
    financeApi.campaignMoney.mockResolvedValue(campaignMoney({ budget: null, cost: { ...campaignMoney().cost, budgetUsePercent: null, budgetLeftCents: null } }));
    financeApi.requestBudget.mockResolvedValue({
      budget: { id: "budget-requested" },
      link: { id: "link-new", interactionId: "int-new" },
      issue: { id: "issue-1", identifier: "TES-9" },
    });
    await renderTab(DECIDER);
    expect(textOf("[data-finance-budget-state]")).toBe("Bu kampanyanın bütçesi yok.");
    expect(textOf("[data-finance-budget-pill]")).toBe("Bütçe yok");
    expect(textOf('[data-finance-budget-mode="request"]')).toContain("şirketin sahibi onaylar");
    expect(buttonIn(panel(), "Bütçeyi belirle")).toBeUndefined();

    await click(buttonIn(panel(), "Bütçe iste"));
    await typeInto(field("İstenen bütçe"), "800");
    await click(buttonIn(panel(), "Karar kartını aç"));
    // A card needs the reason.
    expect(n(panel()?.querySelector('[role="alert"]')?.textContent)).toBe("Nedeni yaz; kart bunu şirketin sahibine gösterir.");
    expect(financeApi.requestBudget).not.toHaveBeenCalled();

    await typeInto(field("Neden"), "Video ve görsel işleri büyüdü");
    await click(buttonIn(panel(), "Karar kartını aç"));
    await waitFor(() => expect(financeApi.requestBudget).toHaveBeenCalledTimes(1));
    expect(financeApi.requestBudget).toHaveBeenCalledWith("company-1", {
      roadmapItemId: CAMPAIGN_ITEM_ID,
      amountCents: "80000.0000000",
      reason: "Video ve görsel işleri büyüdü",
    });
    expect(financeApi.setCampaignBudget).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(textOf('[data-finance-budget-done="request"]')).toContain("Kart açıldı (800 $); şirketin sahibi Karar merkezinde cevaplar."),
    );
    expect(linkIn(panel()?.querySelector('[data-finance-budget-done="request"]') ?? null, "Kartı aç")?.getAttribute("href")).toBe(
      "/TES/decision-center/interaction/int-new",
    );
  });

  it("fills the request from the saved draft and names it, and keeps a draft for the campaign", async () => {
    financeApi.campaignMoney.mockResolvedValue(
      campaignMoney({
        budget: { budgetId: DRAFT_ID, amountCents: "55000.0000000", status: "draft", decidedAt: null, decidedByName: null, targetRatio: null },
        cost: { ...campaignMoney().cost, budgetUsePercent: null, budgetLeftCents: null },
      }),
    );
    financeApi.requestBudget.mockResolvedValue({ budget: { id: DRAFT_ID }, link: { id: "link-new", interactionId: "int-new" }, issue: { id: "i", identifier: null } });
    financeApi.saveBudgetDraft.mockResolvedValue({ id: DRAFT_ID, amountCents: "65000.0000000", status: "draft" });
    await renderTab(DECIDER);
    expect(textOf("[data-finance-budget-state]")).toBe("Taslak 550 $; henüz onaylı bir bütçe yok.");

    await click(buttonIn(panel(), "Bütçe iste"));
    expect(panel()?.querySelector("[data-finance-budget-from-draft]")).not.toBeNull();
    expect((field("İstenen bütçe") as HTMLInputElement).value).toBe("550");

    // A draft keeps the amount for later, without a card.
    await typeInto(field("İstenen bütçe"), "650");
    await click(buttonIn(panel(), "Taslak olarak kaydet"));
    await waitFor(() => expect(financeApi.saveBudgetDraft).toHaveBeenCalledTimes(1));
    expect(financeApi.saveBudgetDraft).toHaveBeenCalledWith("company-1", { roadmapItemId: CAMPAIGN_ITEM_ID, amountCents: "65000.0000000" });
    expect(financeApi.requestBudget).not.toHaveBeenCalled();
    await waitFor(() => expect(textOf('[data-finance-budget-done="draft"]')).toBe("Taslak kaydedildi: 650 $."));

    // The request made from the draft names it.
    await click(buttonIn(panel(), "Bütçe iste"));
    await typeInto(field("Neden"), "Hazırlık uzadı");
    await click(buttonIn(panel(), "Karar kartını aç"));
    await waitFor(() => expect(financeApi.requestBudget).toHaveBeenCalledTimes(1));
    expect(financeApi.requestBudget).toHaveBeenCalledWith("company-1", {
      roadmapItemId: CAMPAIGN_ITEM_ID,
      amountCents: "55000.0000000",
      reason: "Hazırlık uzadı",
      fromDraftId: DRAFT_ID,
    });
  });

  // Review 2 #12: a draft saved while an approved budget exists stays in sight, fills the form and is named by a request.
  it("shows a draft saved next to the approved budget and sends the request from it", async () => {
    financeApi.campaignMoney.mockResolvedValue(
      campaignMoney({ draft: { budgetId: DRAFT_ID, amountCents: "90000.0000000", updatedAt: "2026-11-25T10:00:00.000Z", draftedByAgentName: "Örnek ajan" } }),
    );
    financeApi.requestBudget.mockResolvedValue({ budget: { id: DRAFT_ID }, link: { id: "link-new", interactionId: "int-new" }, issue: { id: "i", identifier: null } });
    await renderTab(DECIDER);
    expect(textOf("[data-finance-budget-state]")).toBe("Onaylı bütçe 600 $. 18 Kas tarihinde onaylandı (Sahip).");
    expect(textOf("[data-finance-budget-live-draft]")).toBe("Örnek ajan bir taslak önerdi: 900 $. Bütçe formu bu tutarla açılır.");
    await click(buttonIn(panel(), "Bütçe iste"));
    expect((field("İstenen bütçe") as HTMLInputElement).value).toBe("900");
    expect(panel()?.querySelector("[data-finance-budget-from-draft]")).not.toBeNull();
    await typeInto(field("Neden"), "Hazırlık büyüdü");
    await click(buttonIn(panel(), "Karar kartını aç"));
    await waitFor(() => expect(financeApi.requestBudget).toHaveBeenCalledTimes(1));
    expect(financeApi.requestBudget).toHaveBeenCalledWith("company-1", {
      roadmapItemId: CAMPAIGN_ITEM_ID,
      amountCents: "90000.0000000",
      reason: "Hazırlık büyüdü",
      fromDraftId: DRAFT_ID,
    });
  });

  it("speaks English", async () => {
    await i18n.changeLanguage("en");
    try {
      await renderTab(OWNER);
      expect(textOf("[data-finance-budget-state]")).toBe("Approved budget $600. Approved on Nov 18 (Sahip).");
      expect(buttonIn(panel(), "Change the budget")).toBeTruthy();
    } finally {
      await i18n.changeLanguage("tr");
    }
  });
});
