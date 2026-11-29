// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DecisionCenterItem } from "@paperclipai/shared";
import { ThemeProvider } from "@/context/ThemeContext";
import { i18n } from "../../../i18n";
import { DecisionCenterCard } from "../DecisionCenterCard";
import { FinanceDecisionBlock } from "./FinanceDecisionBlock";
import { budgetRequestBlock } from "./budget-test-fixtures";
import { stopBlock } from "./history-test-fixtures";

/**
 * Fork (finance, phase 2): the stop or continue card's money block in the Decision Center (doc §10.4, §10.7, draft
 * FinansKararlar card A), the request card's phase-2 columns, and a finance card routed to the owners named as such
 * instead of "Odaya yönlenmemiş" (polish after phase 1b).
 */

const financeApi = vi.hoisted(() => ({ decisionLink: vi.fn() }));
const departmentsApi = vi.hoisted(() => ({ rejectDecision: vi.fn() }));
const issuesApi = vi.hoisted(() => ({ acceptInteraction: vi.fn(), rejectInteraction: vi.fn() }));
const approvalsApi = vi.hoisted(() => ({ approve: vi.fn(), reject: vi.fn(), requestRevision: vi.fn() }));
const pages = vi.hoisted(() => ({ returns: "/finance/returns" as string | null }));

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
// Getiri registers its page in its own build step; the block links to it only while it has one.
vi.mock("./finance-model", async (importOriginal) => {
  const original = await importOriginal<typeof import("./finance-model")>();
  return {
    ...original,
    financeTabPath: (tab: Parameters<typeof original.financeTabPath>[0], registry?: Parameters<typeof original.financeTabPath>[1]) =>
      tab === "returns" ? pages.returns : original.financeTabPath(tab, registry),
  };
});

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

