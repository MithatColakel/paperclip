// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessDigitaloceanTestPass, BusinessSourceView } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { SourceKeyFlowPage } from "../../../pages/departments/finance/SourceKeyFlowPage";
import { SAMPLE_AS_OF, SAMPLE_MONTH, SAMPLE_TIME_ZONE, financeAccess, sourceView } from "./finance-test-fixtures";

/**
 * Fork (finance) AdMob/DigitalOcean (doc §8.11, owner decision 2026-12-01): DigitalOcean's "Anahtar girişi": a team
 * Owner or Biller's Custom Scopes token with only billing:read, typed with its expiry date (required); "Dene" shows the
 * chosen projects, the names the invoice carried, the items without a project, the chosen projects' invoice and this
 * month's estimate; a chosen name the invoice did not carry is fixed here and tested again; an activation over manual
 * rows of the same money lists them and voids them on the owner's word, then activates again. The API is mocked;
 * nothing reaches DigitalOcean. Names and figures are made up.
 */

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  sources: vi.fn(),
  secretOptions: vi.fn(),
  connect: vi.fn(),
  test: vi.fn(),
  activate: vi.fn(),
  googleOauthInfo: vi.fn(),
  startGoogleOauth: vi.fn(),
  voidEntry: vi.fn(),
  updateSource: vi.fn(),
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

const TOKEN = "ornek-do-anahtari-0001";
const DO = { id: "do-1", name: "DigitalOcean · Ortak", service: "digitalocean", mode: "server_pull" } as const;
const SAVED_KEY = { configured: true, origin: "created" as const, latestVersion: 1, lastRotatedAt: null, testedVersionMatches: null };
const TESTED_KEY = { ...SAVED_KEY, testedVersionMatches: true };
const DO_VIEW: NonNullable<BusinessSourceView["digitalocean"]> = {
  projectNames: ["Örnek proje A"],
  replacesRecurringKey: "servers:digitalocean",
  estimateAvailable: null,
  invoicedMonth: null,
  currentMonth: { month: "2026-11", usdCents: null },
  previousMonth: { month: "2026-10", usdCents: null },
};
const PASS: BusinessDigitaloceanTestPass = {
  ok: true,
  kind: "digitalocean",
  projects: [{ name: "Örnek proje A", seen: true }],
  namesSeen: ["Örnek proje A", "Örnek proje B"],
  unassignedItems: 3,
  invoice: { month: "2026-10", cents: "3980.0000000" },
  estimate: { month: "2026-11", cents: "1240.0000000" },
  previewReadable: true,
};

let source: BusinessSourceView;
let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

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

async function renderPage() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/TES/finance/sources/do-1/connect"]}>
          <Routes>
            <Route path="/:companyPrefix/finance/sources/:sourceId/connect" element={<SourceKeyFlowPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

const step = (key: string) => container.querySelector<HTMLElement>(`[data-finance-step="${key}"]`);
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined;
/** The node's text with its pieces (cells, labels) read apart, spaces normalised. */
function words(node: Element | null | undefined): string {
  if (!node) return "";
  const parts: string[] = [];
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode.textContent?.trim();
    if (text) parts.push(text);
  }
  return parts.join(" ").replace(/\s+/g, " ");
}

