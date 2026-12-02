// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BUSINESS_FINANCE_FEATURES, type BusinessDecisionMoneyBlock, type DecisionCenterItem } from "@paperclipai/shared";
import { ThemeProvider } from "@/context/ThemeContext";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { DecisionCenterCard } from "../DecisionCenterCard";
import { FinanceDecisionBlock } from "./FinanceDecisionBlock";
import { financeDecisionInteractionId } from "./budget-model";
import { budgetRequestBlock, connectionBlock, overrunBlock } from "./budget-test-fixtures";

/**
 * Fork (finance): the money block of finance cards in the Decision Center (doc §10.7, drafts FinansKararlar and
 * FinansBaglantiIstegi): the budget request, overrun and connection variants, nothing for a card without a finance
 * link, the refusal shown, and the card asking only for budget and connection cards in phase 1.
 */

const financeApi = vi.hoisted(() => ({ decisionLink: vi.fn() }));
const departmentsApi = vi.hoisted(() => ({ rejectDecision: vi.fn() }));
const issuesApi = vi.hoisted(() => ({ acceptInteraction: vi.fn(), rejectInteraction: vi.fn() }));
const approvalsApi = vi.hoisted(() => ({ approve: vi.fn(), reject: vi.fn(), requestRevision: vi.fn() }));

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/api/departments", () => ({ departmentsApi }));
vi.mock("@/api/issues", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/api/issues")>()), issuesApi }));
vi.mock("@/api/approvals", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/api/approvals")>()), approvalsApi }));
vi.mock("@/context/ToastContext", () => ({ useToastActions: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES" } }),
  useOptionalCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES" }, companies: [] }),
}));
vi.mock("../decisions/DecisionInteractionAnswer", () => ({ DecisionInteractionAnswer: () => null }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

async function render(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ThemeProvider>{node}</ThemeProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

/** Text with the formatter's no-break spaces read as plain spaces. */
const n = (value: string | null | undefined) => (value ?? "").replace(/ /g, " ");
const block = () => container.querySelector<HTMLElement>("[data-finance-block]");
const linkIn = (scope: ParentNode | null, label: string) =>
  [...(scope?.querySelectorAll("a") ?? [])].find((anchor) => anchor.textContent?.trim() === label) as HTMLAnchorElement | undefined;

function card(overrides: Partial<DecisionCenterItem> = {}): DecisionCenterItem {
  return {
    routeId: "route-1",
    subjectKind: "interaction",
    subjectId: "interaction-1",
    kind: "request_confirmation",
    status: "pending",
    issue: { id: "issue-1", identifier: "TES-4", title: "Bütçe isteği: Apple Ads · Örnek uygulama A · Aralık 2026" },
    title: null,
    summary: null,
    category: "budget",
    department: null,
    card: {
      question: "Apple Ads · Örnek uygulama A Aralık bütçesi 4.500 $'dan 6.000 $'a çıksın mı?",
      what: "Aylık bütçe 6.000 $ olur.",
      why: "Kampanya her gün bütçesini erken bitiriyor.",
      ifYes: "Aralık planı 6.000 $ olur.",
      ifNo: "Aralık bütçesi 4.500 $ kalır.",
    },
    urgency: "normal",
    deadlineAt: null,
    escalated: false,
    deciders: [{ userId: "owner-1", name: "Sahip" }],
    isMine: true,
    createdByAgent: null,
    createdAt: "2026-11-27T08:00:00.000Z",
    payload: { version: 1, prompt: "x", acceptLabel: "Onayla", rejectLabel: "Reddet" },
    ...overrides,
  };
}

describe("Finans › the Decision Center's money block", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.decisionLink.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("draws a budget request: the plans, the campaigns, the expected result and this month", async () => {
    financeApi.decisionLink.mockResolvedValue(budgetRequestBlock());
    // Phase 1's block, whatever the build's flag (the phase-2 columns are in FinanceStopBlock.test.tsx).
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-a-req" features={{ returns: false }} />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(financeApi.decisionLink).toHaveBeenCalledWith("company-1", "int-a-req");
    expect(block()?.getAttribute("data-finance-block")).toBe("budget_request");
    const text = n(block()?.textContent);
    expect(text).toContain("RakamlarKart açıldığı andaki rakamlar");
    expect(text).toContain("Bugünkü plan4.500 $");
    expect(text).toContain("Önerilen · Aralık 20266.000 $");
    expect(text).toContain("Fark · ayda+1.500 $");
    expect(block()?.querySelector("[data-finance-compare]")?.getAttribute("aria-label")).toBe(
      "Bugünkü bütçe 4.500 $, önerilen bütçe 6.000 $",
    );
    const rows = [...(block()?.querySelectorAll("[data-finance-campaigns] tbody tr") ?? [])].map((row) => n(row.textContent));
    expect(rows).toEqual(["Örnek kampanya 11.620 $"]);
    // Subscriber columns wait for data; verdicts and 7/30/60-day figures wait for phase 2.
    expect(text).not.toContain("Abone başı");
    for (const word of ["Erken", "Kârlı", "Hüküm", "Geri ödeme", "Her 1 $ için", "Beklenen etki"]) expect(text, word).not.toContain(word);
    expect(text).toContain("Beklenen sonuçayda 250 yeni abone · 60 günde her 1 $ en az 1,20 $");
    expect(n(block()?.querySelector("[data-finance-month-status]")?.textContent)).toBe(
      "4.500 $'ın 4.180 $'ı harcandı; ay sonu tahmini 4.640 $. Bu hızla 30 Kas tarihinde dolar.",
    );
    expect(text).toContain("İsteyen: Karar veren 1");
    expect(linkIn(block(), "Bütçe'de aç")?.getAttribute("href")).toBe("/TES/finance/budget?month=2026-12");
  });

  // Phase-2 integration: a Paperclip campaign's own budget request (one budget for the whole campaign, no month).
  it("draws a campaign budget request with the campaign's money, no month and a link to its Para tab", async () => {
    const data = budgetRequestBlock();
    const campaignId = "3f2b7c1e-8d4a-4b6f-9a2e-5c7d1e0f4a21";
    financeApi.decisionLink.mockResolvedValue({
      ...data,
      budgetRequest: {
        ...data.budgetRequest!,
        areaName: "Örnek kampanya (Paperclip)",
        month: null,
        currentPlanCents: "60000.0000000",
        requestedCents: "80000.0000000",
        increaseCents: "20000.0000000",
        monthStatus: { planCents: "60000.0000000", spentCents: "41000.0000000", forecastCents: "41000.0000000", fillDay: null },
        campaigns: [],
        expectedEffect: null,
        expected: {},
        previousRequests: [],
        campaign: {
          roadmapItemId: campaignId,
          title: "Örnek kampanya (Paperclip)",
          startDay: "2026-11-24",
          endDay: "2026-11-30",
          asOfDay: "2026-11-27",
          manualCents: "7000.0000000",
          agentCents: "34000.0000000",
          adCents: "25000.0000000",
          totalCostCents: "66000.0000000",
          budgetUsePercent: "68",
          revenueCents: "326000.0000000",
          ratio: "4.9394",
          paybackDay: 1,
          verdict: "early",
          targetRatio: "3.0000",
        },
      },
    });
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-camp-req" features={{ returns: true }} />);
    await waitFor(() => expect(block()?.querySelector("[data-finance-campaign-request]")).toBeTruthy());
    const text = n(block()?.textContent);
    expect(text).toContain("Bugünkü kampanya bütçesi600 $");
    expect(text).toContain("Önerilen kampanya bütçesi800 $");
    // One budget for the whole campaign: no month and no "per month".
    expect(text).toContain("Fark+200 $");
    expect(text).not.toContain("ayda");
    expect(text).not.toContain("Önerilen ·");
    const figure = (key: string) => n(block()?.querySelector(`[data-finance-campaign-figure="${key}"]`)?.textContent);
    expect(figure("cost")).toBe("Bütçeye sayılan harcama410 $Bugünkü bütçenin %68 kadarı");
    expect(figure("revenue")).toBe("Kampanya ekranlarının geliri3.260 $Harcanan her 1 $ 4,94 $ getirdi");
    expect(figure("verdict")).toBe("HükümErkenHedef 3,00 $ · 1. günde geri döndü");
    expect(n(block()?.querySelector("[data-finance-campaign-request-ads]")?.textContent)).toBe(
      "Bağlı reklam kampanyalarının 250 $ harcaması bu bütçeye sayılmaz; kendi alanının bütçesinden düşer.",
    );
    expect(text).toContain("Rakamlar 27 Kas gününe kadar.");
    // No ad campaign table and no "names no campaign" line for a campaign's own budget.
    expect(block()?.querySelector("[data-finance-campaigns]")).toBeNull();
    expect(text).not.toContain("İstek bir kampanya adı vermiyor.");
    expect(n(block()?.querySelector('[data-finance-month-status="campaign"]')?.textContent)).toBe("410 $ harcandı; bugünkü bütçe 600 $.");
    expect(linkIn(block(), "Bütçe'de aç")).toBeUndefined();
    expect(linkIn(block(), "Kampanyanın parasını aç")?.getAttribute("href")).toBe(`/TES/roadmap/${campaignId}?tab=money`);
  });

  it("shows the expected effect and the attention mark when the server sends them", async () => {
    const data = budgetRequestBlock();
    data.budgetRequest!.expectedEffect = { increaseCents: "150000.0000000", revenue60Cents: "260000.0000000" };
    data.budgetRequest!.campaigns[0]!.brandSearch = true;
    data.budgetRequest!.campaigns[0]!.paidSubscribers = 61;
    data.budgetRequest!.campaigns[0]!.costPerSubscriberCents = "623.0000000";
    financeApi.decisionLink.mockResolvedValue(data);
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-a-req" />);
    await waitFor(() => expect(block()).not.toBeNull());
    const text = n(block()?.textContent);
    expect(n(block()?.querySelector("[data-finance-effect]")?.textContent)).toBe(
      "Beklenen etkiTahmini+1.500 $ harcama → 60 günde yaklaşık +2.600 $ gelirTahmin: işaretli kampanyalar getirisini korursa. Dönem bitince gerçekleşenle karşılaştırılır.",
    );
    expect(text).toContain("Örnek kampanya 1Dikkat: bir kısmı zaten gelirdi1.620 $616,23 $");
    expect(text).toContain("DikkatÖrnek kampanya 1 dikkat işaretli");
  });

  it("keeps earlier requests' results out until returns ship (phase 2), then lists the last two", async () => {
    const data = budgetRequestBlock();
    data.budgetRequest!.previousRequests = [
      { month: "2026-10", fromCents: "350000.0000000", toCents: "450000.0000000", result: "running", expected: {}, actual: {} },
      { month: "2026-08", fromCents: null, toCents: "300000.0000000", result: "met", expected: {}, actual: {} },
      { month: "2026-06", fromCents: "200000.0000000", toCents: "250000.0000000", result: "partial", expected: {}, actual: {} },
    ];
    financeApi.decisionLink.mockResolvedValue(data);
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-a-req" features={{ returns: false }} />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(block()?.querySelector("[data-finance-previous]")).toBeNull();
    expect(n(block()?.textContent)).not.toContain("Önceki istekler");

    act(() => root.unmount());
    root = createRoot(container);
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-a-req" features={{ returns: true }} />);
    await waitFor(() => expect(block()?.querySelector("[data-finance-previous]")).toBeTruthy());
    expect([...(block()?.querySelectorAll("[data-finance-previous] > span") ?? [])].map((line) => n(line.textContent))).toEqual([
      "Ekim 2026: 3.500 $ → 4.500 $ · Sürüyor",
      "Ağustos 2026: 3.000 $ · Tuttu",
    ]);
  });

  it("draws an overrun: the spend bar against the cap, the forecast past it and the fill day", async () => {
    financeApi.decisionLink.mockResolvedValue(overrunBlock());
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-b-over" />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(block()?.getAttribute("data-finance-block")).toBe("budget_overrun");
    const bar = block()?.querySelector("[data-finance-overrun-bar]");
    expect(bar?.getAttribute("role")).toBe("img");
    expect(n(bar?.getAttribute("aria-label"))).toBe(
      "Kasım 2026 bütçesi: 4.500 $ tavanın 4.180 $'ı harcandı, ay sonu tahmini 4.640 $, tavanı 140 $ aşar.",
    );
    const text = n(block()?.textContent);
    expect(text).toContain("4.180 $ harcandı · %93 · kalan 320 $");
    expect(text).toContain("Tavan 4.500 $");
    expect(text).toContain("Ay sonu tahmini 4.640 $ · tavanı 140 $ aşar");
    expect(text).toContain("Bu hızla tavan 30 Kas tarihinde dolar. Ek verilirse reklamlar ay sonuna kadar sürer; verilmezse 30 Kas tarihinden ay sonuna kadar durur.");
    expect(text).toContain("Tahmin son 7 günün harcama hızıyla hesaplandı: günde 153,33 $.");
    expect(text).toContain("Onaylanırsa yeni tavan 4.640 $ olur.");
    expect(text).toContain("Ay sonu tahmini bütçeyi aştığı için açıldı.");
    expect(linkIn(block(), "Bütçe'de aç")?.getAttribute("href")).toBe("/TES/finance/budget?month=2026-11");
  });

  it("draws a connection request and links to the flow once it is approved", async () => {
    financeApi.decisionLink.mockResolvedValue(connectionBlock("open"));
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-conn" />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(block()?.getAttribute("data-finance-block")).toBe("connection_request");
    const text = n(block()?.textContent);
    expect(text).toContain("Gereken bağlantı");
    expect(text).toContain("SistemApple Ads");
    expect(text).toContain("YetkiApple Ads API kullanıcısı (okuma; yazma yetkisi de olabilir, Finans yalnız okur)");
    expect(text).toContain("CihazÖrnek Mac A");
    expect(text).toContain("AkışCihazda kurulum");
    expect(text).toContain("Ajanlar anahtar isteyemez, yalnız bağlantı ister.");
    expect(linkIn(block(), "Kaynakları aç")?.getAttribute("href")).toBe("/TES/finance/sources");
    expect(linkIn(block(), "Kurulum ekranını aç")).toBeUndefined();

    act(() => root.unmount());
    root = createRoot(container);
    financeApi.decisionLink.mockResolvedValue(connectionBlock("approved"));
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-conn" />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(linkIn(block(), "Kurulum ekranını aç")?.getAttribute("href")).toBe("/TES/finance/sources/source-apple-a/device-setup");
  });

  // Fork (finance, owner request 2026-11-30): a marketing decider asks too, the product may be left out, and the card
  // carries the service's "Nasıl bağlanır?" guide.
  it("draws a person's request with the guide, and leads an answered one without a source to Kaynak ekle", async () => {
    const asked = (state: BusinessDecisionMoneyBlock["state"]): BusinessDecisionMoneyBlock => ({
      ...connectionBlock(state),
      openedBy: { actorType: "user", name: "Örnek karar veren" },
      connection: {
        service: "appsflyer",
        productName: null,
        permission: "server text",
        deviceName: null,
        flow: "key_entry",
        sourceId: null,
        flowPath: "/finance/sources",
      },
    });
    financeApi.decisionLink.mockResolvedValue(asked("open"));
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-ask" />);
    await waitFor(() => expect(block()).not.toBeNull());
    const text = n(block()?.textContent);
    expect(text).toContain("SistemAppsFlyer");
    expect(text).toContain("YetkiFinans için açılan AppsFlyer API anahtarı (API V2 token); iki uygulama aynı anahtarı kullanabilir");
    expect(text).toContain("ÜrünSeçilmedi; Kaynak ekle'de seçilir");
    expect(text).toContain("Anahtar istenmez; anahtarı yalnız sen girersin.");
    expect(text).not.toContain("Ajanlar anahtar isteyemez");
    expect(block()?.querySelector("[data-finance-opened-by]")?.textContent).toBe("Açan: Örnek karar veren");
    expect(linkIn(block(), "Kaynakları aç")?.getAttribute("href")).toBe("/TES/finance/sources");
    const guide = block()?.querySelector("[data-connection-guide]");
    expect(guide?.getAttribute("data-connection-guide")).toBe("appsflyer");
    await act(async () => guide!.querySelector<HTMLButtonElement>("[data-connection-guide-toggle]")!.click());
    expect(guide?.querySelector('[role="region"]')?.textContent).toContain("Security Center");

    act(() => root.unmount());
    root = createRoot(container);
    financeApi.decisionLink.mockResolvedValue(asked("approved"));
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-ask" />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(linkIn(block(), "Kurulum ekranını aç")?.getAttribute("href")).toBe("/TES/finance/sources?add=appsflyer");
    // An agent's device card shows its own guide too.
    act(() => root.unmount());
    root = createRoot(container);
    financeApi.decisionLink.mockResolvedValue(connectionBlock("open"));
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-conn" />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(block()?.querySelector("[data-connection-guide]")?.getAttribute("data-connection-guide")).toBe("apple_ads");
  });

  it("words the connection's permission in the UI language, not the server's Turkish text (review 1b #19)", async () => {
    await i18n.changeLanguage("en");
    try {
      financeApi.decisionLink.mockResolvedValue(connectionBlock("open"));
      await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-conn" />);
      await waitFor(() => expect(block()).not.toBeNull());
      expect(n(block()?.textContent)).toContain("PermissionApple Ads API user (read; it may also write, Finance only reads)");
      expect(n(block()?.textContent)).not.toContain("yalnız okuma");

      act(() => root.unmount());
      root = createRoot(container);
      const adapty = connectionBlock("open");
      adapty.connection = {
        ...adapty.connection!,
        service: "adapty",
        permission: "uygulamaya özel, yalnız Finans'ın kullandığı ayrı anahtar",
        flow: "key_entry",
        deviceName: null,
      };
      financeApi.decisionLink.mockResolvedValue(adapty);
      await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-conn-2" />);
      await waitFor(() => expect(block()).not.toBeNull());
      expect(n(block()?.textContent)).toContain("PermissionAn app-specific key that only Finance uses");
      expect(n(block()?.textContent)).not.toContain("uygulamaya özel");
    } finally {
      await i18n.changeLanguage("tr");
    }
    // Turkish words Adapty's key the same way, from the screen's own text.
    act(() => root.unmount());
    root = createRoot(container);
    const adapty = connectionBlock("open");
    adapty.connection = { ...adapty.connection!, service: "adapty", permission: "server text", flow: "key_entry", deviceName: null };
    financeApi.decisionLink.mockResolvedValue(adapty);
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-conn-3" />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(n(block()?.textContent)).toContain("YetkiUygulamaya özel, yalnız Finans'ın kullandığı ayrı anahtar");
  });

  // Fork (finance) AdMob/DigitalOcean (doc §8.10, §8.11): their permission in the UI language, and their guide.
  it("words AdMob's report-only Google scope and DigitalOcean's billing:read token, in both languages", async () => {
    const keyed = (service: "admob" | "digitalocean", interactionId: string): BusinessDecisionMoneyBlock => ({
      ...connectionBlock("approved"),
      connection: {
        service,
        productName: null,
        permission: "server text",
        deviceName: null,
        flow: "key_entry",
        sourceId: null,
        flowPath: "/finance/sources",
      },
      linkId: interactionId,
    });
    financeApi.decisionLink.mockResolvedValue(keyed("admob", "int-admob"));
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-admob" />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(n(block()?.textContent)).toContain("SistemAdMob");
    expect(n(block()?.textContent)).toContain("YetkiYalnız AdMob raporlarını okur (Google izni: admob.report), sahibin kendi Google Cloud istemcisiyle");
    expect(block()?.querySelector("[data-connection-guide]")?.getAttribute("data-connection-guide")).toBe("admob");
    // No source yet: the answered card leads to "Kaynak ekle" on AdMob (the owner types the app id there).
    expect(linkIn(block(), "Kurulum ekranını aç")?.getAttribute("href")).toBe("/TES/finance/sources?add=admob");

    act(() => root.unmount());
    root = createRoot(container);
    financeApi.decisionLink.mockResolvedValue(keyed("digitalocean", "int-do"));
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-do" />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(n(block()?.textContent)).toContain("YetkiYalnız billing:read izni olan, bitiş tarihli Custom Scopes anahtarı");
    expect(block()?.querySelector("[data-connection-guide]")?.getAttribute("data-connection-guide")).toBe("digitalocean");

    await i18n.changeLanguage("en");
    try {
      act(() => root.unmount());
      root = createRoot(container);
      financeApi.decisionLink.mockResolvedValue(keyed("admob", "int-admob-en"));
      await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-admob-en" />);
      await waitFor(() => expect(block()).not.toBeNull());
      expect(n(block()?.textContent)).toContain("PermissionOnly reads AdMob reports (Google scope admob.report), with the owner's own Google Cloud client");

      act(() => root.unmount());
      root = createRoot(container);
      financeApi.decisionLink.mockResolvedValue(keyed("digitalocean", "int-do-en"));
      await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-do-en" />);
      await waitFor(() => expect(block()).not.toBeNull());
      expect(n(block()?.textContent)).toContain("PermissionA Custom Scopes token with only billing:read and an expiry");
      expect(n(block()?.textContent)).not.toContain("server text");
    } finally {
      await i18n.changeLanguage("tr");
    }
  });

  it("names who opened an overrun or a connection card, and nobody when the opener is gone", async () => {
    financeApi.decisionLink.mockResolvedValue({ ...overrunBlock(), openedBy: { actorType: "user", name: "Örnek sahip" } });
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-b-over" />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(block()?.querySelector("[data-finance-opened-by]")?.textContent).toBe("Açan: Örnek sahip");

    act(() => root.unmount());
    root = createRoot(container);
    financeApi.decisionLink.mockResolvedValue({ ...connectionBlock("open"), openedBy: { actorType: "agent", name: "Örnek ajan" } });
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-conn" />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(block()?.querySelector("[data-finance-opened-by]")?.textContent).toBe("Açan: Örnek ajan (ajan)");

    act(() => root.unmount());
    root = createRoot(container);
    financeApi.decisionLink.mockResolvedValue({ ...overrunBlock(), openedBy: { actorType: "agent", name: null } });
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-b-over" />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(block()?.querySelector("[data-finance-opened-by]")).toBeNull();
    expect(n(block()?.textContent)).toContain("Ay sonu tahmini bütçeyi aştığı için açıldı.");
  });

  it("shows nothing for a card without a finance link, and says why the figures could not be read", async () => {
    financeApi.decisionLink.mockRejectedValue(new ApiError("Not found", 404, { error: "Not found", code: "not_found" }));
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-x" />);
    await waitFor(() => expect(financeApi.decisionLink).toHaveBeenCalled());
    await settle();
    expect(container.textContent).toBe("");

    act(() => root.unmount());
    root = createRoot(container);
    financeApi.decisionLink.mockRejectedValue(new ApiError("Server", 500, { error: "Internal error" }));
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-y" />);
    await waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
    expect(container.textContent).toContain("Kartın rakamları okunamadı: İstek tamamlanamadı (hata 500). Biraz sonra tekrar dene.");
  });

  it("puts the block inside a budget card in the Decision Center, between the card's rows and its buttons", async () => {
    financeApi.decisionLink.mockResolvedValue(budgetRequestBlock());
    await render(<DecisionCenterCard item={card()} />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(financeApi.decisionLink).toHaveBeenCalledWith("company-1", "interaction-1");
    const article = container.querySelector("article")!;
    const order = [...article.querySelectorAll("dl, [data-finance-block], button")].map((element) =>
      element.matches("dl") ? "rows" : element.matches("[data-finance-block]") ? "block" : "button",
    );
    expect(order.indexOf("rows")).toBeLessThan(order.indexOf("block"));
    expect(order.indexOf("block")).toBeLessThan(order.indexOf("button"));
    // The answer buttons stay the card's own.
    expect([...article.querySelectorAll("button")].map((button) => button.textContent?.trim())).toContain("Onayla");
  });

  it("asks only for budget and connection cards in phase 1, and for marketing (stop) cards once returns ship", async () => {
    financeApi.decisionLink.mockResolvedValue(connectionBlock());
    await render(<DecisionCenterCard item={card({ category: "access_security", subjectId: "interaction-2" })} />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(financeApi.decisionLink).toHaveBeenCalledWith("company-1", "interaction-2");

    // Fork (finance, phase 2): the Decision Center follows the build's flag; a marketing card is a stop card candidate.
    // Returns have shipped (decision 8 of the phase-2 integration), so a marketing card asks for its block.
    const marketing = card({ category: "marketing", subjectId: "interaction-4" });
    expect(financeDecisionInteractionId(marketing, { returns: false })).toBeNull();
    expect(financeDecisionInteractionId(marketing, { returns: true })).toBe("interaction-4");
    expect(BUSINESS_FINANCE_FEATURES.returns).toBe(true);
    financeApi.decisionLink.mockClear();
    act(() => root.unmount());
    root = createRoot(container);
    await render(<DecisionCenterCard item={marketing} />);
    await waitFor(() => expect(financeApi.decisionLink).toHaveBeenCalledWith("company-1", "interaction-4"));

    for (const other of [
      card({ category: "creative", subjectId: "interaction-3" }),
      card({ subjectKind: "approval", subjectId: "approval-1", kind: "budget_override_required" }),
    ]) {
      financeApi.decisionLink.mockClear();
      act(() => root.unmount());
      root = createRoot(container);
      await render(<DecisionCenterCard item={other} />);
      await settle();
      expect(financeApi.decisionLink, `${other.category} ${other.subjectKind}`).not.toHaveBeenCalled();
      expect(block()).toBeNull();
    }
  });
});
