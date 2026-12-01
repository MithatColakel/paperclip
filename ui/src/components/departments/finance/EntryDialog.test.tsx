// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { EntryDialog, type EntryDialogRequest } from "./EntryDialog";
import { IDS, adaptyEntry, ledgerEntry, sampleAreas } from "./entries-test-fixtures";

/**
 * Fork (finance): "Gider gir" / "Gelir gir" and "Düzeltme kaydı ekle" (doc §6.3.2, draft FinansGiderGir): the fields
 * each mode needs, the area rule, the day's exchange rate with "Tahmini" and the quick rate, the invoice upload,
 * void-and-replace, and every refusal at its field or at the foot of the form.
 */

const financeApi = vi.hoisted(() => ({
  areas: vi.fn(),
  createEntry: vi.fn(),
  voidEntry: vi.fn(),
  fxRates: vi.fn(),
  setFxRates: vi.fn(),
  settings: vi.fn(),
}));
const projectsApi = vi.hoisted(() => ({ list: vi.fn() }));
const roadmapApi = vi.hoisted(() => ({ list: vi.fn() }));
const assetsApi = vi.hoisted(() => ({ uploadImage: vi.fn() }));

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/api/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/projects")>()),
  projectsApi,
}));
vi.mock("@/api/roadmap", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/roadmap")>()),
  roadmapApi,
}));
vi.mock("@/api/assets", () => ({ assetsApi }));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Örnek şirket" },
    companies: [{ id: "company-1", issuePrefix: "TES", name: "Örnek şirket", status: "active" }],
  }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NBSP = " ";
const MINUS = "−";

let container: HTMLDivElement;
let root: Root;
const onSaved = vi.fn();
const onOpenChange = vi.fn();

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

async function renderDialog(request: EntryDialogRequest) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/TES/finance/entries"]}>
          <EntryDialog
            open
            onOpenChange={onOpenChange}
            companyId="company-1"
            request={request}
            asOfDay="2026-11-27"
            financeTimeZone="Europe/Istanbul"
            onSaved={onSaved}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await waitFor(() => expect(document.body.querySelector('[role="dialog"]')).not.toBeNull());
  await settle();
  return document.body.querySelector<HTMLElement>('[role="dialog"]')!;
}

const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]')!;
const field = <T extends Element>(name: string) => dialog().querySelector<T>(`[id$="-${name}"]`);
const chip = (value: string) => dialog().querySelector<HTMLButtonElement>(`[role="radio"][data-choice="${value}"]`);
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined;
const radioIn = (label: string, text: string) =>
  buttonIn(dialog().querySelector(`[role="radiogroup"][aria-label="${label}"]`), text);
const alerts = () => [...dialog().querySelectorAll('[role="alert"]')].map((node) => node.textContent);
const preview = () => dialog().querySelector("[data-entry-preview]")?.textContent ?? "";

