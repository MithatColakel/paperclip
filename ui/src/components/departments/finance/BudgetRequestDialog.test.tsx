// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessBudgetsView, BusinessFinanceAccess } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { BudgetRequestDialog } from "./BudgetRequestDialog";
import {
  MARKETING_DECIDER_ACCESS,
  budgetAreaView,
  budgetLite,
  nextBudgetsView,
  pastBudgetsView,
  sampleBudgetsView,
} from "./budget-test-fixtures";
import { financeAccess } from "./finance-test-fixtures";

/**
 * Fork (finance): "Bütçe isteği" (doc §11.1, draft FinansButceIstegi). A marketing decider opens a "Bütçe ve para" card
 * for the owners or keeps a draft; an agent's draft becomes a card with `fromDraftId`; an open request blocks another;
 * the owner changes the budget directly; wrong input and refusals are said. Phase 2 (verdicts, 60-day figures, the
 * expected effect) stays out.
 */

const financeApi = vi.hoisted(() => ({ requestBudget: vi.fn(), setAreaBudget: vi.fn(), saveBudgetDraft: vi.fn() }));

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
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
const onDone = vi.fn();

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

interface DialogProps {
  access?: BusinessFinanceAccess;
  areaId?: string | null;
  month?: string | null;
  current?: BusinessBudgetsView;
  next?: BusinessBudgetsView | null;
  nextError?: unknown;
  previous?: BusinessBudgetsView | null;
  previousError?: unknown;
}

const onRetryNext = vi.fn();
const onRetryPrevious = vi.fn();

async function renderDialog({
  access = MARKETING_DECIDER_ACCESS,
  areaId = "area-b",
  month = null,
  current = sampleBudgetsView(),
  next = nextBudgetsView(),
  nextError = null,
  previous = null,
  previousError = null,
}: DialogProps = {}) {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <BudgetRequestDialog
            open
            onOpenChange={() => undefined}
            companyId="company-1"
            access={access}
            current={current}
            next={next}
            nextError={nextError}
            onRetryNext={onRetryNext}
            previous={previous}
            previousError={previousError}
            onRetryPrevious={onRetryPrevious}
            initialAreaId={areaId}
            initialMonth={month}
            onDone={onDone}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await waitFor(() => expect(dialog()).not.toBeNull());
  return dialog()!;
}

/** Text with the formatter's no-break spaces read as plain spaces. */
const n = (value: string | null | undefined) => (value ?? "").replace(/ /g, " ");
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
const text = () => n(dialog()?.textContent);
const buttonIn = (scope: ParentNode | null, label: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === label) as HTMLButtonElement | undefined;
const field = (label: string) => {
  const target = [...(dialog()?.querySelectorAll("label") ?? [])].find((entry) => n(entry.textContent).trim().startsWith(label));
  const id = target?.getAttribute("for");
  return (id ? document.getElementById(id) : null) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
};

