// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BUSINESS_FINANCE_FEATURES, type BusinessFinanceAccess } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FinanceBudgetPage } from "../../../pages/departments/finance/FinanceBudgetPage";
import {
  BUDGET_MONTH,
  MARKETING_DECIDER_ACCESS,
  nextBudgetsView,
  pastBudgetsView,
  sampleBudgetsView,
} from "./budget-test-fixtures";
import { financeHomePath } from "./finance-model";
import { financeAccess } from "./finance-test-fixtures";
import { sampleHistory } from "./history-test-fixtures";

/**
 * Fork (finance): Bütçe (doc §11.1, draft FinansButce): the tiles, the area table and its states (on track, will
 * overrun, under, a late source projected, carried over, not started), the children, next month's proposals, an empty
 * later month with "taslak olarak kopyala", a past month, the overrun card, the side panel, the owner's and a marketing
 * decider's words, and the refusals.
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  budgets: vi.fn(),
  openBudgetOverrun: vi.fn(),
  copyBudgetMonth: vi.fn(),
  requestBudget: vi.fn(),
  setAreaBudget: vi.fn(),
  saveBudgetDraft: vi.fn(),
  enable: vi.fn(),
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
let location = "";

function LocationProbe() {
  const current = useLocation();
  location = `${current.pathname}${current.search}`;
  return null;
}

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

async function renderPage(entry = "/TES/finance/budget") {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/:companyPrefix/finance/budget" element={<FinanceBudgetPage />} />
            <Route path="*" element={<p>other page</p>} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

/** Text with the formatter's no-break spaces read as plain spaces ("4.500 $"). */
const n = (value: string | null | undefined) => (value ?? "").replace(/\u00a0/g, " ");
const row = (areaId: string) => container.querySelector<HTMLElement>(`[data-finance-area="${areaId}"]`);
const cellsOf = (areaId: string) => [...(row(areaId)?.querySelectorAll("td") ?? [])].map((cell) => n(cell.textContent).trim());
const tile = (key: string) => n(container.querySelector(`[data-finance-tile="${key}"]`)?.textContent);
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined;
const linkIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("a") ?? [])].find((anchor) => anchor.textContent?.trim() === text) as HTMLAnchorElement | undefined;
const monthButton = (month: string) => container.querySelector<HTMLButtonElement>(`[data-finance-month="${month}"]`);
const notice = () => container.querySelector("[data-finance-notice]");

function serveBudgets() {
  financeApi.budgets.mockImplementation(async (_companyId: string, month?: string | null) => {
    if (!month) return sampleBudgetsView();
    if (month === "2026-12") return nextBudgetsView();
    if (month === "2026-10") return pastBudgetsView();
    throw new ApiError("not found", 404, { error: "Not found", code: "not_found" });
  });
}