function type(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

function choose(element: HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

function pickFile(file: File) {
  const input = dialog().querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

const CREATE_EXPENSE: EntryDialogRequest = { kind: "create", direction: "expense" };

describe("Finans › Gider gir / Gelir gir / Düzeltme kaydı", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    onSaved.mockReset();
    onOpenChange.mockReset();
    financeApi.areas.mockReset().mockResolvedValue({ areas: sampleAreas() });
    financeApi.createEntry.mockReset().mockResolvedValue(ledgerEntry({ id: IDS.entryServer }));
    financeApi.voidEntry.mockReset().mockResolvedValue({
      voided: ledgerEntry({ voidedAt: "2026-11-28T09:00:00.000Z" }),
      replacement: ledgerEntry({ id: IDS.entryReplacement, entryKind: "replacement" }),
    });
    financeApi.fxRates.mockReset().mockImplementation(async (_companyId: string, query: { currency?: string }) => ({
      rates:
        query.currency === "EUR"
          ? [{ day: "2026-11-28", currency: "EUR", usdPerUnit: "1.0842", enteredByName: "Sahip", updatedAt: "2020-11-28T09:00:00.000Z" }]
          : query.currency === "TRY"
            ? [{ day: "2026-11-20", currency: "TRY", usdPerUnit: "0.029", enteredByName: "Sahip", updatedAt: "2020-11-20T09:00:00.000Z" }]
            : [],
    }));
    financeApi.setFxRates.mockReset().mockResolvedValue({ saved: 1, recomputedEntries: 0 });
    financeApi.settings.mockReset().mockResolvedValue({ includeSalaries: false, includeFixedCosts: true });
    projectsApi.list.mockReset().mockResolvedValue([
      { id: IDS.projectA, name: "Örnek uygulama A", archivedAt: null },
      { id: IDS.projectB, name: "Örnek uygulama B", archivedAt: null },
      { id: "0f000000-0000-4000-8000-00000000000f", name: "Eski ürün", archivedAt: "2026-01-01T00:00:00.000Z" },
    ] as unknown as Project[]);
    roadmapApi.list.mockReset().mockResolvedValue({
      companyId: "company-1",
      items: [
        { id: IDS.roadmapItem, kind: "campaign", title: "Black Friday 2026", archivedAt: null },
        { id: "4b000000-0000-4000-8000-00000000004b", kind: "release", title: "Sürüm 5.0", archivedAt: null },
      ],
      unassignedOpenTasks: [],
    });
    assetsApi.uploadImage.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("asks for the missing fields, then writes a typed expense with the shared body", async () => {
    await renderDialog(CREATE_EXPENSE);
    expect(dialog().textContent).toContain("Gider gir");
    expect(dialog().textContent).toContain("Kendiliğinden gelmeyen giderler elle girilir");
    expect(field<HTMLInputElement>("day")?.value).toBe("2026-11-28");
    expect(dialog().textContent).toContain("Giderin ait olduğu gün. Kâr-zararda yazılacağı ay: Kasım 2026.");

    await act(async () => buttonIn(dialog(), "Kaydet")!.click());
    expect(alerts()).toEqual(["Tutarı yaz.", "Bir kalem seç."]);
    expect(financeApi.createEntry).not.toHaveBeenCalled();

    await act(async () => type(field<HTMLInputElement>("amount")!, "1.234,50"));
    await act(async () => chip("servers")!.click());
    expect(dialog().textContent).toContain("Pazarlama bütçesinden düşmez. Kâr-zararda Sunucular satırına yazılır.");
    await act(async () => dialog().querySelector<HTMLButtonElement>('[role="switch"]')!.click());
    await act(async () => buttonIn(dialog(), "Kaydet")!.click());
    expect(alerts()).toEqual(["Her ay tekrarlanan gider için kimden geldiğini yaz."]);

    await act(async () => type(field<HTMLInputElement>("vendor")!, "Örnek sunucu"));
    await act(async () => radioIn("Kesin mi, tahmini mi?", "KesinFatura elimde, tutar belli.")!.click());
    await waitFor(() => expect(field<HTMLSelectElement>("campaign")?.options.length).toBe(2));
    expect([...field<HTMLSelectElement>("product")!.options].map((option) => option.textContent)).toEqual([
      "Ortak",
      "Örnek uygulama A",
      "Örnek uygulama B",
    ]);
    await act(async () => choose(field<HTMLSelectElement>("product")!, IDS.projectB));
    await act(async () => choose(field<HTMLSelectElement>("campaign")!, IDS.roadmapItem));
    expect(preview()).toContain(`Kâr-zararda Sunucular satırına 1.234,50${NBSP}$ gider olarak eklenir.`);
    expect(preview()).toContain("Defterde 'Kesin' olarak görünür. Her ayın 25'inde hatırlatılır. Giren: sen · kaynak: elle.");

    await act(async () => buttonIn(dialog(), "Kaydet")!.click());
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(IDS.entryServer));
    expect(financeApi.createEntry).toHaveBeenCalledWith("company-1", {
      day: "2026-11-28",
      direction: "expense",
      category: "servers",
      amount: "1234.50",
      currency: "USD",
      areaId: null,
      projectId: IDS.projectB,
      roadmapItemId: IDS.roadmapItem,
      vendor: "Örnek sunucu",
      note: null,
      certainty: "final",
      recurring: true,
      attachmentAssetId: null,
    });
  });

  it("books a marketing row on an area its category allows and says when there is none", async () => {
    await renderDialog(CREATE_EXPENSE);
    await waitFor(() => expect(financeApi.areas).toHaveBeenCalledWith("company-1"));
    await act(async () => chip("creative")!.click());
    await waitFor(() => expect(field<HTMLSelectElement>("area")?.value).toBe(IDS.areaCreative));
    expect(dialog().textContent).toContain(`Alanın bu ayki bütçesi: 800${NBSP}$ (önceki ayın bütçesi geçerli).`);

    await act(async () => chip("ad_spend")!.click());
    expect(field<HTMLSelectElement>("area")?.value).toBe(IDS.areaAppleA);
    expect([...field<HTMLSelectElement>("area")!.options].map((option) => option.textContent)).toEqual([
      "Alan seç",
      "Apple Ads · Örnek uygulama A",
    ]);
    expect(dialog().textContent).toContain("Apple Ads rakamı buraya yazılmaz");

    await act(async () => choose(field<HTMLSelectElement>("area")!, ""));
    await act(async () => type(field<HTMLInputElement>("amount")!, "20"));
    await act(async () => buttonIn(dialog(), "Kaydet")!.click());
    expect(alerts()).toEqual(["Bu kalem bir alana yazılır; alan seç."]);

    await act(async () => chip("store_page")!.click());
    expect(dialog().querySelector("[data-entry-no-areas]")?.textContent).toContain("Bu kalem için alan yok; önce Ayarlar'da alan ekle.");
    expect(financeApi.createEntry).not.toHaveBeenCalled();
  });

  it("says a refusal at its field, or at the foot of the form when it belongs to none", async () => {
    financeApi.createEntry.mockRejectedValueOnce(
      new ApiError("Mismatch", 422, { error: "Mismatch", code: "area_channel_mismatch", details: { code: "area_channel_mismatch" } }),
    );
    await renderDialog(CREATE_EXPENSE);
    await act(async () => type(field<HTMLInputElement>("amount")!, "18"));
    await act(async () => chip("creative")!.click());
    await waitFor(() => expect(field<HTMLSelectElement>("area")?.value).toBe(IDS.areaCreative));
    await act(async () => buttonIn(dialog(), "Kaydet")!.click());
    await waitFor(() => expect(alerts()).toEqual(["Alanın kanalı bu kayıtla uyuşmuyor."]));
    const area = field<HTMLSelectElement>("area")!;
    expect(area.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(area.getAttribute("aria-describedby")!)?.textContent).toBe("Alanın kanalı bu kayıtla uyuşmuyor.");

    financeApi.createEntry.mockRejectedValueOnce(new ApiError("Closed", 409, { error: "Closed", code: "month_closed" }));
    await act(async () => buttonIn(dialog(), "Kaydet")!.click());
    await waitFor(() => expect(alerts()).toEqual(["Bu ay kapatıldı."]));
    expect(field<HTMLSelectElement>("area")?.hasAttribute("aria-invalid")).toBe(false);
    expect(onSaved).not.toHaveBeenCalled();
  });

  // Fork (finance) AdMob/DigitalOcean (design note 2026-11-30 §2.4): a connected source owns this money on these days.
  it("says which connected source owns an in-app ad income entry, and that a correction is a void and a replacement", async () => {
    financeApi.createEntry.mockRejectedValueOnce(
      new ApiError("Covered", 409, { error: "Covered", code: "source_covers_entry", details: { sourceId: "admob-a", service: "admob", from: "2026-06-01" } }),
    );
    await renderDialog({ kind: "create", direction: "income" });
    await act(async () => type(field<HTMLInputElement>("amount")!, "41,90"));
    await act(async () => chip("in_app_ads")!.click());
    await act(async () => buttonIn(dialog(), "Kaydet")!.click());
    await waitFor(() =>
      expect(alerts()).toEqual([
        "1 Haz gününden beri bu para AdMob kaynağından gelir; elle ikinci kez girilmez. Düzeltmek için kaynağın kaydını Kayıtlar'da aç ve \"Düzeltme kaydı ekle\" ile iptal edip yerine yenisini yaz.",
      ]),
    );
    expect(dialog().querySelector('[data-entry-refusal="source_covers_entry"]')).not.toBeNull();
    expect(onSaved).not.toHaveBeenCalled();

    // Without its details the code's own text says the same.
    financeApi.createEntry.mockRejectedValueOnce(new ApiError("Covered", 409, { error: "Covered", code: "source_covers_entry" }));
    await act(async () => buttonIn(dialog(), "Kaydet")!.click());
    await waitFor(() => expect(alerts()[0]).toContain("Bu para bu günlerde bağlı bir kaynaktan gelir"));
  });

  it("writes income with its two lines and no monthly repeat", async () => {
    await renderDialog({ kind: "create", direction: "income" });
    expect(dialog().textContent).toContain("Gelir gir");
    const choices = [...dialog().querySelectorAll('[role="radiogroup"][aria-labelledby] [role="radio"]')].map((node) => node.getAttribute("data-choice"));
    expect(choices).toEqual(["in_app_ads", "other_income"]);
    expect(dialog().querySelector('[role="switch"]')).toBeNull();
    expect(dialog().textContent).toContain("Reklam ağının tahmini; ödeme raporu gelince kesinleşir.");
    await act(async () => type(field<HTMLInputElement>("amount")!, "41,90"));
    await act(async () => chip("in_app_ads")!.click());
    expect(preview()).toContain(`Kâr-zararda Uygulama içi reklam geliri satırına 41,90${NBSP}$ gelir olarak eklenir.`);
    await act(async () => buttonIn(dialog(), "Kaydet")!.click());
    await waitFor(() => expect(financeApi.createEntry).toHaveBeenCalled());
    const body = financeApi.createEntry.mock.calls[0]![1];
    expect(body).toMatchObject({ direction: "income", category: "in_app_ads", amount: "41.90", certainty: "estimated" });
    expect(body).not.toHaveProperty("recurring");
  });

  it("shows the day's rate, marks a last-known rate Tahmini with the quick rate, and refuses without any rate", async () => {
    await renderDialog(CREATE_EXPENSE);
    await act(async () => type(field<HTMLInputElement>("amount")!, "412"));
    await act(async () => chip("servers")!.click());
    const currencies = dialog().querySelector('[role="radiogroup"][aria-label="Para birimi"]');
    await act(async () => buttonIn(currencies, "EUR")!.click());
    await waitFor(() => expect(dialog().querySelector('[data-entry-rate="day"]')).not.toBeNull());
    expect(financeApi.fxRates).toHaveBeenCalledWith("company-1", { currency: "EUR", to: "2026-11-28" });
    expect(dialog().querySelector("[data-entry-rate]")?.textContent).toBe("1 EUR = 1,0842 $ · 28 Kas kuru");
    expect(preview()).toContain(
      `Kâr-zararda Sunucular satırına 412,00${NBSP}EUR, 28 Kas kuruyla dolara çevrilip (446,69${NBSP}$) gider olarak eklenir. Asıl tutar saklanır.`,
    );

    await act(async () => buttonIn(currencies, "TRY")!.click());
    await waitFor(() => expect(dialog().querySelector('[data-entry-rate="estimated"]')).not.toBeNull());
    const estimated = dialog().querySelector('[data-entry-rate="estimated"]')!;
    expect(estimated.textContent).toContain("Tahmini");
    expect(estimated.textContent).toContain(
      "28 Kas için TRY kuru girilmemiş; 20 Kas kuru kullanılır (1 TRY = 0,029 $) ve kayıt tahmini görünür.",
    );
    expect(preview()).toContain("Defterde 'Tahmini' olarak görünür.");
    const quick = estimated.querySelector<HTMLElement>("[data-fx-quick-entry]")!;
    expect(quick.textContent).toContain("28 Kas günü için TRY kurunu gir");
    await act(async () => type(quick.querySelector<HTMLInputElement>("input")!, "0,0291"));
    expect(quick.textContent).toContain("1 $ = 34,3643 TRY");
    await act(async () => buttonIn(quick, "Kuru kaydet")!.click());
    await waitFor(() =>
      expect(financeApi.setFxRates).toHaveBeenCalledWith("company-1", { rates: [{ day: "2026-11-28", currency: "TRY", usdPerUnit: "0.0291" }] }),
    );

    await act(async () => buttonIn(currencies, "Başka")!.click());
    await act(async () => type(dialog().querySelector<HTMLInputElement>('input[aria-label="Para birimi kodu"]')!, "gbp"));
    await waitFor(() => expect(dialog().querySelector('[data-entry-rate="missing"]')).not.toBeNull());
    expect(dialog().querySelector('[data-entry-rate="missing"]')?.textContent).toContain(
      "GBP için 28 Kas ya da öncesine ait kur yok; kur girilmeden kayıt kaydedilmez.",
    );
    expect(buttonIn(dialog(), "Kaydet")?.disabled).toBe(true);
  });

  it("uploads the invoice through the asset route and refuses other file types", async () => {
    assetsApi.uploadImage.mockResolvedValueOnce({ assetId: IDS.asset, originalFilename: "fatura.pdf", contentType: "application/pdf" });
    await renderDialog(CREATE_EXPENSE);
    expect(dialog().textContent).toContain("PDF, JPG ya da PNG · tahmini kayıtta zorunlu değil, fatura gelince eklersin");
    await act(async () => pickFile(new File(["x"], "not.txt", { type: "text/plain" })));
    expect(alerts()).toEqual(["Yalnız PDF, JPG ya da PNG yüklenir."]);
    expect(assetsApi.uploadImage).not.toHaveBeenCalled();

    const invoice = new File(["%PDF"], "fatura.pdf", { type: "application/pdf" });
    await act(async () => pickFile(invoice));
    await waitFor(() => expect(dialog().querySelector("[data-entry-attachment]")?.textContent).toContain("fatura.pdf"));
    expect(assetsApi.uploadImage).toHaveBeenCalledWith("company-1", invoice, "finance-invoices");
    await act(async () => type(field<HTMLInputElement>("amount")!, "24"));
    await act(async () => chip("tools")!.click());
    await act(async () => buttonIn(dialog(), "Kaydet")!.click());
    await waitFor(() => expect(financeApi.createEntry).toHaveBeenCalled());
    expect(financeApi.createEntry.mock.calls[0]![1]).toMatchObject({ category: "tools", attachmentAssetId: IDS.asset });

    await act(async () => buttonIn(dialog(), "Kaldır")!.click());
    assetsApi.uploadImage.mockRejectedValueOnce(new ApiError("Unsupported", 422, { error: "Unsupported file type" }));
    await act(async () => pickFile(new File(["x"], "big.png", { type: "image/png" })));
    await waitFor(() =>
      expect(alerts()).toContain("Dosya yüklenemedi: dosya türü ya da boyutu kabul edilmedi (PDF, JPG ya da PNG yüklenir)."),
    );
  });

  it("voids a row and writes its replacement in one request", async () => {
    await renderDialog({ kind: "correct", entry: ledgerEntry() });
    expect(dialog().textContent).toContain("Düzeltme kaydı ekle");
    expect(dialog().querySelector("[data-entry-original]")?.textContent).toContain(
      `26 Kas · Apple Ads · Örnek uygulama A · ${MINUS}38,20${NBSP}$`,
    );
    expect(field<HTMLInputElement>("amount")?.value).toBe("38,20");
    expect(chip("ad_spend")?.getAttribute("aria-checked")).toBe("true");
    await waitFor(() => expect(field<HTMLSelectElement>("area")?.value).toBe(IDS.areaAppleA));

    await act(async () => buttonIn(dialog(), "Düzeltmeyi kaydet")!.click());
    expect(alerts()).toEqual(["Neden düzeltildiğini yaz."]);
    expect(financeApi.voidEntry).not.toHaveBeenCalled();

    await act(async () => type(field<HTMLTextAreaElement>("reason")!, "Apple sonradan düzeltti"));
    await act(async () => type(field<HTMLInputElement>("amount")!, "40,00"));
    await act(async () => buttonIn(dialog(), "Düzeltmeyi kaydet")!.click());
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(IDS.entryReplacement));
    expect(financeApi.voidEntry).toHaveBeenCalledWith("company-1", IDS.entryApple, {
      reason: "Apple sonradan düzeltti",
      replacement: {
        day: "2026-11-26",
        direction: "expense",
        category: "ad_spend",
        amount: "40.00",
        currency: "USD",
        areaId: IDS.areaAppleA,
        projectId: IDS.projectA,
        roadmapItemId: null,
        vendor: null,
        note: null,
        certainty: "estimated",
        recurring: false,
        attachmentAssetId: null,
      },
    });
  });

  it("only voids a row when asked, and says when it was already voided", async () => {
    financeApi.voidEntry.mockRejectedValueOnce(new ApiError("Voided", 409, { error: "Voided", code: "entry_already_voided" }));
    await renderDialog({ kind: "correct", entry: ledgerEntry() });
    await act(async () => radioIn("Ne yapılsın?", "Yalnız iptal etKayıt hiçbir toplamda sayılmaz; yerine kayıt yazılmaz.")!.click());
    expect(field("amount")).toBeNull();
    expect(preview()).toContain("Seçili kayıt iptal edilir ve hiçbir toplamda sayılmaz");
    await act(async () => type(field<HTMLTextAreaElement>("reason")!, "Çift kayıt"));
    await act(async () => buttonIn(dialog(), "Kaydı iptal et")!.click());
    await waitFor(() => expect(alerts()).toEqual(["Bu kayıt zaten iptal edildi."]));
    expect(financeApi.voidEntry).toHaveBeenCalledWith("company-1", IDS.entryApple, { reason: "Çift kayıt" });
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("keeps a source row's own category in its correction", async () => {
    await renderDialog({ kind: "correct", entry: adaptyEntry() });
    const choices = [...dialog().querySelectorAll('[role="radiogroup"][aria-labelledby] [role="radio"]')].map((node) => node.getAttribute("data-choice"));
    expect(choices).toEqual(["customers_paid", "in_app_ads", "other_income"]);
    expect(chip("customers_paid")?.getAttribute("aria-checked")).toBe("true");
    expect(dialog().textContent).toContain("Kaynaktan gelen kalem; düzeltme kaydı aynı kalemde kalır.");
    expect(field<HTMLInputElement>("amount")?.value).toBe("212,70");
  });

  it("warns that a switched-off category stays out of the P&L", async () => {
    await renderDialog(CREATE_EXPENSE);
    await act(async () => chip("salaries")!.click());
    await waitFor(() => expect(dialog().querySelector("[data-entry-switch-off]")).not.toBeNull());
    expect(dialog().querySelector("[data-entry-switch-off]")?.textContent).toBe("Ayarlar'da kapalı: kayıt saklanır ama kâr-zarara girmez.");
    await act(async () => chip("fixed_other")!.click());
    expect(dialog().querySelector("[data-entry-switch-off]")).toBeNull();
  });

  it("says it could not check the switch when the settings cannot be read, and reads them again (review 1b #22)", async () => {
    financeApi.settings.mockReset().mockRejectedValueOnce(new ApiError("Server", 500, { error: "Server" }));
    await renderDialog(CREATE_EXPENSE);
    await act(async () => chip("salaries")!.click());
    await waitFor(() => expect(dialog().querySelector("[data-entry-switch-unknown]")).not.toBeNull());
    const unknown = dialog().querySelector("[data-entry-switch-unknown]");
    expect(unknown?.textContent).toContain("Ayarlar okunamadı; bu kalemin kâr-zarara girip girmediği denetlenemedi.");
    expect(unknown?.textContent).toContain("Kalem Ayarlar'da kapalıysa kayıt saklanır ama kâr-zarara girmez.");
    expect(unknown?.textContent).toContain("İstek tamamlanamadı (hata 500).");
    expect(dialog().querySelector("[data-entry-switch-off]")).toBeNull();
    financeApi.settings.mockResolvedValue({ includeSalaries: false, includeFixedCosts: true });
    await act(async () => buttonIn(unknown, "Tekrar dene")!.click());
    await waitFor(() => expect(dialog().querySelector("[data-entry-switch-off]")).not.toBeNull());
    expect(dialog().querySelector("[data-entry-switch-unknown]")).toBeNull();
  });
});
