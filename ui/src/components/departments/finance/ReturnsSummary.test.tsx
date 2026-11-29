// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { PhoneReturnsBlock, VerdictCountsLine } from "./ReturnsSummary";
import { returnsRow, sampleReturnsView } from "./history-test-fixtures";

/**
 * Fork (finance, phase 2): Ayarlar's verdict counts (draft FinansAyarlar) and the phone's Getiri block (draft
 * TelefonFinans): their reads, wording, links to Getiri (only while Getiri has a page) and refusals.
 */

const financeApi = vi.hoisted(() => ({ returns: vi.fn() }));
const pages = vi.hoisted(() => ({ returns: "/finance/returns" as string | null }));

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES" } }),
  useOptionalCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES" }, companies: [] }),
}));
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
        <MemoryRouter>{node}</MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

async function rerender(node: ReactNode) {
  act(() => root.unmount());
  root = createRoot(container);
  await render(node);
}

const n = (value: string | null | undefined) => (value ?? "").replace(/ /g, " ");
const linkIn = (scope: ParentNode | null, label: string) =>
  [...(scope?.querySelectorAll("a") ?? [])].find((anchor) => anchor.textContent?.trim() === label) as HTMLAnchorElement | undefined;

describe("Finans › verdict counts and the phone's Getiri block", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.returns.mockReset().mockResolvedValue(sampleReturnsView());
    pages.returns = "/finance/returns";
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("counts this month's verdicts under the rule and links to Getiri while it has a page", async () => {
    await render(<VerdictCountsLine companyId="company-1" ruleChanged={false} />);
    expect(container.querySelector('[data-finance-verdict-counts] [role="status"]')?.textContent).toBe("Bu ayın hükümleri okunuyor…");
    await waitFor(() => expect(container.querySelector("[data-finance-verdict-counts-text]")).toBeTruthy());
    expect(financeApi.returns).toHaveBeenCalledWith("company-1", null);
    expect(container.querySelector("[data-finance-verdict-counts-text]")?.textContent).toBe(
      "Kasım ayında bu kuralla: 3 Kârlı · 1 Sınırda · 1 Zararda · 3 Erken",
    );
    expect(linkIn(container, "Getiri'de gör")?.getAttribute("href")).toBe("/TES/finance/returns");
    expect(container.querySelector("[data-finance-verdict-counts-dirty]")).toBeNull();

    pages.returns = null;
    await rerender(<VerdictCountsLine companyId="company-1" ruleChanged />);
    await waitFor(() => expect(container.querySelector("[data-finance-verdict-counts-text]")).toBeTruthy());
    expect(linkIn(container, "Getiri'de gör")).toBeUndefined();
    expect(container.querySelector("[data-finance-verdict-counts-dirty]")?.textContent).toBe(
      "Kaydedilmemiş değişiklik var: sayılar kayıtlı kurala göre; kaydedince yeni kurala göre sayılır.",
    );
  });

  it("says a refused read with its reason", async () => {
    financeApi.returns.mockRejectedValue(new ApiError("Forbidden", 403, { error: "Forbidden", code: "business_finance_owner_required" }));
    await render(<VerdictCountsLine companyId="company-1" ruleChanged={false} />);
    await waitFor(() => expect(container.querySelector('[role="alert"]')).toBeTruthy());
    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/^Bu ayın hükümleri okunamadı: /);
  });

  it("draws the phone's block: the 30-day return, the counts and the campaigns that need a look", async () => {
    await render(<PhoneReturnsBlock view={sampleReturnsView()} loading={false} error={null} />);
    const block = container.querySelector<HTMLElement>('[data-finance-phone="returns"]')!;
    expect(block.querySelector("h2")?.textContent).toBe("Getiri");
    expect(n(block.querySelector("[data-finance-phone-return30]")?.textContent)).toBe("30 günde her 1 $ ortalama 1,05 $ getirdi");
    expect([...block.querySelectorAll("[data-finance-verdict-count]")].map((pill) => pill.textContent)).toEqual([
      "3 Kârlı",
      "1 Sınırda",
      "1 Zararda",
      "3 Erken",
    ]);
    expect(block.querySelector("[data-finance-phone-verdicts]")?.getAttribute("aria-label")).toBe("Kampanya hükümleri");
    const rows = [...block.querySelectorAll("[data-finance-phone-return]")].map((row) => n(row.textContent));
    expect(rows).toEqual([
      "Örnek kampanya 2 · Örnek uygulama A60 günde her 1 $ → 0,58 $Zararda",
      "Örnek kampanya 3 · Örnek uygulama A60 günde her 1 $ → 0,92 $Sınırda",
      "Örnek kampanya 6 · Örnek uygulama B9 gündür yayında · ilk hüküm 18 Oca tarihindeErken",
    ]);
    // Each campaign opens its own Getiri row (phase-2 integration); the block's link opens the page.
    expect(block.querySelector('[data-finance-phone-return="camp-2"] a')?.getAttribute("href")).toBe("/TES/finance/returns?campaign=camp-2");
    expect(linkIn(block, "Getiri'yi aç")?.getAttribute("href")).toBe("/TES/finance/returns");
  });

  // Review 2 #14: never "60 günde her 1 $ → —" for a row that has a figure, and rows without ads read by kind.
  it("words a Paperclip campaign, a row without ads and an ad campaign judged at 30 days by how each is measured", async () => {
    const view = sampleReturnsView({
      rows: [
        returnsRow({
          id: "bf",
          name: "Örnek kampanya (Paperclip)",
          kind: "paperclip_campaign",
          channel: "paperclip",
          verdict: "losing",
          monthSpendCents: "90000.0000000",
          ratios: { d7: null, d30: null, d60: null },
          flatRatio: "0.4500",
        }),
        returnsRow({
          id: "store",
          name: "Mağaza sayfası testi",
          kind: "non_ad",
          channel: "store_page",
          verdict: "borderline",
          monthSpendCents: "30000.0000000",
          ratios: { d7: null, d30: null, d60: null },
          flatRatio: "0.8800",
          estimated: true,
        }),
        returnsRow({ id: "d30", name: "30 günde ölçülen", verdict: "borderline", monthSpendCents: "20000.0000000", ratios: { d7: "0.3000", d30: "0.9000", d60: null } }),
      ],
    });
    await render(<PhoneReturnsBlock view={view} loading={false} error={null} />);
    const block = container.querySelector<HTMLElement>('[data-finance-phone="returns"]')!;
    const rows = [...block.querySelectorAll("[data-finance-phone-return]")].map((row) => n(row.textContent));
    expect(rows).toEqual([
      "Örnek kampanya (Paperclip) · Örnek uygulama AHer 1 $ → 0,45 $ · şimdiye dek, maliyetine göreZararda",
      "Mağaza sayfası testi · Örnek uygulama AHer 1 $ → 0,88 $ · tahmini, toplam yöntemleSınırda",
      "30 günde ölçülen · Örnek uygulama A30 günde her 1 $ → 0,90 $Sınırda",
    ]);
    expect(block.textContent).not.toContain("→ —");
  });

  it("opens a campaign of a past month on that month's Getiri", async () => {
    await render(<PhoneReturnsBlock view={sampleReturnsView({ month: "2026-10", asOfDay: "2026-11-27" })} loading={false} error={null} />);
    const block = container.querySelector<HTMLElement>('[data-finance-phone="returns"]')!;
    expect(block.querySelector('[data-finance-phone-return="camp-2"] a')?.getAttribute("href")).toBe(
      "/TES/finance/returns?month=2026-10&campaign=camp-2",
    );
  });

  it("says when nothing needs a look, when there is no 30-day value yet, and offers no link without a Getiri page", async () => {
    pages.returns = null;
    const quiet = sampleReturnsView({
      rows: [returnsRow({ id: "ok", name: "Örnek kampanya 1", verdict: "profitable" }), returnsRow({ id: "new", name: "Yeni", verdict: "early", verdictFrom: null })],
    });
    quiet.summary = { ...quiet.summary, adReturn30: null };
    await render(<PhoneReturnsBlock view={quiet} loading={false} error={null} />);
    const block = container.querySelector<HTMLElement>('[data-finance-phone="returns"]')!;
    expect(block.querySelector("[data-finance-phone-return30]")?.textContent).toBe("30 günlük getiri için henüz veri yok");
    expect(block.textContent).toContain("Dikkat isteyen kampanya yok.");
    expect(block.querySelectorAll("a")).toHaveLength(0);
  });

  it("says while it reads and when the read failed", async () => {
    await render(<PhoneReturnsBlock view={undefined} loading error={null} />);
    expect(container.querySelector('[data-finance-phone="returns"] [role="status"]')?.textContent).toBe("Getiri okunuyor…");
    await rerender(<PhoneReturnsBlock view={undefined} loading={false} error={new ApiError("Server", 500, { error: "x" })} />);
    expect(container.querySelector('[data-finance-phone="returns"] [role="alert"]')?.textContent).toBe(
      "Getiri okunamadı: İstek tamamlanamadı (hata 500). Biraz sonra tekrar dene.",
    );
  });
});
