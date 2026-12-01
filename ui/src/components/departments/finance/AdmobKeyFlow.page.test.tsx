// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessGoogleOauthInfo, BusinessSourceView } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { SourceKeyFlowPage } from "../../../pages/departments/finance/SourceKeyFlowPage";
import { admobBrowser } from "./AdmobKeyFlowParts";
import { SAMPLE_AS_OF, SAMPLE_MONTH, SAMPLE_TIME_ZONE, financeAccess, sourceView } from "./finance-test-fixtures";

/**
 * Fork (finance) AdMob/DigitalOcean (doc §8.10): AdMob's "Anahtar girişi": the owner's own Google Cloud steps, the one
 * redirect URI, "Google'a bağlan" (the client secret sent once and kept nowhere, the browser sent to Google), the result
 * Google's callback comes back with (`?google=`, read once and dropped), the pasted credentials where there is no https
 * address, "Dene" in Los Angeles days and a rejected key that asks for Google again. The API is mocked; nothing reaches
 * Google. Ids, names and figures are made up.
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

const APP_ID = "ca-app-pub-1234567890123456~1234567890";
const CLIENT_ID = "123456-ornek.apps.googleusercontent.com";
const CLIENT_SECRET = "ornek-istemci-gizli-0001";
const REFRESH = "ornek-yenileme-anahtari-0001";
const REDIRECT_URI = "https://paperclip.example.test/api/business-finance/oauth/google/callback";
const SCOPE = "https://www.googleapis.com/auth/admob.report";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth?client_id=123456-ornek&state=ornek-durum";
const ADMOB = { id: "admob-a", name: "AdMob · Örnek uygulama A", service: "admob", mode: "server_pull" } as const;
const SAVED_KEY = { configured: true, origin: "created" as const, latestVersion: 1, lastRotatedAt: null, testedVersionMatches: null };

const info = (available: boolean): BusinessGoogleOauthInfo => ({
  available,
  redirectUri: available ? REDIRECT_URI : null,
  code: available ? null : "oauth_public_url_missing",
  scope: SCOPE,
});

let source: BusinessSourceView;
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

async function renderPage(search = "") {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/TES/finance/sources/admob-a/connect${search}`]}>
          <Routes>
            <Route path="/:companyPrefix/finance/sources/:sourceId/connect" element={<SourceKeyFlowPage />} />
            <Route path="*" element={<p>other page</p>} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
}

const step = (key: string) => container.querySelector<HTMLElement>(`[data-finance-step="${key}"]`);
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined;
const radio = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])].find((button) => button.textContent?.includes(text));

function typeInto(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Nothing secret is on the page, in the query cache or in the mutation cache. */
function expectNowhere(value: string) {
  expect(container.textContent).not.toContain(value);
  expect(JSON.stringify(client.getQueryCache().getAll().map((query) => query.state))).not.toContain(value);
  expect(JSON.stringify(client.getMutationCache().getAll().map((mutation) => mutation.state))).not.toContain(value);
}