function setValue(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const prototype =
    element instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

async function type(label: string, value: string) {
  const element = field(label);
  expect(element, `Missing field "${label}"`).not.toBeNull();
  await act(async () => setValue(element!, value));
}

describe("Finans › Bütçe isteği", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    financeApi.requestBudget.mockReset();
    financeApi.setAreaBudget.mockReset();
    financeApi.saveBudgetDraft.mockReset();
    onDone.mockReset();
    onRetryNext.mockReset();
    onRetryPrevious.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("lets a marketing decider ask for more and shows the card it opens", async () => {
    financeApi.requestBudget.mockResolvedValue({
      budget: { id: "budget-new", amountCents: "300000.0000000" },
      link: { id: "link-new", interactionId: "int-new" },
      issue: { id: "issue-1", identifier: "TES-12" },
    });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await renderDialog();

    expect(dialog()?.getAttribute("data-finance-budget-dialog")).toBe("request");
    expect(text()).toContain("Bütçe isteği");
    expect(text()).toContain("İsteğin bir karar kartına dönüşür. Bütçeyi şirketin sahibi onaylar.");
    expect((field("Alan") as HTMLSelectElement).value).toBe("area-b");
    // Archived areas are never offered; next month is the default.
    expect([...(field("Alan") as HTMLSelectElement).options].map((option) => option.textContent)).toHaveLength(5);
    expect((field("Ay") as HTMLSelectElement).value).toBe("2026-12");
    expect([...(field("Ay") as HTMLSelectElement).options].map((option) => option.textContent)).toEqual(["Kasım 2026", "Aralık 2026", "Ocak 2027"]);
    expect(text()).toContain("Aralık 2026 planı henüz onaylanmadı; Kasım 2026 bütçesi geçerli.");
    expect(n(dialog()?.querySelector("[data-finance-current-plan]")?.textContent)).toBe("2.500 $değiştirilemez");
    expect(text()).toContain("Kasım 2026 planı · 2.240 $'ı harcandı · ay sonu tahmini 2.657 $");
    const submit = () => buttonIn(dialog(), "Karar kartını aç")!;
    expect(submit().disabled).toBe(true);

    await type("İstenen bütçe", "3.000");
    expect(n(dialog()?.querySelector('[data-finance-change="increase"]')?.textContent)).toBe("Artış: +500 $ (ayda)");
    expect(n(dialog()?.querySelector("[data-finance-question]")?.textContent)).toBe(
      "Apple Ads · Örnek uygulama B Aralık bütçesi 2.500 $'dan 3.000 $'a çıksın mı?",
    );
    expect(text()).toContain("Karar veren: şirketin sahibi · İsteyen: sen");
    // The reason is what the owner reads: the card waits for it.
    expect(text()).toContain("Nedeni yaz; kart bunu şirketin sahibine gösterir.");
    expect(submit().disabled).toBe(true);
    await type("Neden", "Kampanya her gün bütçesini erken bitiriyor.");
    expect(submit().disabled).toBe(false);

    // Campaigns with this month's spend; ticking one is optional and adds it to the card.
    const campaigns = [...(dialog()?.querySelectorAll('input[type="checkbox"]') ?? [])] as HTMLInputElement[];
    expect(campaigns).toHaveLength(2);
    expect(text()).toContain("Örnek kampanya 3Kasım 2026 harcaması 1.310 $");
    expect(text()).toContain("Kampanya işaretlenmedi.");
    await act(async () => campaigns[0]!.click());
    expect(n(dialog()?.querySelector("[data-finance-picked]")?.textContent)).toBe("Artış şuraya gider: Örnek kampanya 3 · 1 kampanya işaretli");
    expect(text()).toContain("Örnek kampanya 3 · Kasım 2026 harcaması 1.310 $");
    expect(n(dialog()?.querySelector("[data-finance-month-status]")?.textContent)).toBe(
      "Kasım 2026: 2.500 $'ın 2.240 $'ı harcandı; bu hızla 29 Kas tarihinde dolar.",
    );
    expect(text()).toContain("Bu karar Bütçe ve para türünde: şirketin sahibine gider");

    await type("Ayda yeni abone", "120");
    await type("60 günde her 1 $ en az", "1,20");

    // Phase 2 stays out; no counter-amount and no daily cap.
    for (const word of ["Kârlı", "Sınırda", "Getiri rakamları", "Beklenen etki", "Başka tutar yaz", "Günlük tavan", "günlük tavan"]) {
      expect(text(), word).not.toContain(word);
    }

    await act(async () => submit().click());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(financeApi.requestBudget).toHaveBeenCalledWith("company-1", {
      areaId: "area-b",
      month: "2026-12",
      amountCents: "300000.0000000",
      reason: "Kampanya her gün bütçesini erken bitiriyor.",
      campaignIds: ["camp-b1"],
      expected: { newSubscribersPerMonth: 120, ratio60Min: "1.20" },
    });
    expect(onDone.mock.calls[0]?.[0]).toMatchObject({ kind: "requested", areaName: "Apple Ads · Örnek uygulama B", month: "2026-12" });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["business-finance", "company-1"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["departments"] });
    expect(financeApi.setAreaBudget).not.toHaveBeenCalled();
  });

  it("keeps a marketing decider's proposal as a draft without opening a card", async () => {
    financeApi.saveBudgetDraft.mockResolvedValue({ id: "draft-1", amountCents: "280000.0000000", status: "draft" });
    await renderDialog();
    await type("İstenen bütçe", "2.800");
    await type("Neden", "Önümüzdeki ay için öneri.");
    expect(text()).toContain("Kampanya seçimi taslağa kaydedilmez; kart açılırken eklenir.");
    await act(async () => buttonIn(dialog(), "Taslak olarak kaydet")!.click());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(financeApi.saveBudgetDraft).toHaveBeenCalledWith("company-1", {
      areaId: "area-b",
      month: "2026-12",
      amountCents: "280000.0000000",
      reason: "Önümüzdeki ay için öneri.",
    });
    expect(onDone.mock.calls[0]?.[0]).toMatchObject({ kind: "draft" });
    expect(financeApi.requestBudget).not.toHaveBeenCalled();
  });

  it("fills the form from an agent's draft and opens the card from it", async () => {
    financeApi.requestBudget.mockResolvedValue({ budget: {}, link: { id: "l", interactionId: "i" }, issue: { id: "x", identifier: null } });
    await renderDialog({ areaId: "area-kr" });
    await waitFor(() => expect((field("İstenen bütçe") as HTMLInputElement).value).toBe("1.000"));
    expect((field("Neden") as HTMLTextAreaElement).value).toBe("Yılbaşı videosu için.");
    expect(n(dialog()?.querySelector("[data-finance-prefill]")?.textContent)).toBe("Ajanın taslağından dolduruldu (Örnek ajan). Kartı sen açarsın.");
    expect(dialog()?.querySelector("[data-finance-no-campaigns]")?.textContent).toBe("Bu alanın Kasım 2026 harcaması olan reklam kampanyası yok.");
    expect(n(dialog()?.querySelector('[data-finance-change="increase"]')?.textContent)).toBe("Artış: +200 $ (ayda)");
    await act(async () => buttonIn(dialog(), "Karar kartını aç")!.click());
    await waitFor(() => expect(financeApi.requestBudget).toHaveBeenCalled());
    expect(financeApi.requestBudget.mock.calls[0]?.[1]).toEqual({
      areaId: "area-kr",
      month: "2026-12",
      amountCents: "100000.0000000",
      reason: "Yılbaşı videosu için.",
      fromDraftId: "budget-kr-draft",
    });
  });

  it("blocks a second request while one is open for the area and month", async () => {
    await renderDialog({ areaId: "area-a" });
    const box = dialog()?.querySelector("[data-finance-open-request]");
    expect(n(box?.textContent)).toContain("Bu alan ve ay için açık bir bütçe isteği var (6.000 $). Önce o kartın cevaplanması gerekir.");
    expect(box?.querySelector("a")?.getAttribute("href")).toBe("/TES/decision-center/interaction/int-a-req");
    await type("İstenen bütçe", "7.000");
    await type("Neden", "Daha fazla gerekiyor.");
    expect(buttonIn(dialog(), "Karar kartını aç")?.disabled).toBe(true);
    // The same area this month has no open request: the block goes away.
    await type("Ay", "2026-11");
    expect(dialog()?.querySelector("[data-finance-open-request]")).toBeNull();
    expect(text()).toContain("Kasım 2026 planı onaylı.");
  });

  it("lets the owner change the budget directly, without a card", async () => {
    financeApi.setAreaBudget.mockResolvedValue({ id: "budget-set", amountCents: "500000.0000000", status: "approved" });
    await renderDialog({ access: financeAccess(), areaId: "area-a", month: "2026-11" });
    expect(dialog()?.getAttribute("data-finance-budget-dialog")).toBe("set");
    expect(text()).toContain("Bütçeyi değiştir");
    expect(text()).toContain("Sahip olarak bütçeyi doğrudan değiştirirsin; kart açılmaz.");
    expect(text()).toContain("Kasım 2026 planı onaylı.");
    expect(text()).not.toContain("Para nereye gidecek?");
    expect(text()).not.toContain("Kart başlığı (önizleme)");
    expect(text()).not.toContain("Beklenen sonuç");
    expect(text()).toContain("Bütçe hemen geçerli olur; kart açılmaz.");
    const submit = () => buttonIn(dialog(), "Bütçeyi değiştir")!;

    await type("Yeni bütçe", "4.500");
    expect(text()).toContain("Bugünkü bütçeyle aynı.");
    expect(submit().disabled).toBe(true);
    await type("Yeni bütçe", "5.000");
    expect(n(dialog()?.querySelector('[data-finance-change="increase"]')?.textContent)).toBe("Artış: +500 $ (ayda)");
    // The reason is optional for the owner.
    expect(submit().disabled).toBe(false);
    await type("Neden", "Ay sonuna kadar sürsün.");
    await act(async () => submit().click());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(financeApi.setAreaBudget).toHaveBeenCalledWith("company-1", "area-a", "2026-11", {
      amountCents: "500000.0000000",
      note: "Ay sonuna kadar sürsün.",
    });
    expect(onDone.mock.calls[0]?.[0]).toMatchObject({ kind: "set", month: "2026-11" });
    expect(financeApi.requestBudget).not.toHaveBeenCalled();
  });

  it("says what is wrong with the input and why the server refused", async () => {
    financeApi.requestBudget.mockRejectedValue(
      new ApiError("open", 409, { error: "Budget request open", code: "budget_request_open", details: { code: "budget_request_open" } }),
    );
    await renderDialog();
    await type("İstenen bütçe", "6.5");
    expect(text()).toContain("Tutarı rakamla yaz, örneğin 6.000 ya da 6.000,50.");
    expect(field("İstenen bütçe")?.getAttribute("aria-invalid")).toBe("true");
    expect(buttonIn(dialog(), "Karar kartını aç")?.disabled).toBe(true);
    await type("İstenen bütçe", "0");
    expect(text()).toContain("İstenen bütçe sıfırdan büyük olmalı.");
    await type("İstenen bütçe", "3.000");
    await type("Neden", "Kampanya her gün bütçesini erken bitiriyor.");
    await type("60 günde her 1 $ en az", "0");
    expect(text()).toContain("Oranı 1,20 gibi yaz: sıfırdan büyük, en çok 4 ondalık.");
    expect(buttonIn(dialog(), "Karar kartını aç")?.disabled).toBe(true);
    await type("60 günde her 1 $ en az", "");
    expect(buttonIn(dialog(), "Karar kartını aç")?.disabled).toBe(false);
    await act(async () => buttonIn(dialog(), "Karar kartını aç")!.click());
    await waitFor(() => expect(dialog()?.querySelector('[role="alert"]')).toBeTruthy());
    expect(text()).toContain("Bu alan için açık bir bütçe isteği zaten var.");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("reads the month after from next month's answer and waits while it is read", async () => {
    await renderDialog({ month: "2027-01", next: null });
    expect((field("Ay") as HTMLSelectElement).value).toBe("2027-01");
    expect(n(dialog()?.querySelector("[data-finance-current-plan]")?.textContent)).toBe("Okunuyor…değiştirilemez");
    await type("İstenen bütçe", "3.000");
    await type("Neden", "Önümüzdeki aylar için.");
    expect(buttonIn(dialog(), "Karar kartını aç")?.disabled).toBe(true);
    await renderDialog({ month: "2027-01", next: nextBudgetsView() });
    expect(n(dialog()?.querySelector("[data-finance-current-plan]")?.textContent)).toBe("2.500 $değiştirilemez");
    expect(text()).toContain("Ocak 2027 planı henüz onaylanmadı; Kasım 2026 bütçesi geçerli.");
    expect(buttonIn(dialog(), "Karar kartını aç")?.disabled).toBe(false);
  });

  it("says why the month after next cannot be sent when next month's read failed, with a retry (review 1b #21)", async () => {
    await renderDialog({ month: "2027-01", next: null, nextError: new ApiError("Server", 500, { error: "Server" }) });
    expect(n(dialog()?.querySelector("[data-finance-current-plan]")?.textContent)).toBe("Okunamadıdeğiştirilemez");
    const failed = dialog()?.querySelector('[data-finance-read-failed="blocking"]') ?? null;
    expect(n(failed?.textContent)).toContain(
      "Aralık 2026 bütçeleri okunamadı; seçilen ayın bugünkü bütçesi bilinmeden gönderilemez. İstek tamamlanamadı (hata 500).",
    );
    expect(text()).not.toContain("Okunuyor…");
    await type("İstenen bütçe", "3.000");
    await type("Neden", "Önümüzdeki aylar için.");
    expect(buttonIn(dialog(), "Karar kartını aç")?.disabled).toBe(true);
    await act(async () => buttonIn(failed, "Tekrar dene")!.click());
    expect(onRetryNext).toHaveBeenCalledTimes(1);
    // Next month and the current month do not need that answer: no failure is shown for them.
    await type("Ay", "2026-12");
    expect(dialog()?.querySelector("[data-finance-read-failed]")).toBeNull();
  });

  it("tells an owner that saving applies the budget when the form comes from an agent's draft (review 1b #18)", async () => {
    await renderDialog({ access: financeAccess(), areaId: "area-kr" });
    expect(dialog()?.getAttribute("data-finance-budget-dialog")).toBe("set");
    await waitFor(() => expect((field("Yeni bütçe") as HTMLInputElement).value).toBe("1.000"));
    expect(n(dialog()?.querySelector("[data-finance-prefill]")?.textContent)).toBe(
      "Ajanın taslağından dolduruldu (Örnek ajan). Kaydedince bütçe hemen geçerli olur.",
    );
    expect(text()).not.toContain("Kartı sen açarsın");
  });

  it("fills the form from this month's draft and opens the card from it; this month's open request blocks another (review 1b #5)", async () => {
    financeApi.requestBudget.mockResolvedValue({ budget: {}, link: { id: "l", interactionId: "i" }, issue: { id: "x", identifier: null } });
    const october = pastBudgetsView();
    const previous = {
      ...october,
      areas: [
        budgetAreaView({
          areaId: "area-b",
          name: "Apple Ads · Örnek uygulama B",
          next: {
            month: "2026-11",
            draft: budgetLite({
              budgetId: "draft-nov-b",
              amountCents: "300000.0000000",
              reason: "Ay sonuna yetişsin.",
              draftedByAgentName: "Örnek ajan",
              expected: { newSubscribersPerMonth: 90, ratio60Min: "1.1000" },
            }),
            requested: null,
            approved: null,
          },
        }),
        budgetAreaView({
          areaId: "area-a",
          name: "Apple Ads · Örnek uygulama A",
          next: {
            month: "2026-11",
            draft: null,
            requested: { ...budgetLite({ budgetId: "req-nov-a", amountCents: "500000.0000000", status: "requested" }), interactionId: "int-nov-a" },
            approved: null,
          },
        }),
      ],
    };
    await renderDialog({ month: "2026-11", previous });
    await waitFor(() => expect((field("İstenen bütçe") as HTMLInputElement).value).toBe("3.000"));
    expect((field("Neden") as HTMLTextAreaElement).value).toBe("Ay sonuna yetişsin.");
    // The draft's expected targets come with it.
    expect((field("Ayda yeni abone") as HTMLInputElement).value).toBe("90");
    expect((field("60 günde her 1 $ en az") as HTMLInputElement).value).toBe("1,1");
    expect(n(dialog()?.querySelector("[data-finance-prefill]")?.textContent)).toBe("Ajanın taslağından dolduruldu (Örnek ajan). Kartı sen açarsın.");
    await act(async () => buttonIn(dialog(), "Karar kartını aç")!.click());
    await waitFor(() => expect(financeApi.requestBudget).toHaveBeenCalled());
    expect(financeApi.requestBudget.mock.calls[0]?.[1]).toEqual({
      areaId: "area-b",
      month: "2026-11",
      amountCents: "300000.0000000",
      reason: "Ay sonuna yetişsin.",
      expected: { newSubscribersPerMonth: 90, ratio60Min: "1.1" },
      fromDraftId: "draft-nov-b",
    });

    await type("Alan", "area-a");
    const box = dialog()?.querySelector("[data-finance-open-request]");
    expect(n(box?.textContent)).toContain("Bu alan ve ay için açık bir bütçe isteği var (5.000 $).");
    expect(box?.querySelector("a")?.getAttribute("href")).toBe("/TES/decision-center/interaction/int-nov-a");
  });

  it("drops a draft's expected targets the person cleared with expected: {} (review 1b #6)", async () => {
    financeApi.requestBudget.mockResolvedValue({ budget: {}, link: { id: "l", interactionId: "i" }, issue: { id: "x", identifier: null } });
    const october = pastBudgetsView();
    const previous = {
      ...october,
      areas: [
        budgetAreaView({
          areaId: "area-b",
          name: "Apple Ads · Örnek uygulama B",
          next: {
            month: "2026-11",
            draft: budgetLite({
              budgetId: "draft-nov-b",
              amountCents: "300000.0000000",
              reason: "Ay sonuna yetişsin.",
              draftedByAgentName: "Örnek ajan",
              expected: { newSubscribersPerMonth: 90, ratio60Min: "1.1000" },
            }),
            requested: null,
            approved: null,
          },
        }),
      ],
    };
    await renderDialog({ month: "2026-11", previous });
    await waitFor(() => expect((field("Ayda yeni abone") as HTMLInputElement).value).toBe("90"));
    // The person clears both targets: the server keeps a draft's targets when `expected` is left out.
    await type("Ayda yeni abone", "");
    await type("60 günde her 1 $ en az", "");
    await act(async () => buttonIn(dialog(), "Karar kartını aç")!.click());
    await waitFor(() => expect(financeApi.requestBudget).toHaveBeenCalled());
    expect(financeApi.requestBudget.mock.calls[0]?.[1]).toEqual({
      areaId: "area-b",
      month: "2026-11",
      amountCents: "300000.0000000",
      reason: "Ay sonuna yetişsin.",
      expected: {},
      fromDraftId: "draft-nov-b",
    });
  });

  it("warns, without blocking, when this month's drafts could not be read (review 1b #5)", async () => {
    await renderDialog({ month: "2026-11", previous: null, previousError: new ApiError("Server", 503, { error: "Server" }) });
    const warning = dialog()?.querySelector('[data-finance-read-failed="warning"]') ?? null;
    expect(n(warning?.textContent)).toContain("Kasım 2026 için kayıtlı taslak ve açık istek okunamadı.");
    expect(n(dialog()?.querySelector("[data-finance-current-plan]")?.textContent)).toBe("2.500 $değiştirilemez");
    await type("İstenen bütçe", "3.000");
    await type("Neden", "Ay sonuna yetişsin.");
    expect(buttonIn(dialog(), "Karar kartını aç")?.disabled).toBe(false);
    await act(async () => buttonIn(warning, "Tekrar dene")!.click());
    expect(onRetryPrevious).toHaveBeenCalledTimes(1);
  });
});