function typeInto(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Finans › Anahtar girişi › DigitalOcean", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    source = sourceView(DO, { projectId: null, projectName: null, displayStatus: "not_connected", digitalocean: DO_VIEW });
    for (const mock of Object.values(financeApi)) mock.mockReset();
    financeApi.access.mockResolvedValue(financeAccess());
    financeApi.sources.mockImplementation(async () => ({
      month: SAMPLE_MONTH,
      asOfDay: SAMPLE_AS_OF,
      financeTimeZone: SAMPLE_TIME_ZONE,
      sources: [source],
    }));
    financeApi.secretOptions.mockResolvedValue({ options: [] });
    financeApi.connect.mockImplementation(async () => {
      source = { ...source, displayStatus: "setting_up", secret: SAVED_KEY };
      return source;
    });
    financeApi.test.mockResolvedValue(PASS);
    financeApi.updateSource.mockImplementation(async (_companyId: string, _sourceId: string, body: { projectNames?: string[] }) => {
      // Changing the names clears the stored "Dene".
      source = { ...source, lastTestOkAt: null, digitalocean: { ...source.digitalocean!, projectNames: body.projectNames ?? source.digitalocean!.projectNames } };
      return source;
    });
    setBreadcrumbs.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("takes an Owner or Biller's billing:read token with its required expiry date, in UTC months", async () => {
    await renderPage();
    await waitFor(() => expect(step("steps")?.getAttribute("aria-current")).toBe("step"));
    const steps = step("steps")?.textContent ?? "";
    expect(steps).toContain("Owner ya da Biller rolü olan kişiyi bul");
    expect(steps).toContain("Custom Scopes türünde bir anahtar oluşturur ve yalnız billing:read iznini seçer");
    expect(steps).toContain("Full Access ya da Read Only seçilmez");
    expect(steps).toContain("bitiş süresi (Expiration)");
    expect(steps).toContain("şu DigitalOcean projelerinin fatura kalemlerini yazar: Örnek proje A.");
    expect(container.textContent).toContain("Her sabah 07:00 · aylar UTC");
    expect(container.textContent).toContain("Seçilen DigitalOcean projelerinin sunucu gideri, ayda bir kayıt (ayın 1'i)");
    expect(financeApi.googleOauthInfo).not.toHaveBeenCalled();

    await act(async () => buttonIn(container, "Devam")!.click());
    await waitFor(() => expect(step("key")?.getAttribute("aria-current")).toBe("step"));
    expect(step("steps")?.textContent).toContain("5 adım okundu");
    expect(step("key")?.textContent).toContain("UTC (DigitalOcean'ın ay sınırı)");
    const input = step("key")!.querySelector<HTMLInputElement>('input[type="password"]')!;
    const expiry = step("key")!.querySelector<HTMLInputElement>('input[type="date"]')!;
    expect(words(step("key")!.querySelector(`label[for="${expiry.id}"]`))).toBe("Bitiş tarihi (zorunlu)");
    expect(expiry.required).toBe(true);
    await act(async () => typeInto(input, TOKEN));
    // Without its expiry date the token is not saved, and the step says what is missing.
    expect(buttonIn(container, "Kaydet ve devam et")?.disabled).toBe(true);
    expect(step("key")?.querySelector("[data-finance-expiry-missing]")?.textContent).toBe("Anahtarın bitiş tarihini yaz.");
    await act(async () => typeInto(expiry, "2030-01-31"));
    expect(step("key")?.querySelector("[data-finance-expiry-missing]")).toBeNull();
    expect(buttonIn(container, "Kaydet ve devam et")?.disabled).toBe(false);
    await act(async () => buttonIn(container, "Kaydet ve devam et")!.click());
    await waitFor(() =>
      expect(financeApi.connect).toHaveBeenCalledWith("company-1", "do-1", { credentials: { value: TOKEN }, expiresAt: "2030-01-30T21:00:00.000Z" }),
    );
    expect(input.value).toBe("");
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    expect(container.textContent).not.toContain(TOKEN);
    expect(JSON.stringify(client.getQueryCache().getAll().map((query) => query.state))).not.toContain(TOKEN);
    expect(JSON.stringify(client.getMutationCache().getAll().map((mutation) => mutation.state))).not.toContain(TOKEN);
    expect(step("test")?.textContent).toContain("anahtarın yalnız faturayı okuyabildiğini kontrol eder");
  });

  it("shows Dene's projects, the names seen, the items without a project, the invoice and the estimate", async () => {
    source = { ...source, displayStatus: "setting_up", secret: SAVED_KEY };
    await renderPage();
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    await act(async () => buttonIn(step("test"), "Dene")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-test-kind="digitalocean"]')).not.toBeNull());
    const ok = container.querySelector<HTMLElement>('[data-finance-test-kind="digitalocean"]')!;
    expect(words(ok.querySelector('[data-finance-do-project="seen"]'))).toBe("Örnek proje A faturada var");
    expect([...ok.querySelectorAll("[data-finance-do-names-seen] li")].map((item) => item.textContent)).toEqual(["Örnek proje A", "Örnek proje B"]);
    expect(words(ok.querySelector("[data-finance-do-unassigned]"))).toBe("Projesi olmayan 3 kalem var; hiçbir kaynağa yazılmaz.");
    expect(words(ok.querySelector("[data-finance-do-invoice]"))).toBe("Son fatura (Ekim 2026, seçilen projeler) 39,80 $");
    expect(words(ok.querySelector("[data-finance-do-estimate]"))).toBe("Bu ay (Kasım 2026, tahmin) 12,40 $");
    expect(ok.textContent).toContain("başka projelerin tutarı gösterilmez");
    expect(buttonIn(container, "Devam")?.disabled).toBe(false);

    // Without the daily preview this month's amount comes with the invoice.
    act(() => root.unmount());
    root = createRoot(container);
    financeApi.test.mockResolvedValue({ ...PASS, estimate: null, previewReadable: false, unassignedItems: 0, invoice: null });
    await renderPage();
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    await act(async () => buttonIn(step("test"), "Dene")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-do-estimate="none"]')).not.toBeNull());
    expect(words(container.querySelector("[data-finance-do-estimate]"))).toBe("Ay içi tahmin yok; bu ayın tutarı faturayla gelir.");
    expect(words(container.querySelector("[data-finance-do-invoice]"))).toBe("Henüz fatura yok");
    expect(words(container.querySelector("[data-finance-do-unassigned]"))).toBe("Projesi olmayan kalem yok.");
  });

  it("lets the owner fix a project name the invoice did not carry, then tests again", async () => {
    source = { ...source, displayStatus: "setting_up", secret: SAVED_KEY };
    financeApi.test
      .mockResolvedValueOnce({
        ok: false,
        code: "project_not_found",
        message: "Proje görülmedi",
        seen: { part: "projects", names: ["Örnek proje B", "Örnek proje C"] },
      })
      .mockResolvedValueOnce({ ...PASS, projects: [{ name: "Örnek proje B", seen: true }] });
    await renderPage();
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    await act(async () => buttonIn(step("test"), "Dene")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-test="failed"]')).not.toBeNull());
    const failed = container.querySelector<HTMLElement>('[data-finance-test="failed"]')!;
    expect(failed.textContent).toContain("Seçilen DigitalOcean projelerinden biri fatura kalemlerinde görülmedi.");
    const seen = failed.querySelector<HTMLElement>('[data-finance-test-seen="projects"]')!;
    expect(seen.textContent).toContain("DigitalOcean fatura kalemlerinde görülen projeler");
    expect([...seen.querySelectorAll("li")].map((item) => item.textContent)).toEqual(["Örnek proje B", "Örnek proje C"]);
    expect(seen.textContent).toContain("Adı DigitalOcean'da yazdığı gibi yaz");
    expect(buttonIn(container, "Devam")?.disabled).toBe(true);

    const editor = step("test")!.querySelector<HTMLElement>("[data-finance-do-editor]")!;
    const names = editor.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(names.value).toBe("Örnek proje A");
    // The same names cannot be saved again: one of them must change.
    expect(buttonIn(editor, "Adları kaydet")?.disabled).toBe(true);
    await act(async () => typeInto(names, "Örnek proje B"));
    await act(async () => buttonIn(editor, "Adları kaydet")!.click());
    await waitFor(() => expect(financeApi.updateSource).toHaveBeenCalledWith("company-1", "do-1", { projectNames: ["Örnek proje B"] }));
    await waitFor(() => expect(step("test")?.querySelector("[data-finance-do-saved]")?.textContent).toBe("Adlar kaydedildi; yeniden dene."));
    expect(container.querySelector('[data-finance-test="failed"]')).toBeNull();
    expect(step("test")?.querySelector("[data-finance-do-editor]")).toBeNull();
    expect(buttonIn(container, "Devam")?.disabled).toBe(true);

    await act(async () => buttonIn(step("test"), "Dene")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-test-kind="digitalocean"]')).not.toBeNull());
    expect(words(container.querySelector('[data-finance-do-project="seen"]'))).toBe("Örnek proje B faturada var");
    expect(financeApi.test).toHaveBeenCalledTimes(2);
    expect(buttonIn(container, "Devam")?.disabled).toBe(false);
    // After a pass the names can still be checked and changed.
    expect(buttonIn(step("test"), "Proje adlarını değiştir")).toBeDefined();
  });

  it("says how to paste a token the server refused as not one piece", async () => {
    financeApi.connect.mockRejectedValueOnce(
      new ApiError("Invalid", 400, { error: "Invalid", code: "invalid_body", details: { code: "invalid_body", field: "credentials", reason: "digitalocean_token" } }),
    );
    await renderPage();
    await waitFor(() => expect(step("steps")?.getAttribute("aria-current")).toBe("step"));
    await act(async () => buttonIn(container, "Devam")!.click());
    await waitFor(() => expect(step("key")?.getAttribute("aria-current")).toBe("step"));
    await act(async () => typeInto(step("key")!.querySelector<HTMLInputElement>('input[type="password"]')!, "two words"));
    await act(async () => typeInto(step("key")!.querySelector<HTMLInputElement>('input[type="date"]')!, "2030-01-31"));
    await act(async () => buttonIn(container, "Kaydet ve devam et")!.click());
    await waitFor(() => expect(step("key")?.textContent).toContain("Anahtarı boşluksuz ve tek parça olarak yapıştır"));
  });

  it("says a token that reaches more than billing:read in DigitalOcean's words", async () => {
    source = { ...source, displayStatus: "setting_up", secret: SAVED_KEY };
    financeApi.test.mockResolvedValue({ ok: false, code: "scope_too_broad", message: "Too broad" });
    await renderPage();
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    await act(async () => buttonIn(step("test"), "Dene")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-test="failed"]')).not.toBeNull());
    expect(container.querySelector('[data-finance-test="failed"]')?.textContent).toContain(
      "Custom Scopes ile yalnız billing:read izni olan yeni bir anahtar oluşturup gir.",
    );
  });

  it("voids the manual rows of the same money on the owner's word, then activates again", async () => {
    source = { ...source, displayStatus: "setting_up", secret: TESTED_KEY, lastTestOkAt: "2020-11-25T02:08:00.000Z" };
    const entries = [
      { entryId: "entry-1", day: "2026-10-01", category: "servers", projectId: null, vendor: "DigitalOcean", usdCents: "3980.0000000" },
      { entryId: "entry-2", day: "2026-11-01", category: "servers", projectId: null, vendor: null, usdCents: "4120.0000000" },
    ];
    financeApi.activate
      .mockRejectedValueOnce(
        new ApiError("Overlap", 409, { error: "Overlap", code: "manual_overlap", details: { sourceId: "do-1", from: "2026-06-01", total: 2, entries } }),
      )
      .mockImplementationOnce(async () => {
        source = { ...source, displayStatus: "connected", backfill: { from: "2026-06-01", cursor: null, doneDays: 0, totalDays: 6 } };
        return source;
      });
    // The second row was voided meanwhile: it counts as done.
    financeApi.voidEntry
      .mockResolvedValueOnce({ voided: { id: "entry-1" }, replacement: null })
      .mockRejectedValueOnce(new ApiError("Voided", 409, { error: "Voided", code: "entry_already_voided" }));
    await renderPage();
    await waitFor(() => expect(step("backfill")?.getAttribute("aria-current")).toBe("step"));
    await act(async () => buttonIn(container, "Bağla ve doldurmaya başla")!.click());
    await waitFor(() => expect(container.querySelector("[data-finance-overlap]")).not.toBeNull());
    const overlap = container.querySelector<HTMLElement>("[data-finance-overlap]")!;
    expect(overlap.textContent).toContain("Bu günlerde elle girilmiş kayıtlar var");
    expect(overlap.textContent).toContain("DigitalOcean kaynağı 1 Haz gününden itibaren bu parayı kendisi yazacak.");
    expect(words(overlap.querySelector('[data-finance-overlap-entry="entry-1"]'))).toBe("1 Eki DigitalOcean Sunucular 39,80 $");
    expect(words(overlap.querySelector('[data-finance-overlap-entry="entry-2"]'))).toBe("1 Kas — Sunucular 41,20 $");
    // The overlap is the step's own text, not a failure.
    expect(step("backfill")?.querySelector('[role="alert"]')).toBeNull();
    expect(financeApi.voidEntry).not.toHaveBeenCalled();

    await act(async () => buttonIn(container, "Kayıtları iptal et ve bağla")!.click());
    await waitFor(() => expect(financeApi.activate).toHaveBeenCalledTimes(2));
    expect(financeApi.voidEntry).toHaveBeenNthCalledWith(1, "company-1", "entry-1", { reason: "Yerini DigitalOcean kaynağı aldı" });
    expect(financeApi.voidEntry).toHaveBeenNthCalledWith(2, "company-1", "entry-2", { reason: "Yerini DigitalOcean kaynağı aldı" });
    expect(financeApi.activate).toHaveBeenLastCalledWith("company-1", "do-1", { backfill: "6m" });
    await waitFor(() => expect(container.querySelector("[data-finance-connected]")).not.toBeNull());
    expect(container.querySelector("[data-finance-overlap]")).toBeNull();
  });

  it("stops and says how many rows were voided when one cannot be", async () => {
    source = { ...source, displayStatus: "setting_up", secret: TESTED_KEY, lastTestOkAt: "2020-11-25T02:08:00.000Z" };
    const entries = [
      { entryId: "entry-1", day: "2026-10-01", category: "servers", projectId: null, vendor: "DigitalOcean", usdCents: "3980.0000000" },
      { entryId: "entry-2", day: "2026-11-01", category: "servers", projectId: null, vendor: "DigitalOcean", usdCents: "4120.0000000" },
    ];
    financeApi.activate.mockRejectedValue(
      new ApiError("Overlap", 409, { error: "Overlap", code: "manual_overlap", details: { sourceId: "do-1", from: "2026-06-01", total: 2, entries } }),
    );
    financeApi.voidEntry
      .mockResolvedValueOnce({ voided: { id: "entry-1" }, replacement: null })
      .mockRejectedValueOnce(new ApiError("Closed", 409, { error: "Closed", code: "month_closed" }));
    await renderPage();
    await waitFor(() => expect(step("backfill")?.getAttribute("aria-current")).toBe("step"));
    await act(async () => buttonIn(container, "Bağla ve doldurmaya başla")!.click());
    await waitFor(() => expect(container.querySelector("[data-finance-overlap]")).not.toBeNull());
    await act(async () => buttonIn(container, "Kayıtları iptal et ve bağla")!.click());
    await waitFor(() =>
      expect(container.querySelector('[data-finance-overlap] [role="alert"]')?.textContent).toBe(
        "2 kaydın 1 tanesi iptal edildi; kalanı iptal edilemedi: Bu ay kapatıldı.",
      ),
    );
    expect(financeApi.activate).toHaveBeenCalledTimes(1);
    expect(buttonIn(container, "Kayıtları iptal et ve bağla")?.disabled).toBe(false);
  });
});