describe("Finans › Anahtar girişi › AdMob", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    source = sourceView(ADMOB, { displayStatus: "not_connected", providerApp: { appId: APP_ID, appName: null, currency: null } });
    for (const mock of Object.values(financeApi)) mock.mockReset();
    financeApi.access.mockResolvedValue(financeAccess());
    financeApi.sources.mockImplementation(async () => ({
      month: SAMPLE_MONTH,
      asOfDay: SAMPLE_AS_OF,
      financeTimeZone: SAMPLE_TIME_ZONE,
      sources: [source],
    }));
    financeApi.secretOptions.mockResolvedValue({ options: [] });
    financeApi.googleOauthInfo.mockResolvedValue(info(true));
    financeApi.startGoogleOauth.mockResolvedValue({ authorizationUrl: AUTH_URL, redirectUri: REDIRECT_URI, expiresAt: "2026-11-27T09:10:00.000Z" });
    financeApi.connect.mockImplementation(async () => {
      source = { ...source, displayStatus: "setting_up", secret: SAVED_KEY };
      return source;
    });
    setBreadcrumbs.mockReset();
    location = "";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    act(() => root.unmount());
    container.remove();
  });

  it("lists the owner's Google Cloud steps with the one redirect URI, and sends the browser to Google", async () => {
    const assign = vi.spyOn(admobBrowser, "assign").mockImplementation(() => undefined);
    await renderPage();
    await waitFor(() => expect(step("steps")?.getAttribute("aria-current")).toBe("step"));
    const steps = step("steps")?.textContent ?? "";
    expect(steps).toContain("kendi Google Cloud projeni oluştur");
    expect(steps).toContain("AdMob API'yi aç");
    expect(steps).toContain("External olarak kur ve yayın durumunu \"In production\" yap");
    expect(steps).toContain("Testing'de Google'ın verdiği izin 7 gün sonra geçersiz olur");
    expect(steps).toContain("Web application türünde bir istemci oluştur");
    expect(steps).toContain("\"Kasada kayıtlı değeri kullan\" ile aynı kaydı seç");
    await waitFor(() => expect(step("steps")?.querySelector("[data-finance-google-redirect]")?.textContent).toContain(REDIRECT_URI));
    expect(financeApi.googleOauthInfo).toHaveBeenCalledWith("company-1", "admob-a");
    expect(container.textContent).toContain("Her sabah 07:00 · günler Los Angeles");
    expect(container.textContent).toContain("Uygulamanın AdMob reklam geliri, Los Angeles günlerine göre");

    await act(async () => buttonIn(container, "Devam")!.click());
    await waitFor(() => expect(step("key")?.getAttribute("aria-current")).toBe("step"));
    expect(step("steps")?.textContent).toContain("6 adım okundu");
    expect(radio(step("key"), "Google'da izin vererek bağlan")?.getAttribute("aria-checked")).toBe("true");
    expect(step("key")?.textContent).toContain("Los Angeles (AdMob'un gün sınırı)");
    // A Google sign-in has no expiry date to type.
    expect(step("key")?.querySelector('input[type="date"]')).toBeNull();
    const fields = step("key")!.querySelector<HTMLElement>("[data-finance-google-fields]")!;
    expect(fields.querySelector("[data-finance-google-redirect]")?.textContent).toContain(REDIRECT_URI);
    const clientId = fields.querySelector<HTMLInputElement>('input:not([type="password"])')!;
    const secret = fields.querySelector<HTMLInputElement>('input[type="password"]')!;
    expect(secret.getAttribute("autocomplete")).toBe("off");
    const connect = () => buttonIn(container, "Google'a bağlan")!;
    expect(connect().disabled).toBe(true);
    await act(async () => typeInto(clientId, "123456-ornek"));
    expect(clientId.getAttribute("aria-invalid")).toBe("true");
    expect(fields.querySelector('[role="alert"]')?.textContent).toContain(".apps.googleusercontent.com ile biter");
    await act(async () => typeInto(clientId, CLIENT_ID));
    expect(clientId.hasAttribute("aria-invalid")).toBe(false);
    expect(connect().disabled).toBe(true);
    await act(async () => typeInto(secret, CLIENT_SECRET));
    expect(connect().disabled).toBe(false);
    await act(async () => connect().click());

    await waitFor(() =>
      expect(financeApi.startGoogleOauth).toHaveBeenCalledWith("company-1", "admob-a", { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET }),
    );
    await waitFor(() => expect(assign).toHaveBeenCalledWith(AUTH_URL));
    // The secret field is cleared at once and the secret is kept nowhere.
    expect(secret.value).toBe("");
    expectNowhere(CLIENT_SECRET);
    expect(financeApi.connect).not.toHaveBeenCalled();
  });

  it("never leaves for an address that is not Google's sign-in page", async () => {
    const assign = vi.spyOn(admobBrowser, "assign").mockImplementation(() => undefined);
    financeApi.startGoogleOauth.mockResolvedValue({ authorizationUrl: "https://example.test/oauth", redirectUri: REDIRECT_URI, expiresAt: "2026-11-27T09:10:00.000Z" });
    await renderPage();
    await waitFor(() => expect(step("steps")).not.toBeNull());
    await act(async () => buttonIn(container, "Devam")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-step="key"] [data-finance-google-fields]')).not.toBeNull());
    await act(async () => typeInto(step("key")!.querySelector<HTMLInputElement>('input:not([type="password"])')!, CLIENT_ID));
    await act(async () => typeInto(step("key")!.querySelector<HTMLInputElement>('input[type="password"]')!, CLIENT_SECRET));
    await act(async () => buttonIn(container, "Google'a bağlan")!.click());
    await waitFor(() => expect(step("key")?.querySelector('[role="alert"]')?.textContent).toContain("Google'a gidilmedi"));
    expect(assign).not.toHaveBeenCalled();
  });

  it("says Google's sign-in saved the key, drops the result from the address and reads AdMob with Dene", async () => {
    source = { ...source, displayStatus: "setting_up", secret: SAVED_KEY };
    financeApi.test.mockResolvedValue({
      ok: true,
      kind: "admob",
      day: "2026-11-26",
      appId: APP_ID,
      appName: "Örnek uygulama A",
      currency: "EUR",
      earningsCents: "1234.0000000",
      daysWithData: 87,
      timeZone: "America/Los_Angeles",
    });
    await renderPage("?google=connected&month=2026-11");
    await waitFor(() => expect(container.querySelector("[data-finance-google]")).not.toBeNull());
    const notice = container.querySelector<HTMLElement>("[data-finance-google]")!;
    expect(notice.getAttribute("data-finance-google")).toBe("connected");
    expect(notice.getAttribute("role")).toBe("status");
    expect(notice.textContent).toBe("Google bağlantısı kasaya kaydedildi. Şimdi Dene ile AdMob'u oku.");
    // Read once: the address keeps the rest and drops `google`.
    await waitFor(() => expect(location).toBe("/TES/finance/sources/admob-a/connect?month=2026-11"));
    expect(container.querySelector("[data-finance-google]")).not.toBeNull();
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    expect(step("key")?.textContent).toContain("Google bağlantısı kasaya kaydedildi");
    expect(step("test")?.textContent).toContain("son 90 günlük raporunu okur");

    await act(async () => buttonIn(step("test"), "Dene")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-test-kind="admob"]')).not.toBeNull());
    const ok = container.querySelector<HTMLElement>('[data-finance-test-kind="admob"]')!;
    expect(ok.textContent).toContain("Dün (26 Kas, Los Angeles)");
    expect(ok.textContent).toContain(`Örnek uygulama A (${APP_ID})`);
    expect(ok.textContent).toMatch(/Tahmini kazanç12,34\sEUR/);
    expect(ok.textContent).toContain("Veri olan günler (son 90 gün)87");
    expect(buttonIn(container, "Devam")?.disabled).toBe(false);
  });

  it("says why Google's sign-in saved nothing, on the key step", async () => {
    await renderPage("?google=denied");
    await waitFor(() => expect(step("key")?.getAttribute("aria-current")).toBe("step"));
    const notice = container.querySelector<HTMLElement>('[data-finance-google="denied"]')!;
    expect(notice.getAttribute("role")).toBe("alert");
    expect(notice.textContent).toBe("Google izin vermedi; izin ekranında reddedilmiş olabilir. Google'a yeniden bağlan ve izin ver.");
    await waitFor(() => expect(location).toBe("/TES/finance/sources/admob-a/connect"));
  });

  it("pastes the credentials where Google cannot come back, checks their form and never shows them", async () => {
    financeApi.googleOauthInfo.mockResolvedValue(info(false));
    await renderPage();
    await waitFor(() => expect(container.querySelector('[data-finance-step="steps"] [data-finance-google-redirect="missing"]')).not.toBeNull());
    expect(step("steps")?.textContent).toContain("https ile açılan genel bir adresi yok");
    await act(async () => buttonIn(container, "Devam")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-step="key"] [data-finance-google-paste]')).not.toBeNull());
    expect(radio(step("key"), "Bağlantı bilgilerini yapıştır")?.getAttribute("aria-checked")).toBe("true");
    const paste = step("key")!.querySelector<HTMLElement>("[data-finance-google-paste]")!;
    expect(paste.textContent).toContain("https://developers.google.com/oauthplayground");
    expect(paste.textContent).toContain(`Kapsam (scope) olarak yalnız ${SCOPE} yaz`);
    expect(paste.textContent).toContain("Refresh token bir gizli anahtardır");
    const field = paste.querySelector<HTMLTextAreaElement>("textarea")!;
    const save = () => buttonIn(container, "Kaydet ve devam et")!;
    expect(save().disabled).toBe(true);

    // Another form is said and nothing is sent; the text stays in its field to be fixed.
    await act(async () => typeInto(field, `{"v":1,"clientId":"${CLIENT_ID}","refreshToken":"${REFRESH}"}`));
    await act(async () => save().click());
    expect(step("key")?.querySelector('[role="alert"]')?.textContent).toBe(
      "Yapıştırılan bilgi beklenen biçimde değil. v, clientId, clientSecret ve refreshToken alanları olan tek bir JSON yapıştır.",
    );
    expect(financeApi.connect).not.toHaveBeenCalled();

    const credentials = JSON.stringify({ v: 1, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, refreshToken: REFRESH });
    await act(async () => typeInto(field, credentials));
    expect(step("key")?.querySelector('[role="alert"]')).toBeNull();
    await act(async () => save().click());
    await waitFor(() => expect(financeApi.connect).toHaveBeenCalledWith("company-1", "admob-a", { credentials: { value: credentials } }));
    expect(field.value).toBe("");
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    expectNowhere(REFRESH);
    expectNowhere(CLIENT_SECRET);
    expect(financeApi.startGoogleOauth).not.toHaveBeenCalled();
  });

  it("says a pasted shape the server refuses, and offers the paste once the server has no https address", async () => {
    financeApi.connect.mockRejectedValue(
      new ApiError("Invalid", 400, { error: "Invalid", code: "invalid_body", details: { field: "credentials", reason: "admob_credentials" } }),
    );
    financeApi.startGoogleOauth.mockRejectedValue(
      new ApiError("No public address", 409, { error: "No public address", code: "oauth_public_url_missing" }),
    );
    financeApi.googleOauthInfo.mockResolvedValueOnce(info(true)).mockResolvedValue(info(false));
    await renderPage();
    await waitFor(() => expect(step("steps")).not.toBeNull());
    await act(async () => buttonIn(container, "Devam")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-step="key"] [data-finance-google-fields]')).not.toBeNull());
    await act(async () => typeInto(step("key")!.querySelector<HTMLInputElement>('input:not([type="password"])')!, CLIENT_ID));
    await act(async () => typeInto(step("key")!.querySelector<HTMLInputElement>('input[type="password"]')!, CLIENT_SECRET));
    await act(async () => buttonIn(container, "Google'a bağlan")!.click());
    // The server has no https public address: its text, then the paste instead.
    await waitFor(() => expect(container.querySelector('[data-finance-step="key"] [data-finance-google-paste]')).not.toBeNull());
    expect(step("key")?.querySelector('[role="alert"]')?.textContent).toContain("https ile açılan genel bir adresi gerekir");
    const field = step("key")!.querySelector<HTMLTextAreaElement>("[data-finance-google-paste] textarea")!;
    await act(async () => typeInto(field, JSON.stringify({ v: 1, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, refreshToken: REFRESH })));
    await act(async () => buttonIn(container, "Kaydet ve devam et")!.click());
    await waitFor(() => expect(step("key")?.querySelector('[role="alert"]')?.textContent).toContain("Yapıştırılan bilgi beklenen biçimde değil"));
    expect(step("key")?.getAttribute("aria-current")).toBe("step");
    expectNowhere(REFRESH);
  });

  it("asks a rejected AdMob key to connect with Google again", async () => {
    source = { ...source, displayStatus: "setting_up", secret: SAVED_KEY };
    financeApi.test.mockResolvedValue({ ok: false, code: "auth_rejected", message: "invalid_grant" });
    await renderPage();
    await waitFor(() => expect(step("test")?.getAttribute("aria-current")).toBe("step"));
    await act(async () => buttonIn(step("test"), "Dene")!.click());
    await waitFor(() => expect(container.querySelector('[data-finance-test="failed"]')).not.toBeNull());
    expect(container.querySelector('[data-finance-test="failed"]')?.textContent).toContain("Google'a yeniden bağlan.");

    // A connected source in Hata says it too, and its key is replaced by connecting with Google again.
    act(() => root.unmount());
    root = createRoot(container);
    source = { ...source, displayStatus: "error", statusCode: "auth_rejected", message: "invalid_grant" };
    await renderPage();
    await waitFor(() => expect(container.querySelector("[data-finance-connected]")).not.toBeNull());
    expect(container.querySelector("[data-finance-connected]")?.textContent).toContain("Google'a yeniden bağlan.");
    expect(buttonIn(container, "Google'a yeniden bağlan")).toBeDefined();
  });
});
