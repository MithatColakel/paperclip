// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessSourceView, Project } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { AddSourceDialog, type CreatableSourceService } from "./AddSourceDialog";
import { sourceView } from "./finance-test-fixtures";

/**
 * Fork (finance, decision 8 of round 6): "Kaynak ekle" with a typed name the server's cleaning leaves empty: 422
 * `source_name_invalid` is said at the name field, which is marked invalid until it changes; other refusals stay at
 * the foot of the form.
 */

const financeApi = vi.hoisted(() => ({ createSource: vi.fn() }));
const projectsApi = vi.hoisted(() => ({ list: vi.fn() }));

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/api/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/projects")>()),
  projectsApi,
}));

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

async function renderDialog(initialService: CreatableSourceService = "adapty", sources: BusinessSourceView[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <AddSourceDialog open onOpenChange={() => undefined} companyId="company-1" sources={sources} initialService={initialService} onCreated={() => undefined} />
      </QueryClientProvider>,
    );
  });
  await waitFor(() => expect(document.body.querySelectorAll('[role="dialog"] option').length).toBeGreaterThan(1));
  return document.body.querySelector<HTMLElement>('[role="dialog"]')!;
}

function setValue(element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string, event: "input" | "change") {
  const prototype =
    element instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event(event, { bubbles: true }));
}

const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined;