async function rerender(node: ReactNode) {
  act(() => root.unmount());
  root = createRoot(container);
  await render(node);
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

describe("Finans › the stop card in the Decision Center", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.decisionLink.mockReset();
    pages.returns = "/finance/returns";
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("draws the campaign's numbers: spend, subscribers, cost against the other campaigns, the 60-day return and the verdict", async () => {
    financeApi.decisionLink.mockResolvedValue(stopBlock());
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-stop" features={{ returns: true }} />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(financeApi.decisionLink).toHaveBeenCalledWith("company-1", "int-stop");
    expect(block()?.getAttribute("data-finance-block")).toBe("campaign_stop");
    const text = n(block()?.textContent);
    expect(text).toContain("RakamlarKart açıldığı andaki rakamlar");
    const tiles = [...(block()?.querySelectorAll("[data-finance-stop-tiles] > div") ?? [])].map((tile) => n(tile.textContent));
    expect(tiles).toEqual([
      "Kasım harcaması1.240 $Örnek uygulama A",
      "Ücretli abone37Kasım ayında bu reklamdan gelen",
      "Abone başı maliyet33,51 $Diğer kampanyalarda: Örnek kampanya 1 11,41 $ · Örnek kampanya 4 6,23 $",
      "60 günde her 1 $ →0,58 $hedef 1,00 $Zararda",
    ]);
    expect(block()?.querySelector("[data-finance-stop-verdict]")?.getAttribute("data-finance-stop-verdict")).toBe("losing");
  });

  // Phase-2 integration, decision 5: the card's "ayda yaklaşık" clause uses the last 30 days; the block names them too.
  it("adds the last 30 days of spend under the month's spend when the card froze them", async () => {
    financeApi.decisionLink.mockResolvedValue(stopBlock({ last30SpendCents: "131000.0000000" }));
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-stop-30" features={{ returns: true }} />);
    await waitFor(() => expect(block()).not.toBeNull());
    const first = n(block()?.querySelector("[data-finance-stop-tiles] > div")?.textContent);
    expect(first).toBe("Kasım harcaması1.240 $Örnek uygulama A · son 30 günde 1.310 $");
    // A card frozen before the field existed reads as before.
    financeApi.decisionLink.mockResolvedValue(stopBlock({ productName: null }));
    await rerender(<FinanceDecisionBlock companyId="company-1" interactionId="int-stop-31" features={{ returns: true }} />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(block()?.querySelector("[data-finance-stop-spend-note]")).toBeNull();
  });

  it("draws the 7/30/60-day chart against the target line, with a text alternative", async () => {
    financeApi.decisionLink.mockResolvedValue(stopBlock());
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-stop" features={{ returns: true }} />);
    await waitFor(() => expect(block()?.querySelector("[data-finance-stop-chart]")).toBeTruthy());
    const chart = block()!.querySelector("[data-finance-stop-chart]")!;
    const image = chart.querySelector('[role="img"]')!;
    expect(n(image.getAttribute("aria-label"))).toBe("Her 1 $ için 7 günde 0,14 $, 30 günde 0,42 $, 60 günde 0,58 $ geldi. Hedef 1,00 $.");
    expect(chart.textContent).toContain("Her 1 $ kaç $ getirdi");
    expect(n(chart.textContent)).toContain("Hedef 1,00 $");
    const heights = [...chart.querySelectorAll<HTMLElement>("[data-finance-stop-bar] > span:last-child")].map((bar) => bar.style.height);
    expect(heights).toEqual(["14%", "42%", "58%"]);
    expect(chart.querySelector<HTMLElement>("[data-finance-stop-target]")?.style.bottom).toBe("100%");
    expect(chart.textContent).toContain("7 günde30 günde60 günde");
    expect(chart.querySelector("[data-finance-stop-below]")?.textContent).toBe("Üç ölçümde de hedef çizgisinin altında kaldı.");
  });

  it("names the opener and links to Getiri only while Getiri has a page and returns ship", async () => {
    financeApi.decisionLink.mockResolvedValue(stopBlock());
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-stop" features={{ returns: true }} />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(n(block()?.textContent)).toContain("Getiri'de hüküm Zararda çıkınca açıldı.");
    expect(block()?.querySelector("[data-finance-opened-by]")?.textContent).toBe("Açan: Örnek ajan (ajan)");
    expect(linkIn(block(), "Getiri'de aç")?.getAttribute("href")).toBe("/TES/finance/returns");
    // The card's own buttons answer it: the block offers none, and no undo (H10).
    expect(block()?.querySelectorAll("button")).toHaveLength(0);

    pages.returns = null;
    await rerender(<FinanceDecisionBlock companyId="company-1" interactionId="int-stop-2" features={{ returns: true }} />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(linkIn(block(), "Getiri'de aç")).toBeUndefined();

    pages.returns = "/finance/returns";
    await rerender(<FinanceDecisionBlock companyId="company-1" interactionId="int-stop-3" features={{ returns: false }} />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(linkIn(block(), "Getiri'de aç")).toBeUndefined();
  });

  it("reads a missing month, missing figures and the payback and verdict-age notes", async () => {
    financeApi.decisionLink.mockResolvedValue(
      stopBlock({
        month: undefined,
        paidSubscribers: null,
        costPerSubscriberCents: null,
        otherCampaignsCostPerSubscriber: [],
        ratios: { d7: "1.2000", d30: "1.1000", d60: "0.9000" },
        verdictDays: 45,
        paybackDay: null,
      }),
    );
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-stop" features={{ returns: true }} />);
    await waitFor(() => expect(block()).not.toBeNull());
    const tiles = [...(block()?.querySelectorAll("[data-finance-stop-tiles] > div") ?? [])].map((tile) => n(tile.textContent));
    expect(tiles[0]).toBe("Aylık harcama1.240 $Örnek uygulama A");
    expect(tiles[1]).toBe("Ücretli abone—Bu reklamdan gelen");
    expect(tiles[2]).toBe("Abone başı maliyet—");
    expect(block()?.querySelector("[data-finance-stop-below]")?.textContent).toBe("60 günde hedef çizgisinin altında kaldı.");
    expect(block()?.querySelector("[data-finance-stop-notes]")?.textContent).toBe(
      "Harcama 60 günde geri dönmüyor. Hüküm 45 günlük orana göre verildi.",
    );

    financeApi.decisionLink.mockResolvedValue(stopBlock({ paybackDay: 23 }));
    await rerender(<FinanceDecisionBlock companyId="company-1" interactionId="int-stop-2" features={{ returns: true }} />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(block()?.querySelector("[data-finance-stop-notes]")?.textContent).toBe("Harcama 23. günde geri döndü.");
  });

  it("says how an answered card ended: stop, keep with the day it is measured again, or no answer", async () => {
    financeApi.decisionLink.mockResolvedValue(stopBlock({ answer: "stop" }, "approved"));
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-stop" features={{ returns: true }} />);
    await waitFor(() => expect(block()?.querySelector("[data-finance-stop-answer]")).toBeTruthy());
    expect(block()?.querySelector("[data-finance-stop-answer]")?.getAttribute("data-finance-stop-answer")).toBe("stopped");
    expect(block()?.querySelector("[data-finance-stop-answer]")?.textContent).toContain("Karar: durdur.");
    expect(block()?.querySelector("[data-finance-stop-answer]")?.textContent).toContain("Paperclip hiçbir şeyi durdurmaz.");

    financeApi.decisionLink.mockResolvedValue(stopBlock({ answer: "keep", reopenAfter: "2026-12-12T12:00:00.000Z" }, "rejected"));
    await rerender(<FinanceDecisionBlock companyId="company-1" interactionId="int-stop-2" features={{ returns: true }} />);
    await waitFor(() => expect(block()?.querySelector("[data-finance-stop-answer]")).toBeTruthy());
    expect(block()?.querySelector("[data-finance-stop-answer]")?.textContent).toMatch(
      /^Karar: devam\. Kampanya yayında kalır; 1[23] Ara tarihinden sonra yeniden ölçülür ve yeni kart açılabilir\.$/,
    );

    financeApi.decisionLink.mockResolvedValue(stopBlock({}, "expired"));
    await rerender(<FinanceDecisionBlock companyId="company-1" interactionId="int-stop-3" features={{ returns: true }} />);
    await waitFor(() => expect(block()?.querySelector("[data-finance-stop-answer]")).toBeTruthy());
    expect(block()?.querySelector("[data-finance-stop-answer]")?.textContent).toBe("Kart cevapsız kapandı.");

    financeApi.decisionLink.mockResolvedValue(stopBlock());
    await rerender(<FinanceDecisionBlock companyId="company-1" interactionId="int-stop-4" features={{ returns: true }} />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(block()?.querySelector("[data-finance-stop-answer]")).toBeNull();
  });

  it("speaks English", async () => {
    await i18n.changeLanguage("en");
    try {
      financeApi.decisionLink.mockResolvedValue(stopBlock());
      await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-stop" features={{ returns: true }} />);
      await waitFor(() => expect(block()).not.toBeNull());
      const tiles = [...(block()?.querySelectorAll("[data-finance-stop-tiles] > div") ?? [])].map((tile) => n(tile.textContent));
      expect(tiles[0]).toBe("November spend$1,240Örnek uygulama A");
      expect(tiles[3]).toBe("Every $1 in 60 days →$0.58target $1.00Losing");
      expect(n(block()?.querySelector('[data-finance-stop-chart] [role="img"]')?.getAttribute("aria-label"))).toBe(
        "Every $1 brought $0.14 in 7 days, $0.42 in 30 days and $0.58 in 60 days. Target $1.00.",
      );
    } finally {
      await i18n.changeLanguage("tr");
    }
  });

  it("asks for a marketing card's block in the Decision Center once returns ship", async () => {
    financeApi.decisionLink.mockResolvedValue(stopBlock());
    await render(
      <DecisionCenterCard
        item={card({
          category: "marketing",
          subjectId: "interaction-stop",
          department: { id: "room-m", key: "pazarlama", name: "Pazarlama odası", color: null },
          card: {
            question: "Örnek uygulama A · Örnek kampanya 2 reklamı durdurulsun mu?",
            what: "“Örnek kampanya 2” kampanyası reklam panelinde durdurulur.",
            why: "Kasım harcaması 1.240 $.",
            ifYes: "Kampanya durur.",
            ifNo: "Yayında kalır; 14 gün sonra yeniden ölçülür.",
          },
          payload: { version: 1, prompt: "x", acceptLabel: "Durdur", rejectLabel: "Devam et" },
        })}
      />,
    );
    await settle();
    // The Decision Center reads the build's phase flags: a marketing card asks once returns ship (§10.7), and returns
    // have shipped (decision 8 of the phase-2 integration).
    const { BUSINESS_FINANCE_FEATURES } = await import("@paperclipai/shared");
    expect(BUSINESS_FINANCE_FEATURES.returns).toBe(true);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(financeApi.decisionLink).toHaveBeenCalledWith("company-1", "interaction-stop");
    const buttons = [...container.querySelectorAll("article button")].map((button) => button.textContent?.trim());
    expect(buttons).toEqual(expect.arrayContaining(["Durdur", "Devam et"]));
  });
});

describe("Finans › the request card's phase-2 columns", () => {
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

  it("adds the 7/30/60-day returns, the payback day and the verdict once returns ship, and nothing before", async () => {
    const data = budgetRequestBlock();
    data.budgetRequest!.campaigns = [
      { ...data.budgetRequest!.campaigns[0]!, ratios: { d7: "0.3800", d30: "1.2200", d60: "1.7100" }, paybackDay: 23, verdict: "profitable" },
      {
        name: "Örnek kampanya 2",
        monthSpendCents: "124000.0000000",
        paidSubscribers: null,
        costPerSubscriberCents: null,
        ratios: { d7: "0.1400", d30: null, d60: null },
        paybackDay: null,
        verdict: "early",
        brandSearch: false,
      },
    ];
    financeApi.decisionLink.mockResolvedValue(data);
    await render(<FinanceDecisionBlock companyId="company-1" interactionId="int-a-req" features={{ returns: true }} />);
    await waitFor(() => expect(block()).not.toBeNull());
    const head = [...(block()?.querySelectorAll("[data-finance-campaigns] thead th") ?? [])].map((th) => th.textContent);
    expect(head).toEqual(["Artışın gideceği kampanya", "Harcama", "Her 1 $ için 7 / 30 / 60 günde", "Geri ödeme", "Hüküm"]);
    const rows = [...(block()?.querySelectorAll("[data-finance-campaigns] tbody tr") ?? [])].map((row) => n(row.textContent));
    expect(rows).toEqual([
      "Örnek kampanya 11.620 $0,38 $ · 1,22 $ · 1,71 $23 günKârlı",
      "Örnek kampanya 21.240 $0,14 $ · — · —60 günde dönmüyorErken",
    ]);

    await rerender(<FinanceDecisionBlock companyId="company-1" interactionId="int-a-req-2" features={{ returns: false }} />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(n(block()?.textContent)).not.toContain("Geri ödeme");
    expect(block()?.querySelector("[data-finance-campaign-verdict]")).toBeNull();
  });
});

describe("Finans › a finance card routed to the owners", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.decisionLink.mockReset().mockResolvedValue(budgetRequestBlock());
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("names the company owner with the card's type instead of 'Odaya yönlenmemiş'", async () => {
    await render(<DecisionCenterCard item={card()} />);
    await waitFor(() => expect(block()).not.toBeNull());
    const header = n(container.querySelector("article > div")?.textContent);
    expect(header).toContain("Şirket sahibi · Bütçe ve para");
    expect(container.textContent).not.toContain("Odaya yönlenmemiş");
    // The footer still names the deciders the route holds.
    expect(container.textContent).toContain("Sahip");

    await rerender(<DecisionCenterCard item={card({ category: "access_security", subjectId: "interaction-2" })} />);
    await waitFor(() => expect(block()).not.toBeNull());
    expect(n(container.querySelector("article > div")?.textContent)).toContain("Şirket sahibi · Erişim ve güvenlik");
  });

  it("keeps 'Odaya yönlenmemiş' for a card that is not a finance card or has no route", async () => {
    await render(<DecisionCenterCard item={card({ category: "design", subjectId: "interaction-3" })} />);
    await settle();
    expect(container.textContent).toContain("Odaya yönlenmemiş");
    expect(container.textContent).not.toContain("Şirket sahibi ·");

    await rerender(<DecisionCenterCard item={card({ routeId: null, subjectId: "interaction-4" })} />);
    await settle();
    expect(container.textContent).toContain("Odaya yönlenmemiş");
  });
});
