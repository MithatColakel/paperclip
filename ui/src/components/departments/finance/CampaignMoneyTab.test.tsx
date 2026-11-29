// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BUSINESS_FINANCE_FEATURES, type BusinessFinanceAccess } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { CampaignMoneyTab } from "./CampaignMoneyTab";
import { financeAccess, sourceView } from "./finance-test-fixtures";
import { ADAPTY_SOURCE_A, ADAPTY_SOURCE_B, CAMPAIGN_ITEM_ID, campaignMoney } from "./money-tabs-test-fixtures";

/**
 * Fork (finance, phase 2): a campaign's "Para" tab (doc §4.9, §6.4, §11.1, draft FinansKampanya): the tiles, revenue by
 * day in both modes, the cost lines, revenue per product, the verdict next to the campaign's own target, the waiting money
 * cards, the settings form (target and Adapty screens) and every refusal with the code's text.
 */

const financeApi = vi.hoisted(() => ({
  campaignMoney: vi.fn(),
  setCampaignMoneySettings: vi.fn(),
  sources: vi.fn(),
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

const PHASE_2 = { ...BUSINESS_FINANCE_FEATURES, returns: true, campaignMoney: true };
const OWNER = financeAccess({ features: PHASE_2 });
const DECIDER = financeAccess({ role: "marketing_decider", tabs: ["budget"], features: PHASE_2 });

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

async function renderTab(access: BusinessFinanceAccess = OWNER) {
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
}

/** Text with the formatter's no-break spaces read as plain spaces ("3.260 $"). */
const n = (value: string | null | undefined) => (value ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
const tile = (key: string) => n(container.querySelector(`[data-finance-tile="${key}"]`)?.textContent);
const block = (key: string) => container.querySelector<HTMLElement>(`[data-finance-block="${key}"]`);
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

async function typeInto(element: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
  await act(async () => {
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function choose(select: HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, value);
  await act(async () => {
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function inputLabelled(scope: ParentNode, label: string): HTMLInputElement | HTMLSelectElement {
  const element = [...scope.querySelectorAll("label")].find((candidate) => n(candidate.textContent) === label);
  expect(element, `missing field ${label}`).toBeTruthy();
  const id = element!.getAttribute("for")!;
  return scope.querySelector<HTMLInputElement | HTMLSelectElement>(`[id="${id}"]`)!;
}

describe("Kampanya › Para", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.campaignMoney.mockReset().mockResolvedValue(campaignMoney());
    financeApi.setCampaignMoneySettings.mockReset();
    financeApi.sources.mockReset();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("shows the budget, the cost, the revenue and what each dollar brought back", async () => {
    await renderTab();
    await waitFor(() => expect(container.querySelector('[data-finance-campaign-money="ready"]')).toBeTruthy());
    expect(financeApi.campaignMoney).toHaveBeenCalledWith("company-1", CAMPAIGN_ITEM_ID);
    expect(tile("budget")).toBe("Kampanya bütçesi600 $Hazırlık için · onaylı");
    expect(tile("cost")).toBe("Harcanan410 $Bütçenin %68 kadarı · 190 $ kaldı");
    expect(tile("revenue")).toBe("Gelir (elinize geçen)3.260 $24–27 Kas · kampanya ekranlarından");
    expect(tile("ratio")).toBe("Harcanan her 1 $7,95 $ getirdiHedef 3,00 $ · 1. günde geri döndü");
  });

  it("draws revenue by day with the waiting days and the baseline, and switches to extra revenue", async () => {
    await renderTab();
    await waitFor(() => expect(block("campaign-revenue")).toBeTruthy());
    const chart = block("campaign-revenue")!;
    const days = [...chart.querySelectorAll("[data-finance-revenue-day]")].map((day) => n(day.textContent));
    expect(days).toEqual(["610 $", "1.180 $", "840 $", "630 $", "bekleniyor", "bekleniyor", "bekleniyor"]);
    expect(chart.querySelector("[data-finance-baseline]")).toBeTruthy();
    expect(n(chart.textContent)).toContain("Kampanyadan önceki 7 gün: günde ortalama 285 $");
    expect(n(chart.querySelector("[data-finance-chart-note]")?.textContent)).toBe(
      "4 günde 3.260 $ geldi. Kesikli çizgi, kampanya olmasaydı beklenen günlük gelirdir.",
    );
    const img = chart.querySelector('[role="img"]');
    expect(n(img?.getAttribute("aria-label"))).toContain("24 Kas: 610 $; 25 Kas: 1.180 $");
    expect(n(img?.getAttribute("aria-label"))).toContain("30 Kas: bekleniyor");

    await click(buttonIn(chart, "Ek gelir (tahmini)"));
    expect(buttonIn(chart, "Ek gelir (tahmini)")?.getAttribute("aria-pressed")).toBe("true");
    const extra = [...chart.querySelectorAll("[data-finance-revenue-day]")].map((day) => n(day.textContent));
    expect(extra.slice(0, 4)).toEqual(["+325 $", "+895 $", "+555 $", "+345 $"]);
    expect(chart.querySelector("[data-finance-baseline]")).toBeNull();
    expect(n(chart.querySelector("[data-finance-chart-note]")?.textContent)).toBe(
      "Kampanya olmasaydı beklenene göre 4 günde yaklaşık 2.120 $ ek gelir. Bu bir tahmindir.",
    );
  });

  // Review 2 #15: the baseline and the bars resolve their percentages against one box (the baseline used to resolve
  // against the padded chart box, so a day equal to the baseline was drawn under it).
  it("draws the baseline and the bars on one scale box", async () => {
    await renderTab();
    await waitFor(() => expect(block("campaign-revenue")?.querySelector("[data-finance-baseline]")).toBeTruthy());
    const chart = block("campaign-revenue")!;
    const scale = chart.querySelector("[data-finance-baseline]")!.parentElement!;
    expect(scale.className.split(/\s+/)).toContain("relative");
    expect(scale.className.split(/\s+/)).toContain("h-full");
    expect(scale.className).not.toMatch(/(^|\s)p[tybxlr]?-\d/);
    expect(scale.querySelector('[data-finance-revenue-day="2026-11-24"]')).not.toBeNull();
    expect(chart.querySelector('[role="img"]')!.className.split(/\s+/)).not.toContain("relative");
  });

  it("drops the figures from the narrow bars of a long campaign, keeping every day in the text alternative", async () => {
    const daily = Array.from({ length: 20 }, (_, index) => ({
      day: `2026-11-${String(index + 1).padStart(2, "0")}`,
      cents: index < 18 ? "10000.0000000" : null,
    }));
    financeApi.campaignMoney.mockResolvedValue(campaignMoney({ revenue: { ...campaignMoney().revenue, daily, totalCents: "180000.0000000" } }));
    await renderTab();
    await waitFor(() => expect(block("campaign-revenue")).toBeTruthy());
    const chart = block("campaign-revenue")!;
    const days = [...chart.querySelectorAll("[data-finance-revenue-day]")];
    expect(days).toHaveLength(20);
    expect(days.every((day) => n(day.textContent) === "")).toBe(true);
    const label = n(chart.querySelector('[role="img"]')?.getAttribute("aria-label"));
    expect(label).toContain("1 Kas: 100 $");
    expect(label).toContain("20 Kas: bekleniyor");
    // A day label every week.
    const labels = [...(chart.querySelector('[role="img"]')?.nextElementSibling?.querySelectorAll("span") ?? [])].map((span) => n(span.textContent));
    expect(labels.filter(Boolean)).toEqual(["1 Kas", "8 Kas", "15 Kas"]);
  });

  it("says when the chart shows only the most recent part of a long campaign and sums what it shows", async () => {
    financeApi.campaignMoney.mockResolvedValue(
      campaignMoney({
        startDate: "2026-08-01",
        revenue: { ...campaignMoney().revenue, totalCents: "900000.0000000", extraCents: "500000.0000000" },
      }),
    );
    await renderTab();
    await waitFor(() => expect(block("campaign-revenue")).toBeTruthy());
    const chart = block("campaign-revenue")!;
    expect(n(chart.querySelector("[data-finance-chart-truncated]")?.textContent)).toBe(
      "Kampanya uzun sürdüğü için grafik 24 Kas tarihinden başlıyor; kutucuklardaki toplamlar bütün kampanyayı kapsar.",
    );
    expect(n(chart.querySelector("[data-finance-chart-note]")?.textContent)).toContain("4 günde 3.260 $ geldi.");
    // The tile keeps the whole campaign's revenue.
    expect(tile("revenue")).toContain("9.000 $");
  });

  it("lists where the cost comes from and that only manual entries count against area budgets", async () => {
    await renderTab();
    await waitFor(() => expect(block("campaign-cost")).toBeTruthy());
    const cost = block("campaign-cost")!;
    expect(n(cost.textContent)).toContain("Kampanyaya bağlı 15 görev ve 1 elle giriş");
    const rows = [...cost.querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll("td")].map((cell) => n(cell.textContent)));
    expect(rows).toEqual([
      ["Video araçları", "70 $", "Elle · Sahip", "Kreatif üretim bütçesine sayılır"],
      ["Kreatif ajanları", "160 $", "Otomatik · Paperclip", "6 görev"],
      ["Diğer ajan işleri", "180 $", "Otomatik · Paperclip", "9 görev"],
    ]);
    expect(n(cost.querySelector("[data-finance-cost-total]")?.textContent)).toBe("410 $");
    expect(n(cost.querySelector("tfoot")?.textContent)).toContain("Alan bütçelerine yalnız elle girilen 70 $ sayılır");
  });

  // Review 2 #9: a manual line of a category without an area (here tools) is in the total, never in an area budget.
  it("counts only the manual entries that sit in an area towards area budgets", async () => {
    const base = campaignMoney();
    const tools = { label: "Araçlar", cents: "4500.0000000", source: "manual" as const, category: "tools" as const, entryCount: 1, enteredByName: "Sahip" };
    financeApi.campaignMoney.mockResolvedValue(
      campaignMoney({ cost: { ...base.cost, manualCents: "11500.0000000", totalCents: "45500.0000000", lines: [...base.cost.lines, tools] } }),
    );
    await renderTab();
    await waitFor(() => expect(block("campaign-cost")).toBeTruthy());
    expect(n(block("campaign-cost")?.querySelector("[data-finance-cost-areas]")?.textContent)).toBe("Alan bütçelerine yalnız elle girilen 70 $ sayılır");

    await act(async () => root.unmount());
    root = createRoot(container);
    financeApi.campaignMoney.mockResolvedValue(campaignMoney({ cost: { ...base.cost, manualCents: "4500.0000000", lines: [tools] } }));
    await renderTab();
    await waitFor(() => expect(block("campaign-cost")).toBeTruthy());
    expect(n(block("campaign-cost")?.querySelector("[data-finance-cost-areas]")?.textContent)).toBe("Alan bütçelerine sayılan harcama yok");
  });

  // Phase-2 integration: the server's task count, manual lines worded from their category, ad lines and hidden products.
  it("counts a shared task once, words manual lines in the UI language and shows linked ad spend as its own source", async () => {
    const base = campaignMoney();
    financeApi.campaignMoney.mockResolvedValue(
      campaignMoney({
        cost: {
          ...base.cost,
          adCents: "25000.0000000",
          totalCents: "66000.0000000",
          taskCount: 12,
          lines: [
            { label: "Kreatif üretim", cents: "7000.0000000", source: "manual", category: "creative", entryCount: 2, areaName: "Kreatif üretim", enteredByName: "Sahip" },
            { label: "Kreatif ajanları", cents: "16000.0000000", source: "agent", taskCount: 6 },
            { label: "Diğer ajan işleri", cents: "18000.0000000", source: "agent", taskCount: 9 },
            { label: "Örnek reklam kampanyası", cents: "25000.0000000", source: "ad", areaName: "Apple Ads · Örnek uygulama A" },
          ],
        },
        byProduct: [{ projectId: "project-x", name: null, cents: "326000.0000000", sharePercent: "100" }],
      }),
    );
    await renderTab();
    await waitFor(() => expect(block("campaign-cost")).toBeTruthy());
    // The linked ad spend is in the total, not in the campaign budget's use: 190 $ are still left of 600 $.
    expect(tile("cost")).toBe("Harcanan660 $Bütçenin %68 kadarı · 190 $ kaldı · reklam harcaması 250 $ kampanya bütçesine sayılmaz");
    const cost = block("campaign-cost")!;
    expect(n(cost.textContent)).toContain("Kampanyaya bağlı 12 görev ve 2 elle giriş");
    const rows = [...cost.querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll("td")].map((cell) => n(cell.textContent)));
    expect(rows).toEqual([
      ["Kreatif üretim", "70 $", "Elle · Sahip", "Kreatif üretim bütçesine sayılır"],
      ["Kreatif ajanları", "160 $", "Otomatik · Paperclip", "6 görev"],
      ["Diğer ajan işleri", "180 $", "Otomatik · Paperclip", "9 görev"],
      ["Örnek reklam kampanyası", "250 $", "Otomatik · reklam paneli", "Apple Ads · Örnek uygulama A bütçesine sayılır"],
    ]);
    expect(n(cost.querySelector("[data-finance-cost-areas]")?.textContent)).toBe(
      "Alan bütçelerine 320 $ sayılır: elle girilen 70 $ ve bağlı reklam kampanyalarının harcaması 250 $",
    );
    expect(cost.querySelector("[data-finance-cost-ad-note]")).not.toBeNull();
    expect(n(block("campaign-products")?.querySelector('[data-finance-product="project-x"]')?.textContent)).toContain("görme iznin olmayan bir ürün");

    // In English the manual line reads its category in English, not the server's Turkish label.
    try {
      await act(async () => {
        await i18n.changeLanguage("en");
      });
      const englishRows = [...block("campaign-cost")!.querySelectorAll("tbody tr td:first-child")].map((cell) => n(cell.textContent));
      expect(englishRows[0]).toBe("Creative production");
    } finally {
      await act(async () => {
        await i18n.changeLanguage("tr");
      });
    }
  });

  it("splits revenue by product and shows the verdict next to the campaign's own target", async () => {
    await renderTab();
    await waitFor(() => expect(block("campaign-products")).toBeTruthy());
    const products = [...block("campaign-products")!.querySelectorAll("[data-finance-product]")].map((row) => n(row.textContent));
    expect(products).toEqual(["Örnek uygulama B2.020 $%62", "Örnek uygulama A1.240 $%38"]);
    const verdict = block("campaign-verdict")!;
    expect(verdict.querySelector('[data-finance-verdict="early"]')?.textContent).toBe("Erken");
    const rows = [...verdict.querySelectorAll("[data-finance-verdict-row]")].map((row) => n(row.textContent));
    expect(rows).toEqual(["Hedefher 1 $ → 3,00 $", "Bugünher 1 $ → 7,95 $", "Yalnız ek gelire göreher 1 $ → 5,17 $", "Geri ödeme1. günde"]);
    expect(verdict.querySelector('[data-finance-target-state="above"]')?.textContent).toBe("Hedefin üstünde");
    expect(n(verdict.textContent)).toContain("hüküm Erken");
    const decisions = block("campaign-decisions")!;
    expect(n(decisions.querySelector("[data-finance-no-decisions]")?.textContent)).toBe(
      "Bu kampanyada bekleyen para kararı yok. Bütçe 18 Kas tarihinde onaylandı (Sahip).",
    );
    expect(n(block("campaign-next")?.querySelector("[data-finance-campaign-end]")?.textContent)).toBe(
      "30 Kas: Kampanya biter. Kalan günlerin geliri ölçüldükçe eklenir.",
    );
    expect(linkIn(decisions, "Karar merkezini aç")?.getAttribute("href")).toBe("/TES/decision-center");
  });

  it("says a measured verdict divides revenue by the campaign's total cost, linked ad spend included (decision 9)", async () => {
    financeApi.campaignMoney.mockResolvedValue(
      campaignMoney({ verdict: { verdict: "profitable", ratio: "7.9512", extraRatio: "5.1707", paybackDay: 1, target: "3.0000" } }),
    );
    await renderTab();
    await waitFor(() => expect(block("campaign-verdict")).toBeTruthy());
    const text = n(block("campaign-verdict")!.textContent);
    expect(text).toContain(
      "toplam gelir kampanyanın toplam maliyetine (elle girilen giderler, ajan maliyeti ve bağlı reklam harcaması) bölünür.",
    );
    expect(text).not.toContain("hazırlık maliyetine");
  });

  it("links each waiting money card to its Decision Center page", async () => {
    financeApi.campaignMoney.mockResolvedValue(
      campaignMoney({
        pendingDecisions: [
          { linkId: "link-stop", kind: "campaign_stop", interactionId: "int-stop" },
          { linkId: "link-draft", kind: "budget_request", interactionId: null },
        ],
      }),
    );
    await renderTab();
    await waitFor(() => expect(block("campaign-decisions")).toBeTruthy());
    const decisions = block("campaign-decisions")!;
    const items = [...decisions.querySelectorAll("[data-finance-pending-decision]")];
    expect(items.map((item) => item.getAttribute("data-finance-pending-decision"))).toEqual(["campaign_stop", "budget_request"]);
    expect(linkIn(items[0], "Kartı aç")?.getAttribute("href")).toBe("/TES/decision-center/interaction/int-stop");
    expect(linkIn(items[1], "Kartı aç")).toBeUndefined();
    expect(decisions.querySelector("[data-finance-no-decisions]")).toBeNull();
  });

  it("reads plainly without a budget, screens or an income basis", async () => {
    financeApi.campaignMoney.mockResolvedValue(
      campaignMoney({
        budget: null,
        basis: undefined,
        screens: [],
        verdict: { verdict: "early", ratio: null, extraRatio: null, paybackDay: null, target: null },
        revenue: { totalCents: "0.0000000", daily: [], baselinePerDayCents: null, extraCents: null },
        byProduct: [],
        cost: { ...campaignMoney().cost, budgetUsePercent: null },
      }),
    );
    await renderTab();
    await waitFor(() => expect(container.querySelector('[data-finance-campaign-money="ready"]')).toBeTruthy());
    expect(tile("budget")).toBe("Kampanya bütçesi—Bu kampanyanın onaylı bütçesi yok");
    expect(tile("cost")).toBe("Harcanan410 $Elle girilen 70 $ · ajan maliyeti 340 $");
    expect(tile("revenue")).toBe("Gelir0 $Kampanyaya bağlı ekran yok; gelir ölçülmüyor");
    expect(tile("ratio")).toBe("Harcanan her 1 $—Maliyet ya da gelir yok; oran hesaplanmadı");
    expect(buttonIn(block("campaign-revenue"), "Ek gelir (tahmini)")).toBeUndefined();
    expect(n(block("campaign-revenue")?.textContent)).toContain("Bu kampanya için gün gün gelir yok.");
    expect(n(block("campaign-products")?.textContent)).toContain("Henüz ürüne göre gelir yok.");
    expect(container.querySelector("[data-finance-screens-empty]")?.textContent).toBe("Kampanyaya bağlı ekran yok; gelir ölçülmüyor.");
    expect(n(block("campaign-verdict")?.textContent)).toContain("Hedefyazılmadı");
  });

  it("says nothing about what comes next once the campaign finished", async () => {
    financeApi.campaignMoney.mockResolvedValue(campaignMoney({ status: "finished" }));
    await renderTab();
    await waitFor(() => expect(container.querySelector('[data-finance-campaign-money="ready"]')).toBeTruthy());
    expect(block("campaign-next")).toBeNull();
  });

  it("shows a refusal with the code's text and reads again on retry", async () => {
    financeApi.campaignMoney.mockRejectedValueOnce(
      new ApiError("forbidden", 403, { error: "forbidden", code: "business_finance_forbidden" }),
    );
    await renderTab();
    await waitFor(() => expect(container.querySelector('[data-finance-campaign-money="error"]')).toBeTruthy());
    expect(n(container.textContent)).toContain("Kampanyanın parası okunamadı");
    expect(n(container.textContent)).toContain("Finans'ta bunu yapma iznin yok.");
    await click(buttonIn(container, "Tekrar dene"));
    await waitFor(() => expect(container.querySelector('[data-finance-campaign-money="ready"]')).toBeTruthy());
    expect(financeApi.campaignMoney).toHaveBeenCalledTimes(2);
  });

  it("lets an owner change the target and add a screen, sending only what changed", async () => {
    const updated = campaignMoney({
      verdict: { ...campaignMoney().verdict, target: "2.5000" },
      budget: { ...campaignMoney().budget!, targetRatio: "2.5000" },
      screens: [
        ...campaignMoney().screens,
        { id: "screen-2", sourceId: ADAPTY_SOURCE_B, filter: "flow_id", externalId: "flow_7", label: "Kampanya akışı" },
      ],
    });
    financeApi.setCampaignMoneySettings.mockResolvedValue(updated);
    await renderTab();
    await waitFor(() => expect(block("campaign-settings")).toBeTruthy());
    const settings = block("campaign-settings")!;
    expect(n(settings.querySelector("[data-finance-target]")?.textContent)).toBe("Hedef: harcanan her 1 $ en az 3,00 $ getirsin.");
    expect(n(settings.querySelector('[data-finance-screen="screen-1"]')?.textContent)).toBe(
      "Kampanya ekranıYerleşim (placement) · bf_2026 · Adapty · Örnek uygulama A",
    );

    await click(buttonIn(settings, "Değiştir"));
    const form = settings.querySelector<HTMLFormElement>("[data-finance-settings-form]")!;
    expect(form).toBeTruthy();
    await typeInto(inputLabelled(form, "Hedef: harcanan her 1 $ en az kaç $ getirsin?") as HTMLInputElement, "2,5");
    await click(buttonIn(form, "Ekran ekle"));
    const row = form.querySelector<HTMLElement>('[data-finance-screen-row="1"]')!;
    await choose(inputLabelled(row, "Adapty kaynağı") as HTMLSelectElement, ADAPTY_SOURCE_B);
    await choose(inputLabelled(row, "Ekran türü") as HTMLSelectElement, "flow_id");
    await typeInto(inputLabelled(row, "Adapty kimliği") as HTMLInputElement, "flow_7");
    await typeInto(inputLabelled(row, "Ekranın adı") as HTMLInputElement, "Kampanya akışı");
    // The save reads every finance query again; the server then answers with the saved settings.
    financeApi.campaignMoney.mockResolvedValue(updated);
    await click(buttonIn(form, "Kaydet"));

    await waitFor(() => expect(financeApi.setCampaignMoneySettings).toHaveBeenCalledTimes(1));
    expect(financeApi.setCampaignMoneySettings).toHaveBeenCalledWith("company-1", CAMPAIGN_ITEM_ID, {
      targetRatio: "2.5",
      screens: [
        { sourceId: ADAPTY_SOURCE_A, filter: "placement_id", externalId: "bf_2026", label: "Kampanya ekranı" },
        { sourceId: ADAPTY_SOURCE_B, filter: "flow_id", externalId: "flow_7", label: "Kampanya akışı" },
      ],
    });
    await waitFor(() => expect(settings.querySelector("[data-finance-settings-saved]")).toBeTruthy());
    expect(settings.querySelector("[data-finance-settings-form]")).toBeNull();
    // The saved answer reaches the query cache on the query client's next tick, after the saved line shows.
    await waitFor(() => expect(n(settings.querySelector("[data-finance-target]")?.textContent)).toBe("Hedef: harcanan her 1 $ en az 2,50 $ getirsin."));
    expect(settings.querySelector('[data-finance-screen="screen-2"]')).toBeTruthy();
  });

  // Review 2 decision E (#13): a target is saved before the campaign has a budget, with the screens typed with it; the
  // form says where the target goes and the status line says what was saved.
  it("saves a target with new screens before the campaign has a budget, and says what was saved", async () => {
    const noBudget = campaignMoney({
      budget: null,
      verdict: { ...campaignMoney().verdict, target: null },
      cost: { ...campaignMoney().cost, budgetUsePercent: null, budgetLeftCents: null },
    });
    const saved = campaignMoney({
      ...noBudget,
      verdict: { ...noBudget.verdict, target: "3.0000" },
      screens: [
        ...noBudget.screens,
        { id: "screen-2", sourceId: ADAPTY_SOURCE_B, filter: "flow_id", externalId: "flow_7", label: "Kampanya akışı" },
      ],
    });
    financeApi.campaignMoney.mockResolvedValue(noBudget);
    financeApi.setCampaignMoneySettings.mockResolvedValue(saved);
    await renderTab();
    await waitFor(() => expect(block("campaign-settings")).toBeTruthy());
    const settings = block("campaign-settings")!;
    await click(buttonIn(settings, "Değiştir"));
    const form = settings.querySelector<HTMLFormElement>("[data-finance-settings-form]")!;
    expect(n(form.querySelector("[data-finance-target-no-budget]")?.textContent)).toBe(
      "Kampanyanın henüz bütçesi yok: hedef şimdi kaydedilir ve hükmün yanında gösterilir; ilk bütçe (taslak, istek ya da onay) bu hedefi alır.",
    );
    const target = inputLabelled(form, "Hedef: harcanan her 1 $ en az kaç $ getirsin?") as HTMLInputElement;
    expect(target.getAttribute("aria-describedby")).toContain(form.querySelector("[data-finance-target-no-budget]")!.id);
    await typeInto(target, "3");
    await click(buttonIn(form, "Ekran ekle"));
    const row = form.querySelector<HTMLElement>('[data-finance-screen-row="1"]')!;
    await choose(inputLabelled(row, "Adapty kaynağı") as HTMLSelectElement, ADAPTY_SOURCE_B);
    await choose(inputLabelled(row, "Ekran türü") as HTMLSelectElement, "flow_id");
    await typeInto(inputLabelled(row, "Adapty kimliği") as HTMLInputElement, "flow_7");
    await typeInto(inputLabelled(row, "Ekranın adı") as HTMLInputElement, "Kampanya akışı");
    financeApi.campaignMoney.mockResolvedValue(saved);
    await click(buttonIn(form, "Kaydet"));

    await waitFor(() => expect(financeApi.setCampaignMoneySettings).toHaveBeenCalledTimes(1));
    expect(financeApi.setCampaignMoneySettings).toHaveBeenCalledWith("company-1", CAMPAIGN_ITEM_ID, {
      targetRatio: "3",
      screens: [
        { sourceId: ADAPTY_SOURCE_A, filter: "placement_id", externalId: "bf_2026", label: "Kampanya ekranı" },
        { sourceId: ADAPTY_SOURCE_B, filter: "flow_id", externalId: "flow_7", label: "Kampanya akışı" },
      ],
    });
    await waitFor(() => expect(settings.querySelector("[data-finance-settings-saved]")).toBeTruthy());
    expect(n(settings.querySelector("[data-finance-settings-saved]")?.textContent)).toBe(
      "Kaydedildi: hedef her 1 $ için en az 3,00 $ · 2 ekran. Kampanyanın henüz bütçesi yok; hedef ilk bütçesine de yazılır.",
    );
    await waitFor(() => expect(n(block("campaign-settings")?.querySelector("[data-finance-target]")?.textContent)).toBe("Hedef: harcanan her 1 $ en az 3,00 $ getirsin."));
    expect(block("campaign-settings")?.querySelector('[data-finance-screen="screen-2"]')).toBeTruthy();
  });

  it("names and marks a screen another campaign holds, keeping what was typed", async () => {
    financeApi.setCampaignMoneySettings.mockRejectedValue(
      new ApiError("Bu ekran başka bir kampanyaya bağlı", 400, {
        error: "Bu ekran başka bir kampanyaya bağlı",
        details: { field: "screens", index: 1, reason: "screen_in_other_campaign", roadmapItemId: "other-campaign" },
      }),
    );
    await renderTab();
    await waitFor(() => expect(block("campaign-settings")).toBeTruthy());
    const settings = block("campaign-settings")!;
    await click(buttonIn(settings, "Değiştir"));
    const form = settings.querySelector<HTMLFormElement>("[data-finance-settings-form]")!;
    await click(buttonIn(form, "Ekran ekle"));
    const row = form.querySelector<HTMLElement>('[data-finance-screen-row="1"]')!;
    await choose(inputLabelled(row, "Adapty kaynağı") as HTMLSelectElement, ADAPTY_SOURCE_B);
    await typeInto(inputLabelled(row, "Adapty kimliği") as HTMLInputElement, "shared_1");
    await typeInto(inputLabelled(row, "Ekranın adı") as HTMLInputElement, "Ortak ekran");
    await click(buttonIn(form, "Kaydet"));
    await waitFor(() =>
      expect(n(form.textContent)).toContain(
        "Ekran 2 başka bir kampanyaya bağlı; önce o kampanyanın ekranlarından çıkar. Hiçbir şey kaydedilmedi; yazdıkların formda duruyor.",
      ),
    );
    expect(n(form.textContent)).not.toContain("Gönderilen bilgilerden bazıları geçersiz.");
    expect(form.querySelector('[data-finance-screen-row="1"]')?.hasAttribute("data-finance-screen-refused")).toBe(true);
    expect(form.querySelector('[data-finance-screen-row="0"]')?.hasAttribute("data-finance-screen-refused")).toBe(false);
    expect((inputLabelled(form.querySelector('[data-finance-screen-row="1"]')!, "Adapty kimliği") as HTMLInputElement).value).toBe("shared_1");
  });

  it("shows each field's problem and sends nothing while one remains", async () => {
    await renderTab();
    await waitFor(() => expect(block("campaign-settings")).toBeTruthy());
    const settings = block("campaign-settings")!;
    await click(buttonIn(settings, "Değiştir"));
    const form = settings.querySelector<HTMLFormElement>("[data-finance-settings-form]")!;
    await typeInto(inputLabelled(form, "Hedef: harcanan her 1 $ en az kaç $ getirsin?") as HTMLInputElement, "abc");
    await click(buttonIn(form, "Ekran ekle"));
    const row = form.querySelector<HTMLElement>('[data-finance-screen-row="1"]')!;
    await typeInto(inputLabelled(row, "Adapty kimliği") as HTMLInputElement, "bf 2026");
    await click(buttonIn(form, "Kaydet"));
    expect(financeApi.setCampaignMoneySettings).not.toHaveBeenCalled();
    const text = n(form.textContent);
    expect(text).toContain("Sıfırdan büyük, en fazla dört ondalıklı bir oran yaz (1,20 gibi).");
    expect(text).toContain("Bir Adapty kaynağı seç.");
    expect(text).toContain("Kimlik 1–64 harf, rakam, nokta, alt çizgi, iki nokta ya da tireden oluşur.");
    expect(text).toContain("Ekrana bir ad ver.");
    // Nothing changed: the form says so and sends nothing.
    await click(buttonIn(form, "Vazgeç"));
    await click(buttonIn(settings, "Değiştir"));
    await click(buttonIn(settings.querySelector("[data-finance-settings-form]"), "Kaydet"));
    expect(n(settings.textContent)).toContain("Değişiklik yok.");
    expect(financeApi.setCampaignMoneySettings).not.toHaveBeenCalled();
  });

  it("shows a refused save with the code's text and keeps the form", async () => {
    financeApi.setCampaignMoneySettings.mockRejectedValue(
      new ApiError("Link not in company", 422, { error: "Link not in company", code: "link_not_in_company" }),
    );
    await renderTab();
    await waitFor(() => expect(block("campaign-settings")).toBeTruthy());
    const settings = block("campaign-settings")!;
    await click(buttonIn(settings, "Değiştir"));
    const form = settings.querySelector<HTMLFormElement>("[data-finance-settings-form]")!;
    await typeInto(inputLabelled(form, "Hedef: harcanan her 1 $ en az kaç $ getirsin?") as HTMLInputElement, "");
    await click(buttonIn(form, "Kaydet"));
    await waitFor(() => expect(n(form.textContent)).toContain("Seçilen kayıt başka bir şirkete ait."));
    expect(financeApi.setCampaignMoneySettings).toHaveBeenCalledWith("company-1", CAMPAIGN_ITEM_ID, { targetRatio: null });
    expect(settings.querySelector("[data-finance-settings-form]")).toBeTruthy();
  });

  it("lets an owner pick from GET /sources when the view lists no sources, and a marketing decider only the saved ones", async () => {
    financeApi.campaignMoney.mockResolvedValue(campaignMoney({ screenSources: undefined }));
    financeApi.sources.mockResolvedValue({
      month: "2026-11",
      asOfDay: "2026-11-27",
      financeTimeZone: "Europe/Istanbul",
      sources: [
        sourceView({ id: ADAPTY_SOURCE_A, name: "Adapty · Örnek uygulama A", service: "adapty", mode: "server_pull" }),
        sourceView({ id: ADAPTY_SOURCE_B, name: "Adapty · Örnek uygulama B", service: "adapty", mode: "server_pull" }),
        sourceView({ id: "apple-a", name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" }),
      ],
    });
    await renderTab();
    await waitFor(() => expect(block("campaign-settings")).toBeTruthy());
    await click(buttonIn(block("campaign-settings"), "Değiştir"));
    await waitFor(() => expect(financeApi.sources).toHaveBeenCalledWith("company-1"));
    await click(buttonIn(block("campaign-settings"), "Ekran ekle"));
    const select = inputLabelled(block("campaign-settings")!.querySelector('[data-finance-screen-row="1"]')!, "Adapty kaynağı") as HTMLSelectElement;
    await waitFor(() =>
      expect([...select.options].map((option) => n(option.textContent))).toEqual([
        "Kaynak seç",
        "Adapty · Örnek uygulama A",
        "Adapty · Örnek uygulama B",
      ]),
    );

    await act(async () => root.unmount());
    root = createRoot(container);
    financeApi.sources.mockClear();
    await renderTab(DECIDER);
    await waitFor(() => expect(block("campaign-settings")).toBeTruthy());
    await click(buttonIn(block("campaign-settings"), "Değiştir"));
    await click(buttonIn(block("campaign-settings"), "Ekran ekle"));
    const deciderSelect = inputLabelled(block("campaign-settings")!.querySelector('[data-finance-screen-row="1"]')!, "Adapty kaynağı") as HTMLSelectElement;
    expect([...deciderSelect.options].map((option) => n(option.textContent))).toEqual(["Kaynak seç", "Kayıtlı Adapty kaynağı"]);
    // The only choice is picked for a new row.
    expect(deciderSelect.value).toBe(ADAPTY_SOURCE_A);
    expect(financeApi.sources).not.toHaveBeenCalled();
  });

  it("offers no change to a viewer who may not write", async () => {
    await renderTab(financeAccess({ role: "none", features: PHASE_2 }));
    await waitFor(() => expect(block("campaign-settings")).toBeTruthy());
    expect(buttonIn(block("campaign-settings"), "Değiştir")).toBeUndefined();
  });
});