describe("Finans › Kaynak ekle", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.createSource.mockReset();
    projectsApi.list.mockReset().mockResolvedValue([{ id: "project-a", name: "Örnek uygulama A", archivedAt: null }] as unknown as Project[]);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("says a typed name that cleans to nothing at the name field and marks it until it changes", async () => {
    financeApi.createSource.mockRejectedValue(
      new ApiError("Invalid", 422, { error: "Invalid", code: "source_name_invalid", details: { field: "name" } }),
    );
    const dialog = await renderDialog();
    const name = dialog.querySelector<HTMLInputElement>("input")!;
    await act(async () => setValue(dialog.querySelector("select")!, "project-a", "change"));
    await act(async () => setValue(name, "$|;", "input"));
    await act(async () => buttonIn(dialog, "Ekle ve bağla")!.click());
    await waitFor(() => expect(financeApi.createSource).toHaveBeenCalledWith("company-1", { service: "adapty", projectId: "project-a", name: "$|;" }));
    await waitFor(() => expect(name.getAttribute("aria-invalid")).toBe("true"));
    const describedBy = name.getAttribute("aria-describedby");
    const alerts = [...dialog.querySelectorAll('[role="alert"]')];
    // Said once, under the field it is about.
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.id).toBe(describedBy);
    expect(alerts[0]?.textContent).toBe(
      "Bu ad yalnız izin verilmeyen işaretlerden oluşuyor. Harf ya da rakam içeren bir ad yaz ya da alanı boş bırak.",
    );

    await act(async () => setValue(name, "$|; Örnek", "input"));
    expect(name.hasAttribute("aria-invalid")).toBe(false);
    expect(dialog.querySelector('[role="alert"]')).toBeNull();
  });

  it("keeps any other refusal at the foot of the form", async () => {
    financeApi.createSource.mockRejectedValue(new ApiError("Exists", 409, { error: "Exists", code: "source_exists" }));
    const dialog = await renderDialog();
    await act(async () => setValue(dialog.querySelector("select")!, "project-a", "change"));
    await act(async () => buttonIn(dialog, "Ekle ve bağla")!.click());
    await waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("Bu ürün için bu kaynak zaten var."));
    expect(dialog.querySelector("input")?.hasAttribute("aria-invalid")).toBe(false);
  });

  // Fork (finance) AppsFlyer (doc §8.9): the app id is typed when the source is added and never changes.
  it("takes an AppsFlyer source's app id, checks its form at once and says a taken app at the field", async () => {
    financeApi.createSource.mockRejectedValue(
      new ApiError("Taken", 409, { error: "Taken", code: "source_app_taken", details: { field: "appId" } }),
    );
    const dialog = await renderDialog("appsflyer");
    const field = dialog.querySelector<HTMLElement>("[data-finance-app-id]")!;
    expect(field.textContent).toContain("AppsFlyer uygulama kimliği");
    expect(field.textContent).toContain("Kaynak eklenince değiştirilemez");
    const appId = field.querySelector<HTMLInputElement>("input")!;
    await act(async () => setValue(dialog.querySelector("select")!, "project-a", "change"));
    // Without an id, or with one of another form, the source cannot be added.
    expect(buttonIn(dialog, "Ekle ve bağla")!.disabled).toBe(true);
    await act(async () => setValue(appId, "1234567890", "input"));
    expect(appId.getAttribute("aria-invalid")).toBe("true");
    expect(field.querySelector('[role="alert"]')?.textContent).toBe("Kimlik id ile başlar, ardından yalnız rakam gelir (örnek: id1234567890).");
    expect(buttonIn(dialog, "Ekle ve bağla")!.disabled).toBe(true);
    await act(async () => setValue(appId, " id1234567890 ", "input"));
    expect(appId.hasAttribute("aria-invalid")).toBe(false);
    await act(async () => buttonIn(dialog, "Ekle ve bağla")!.click());
    await waitFor(() =>
      expect(financeApi.createSource).toHaveBeenCalledWith("company-1", { service: "appsflyer", projectId: "project-a", appId: "id1234567890" }));
    await waitFor(() => expect(field.querySelector('[role="alert"]')?.textContent).toBe(
      "Bu AppsFlyer uygulaması bu şirkette başka bir kaynakta kullanılıyor.",
    ));
    // Said once, at the field.
    expect(dialog.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(appId.getAttribute("aria-invalid")).toBe("true");
  });

  it("asks no app id for the other services", async () => {
    const dialog = await renderDialog("adapty");
    expect(dialog.querySelector("[data-finance-app-id]")).toBeNull();
    expect(dialog.textContent).toContain("AppsFlyer");
  });

  // Fork (finance, owner request 2026-11-30): "Nasıl bağlanır?" (doc §7.7), readable before anything is added.
  it("explains how the chosen service connects, before anything is added", async () => {
    const dialog = await renderDialog("adapty");
    const guide = () => dialog.querySelector<HTMLElement>("[data-connection-guide]");
    const toggle = () => dialog.querySelector<HTMLButtonElement>("[data-connection-guide-toggle]")!;
    expect(guide()?.getAttribute("data-connection-guide")).toBe("adapty");
    // Closed until asked for.
    expect(toggle().textContent).toBe("Nasıl bağlanır?");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(dialog.querySelector('[role="region"]')).toBeNull();
    await act(async () => toggle().click());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    const region = dialog.querySelector<HTMLElement>('[role="region"]')!;
    expect(region.getAttribute("aria-label")).toBe("Adapty nasıl bağlanır");
    expect(toggle().getAttribute("aria-controls")).toBe(region.id);
    expect(region.querySelector("[data-connection-guide-optional]")?.textContent).toContain("Bağlamak isteğe bağlı.");
    expect(region.textContent).toContain("Anahtar girişi: Anahtarı bir kez yazarsın, kasada durur, Paperclip her gün kendisi çeker.");
    expect(region.textContent).toContain("Gelir, vergi, iade ve mağaza payı");
    expect(region.querySelector("[data-connection-guide-who]")?.textContent).toContain("App settings");
    const items = (part: string) => [...region.querySelectorAll(`[data-connection-guide-steps="${part}"] li`)].map((item) => item.textContent);
    expect(items("provider")[0]).toBe("Adapty panelinde uygulamanın ayarlarını (App settings) aç ve API keys bölümüne geç.");
    expect(items("paperclip")[0]).toBe('Finans › Kaynaklar sayfasında "Kaynak ekle" düğmesine bas.');
    expect(items("paperclip")).toContain('"Ekle ve bağla" düğmesine bas; bağlantı ekranı açılır.');
    expect(items("paperclip").some((item) => item?.startsWith('"Dene" düğmesine bas'))).toBe(true);
    expect(items("safety")).toEqual(expect.arrayContaining([
      "Anahtarı hiçbir ajana verme. Ajanlar rakamları Finans'tan okur, anahtarı hiç görmez.",
      "Anahtar kasada durur; yalnız Paperclip sunucusu kullanır.",
    ]));

    // Another service's guide follows the choice; reading it sends nothing.
    const apple = [...dialog.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((radio) => radio.textContent?.includes("Apple Ads"))!;
    await act(async () => apple.click());
    expect(guide()?.getAttribute("data-connection-guide")).toBe("apple_ads");
    expect(dialog.querySelector('[role="region"]')?.textContent).toContain("API kullanıcısını ekler (yalnız okuma ya da kampanya yönetimi rolüyle)");
    expect(dialog.querySelector('[role="region"]')?.textContent).toContain("Apple anahtarı uygulamanın Mac'inde kalır");
    const appsflyer = [...dialog.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((radio) => radio.textContent?.includes("AppsFlyer"))!;
    await act(async () => appsflyer.click());
    expect(guide()?.getAttribute("data-connection-guide")).toBe("appsflyer");
    expect(dialog.querySelector('[role="region"]')?.textContent).toContain("Security Center");
    expect(financeApi.createSource).not.toHaveBeenCalled();
  });

  // Fork (finance) AdMob/DigitalOcean (doc §8.10): an AdMob source names its AdMob app, checked at once.
  it("takes an AdMob source's app id, checks its form at once and says a taken app at the field", async () => {
    financeApi.createSource.mockRejectedValue(
      new ApiError("Taken", 409, { error: "Taken", code: "source_app_taken", details: { field: "appId" } }),
    );
    const dialog = await renderDialog("admob");
    const checked = dialog.querySelector('[role="radio"][aria-checked="true"]');
    expect(checked?.textContent).toContain("Uygulama içi reklam geliri · Paperclip çeker · anahtar girişi (Google'a bağlan)");
    const field = dialog.querySelector<HTMLElement>('[data-finance-app-id="admob"]')!;
    expect(field.textContent).toContain("AdMob uygulama kimliği");
    expect(field.textContent).toContain("App settings");
    const appId = field.querySelector<HTMLInputElement>("input")!;
    expect(appId.maxLength).toBe(52);
    await act(async () => setValue(dialog.querySelector("select")!, "project-a", "change"));
    expect(buttonIn(dialog, "Ekle ve bağla")!.disabled).toBe(true);
    // An AppsFlyer id is not an AdMob id.
    await act(async () => setValue(appId, "id1234567890", "input"));
    expect(appId.getAttribute("aria-invalid")).toBe("true");
    expect(field.querySelector('[role="alert"]')?.textContent).toContain("Kimlik ca-app-pub- ile başlar");
    expect(buttonIn(dialog, "Ekle ve bağla")!.disabled).toBe(true);
    await act(async () => setValue(appId, " ca-app-pub-1234567890123456~1234567890 ", "input"));
    expect(appId.hasAttribute("aria-invalid")).toBe(false);
    await act(async () => buttonIn(dialog, "Ekle ve bağla")!.click());
    await waitFor(() =>
      expect(financeApi.createSource).toHaveBeenCalledWith("company-1", {
        service: "admob",
        projectId: "project-a",
        appId: "ca-app-pub-1234567890123456~1234567890",
      }));
    await waitFor(() => expect(field.querySelector('[role="alert"]')?.textContent).toBe(
      "Bu AdMob uygulaması bu şirkette başka bir kaynakta kullanılıyor.",
    ));
    expect(dialog.querySelectorAll('[role="alert"]')).toHaveLength(1);
    // Its guide follows the choice: the owner's own Google Cloud project, the consent screen in production.
    await act(async () => dialog.querySelector<HTMLButtonElement>("[data-connection-guide-toggle]")!.click());
    expect(dialog.querySelector("[data-connection-guide]")?.getAttribute("data-connection-guide")).toBe("admob");
    expect(dialog.querySelector('[role="region"]')?.textContent).toContain('"In production"');
  });

  // Fork (finance) AdMob/DigitalOcean (doc §8.11): one DigitalOcean source per company, split by DigitalOcean project.
  it("adds the company's DigitalOcean source: the product optional, the projects one per line, the invoice it replaces", async () => {
    financeApi.createSource.mockResolvedValue(
      sourceView({ id: "do-1", name: "DigitalOcean · Ortak", service: "digitalocean", mode: "server_pull" }, { projectId: null, projectName: null }),
    );
    const manual = sourceView(
      { id: "manual-expenses", name: "Elle girilen giderler", service: "manual_expenses", mode: "manual" },
      { reminders: [{ recurringKey: "servers:ornek-bulut", vendor: "Örnek Bulut", category: "servers", lastEnteredDay: "2026-10-01" }] },
    );
    const dialog = await renderDialog("digitalocean", [manual]);
    expect(dialog.querySelector('[role="radio"][aria-checked="true"]')?.textContent).toContain(
      "Sunucu gideri, DigitalOcean projesine göre · Paperclip çeker · anahtar girişi",
    );
    expect(dialog.querySelector("[data-finance-app-id]")).toBeNull();
    // The product is optional: "Ortak" is chosen until a product is.
    const product = dialog.querySelector<HTMLSelectElement>("select")!;
    expect(product.value).toBe("");
    expect(product.options[0]?.textContent).toBe("Ortak (şirketin ortak sunucu gideri)");
    expect(dialog.querySelector(`label[for="${product.id}"]`)?.textContent).toBe("Ürün (isteğe bağlı)");
    const names = dialog.querySelector<HTMLTextAreaElement>("[data-finance-do-projects] textarea")!;
    const replaces = dialog.querySelector<HTMLSelectElement>("[data-finance-do-replaces] select")!;
    expect(replaces.value).toBe("servers:digitalocean");
    expect([...replaces.options].map((option) => option.textContent)).toEqual([
      "Sunucular · digitalocean",
      "Sunucular · Örnek Bulut",
      "Hiçbiri",
    ]);
    expect(buttonIn(dialog, "Ekle ve bağla")!.disabled).toBe(true);
    await act(async () => setValue(names, Array.from({ length: 11 }, (_, index) => `Örnek proje ${index}`).join("\n"), "input"));
    expect(dialog.querySelector('[data-finance-do-projects] [role="alert"]')?.textContent).toBe("En çok 10 proje adı yazılır.");
    expect(buttonIn(dialog, "Ekle ve bağla")!.disabled).toBe(true);
    await act(async () => setValue(names, " Örnek proje A \n\nÖrnek proje B\n", "input"));
    expect(dialog.querySelector('[data-finance-do-projects] [role="alert"]')).toBeNull();
    expect(dialog.querySelector<HTMLInputElement>("input")?.placeholder).toBe("DigitalOcean · Ortak");
    await act(async () => buttonIn(dialog, "Ekle ve bağla")!.click());
    await waitFor(() =>
      expect(financeApi.createSource).toHaveBeenCalledWith("company-1", {
        service: "digitalocean",
        projectNames: ["Örnek proje A", "Örnek proje B"],
        replacesRecurringKey: "servers:digitalocean",
      }));

    // A product and no replaced invoice.
    financeApi.createSource.mockClear();
    await act(async () => setValue(product, "project-a", "change"));
    await act(async () => setValue(replaces, "", "change"));
    await act(async () => buttonIn(dialog, "Ekle ve bağla")!.click());
    await waitFor(() =>
      expect(financeApi.createSource).toHaveBeenCalledWith("company-1", {
        service: "digitalocean",
        projectId: "project-a",
        projectNames: ["Örnek proje A", "Örnek proje B"],
        replacesRecurringKey: null,
      }));
  });

  it("says the company has its DigitalOcean source already, before and after the server", async () => {
    const existing = sourceView({ id: "do-1", name: "DigitalOcean · Ortak", service: "digitalocean", mode: "server_pull" }, { projectId: null });
    const dialog = await renderDialog("digitalocean", [existing]);
    expect(dialog.querySelector("[data-finance-add-exists]")?.textContent).toBe(
      "Bu şirketin zaten bir DigitalOcean kaynağı var. Proje adlarını Kaynaklar'da o kaynağın kartından değiştir.",
    );
    await act(async () => setValue(dialog.querySelector<HTMLTextAreaElement>("[data-finance-do-projects] textarea")!, "Örnek proje A", "input"));
    expect(buttonIn(dialog, "Ekle ve bağla")!.disabled).toBe(true);

    act(() => root.unmount());
    root = createRoot(container);
    document.body.innerHTML = "";
    document.body.appendChild(container);
    financeApi.createSource.mockRejectedValue(new ApiError("Exists", 409, { error: "Exists", code: "source_exists" }));
    const fresh = await renderDialog("digitalocean");
    await act(async () => setValue(fresh.querySelector<HTMLTextAreaElement>("[data-finance-do-projects] textarea")!, "Örnek proje A", "input"));
    await act(async () => buttonIn(fresh, "Ekle ve bağla")!.click());
    await waitFor(() => expect(fresh.querySelector('[role="alert"]')?.textContent).toBe(
      "Bu şirketin zaten bir DigitalOcean kaynağı var. Proje adlarını Kaynaklar'da o kaynağın kartından değiştir.",
    ));
  });
});