describe("Finans › Bütçe", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.access.mockReset().mockResolvedValue(financeAccess({ counts: { areasOver: 2, sourcesNeedingAttention: 0, openStopCards: 0 } }));
    financeApi.budgets.mockReset();
    serveBudgets();
    financeApi.openBudgetOverrun.mockReset();
    financeApi.copyBudgetMonth.mockReset();
    financeApi.requestBudget.mockReset();
    financeApi.setAreaBudget.mockReset();
    financeApi.saveBudgetDraft.mockReset();
    financeApi.enable.mockReset();
    setBreadcrumbs.mockReset();
    location = "";
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("shows the tiles, every area's state and the side panel to the owner", async () => {
    // Phase 1's page, whatever the build's flag: returns not shipped yet (phase 2 has its own tests).
    financeApi.access.mockResolvedValue(
      financeAccess({ counts: { areasOver: 2, sourcesNeedingAttention: 0, openStopCards: 0 }, features: { ...BUSINESS_FINANCE_FEATURES, returns: false } }),
    );
    await renderPage();
    await waitFor(() => expect(row("area-a")).not.toBeNull());

    expect(n(container.querySelector("h1")?.textContent)).toBe("Finans");
    expect(n(container.textContent)).toContain("Hangi alana ne kadar ayrıldı, ne kadarı harcandı");
    expect(container.querySelector('[data-finance-tab="budget"]')?.getAttribute("aria-current")).toBe("page");
    expect(setBreadcrumbs).toHaveBeenCalledWith([{ label: "Finans", href: financeHomePath(financeAccess()) }, { label: "Bütçe" }]);
    expect(financeApi.budgets).toHaveBeenCalledWith("company-1", null);

    // Tiles (§4.3 item 9): the plan with its make-up, spend against plan and month, the forecast, the areas over.
    expect(tile("plan")).toContain("Kasım 2026 pazarlama bütçesi");
    expect(tile("plan")).toContain("9.100 $");
    expect(tile("plan")).toContain("5 alan · 4 onaylı · 1 önceki aydan");
    expect(tile("spent")).toContain("7.150 $");
    expect(tile("spent")).toContain("Bütçenin %79 kadarı · ayın %90 kadarı geçti");
    expect(tile("forecast")).toContain("8.097 $");
    expect(tile("forecast")).toContain("Toplamda bütçenin 1.003 $ altında");
    expect(tile("over")).toContain("Bütçesini aşacak alan2");
    expect(tile("over")).toContain("Apple Ads · Örnek uygulama A · 30 Kas tarihinde dolar · kart açılmadı");
    expect(tile("over")).toContain("Apple Ads · Örnek uygulama B · 29 Kas tarihinde dolar · kart sende");
    expect(linkIn(container.querySelector('[data-finance-tile="over"]'), "Kartı aç")?.getAttribute("href")).toBe(
      "/TES/decision-center/interaction/int-b-over",
    );

    // The month switch: this month, next month's proposal, the month after still empty.
    expect(monthButton("2026-11")?.getAttribute("aria-pressed")).toBe("true");
    expect(n(monthButton("2026-11")?.textContent)).toBe("Kasım 2026bu ay");
    await waitFor(() => expect(n(monthButton("2027-01")?.textContent)).toBe("Ocak 2027boş"));
    expect(n(monthButton("2026-12")?.textContent)).toBe("Aralık 2026öneri");

    // The table: title, legend and the elapsed-month tick.
    expect(n(container.textContent)).toContain("Kasım 2026: alan alan");
    expect(n(container.textContent)).toContain("Dikey çizgi: ayın geçen kısmı (%90)");
    expect(row("area-a")?.querySelector("[data-finance-bar-marker]")?.getAttribute("style")).toContain("left: 90%");

    // Will overrun: the day in the pill, the amount in the row, a red bar, and the owner may open the card.
    expect(cellsOf("area-a")[0]).toBe("Apple Ads · Örnek uygulama AApple Ads · Örnek uygulama A · karar: Karar veren 1 veya Karar veren 2");
    expect(cellsOf("area-a").slice(1, 3)).toEqual(["4.500 $", "4.180 $"]);
    expect(n(row("area-a")?.querySelector("[data-finance-pace]")?.textContent)).toBe("Aşacak · 30 Kas");
    expect(n(row("area-a")?.querySelector('[data-finance-diff="over"]')?.textContent)).toBe("+140 $ aşar");
    expect(row("area-a")?.querySelector("[data-finance-bar]")?.getAttribute("data-finance-bar")).toBe("over");
    expect(row("area-a")?.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Bütçenin %93 kadarı harcandı; ayın %90 kadarı geçti");
    expect(buttonIn(row("area-a"), "Aşım kartı aç")).toBeDefined();

    // A late source: its missing days are projected at pace and said; its overrun card is already open.
    expect(n(row("area-b")?.querySelector("[data-finance-missing]")?.textContent)).toBe("2 gün eksik; tahminle dolduruldu");
    expect(n(row("area-b")?.querySelector("[data-finance-pace]")?.textContent)).toBe("Aşacak · 29 Kas");
    expect(linkIn(row("area-b"), "Kartı aç")?.getAttribute("href")).toBe("/TES/decision-center/interaction/int-b-over");
    expect(buttonIn(row("area-b"), "Aşım kartı aç")).toBeUndefined();
    expect(n(container.querySelector("[data-finance-missing-note]")?.textContent)).toBe(
      "Eksik gün: kaynağın verisi gecikti; o günler son 7 günün harcama hızıyla tahmin edildi.",
    );

    // On track, under (with a plan carried over from October) and not started.
    expect(n(row("area-kr")?.querySelector("[data-finance-pace]")?.textContent)).toBe("Yolunda");
    expect(n(row("area-kr")?.querySelector('[data-finance-diff="left"]')?.textContent)).toBe("120 $ kalır");
    expect(row("area-kr")?.querySelector("[data-finance-bar]")?.getAttribute("data-finance-bar")).toBe("neutral");
    expect(cellsOf("area-kr")[0]).toContain("Kreatif üretim · bütün ürünler · karar: Karar veren 1 veya Karar veren 2");
    expect(n(row("area-mg")?.querySelector("[data-finance-pace]")?.textContent)).toBe("Altında");
    expect(n(row("area-mg")?.querySelector('[data-finance-diff="left"]')?.textContent)).toBe("180 $ kalır");
    expect(n(row("area-mg")?.querySelector("[data-finance-carried]")?.textContent)).toBe("Ekim 2026 bütçesi geçerli");
    expect(n(row("area-ic")?.querySelector("[data-finance-pace]")?.textContent)).toBe("Başlamadı");
    expect(n(row("area-ic")?.querySelector('[data-finance-diff="left"]')?.textContent)).toBe("1.000 $ kalır");

    // The total row.
    expect([...(container.querySelector("[data-finance-total]")?.querySelectorAll("td") ?? [])].map((cell) => n(cell.textContent))).toEqual([
      "Toplam",
      "9.100 $",
      "7.150 $",
      "%79",
      "8.097 $",
      "",
    ]);
    expect(n(container.textContent)).toContain("Ay sonu tahmini son 7 günün harcama hızıyla hesaplanır.");

    // The side panel: the open cards with the owner's words, and the rules.
    const pending = [...container.querySelectorAll("[data-finance-pending]")];
    expect(pending.map((card) => card.getAttribute("data-finance-pending"))).toEqual(["budget_request", "budget_overrun"]);
    expect(n(pending[0]?.textContent)).toContain("Bütçe ve para · kart sende");
    expect(n(pending[0]?.textContent)).toContain("Apple Ads · Örnek uygulama A · Aralık 2026 bütçe isteği");
    expect(n(pending[0]?.textContent)).toContain("4.500 $ → 6.000 $");
    expect(linkIn(pending[0] ?? null, "Kartı aç")?.getAttribute("href")).toBe("/TES/decision-center/interaction/int-a-req");
    expect(n(pending[1]?.textContent)).toContain("Apple Ads · Örnek uygulama B bütçesi ay bitmeden dolacak");
    expect(n(pending[1]?.textContent)).toContain("Ay sonu tahmini 2.657 $ · bütçe 2.500 $");
    expect(n(container.textContent)).toContain("Kart türü \"Bütçe ve para\": karar sende.");
    expect(n(container.textContent)).toContain("Sahip olarak bütçeyi doğrudan da değiştirebilirsin; o zaman kart açılmaz.");
    expect(n(container.textContent)).toContain(
      "Onaylı bütçenin içindeki pazarlama kararlarını (hangi kampanya, hangi ülke) Karar veren 1 veya Karar veren 2 verir.",
    );

    // Phase 2 stays out (§11.3): no verdicts, no return links, no history table; draft-only words are gone.
    for (const text of ["Kârlı", "Zararda", "Erken", "Getiri'de aç", "Önceki bütçe istekleri", "Değerler örnektir", "Günlük tavan"]) {
      expect(n(container.textContent), text).not.toContain(text);
    }
  });

  it("folds out where an area's money went", async () => {
    // Phase 1's children (no return links and no campaign "Para" tab yet), whatever the build's flags.
    financeApi.access.mockResolvedValue(
      financeAccess({
        counts: { areasOver: 2, sourcesNeedingAttention: 0, openStopCards: 0 },
        features: { ...BUSINESS_FINANCE_FEATURES, returns: false, campaignMoney: false },
      }),
    );
    await renderPage();
    await waitFor(() => expect(row("area-kr")).not.toBeNull());
    const work = container.querySelector<HTMLButtonElement>('button[aria-label="Kreatif üretim: işleri göster"]')!;
    expect(work.getAttribute("aria-expanded")).toBe("false");
    await act(async () => work.click());
    const children = container.querySelector('[data-finance-children="area-kr"]');
    expect(n(children?.textContent)).toContain("Harcamanın gittiği işler");
    expect(n(children?.textContent)).toContain("Örnek kampanya (Paperclip)70 $");
    expect(linkIn(children, "Kampanyayı aç")?.getAttribute("href")).toBe("/TES/roadmap/roadmap-1");
    // The server sends the rest of the spend without a name; the screen labels it (review 1b #10).
    expect(n(children?.querySelector('[data-finance-child="entries"]')?.textContent)).toBe("Diğer kayıtlar540 $Kayıtları aç");
    // The rest of the area's spend opens Kayıtlar on this area and month, in the filter Kayıtlar reads (`line=area:<id>`).
    expect(linkIn(children, "Kayıtları aç")?.getAttribute("href")).toBe("/TES/finance/entries?month=2026-11&line=area%3Aarea-kr");
    expect(container.querySelector('button[aria-label="Kreatif üretim: işleri gizle"]')?.getAttribute("aria-expanded")).toBe("true");

    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Apple Ads · Örnek uygulama A: kampanyaları göster"]')!.click());
    const campaigns = container.querySelector('[data-finance-children="area-a"]');
    expect(n(campaigns?.textContent)).toContain("Bu alandaki kampanyalar (Kasım 2026 harcaması)");
    expect(n(campaigns?.textContent)).toContain("Örnek kampanya 11.620 $");
    expect(campaigns?.querySelectorAll("a")).toHaveLength(0);
    // Areas without children have nothing to fold out.
    expect(row("area-mg")?.querySelector("button[aria-expanded]")).toBeNull();
  });

  it("opens an overrun card for an area that needs one, and says why one could not be opened", async () => {
    financeApi.openBudgetOverrun.mockResolvedValueOnce({ link: { id: "link-new", interactionId: "int-new" }, issue: { id: "issue-9", identifier: "TES-9" } });
    await renderPage();
    await waitFor(() => expect(row("area-a")).not.toBeNull());
    await act(async () => buttonIn(row("area-a"), "Aşım kartı aç")!.click());
    await waitFor(() => expect(n(notice()?.textContent)).toContain("Aşım kartı açıldı: Apple Ads · Örnek uygulama A."));
    expect(financeApi.openBudgetOverrun).toHaveBeenCalledWith("company-1", { areaId: "area-a", month: BUDGET_MONTH });
    expect(notice()?.getAttribute("data-finance-notice")).toBe("ok");
    expect(linkIn(notice(), "Kartı aç")?.getAttribute("href")).toBe("/TES/decision-center/interaction/int-new");

    financeApi.openBudgetOverrun.mockRejectedValueOnce(
      new ApiError("exists", 409, { error: "Overrun card exists", code: "overrun_card_exists", details: { code: "overrun_card_exists" } }),
    );
    await act(async () => buttonIn(row("area-a"), "Aşım kartı aç")!.click());
    await waitFor(() => expect(notice()?.getAttribute("data-finance-notice")).toBe("error"));
    expect(n(notice()?.textContent)).toContain("Aşım kartı açılamadı: Bu aşım için kart zaten açık.");
    expect(notice()?.getAttribute("role")).toBe("alert");
  });

  it("shows a marketing decider the owners' side: no overrun button, the owner decides", async () => {
    financeApi.access.mockResolvedValue(MARKETING_DECIDER_ACCESS);
    await renderPage();
    await waitFor(() => expect(row("area-a")).not.toBeNull());
    expect([...container.querySelectorAll("[data-finance-tab]")].map((tab) => tab.getAttribute("data-finance-tab"))).toEqual(["budget"]);
    expect(buttonIn(row("area-a"), "Aşım kartı aç")).toBeUndefined();
    expect(tile("over")).toContain("Apple Ads · Örnek uygulama B · 29 Kas tarihinde dolar · kart şirketin sahibinde");
    expect(n(container.querySelector("[data-finance-pending]")?.textContent)).toContain("Bütçe ve para · şirketin sahibinde");
    expect(n(container.textContent)).toContain("Kart türü \"Bütçe ve para\": şirketin sahibi karar verir.");
    expect(n(container.textContent)).not.toContain("Sahip olarak bütçeyi doğrudan");
    expect(buttonIn(container, "Bütçe iste veya değiştir")).toBeDefined();
  });

  it("never calls an area of a product the viewer may not read 'bütün ürünler' (decision 6)", async () => {
    financeApi.access.mockResolvedValue(MARKETING_DECIDER_ACCESS);
    financeApi.budgets.mockImplementation(async () => {
      const view = sampleBudgetsView();
      return { ...view, areas: view.areas.map((area) => (area.areaId === "area-a" ? { ...area, projectName: null } : area)) };
    });
    await renderPage();
    await waitFor(() => expect(row("area-a")).not.toBeNull());
    expect(cellsOf("area-a")[0]).toContain("Apple Ads · görme iznin olmayan bir ürün · karar:");
    expect(cellsOf("area-a")[0]).not.toContain("bütün ürünler");
    // An area without a product is still shared by every product.
    expect(cellsOf("area-kr")[0]).toContain("Kreatif üretim · bütün ürünler");
  });

  it("shows next month's proposals with their states, and a draft opens the request dialog", async () => {
    await renderPage();
    await waitFor(() => expect(monthButton("2026-12")).not.toBeNull());
    await act(async () => monthButton("2026-12")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-next="2026-12"]')).not.toBeNull());
    expect(location).toBe("/TES/finance/budget?month=2026-12");
    expect(monthButton("2026-12")?.getAttribute("aria-pressed")).toBe("true");
    expect(n(container.textContent)).toContain("Aralık 2026: öneri");
    expect(n(container.textContent)).toContain("Kasım 2026 bütçesi");

    const proposal = (areaId: string) =>
      [...(container.querySelector(`[data-finance-proposal-row="${areaId}"]`)?.querySelectorAll("td") ?? [])].map((cell) => n(cell.textContent).trim());
    expect(proposal("area-a")).toEqual([
      "Apple Ads · Örnek uygulama A",
      "4.500 $",
      "6.000 $",
      "+1.500 $",
      "Onay bekliyor · kart sende",
      "Kârlı kampanyalar günlük tavana takılıyor.",
      "Kartı aç",
    ]);
    expect(proposal("area-b")?.slice(1, 5)).toEqual(["2.500 $", "2.500 $", "0 $", "Aynı kalıyor"]);
    expect(proposal("area-kr")?.slice(1, 5)).toEqual(["800 $", "1.000 $", "+200 $", "Taslak · kart açılmadıAjan taslağı · Örnek ajan"]);
    expect(proposal("area-ic")?.[4]).toBe("Onaylandı");
    const totals = [...(container.querySelector('[data-finance-next] [data-finance-total]')?.querySelectorAll("td") ?? [])].map((cell) => n(cell.textContent));
    expect(totals).toEqual(["Toplam", "9.100 $", "10.800 $", "+1.700 $", "Yalnız onaylanan satırlar geçerli olur"]);
    expect(n(container.textContent)).toContain("Onaylanmayan alanlarda Kasım 2026 bütçesi geçerli kalır.");
    expect(linkIn(container.querySelector('[data-finance-proposal-row="area-a"]'), "Kartı aç")?.getAttribute("href")).toBe(
      "/TES/decision-center/interaction/int-a-req",
    );

    await act(async () => buttonIn(container.querySelector('[data-finance-proposal-row="area-kr"]'), "Taslağı aç")!.click());
    await waitFor(() => expect(document.querySelector("[data-finance-budget-dialog]")).not.toBeNull());
    expect(location).toBe("/TES/finance/budget?month=2026-12&request=new&areaId=area-kr");
    expect(document.querySelector("[data-finance-budget-dialog]")?.getAttribute("data-finance-budget-dialog")).toBe("set");
    await waitFor(() => expect(document.querySelector<HTMLInputElement>("[data-finance-budget-dialog] input")?.value).toBe("1.000"));
  });

  it("offers to copy the month before into an empty later month as drafts", async () => {
    financeApi.copyBudgetMonth.mockResolvedValueOnce({ created: 5 }).mockRejectedValueOnce(
      new ApiError("past", 422, { error: "Month past", code: "budget_month_past", details: { code: "budget_month_past" } }),
    );
    await renderPage("/TES/finance/budget?month=2027-01");
    await waitFor(() => expect(container.querySelector("[data-finance-next-empty]")).not.toBeNull());
    expect(n(container.textContent)).toContain("Ocak 2027 bütçesi henüz girilmedi");
    expect(n(container.textContent)).toContain("Öneriler alan alan taslak olarak gelir; onaylanınca Ocak 2027 planı olur.");
    expect(financeApi.budgets).toHaveBeenCalledWith("company-1", "2026-12");

    await act(async () => buttonIn(container, "Aralık 2026 bütçesini taslak olarak kopyala")!.click());
    await waitFor(() => expect(n(notice()?.textContent)).toContain("Aralık 2026 bütçesi Ocak 2027 için taslak olarak kopyalandı (5 alan); onaya gitmedi."));
    expect(financeApi.copyBudgetMonth).toHaveBeenCalledWith("company-1", { fromMonth: "2026-12", toMonth: "2027-01" });

    await act(async () => buttonIn(container, "Aralık 2026 bütçesini taslak olarak kopyala")!.click());
    await waitFor(() => expect(notice()?.getAttribute("data-finance-notice")).toBe("error"));
    expect(n(notice()?.textContent)).toContain("Kopyalanamadı: Geçmiş bir ayın bütçesi değiştirilemez.");
  });

  it("reads a past month as closed", async () => {
    await renderPage("/TES/finance/budget?month=2026-10");
    await waitFor(() => expect(container.querySelector('[data-finance-budget-table="past"]')).not.toBeNull());
    expect(financeApi.budgets).toHaveBeenCalledWith("company-1", "2026-10");
    expect(n(monthButton("2026-10")?.textContent)).toBe("Ekim 2026geçmiş ay");
    expect(monthButton("2026-10")?.getAttribute("aria-pressed")).toBe("true");
    expect(n(container.textContent)).toContain("Ekim 2026: alan alan");
    expect(n(container.textContent)).not.toContain("Dikey çizgi");
    expect(n(row("area-a")?.querySelector("[data-finance-pace]")?.textContent)).toBe("Doldu · 25 Eki");
    expect(n(row("area-a")?.querySelector('[data-finance-diff="over"]')?.textContent)).toBe("+120 $ aştı");
    expect(row("area-a")?.querySelector("[data-finance-bar-marker]")).toBeNull();
    expect(tile("over")).toContain("Bütçesini aşan alan1");
    expect(tile("over")).toContain("Apple Ads · Örnek uygulama A · 25 Eki tarihinde doldu · kart açılmadı");
    expect(tile("forecast")).toContain("Ay sonu3.620 $");
    expect(n(container.textContent)).toContain("Geçmiş bir ayda ay sonu, harcananın kendisidir.");
    expect(buttonIn(row("area-a"), "Aşım kartı aç")).toBeUndefined();
  });

  it("opens the request dialog from the toolbar and keeps the page's month", async () => {
    await renderPage();
    await waitFor(() => expect(buttonIn(container, "Bütçe iste veya değiştir")).toBeDefined());
    await act(async () => buttonIn(container, "Bütçe iste veya değiştir")!.click());
    await waitFor(() => expect(document.querySelector("[data-finance-budget-dialog]")).not.toBeNull());
    expect(location).toBe("/TES/finance/budget?request=new");
    expect(n(document.body.textContent)).toContain("Bütçeyi değiştir");
  });

  it("says why the budget could not be read and offers to try again", async () => {
    financeApi.budgets.mockReset().mockRejectedValue(
      new ApiError("forbidden", 403, { error: "Forbidden", code: "business_finance_forbidden", details: { code: "business_finance_forbidden" } }),
    );
    await renderPage();
    await waitFor(() => expect(n(container.textContent)).toContain("Bütçe açılamadı."));
    expect(n(container.textContent)).toContain("Finans'ta bunu yapma iznin yok.");
    serveBudgets();
    await act(async () => buttonIn(container, "Tekrar dene")!.click());
    await waitFor(() => expect(row("area-a")).not.toBeNull());
  });

  it("tells the owner Finans is off and keeps the page usable", async () => {
    const off: BusinessFinanceAccess = financeAccess({ enabled: false, counts: null });
    financeApi.access.mockResolvedValue(off);
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-off]")).not.toBeNull());
    // Review 1b #24: the owner keeps the warnings and the overrun button while Finance is off, so the notice says so.
    const notice = n(container.querySelector("[data-finance-off]")?.textContent);
    expect(notice).toContain("Finans kapalıyken de bütçeleri girebilir, aşım uyarılarını görebilir ve aşım kartı açabilirsin.");
    expect(notice).toContain("Pazarlama karar verenleri ve yetkili ajanlar bu sayfayı Finans açılınca görür");
    expect(notice).not.toContain("kartlar Finans açılınca çalışır");
    await waitFor(() => expect(row("area-a")).not.toBeNull());
    expect(buttonIn(row("area-a"), "Aşım kartı aç")).toBeDefined();
  });

  it("shows next month's approval, not a draft written before it (review 1b #4)", async () => {
    financeApi.budgets.mockImplementation(async (_companyId: string, month?: string | null) => {
      if (month === "2026-12") return nextBudgetsView();
      if (month === "2026-10") return pastBudgetsView();
      const view = sampleBudgetsView();
      return {
        ...view,
        areas: view.areas.map((area) =>
          area.areaId === "area-kr"
            ? {
                ...area,
                next: {
                  ...area.next,
                  // The draft is from the 26th; the owner approved 900 $ for December on the 27th.
                  approved: { budgetId: "budget-kr-dec", amountCents: "90000.0000000", status: "approved" as const, reason: null, draftedByAgentName: null, updatedAt: "2026-11-27T10:00:00.000Z" },
                },
              }
            : area,
        ),
      };
    });
    await renderPage("/TES/finance/budget?month=2026-12");
    await waitFor(() => expect(container.querySelector('[data-finance-proposal-row="area-kr"]')).not.toBeNull());
    const kr = container.querySelector('[data-finance-proposal-row="area-kr"]');
    const cells = [...(kr?.querySelectorAll("td") ?? [])].map((cell) => n(cell.textContent).trim());
    expect(cells.slice(1, 4)).toEqual(["800 $", "900 $", "+100 $"]);
    expect(kr?.querySelector("[data-finance-proposal]")?.getAttribute("data-finance-proposal")).toBe("approved");
    expect(n(kr?.querySelector("[data-finance-stale-draft]")?.textContent)).toBe("Onaydan önce yazılmış taslak: 1.000 $ (geçerli değil)");
    expect(buttonIn(kr, "Taslağı aç")).toBeUndefined();
    const totals = [...(container.querySelector("[data-finance-next] [data-finance-total]")?.querySelectorAll("td") ?? [])].map((cell) => n(cell.textContent));
    expect(totals.slice(0, 4)).toEqual(["Toplam", "9.100 $", "10.700 $", "+1.600 $"]);
  });

  it("shows this month's own draft and request on the live table, and the draft fills the dialog (review 1b #5)", async () => {
    financeApi.budgets.mockImplementation(async (_companyId: string, month?: string | null) => {
      if (!month) return sampleBudgetsView();
      if (month === "2026-12") return nextBudgetsView();
      if (month === "2026-10") {
        // October's answer carries November's drafts and requests in its `next`.
        const october = pastBudgetsView();
        return {
          ...october,
          areas: [
            {
              ...october.areas[0]!,
              next: {
                month: BUDGET_MONTH,
                draft: { budgetId: "draft-nov-a", amountCents: "550000.0000000", status: "draft" as const, reason: "Ay sonuna yetişsin.", draftedByAgentName: "Örnek ajan", updatedAt: "2026-11-26T09:00:00.000Z" },
                requested: null,
                approved: null,
              },
            },
            {
              ...october.areas[0]!,
              areaId: "area-mg",
              name: "Mağaza sayfası çalışması",
              next: {
                month: BUDGET_MONTH,
                draft: null,
                requested: { budgetId: "req-nov-mg", amountCents: "40000.0000000", status: "requested" as const, reason: null, draftedByAgentName: null, updatedAt: "2026-11-26T09:00:00.000Z", interactionId: "int-nov-mg" },
                approved: null,
              },
            },
          ],
        };
      }
      throw new ApiError("not found", 404, { error: "Not found", code: "not_found" });
    });
    await renderPage();
    await waitFor(() => expect(row("area-a")?.querySelector("[data-finance-month-draft]") ?? null).not.toBeNull());
    expect(financeApi.budgets).toHaveBeenCalledWith("company-1", "2026-10");
    expect(n(row("area-a")?.querySelector("[data-finance-month-draft]")?.textContent)).toBe("Bu ay için taslak: 5.500 $Ajan taslağı · Örnek ajanTaslağı aç");
    const request = row("area-mg")?.querySelector("[data-finance-month-request]") ?? null;
    expect(n(request?.textContent)).toBe("Bu ay için istek: 400 $ · onay bekliyorİstek kartını aç");
    expect(linkIn(request, "İstek kartını aç")?.getAttribute("href")).toBe("/TES/decision-center/interaction/int-nov-mg");

    await act(async () => buttonIn(row("area-a"), "Taslağı aç")!.click());
    await waitFor(() => expect(document.querySelector("[data-finance-budget-dialog]")).not.toBeNull());
    expect(location).toBe("/TES/finance/budget?request=new&areaId=area-a&month=2026-11");
    await waitFor(() => expect(document.querySelector<HTMLInputElement>("[data-finance-budget-dialog] input")?.value).toBe("5.500"));
    expect(n(document.querySelector("[data-finance-prefill]")?.textContent)).toBe(
      "Ajanın taslağından dolduruldu (Örnek ajan). Kaydedince bütçe hemen geçerli olur.",
    );
    const monthSelect = [...document.querySelectorAll<HTMLSelectElement>("[data-finance-budget-dialog] select")][1];
    expect(monthSelect?.value).toBe("2026-11");
  });

  it("names an earlier month's open overrun card as such and still offers this month's card (review 1b #8)", async () => {
    financeApi.budgets.mockImplementation(async (_companyId: string, month?: string | null) => {
      if (month === "2026-12") return nextBudgetsView();
      if (month === "2026-10") return pastBudgetsView();
      const view = sampleBudgetsView();
      return {
        ...view,
        areas: view.areas.map((area) =>
          area.areaId === "area-a"
            ? { ...area, openLinks: [...area.openLinks, { linkId: "link-a-oct", kind: "budget_overrun" as const, interactionId: "int-a-oct", state: "open" as const, month: "2026-10" }] }
            : area,
        ),
      };
    });
    await renderPage();
    await waitFor(() => expect(row("area-a")).not.toBeNull());
    // November needs its own card: the row offers it, not October's card.
    expect(buttonIn(row("area-a"), "Aşım kartı aç")).toBeDefined();
    expect(linkIn(row("area-a"), "Kartı aç")).toBeUndefined();
    expect(tile("over")).toContain("Apple Ads · Örnek uygulama A · 30 Kas tarihinde dolar · kart açılmadı");
    // The side panel still lists October's card, with its month and without November's numbers.
    const october = [...container.querySelectorAll("[data-finance-pending]")].find((card) => n(card.textContent).includes("Ekim 2026"));
    expect(n(october?.textContent)).toContain("Apple Ads · Örnek uygulama A · Ekim 2026 aşım kartı hâlâ cevap bekliyor");
    expect(n(october?.textContent)).not.toContain("Ay sonu tahmini");
    expect(linkIn(october ?? null, "Kartı aç")?.getAttribute("href")).toBe("/TES/decision-center/interaction/int-a-oct");
  });

  it("says when the month after next cannot be read and reads it again from the dialog (review 1b #21)", async () => {
    let decemberFails = true;
    financeApi.budgets.mockImplementation(async (_companyId: string, month?: string | null) => {
      if (!month) return sampleBudgetsView();
      if (month === "2026-10") return pastBudgetsView();
      if (month === "2026-12") {
        if (decemberFails) throw new ApiError("Server", 500, { error: "Server" });
        return nextBudgetsView();
      }
      throw new ApiError("not found", 404, { error: "Not found", code: "not_found" });
    });
    await renderPage("/TES/finance/budget?month=2027-01&request=new&areaId=area-b");
    await waitFor(() => expect(document.querySelector('[data-finance-read-failed="blocking"]')).not.toBeNull());
    const dialog = document.querySelector<HTMLElement>("[data-finance-budget-dialog]");
    expect(n(dialog?.querySelector("[data-finance-current-plan]")?.textContent)).toBe("Okunamadıdeğiştirilemez");
    expect(n(dialog?.querySelector("[data-finance-read-failed]")?.textContent)).toContain("Aralık 2026 bütçeleri okunamadı");
    expect(n(dialog?.textContent)).not.toContain("Okunuyor…");
    decemberFails = false;
    await act(async () => buttonIn(dialog?.querySelector("[data-finance-read-failed]") ?? null, "Tekrar dene")!.click());
    await waitFor(() => expect(n(document.querySelector("[data-finance-current-plan]")?.textContent)).toBe("2.500 $değiştirilemez"));
    expect(document.querySelector("[data-finance-read-failed]")).toBeNull();
  });

  it("shows earlier requests, expected against actual, once returns ship, and not before (phase 2)", async () => {
    financeApi.access.mockResolvedValue(
      financeAccess({ counts: { areasOver: 2, sourcesNeedingAttention: 0, openStopCards: 0 }, features: { ...BUSINESS_FINANCE_FEATURES, returns: false } }),
    );
    await renderPage();
    await waitFor(() => expect(row("area-a")).not.toBeNull());
    expect(container.querySelector("[data-finance-history]")).toBeNull();

    act(() => root.unmount());
    root = createRoot(container);
    financeApi.access.mockResolvedValue(
      financeAccess({ counts: { areasOver: 2, sourcesNeedingAttention: 0, openStopCards: 0 }, features: { ...BUSINESS_FINANCE_FEATURES, returns: true } }),
    );
    financeApi.budgets.mockImplementation(async (_companyId: string, month?: string | null) => {
      if (!month) return sampleBudgetsView({ history: sampleHistory() });
      if (month === "2026-12") return nextBudgetsView();
      if (month === "2026-10") return pastBudgetsView();
      throw new ApiError("not found", 404, { error: "Not found", code: "not_found" });
    });
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-history]")).not.toBeNull());
    const history = container.querySelector<HTMLElement>("[data-finance-history]")!;
    expect(history.querySelector("h2")?.textContent).toBe("Önceki bütçe istekleri: beklenen ne idi, ne oldu?");
    expect(history.querySelector("[data-finance-history-summary]")?.textContent).toBe("Sonuçlanan 2 istek: 1 tuttu · 1 kısmen");
    expect(history.querySelectorAll("[data-finance-history-row]")).toHaveLength(5);
    // Under the tables and the side panel, across the page's width.
    const layout = container.querySelector("[data-finance-budget-layout]")!;
    expect(layout.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(layout.contains(history)).toBe(false);
  });

  it("stacks the side panel below the tables under the xl width (polish after phase 1b)", async () => {
    await renderPage();
    await waitFor(() => expect(row("area-a")).not.toBeNull());
    const layout = container.querySelector<HTMLElement>("[data-finance-budget-layout]")!;
    expect(layout.className.split(/\s+/)).toEqual(expect.arrayContaining(["flex-col", "xl:flex-row"]));
    expect(layout.className).not.toContain("lg:flex-row");
    const aside = layout.querySelector<HTMLElement>("aside")!;
    expect(aside.className.split(/\s+/)).toEqual(expect.arrayContaining(["w-full", "xl:w-80"]));
    expect(aside.className).not.toContain("lg:w-80");
  });
});

