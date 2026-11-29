// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { FxRatesEditor } from "./FxRatesEditor";

/**
 * Fork (finance): "Kurlar" (doc §3.5, §6.3.3), the editor Finans › Ayarlar embeds: the last 92 days of rates, rows
 * typed in either direction and sent as USD per unit, the recompute count, "Değiştir", the currency filter and the
 * refused states.
 */

const financeApi = vi.hoisted(() => ({ fxRates: vi.fn(), setFxRates: vi.fn() }));
vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RATES = [
  { day: "2026-11-20", currency: "TRY", usdPerUnit: "0.029000000000", enteredByName: null, updatedAt: "2020-11-20T09:00:00.000Z" },
  { day: "2026-11-24", currency: "EUR", usdPerUnit: "1.084200000000", enteredByName: "Sahip", updatedAt: "2020-11-24T09:00:00.000Z" },
  { day: "2026-11-24", currency: "TRY", usdPerUnit: "0.029100000000", enteredByName: "Sahip", updatedAt: "2020-11-24T09:30:00.000Z" },
];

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

async function renderEditor() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <FxRatesEditor companyId="company-1" asOfDay="2026-11-27" financeTimeZone="Europe/Istanbul" />
      </QueryClientProvider>,
    );
  });
}

const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined;
const rowAt = (index: number) => container.querySelector<HTMLElement>(`[data-fx-row="${index}"]`)!;
const inputs = (index: number) => [...rowAt(index).querySelectorAll<HTMLInputElement>("input")];
const alerts = () => [...container.querySelectorAll('[role="alert"]')].map((node) => node.textContent);

