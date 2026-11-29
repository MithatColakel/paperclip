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
import { IDS, ledgerEntry, manualServerEntry } from "./entries-test-fixtures";

/**
 * Fork (finance, phase 3): the entry dialog's correction of a closed month (`adjustsMonth`, doc §6.3.2, §13.3 item 27):
 * opened from Ay kapanışı, or chosen after a 409 `month_closed`; the day stays in the corrected month, the row is never
 * a monthly repeat, and a closed month's existing row points to its close page.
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
vi.mock("@/api/projects", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/api/projects")>()), projectsApi }));
vi.mock("@/api/roadmap", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/api/roadmap")>()), roadmapApi }));
vi.mock("@/api/assets", () => ({ assetsApi }));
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
const onSaved = vi.fn();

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
            onOpenChange={() => undefined}
            companyId="company-1"
            request={request}
            asOfDay="2026-12-03"
            financeTimeZone="Europe/Istanbul"
            onSaved={onSaved}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await waitFor(() => expect(document.body.querySelector('[role="dialog"]')).not.toBeNull());
  await settle();
}

const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]')!;
const field = <T extends Element>(name: string) => dialog().querySelector<T>(`[id$="-${name}"]`);
const chip = (value: string) => dialog().querySelector<HTMLButtonElement>(`[role="radio"][data-choice="${value}"]`);
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined;
const alerts = () => [...dialog().querySelectorAll('[role="alert"]')].map((node) => node.textContent);
const title = () => dialog().querySelector("h2")?.textContent ?? "";

function type(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

function monthClosed() {
  return new ApiError("Month closed", 409, { error: "Month closed", code: "month_closed", details: { code: "month_closed" } });
}

describe("Finans › a closed month's correction in the entry dialog", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    onSaved.mockReset();
    financeApi.areas.mockReset().mockResolvedValue({ areas: [] });
    financeApi.createEntry.mockReset().mockResolvedValue(ledgerEntry({ id: IDS.entryServer, entryKind: "prior_period_adjustment" }));
    financeApi.voidEntry.mockReset();
    financeApi.fxRates.mockReset().mockResolvedValue({ rates: [] });
    financeApi.setFxRates.mockReset();
    financeApi.settings.mockReset().mockResolvedValue({ includeSalaries: false, includeFixedCosts: false });
    projectsApi.list.mockReset().mockResolvedValue([] as Project[]);
    roadmapApi.list.mockReset().mockResolvedValue({ companyId: "company-1", items: [], unassignedOpenTasks: [] });
    assetsApi.uploadImage.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("books a closed month's correction with adjustsMonth, inside that month and never as a monthly repeat", async () => {
    await renderDialog({ kind: "create", direction: "expense", adjustsMonth: "2026-11", prefill: { day: "2026-11-30", recurring: true } });
    expect(title()).toBe("Kasım 2026 için düzeltme");
    expect(dialog().querySelector("[data-entry-adjusts-month]")?.textContent).toBe(
      'Kasım 2026 kapalı. Bu kayıt Kasım 2026 rakamlarını değiştirmez; kapanmamış ilk ayın ilk gününe "geçmiş ay düzeltmesi" olarak yazılır.',
    );
    expect(field<HTMLInputElement>("day")?.value).toBe("2026-11-30");
    expect(field<HTMLInputElement>("day")?.min).toBe("2026-11-01");
    expect(field<HTMLInputElement>("day")?.max).toBe("2026-11-30");
    // No "Her ay tekrarlansın" for a correction.
    expect(dialog().querySelector('[role="switch"]')).toBeNull();

    await act(async () => type(field<HTMLInputElement>("amount")!, "39"));
    await act(async () => chip("tools")!.click());
    await act(async () => type(field<HTMLInputElement>("day")!, "2026-12-01"));
    await act(async () => buttonIn(dialog(), "Kaydet")!.click());
    expect(alerts()).toEqual(["Gün Kasım 2026 içinde olmalı."]);
    expect(financeApi.createEntry).not.toHaveBeenCalled();

    await act(async () => type(field<HTMLInputElement>("day")!, "2026-11-28"));
    await act(async () => buttonIn(dialog(), "Kaydet")!.click());
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(IDS.entryServer));
    expect(financeApi.createEntry).toHaveBeenCalledWith(
      "company-1",
      expect.objectContaining({ day: "2026-11-28", direction: "expense", category: "tools", amount: "39", adjustsMonth: "2026-11", recurring: false }),
    );
  });

  it("offers a refused new row of a closed month as that month's correction", async () => {
    financeApi.createEntry.mockRejectedValueOnce(monthClosed());
    await renderDialog({ kind: "create", direction: "income" });
    expect(title()).toBe("Gelir gir");
    await act(async () => type(field<HTMLInputElement>("amount")!, "12,50"));
    await act(async () => chip("in_app_ads")!.click());
    await act(async () => type(field<HTMLInputElement>("day")!, "2026-11-20"));
    await act(async () => buttonIn(dialog(), "Kaydet")!.click());
    await waitFor(() => expect(dialog().querySelector('[data-entry-refusal="month_closed"]')).not.toBeNull());
    expect(alerts()).toEqual(["Bu ay kapatıldı."]);
    expect(financeApi.createEntry).toHaveBeenLastCalledWith("company-1", expect.not.objectContaining({ adjustsMonth: expect.anything() }));

    await act(async () => buttonIn(dialog(), "Kasım 2026 için düzeltme olarak gir")!.click());
    expect(title()).toBe("Kasım 2026 için düzeltme");
    expect(dialog().querySelector("[data-entry-refusal]")).toBeNull();
    await act(async () => buttonIn(dialog(), "Kaydet")!.click());
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(IDS.entryServer));
    expect(financeApi.createEntry).toHaveBeenLastCalledWith(
      "company-1",
      expect.objectContaining({ day: "2026-11-20", direction: "income", category: "in_app_ads", amount: "12.50", adjustsMonth: "2026-11" }),
    );
  });

  it("points a closed month's existing row to its close page instead of voiding it", async () => {
    financeApi.voidEntry.mockRejectedValue(monthClosed());
    await renderDialog({ kind: "correct", entry: manualServerEntry({ day: "2026-11-25" }) });
    await act(async () => type(field<HTMLTextAreaElement>("reason")!, "Tutar yanlış"));
    await act(async () => buttonIn(dialog(), "Düzeltmeyi kaydet")!.click());
    await waitFor(() => expect(dialog().querySelector('[data-entry-refusal="month_closed"]')).not.toBeNull());
    const refusal = dialog().querySelector('[data-entry-refusal="month_closed"]')!;
    expect(refusal.querySelector('[role="alert"]')?.textContent).toBe(
      "Kapanmış ayın kaydı iptal edilemez ve değiştirilemez; farkı ay kapanışı sayfasından düzeltme olarak gir.",
    );
    expect(refusal.querySelector("a")?.getAttribute("href")).toBe("/TES/finance/close/2026-11");
    expect(refusal.querySelector("a")?.textContent).toBe("Kasım 2026 kapanışını aç");
  });

  it("says when the server refuses the corrected month", async () => {
    financeApi.createEntry.mockRejectedValue(
      new ApiError("Validation", 400, { error: "Validation", details: { field: "adjustsMonth" } }),
    );
    await renderDialog({ kind: "create", direction: "expense", adjustsMonth: "2026-11", prefill: { day: "2026-11-30" } });
    await act(async () => type(field<HTMLInputElement>("amount")!, "39"));
    await act(async () => chip("tools")!.click());
    await act(async () => buttonIn(dialog(), "Kaydet")!.click());
    await waitFor(() =>
      expect(alerts()).toEqual(["Bu gün kapanmış bir aya ait değil ya da düzeltilen ayla uyuşmuyor; günü kontrol et."]),
    );
  });
});