function type(element: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Finans › Ayarlar › Kurlar", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.fxRates.mockReset().mockImplementation(async (_companyId: string, query: { currency?: string }) => ({
      rates: RATES.filter((rate) => !query.currency || rate.currency === query.currency),
    }));
    financeApi.setFxRates.mockReset().mockResolvedValue({ saved: 2, recomputedEntries: 3 });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("lists the last 92 days of rates, newest first, with both readings and who entered them", async () => {
    await renderEditor();
    await waitFor(() => expect(container.querySelectorAll("[data-fx-rate]")).toHaveLength(3));
    expect(financeApi.fxRates).toHaveBeenCalledWith("company-1", { from: "2026-08-29", to: "2026-11-28" });
    expect([...container.querySelectorAll("[data-fx-rate]")].map((node) => node.getAttribute("data-fx-rate"))).toEqual([
      "EUR:2026-11-24",
      "TRY:2026-11-24",
      "TRY:2026-11-20",
    ]);
    const eur = container.querySelector('[data-fx-rate="EUR:2026-11-24"]')!.textContent;
    expect(eur).toContain("1 EUR = 1,0842 $");
    expect(eur).toContain("1 $ = 0,9223 EUR");
    expect(eur).toContain("Sahip girdi · 24 Kas 12:00");
    expect(container.querySelector('[data-fx-rate="TRY:2026-11-20"]')?.textContent).toContain("Güncellendi · 20 Kas 12:00");
    expect(container.textContent).toContain("Kurları sen girersin; Paperclip dışarıdan kur çekmez.");
    expect(container.textContent).toContain("Girilen kurlar · son 92 gün");
  });

  it("names each row's problem before anything is sent", async () => {
    await renderEditor();
    await act(async () => type(inputs(0)[1]!, "usd"));
    await act(async () => buttonIn(container, "Satır ekle")!.click());
    await act(async () => type(inputs(1)[1]!, "EUR"));
    await act(async () => type(inputs(1)[2]!, "1,2.3"));
    await act(async () => buttonIn(container, "Kurları kaydet")!.click());
    expect(alerts()).toEqual(["USD için kur gerekmez.", "Kuru yaz.", "Kuru 0,029 ya da 34,48 gibi yaz (en çok 12 ondalık)."]);
    await act(async () => type(inputs(0)[1]!, "EUR"));
    await act(async () => type(inputs(0)[2]!, "1,08"));
    await act(async () => type(inputs(1)[2]!, "1,09"));
    expect(alerts()).toEqual(["Aynı para birimi ve gün için bir kur yazılır."]);
    expect(financeApi.setFxRates).not.toHaveBeenCalled();
  });

  it("sends USD per unit, turns a rate typed the other way round, and says how many entries were recomputed", async () => {
    await renderEditor();
    const direction = container.querySelector('[role="radiogroup"][aria-label="Kur nasıl yazılsın?"]')!;
    await act(async () => buttonIn(direction, "1 $ = ? birim")!.click());
    await act(async () => type(inputs(0)[1]!, "try"));
    await act(async () => type(inputs(0)[2]!, "34,4827"));
    expect(rowAt(0).textContent).toContain("1 TRY = 0,029 $");
    await act(async () => buttonIn(container, "Satır ekle")!.click());
    await act(async () => type(inputs(1)[0]!, "2026-11-26"));
    await act(async () => type(inputs(1)[1]!, "EUR"));
    await act(async () => type(inputs(1)[2]!, "0,9223"));
    await act(async () => buttonIn(container, "Kurları kaydet")!.click());
    await waitFor(() => expect(container.querySelector("[data-fx-saved]")).not.toBeNull());
    expect(financeApi.setFxRates).toHaveBeenCalledWith("company-1", {
      rates: [
        { day: "2026-11-28", currency: "TRY", usdPerUnit: "0.029000049300" },
        { day: "2026-11-26", currency: "EUR", usdPerUnit: "1.084245906972" },
      ],
    });
    expect(container.querySelector("[data-fx-saved]")?.textContent).toBe("2 kur kaydedildi. 3 kayıt yeni kurla yeniden hesaplandı.");
    // The form starts again with one empty row.
    expect(container.querySelectorAll("[data-fx-row]")).toHaveLength(1);
    expect(inputs(0)[1]?.value).toBe("");
  });

  it("says a refused save and a list that could not be read", async () => {
    financeApi.setFxRates.mockRejectedValueOnce(new ApiError("Too large", 422, { error: "Too large", code: "fx_recompute_too_large" }));
    financeApi.fxRates.mockRejectedValueOnce(new ApiError("Down", 500, { error: "Down" }));
    await renderEditor();
    await waitFor(() => expect(container.textContent).toContain("Kurlar okunamadı: İstek tamamlanamadı (hata 500)."));
    await act(async () => buttonIn(container, "Tekrar dene")!.click());
    await waitFor(() => expect(container.querySelectorAll("[data-fx-rate]")).toHaveLength(3));

    await act(async () => type(inputs(0)[1]!, "EUR"));
    await act(async () => type(inputs(0)[2]!, "1,09"));
    await act(async () => buttonIn(container, "Kurları kaydet")!.click());
    await waitFor(() => expect(alerts()).toEqual(["Çok fazla kayıt etkileniyor; aralığı böl."]));
    expect(container.querySelector("[data-fx-saved]")).toBeNull();
  });

  it("saves a rate opened with Değiştir in the other reading exactly as stored while it is not edited (review 1b #23)", async () => {
    await renderEditor();
    await waitFor(() => expect(container.querySelectorAll("[data-fx-rate]")).toHaveLength(3));
    const direction = container.querySelector('[role="radiogroup"][aria-label="Kur nasıl yazılsın?"]')!;
    await act(async () => buttonIn(direction, "1 $ = ? birim")!.click());
    await act(async () => buttonIn(container.querySelector('[data-fx-rate="TRY:2026-11-20"]'), "Değiştir")!.click());
    expect(inputs(0).map((input) => input.value)).toEqual(["2026-11-20", "TRY", "34,482759"]);
    // Switching the reading back and forth keeps the row on the stored rate.
    await act(async () => buttonIn(direction, "1 TRY = ? $")!.click());
    expect(inputs(0)[2]?.value).toBe("0,029");
    await act(async () => buttonIn(direction, "1 $ = ? TRY")!.click());
    expect(inputs(0)[2]?.value).toBe("34,482759");
    await act(async () => buttonIn(container, "Kurları kaydet")!.click());
    await waitFor(() => expect(financeApi.setFxRates).toHaveBeenCalledTimes(1));
    // 1 ÷ 34,482759 would be 0.028999999681: the stored rate goes back instead, so the server skips it.
    expect(financeApi.setFxRates).toHaveBeenLastCalledWith("company-1", { rates: [{ day: "2026-11-20", currency: "TRY", usdPerUnit: "0.029000000000" }] });

    // A changed text is the owner's new rate.
    await waitFor(() => expect(container.querySelector("[data-fx-saved]")).not.toBeNull());
    await act(async () => buttonIn(container.querySelector('[data-fx-rate="TRY:2026-11-20"]'), "Değiştir")!.click());
    await act(async () => type(inputs(0)[2]!, "34,5"));
    await act(async () => buttonIn(container, "Kurları kaydet")!.click());
    await waitFor(() => expect(financeApi.setFxRates).toHaveBeenCalledTimes(2));
    expect(financeApi.setFxRates).toHaveBeenLastCalledWith("company-1", { rates: [{ day: "2026-11-20", currency: "TRY", usdPerUnit: "0.028985507246" }] });
  });

  it("types a new value for a listed day with Değiştir and filters the list by currency", async () => {
    await renderEditor();
    await waitFor(() => expect(container.querySelectorAll("[data-fx-rate]")).toHaveLength(3));
    await act(async () => buttonIn(container.querySelector('[data-fx-rate="EUR:2026-11-24"]'), "Değiştir")!.click());
    expect(inputs(0).map((input) => input.value)).toEqual(["2026-11-24", "EUR", "1,0842"]);

    const filter = container.querySelector<HTMLSelectElement>("select")!;
    expect([...filter.options].map((option) => option.textContent)).toEqual(["Tümü", "EUR", "TRY"]);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(filter, "TRY");
      filter.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await waitFor(() => expect(container.querySelectorAll("[data-fx-rate]")).toHaveLength(2));
    expect(financeApi.fxRates).toHaveBeenLastCalledWith("company-1", { from: "2026-08-29", to: "2026-11-28", currency: "TRY" });
  });
});
