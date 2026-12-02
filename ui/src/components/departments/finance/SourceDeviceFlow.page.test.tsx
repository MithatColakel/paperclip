// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessDeviceCandidate, BusinessDeviceSetupView, BusinessSourceView } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { SourceDeviceFlowPage } from "../../../pages/departments/finance/SourceDeviceFlowPage";
import {
  SAMPLE_AS_OF,
  SAMPLE_CONFIGURE_COMMAND,
  SAMPLE_MONTH,
  SAMPLE_TIME_ZONE,
  checkView,
  deviceView,
  financeAccess,
  setupView,
  sourceView,
} from "./finance-test-fixtures";

/**
 * Fork (finance): Cihazda kurulum (doc §7.4, draft FinansKaynakCihaz): the seven steps rendered from the server's
 * setup view, in every step state, and the owner's three actions (start, "Yaptım", "Tekrar kontrol et"). The device
 * check has no exit-address part (owner 2026-11-15: no IP lock on the collector).
 */

/** No exit-address text survives anywhere on the page (phase-0 decision). */
function expectNoExitAddressText(root: HTMLElement) {
  const text = root.textContent ?? "";
  for (const word of ["Çıkış adresi", "çıkış adresi", "exit address", "egress"]) expect(text).not.toContain(word);
}

const financeApi = vi.hoisted(() => ({
  access: vi.fn(),
  sources: vi.fn(),
  sourceSetup: vi.fn(),
  deviceCandidates: vi.fn(),
  startDeviceSetup: vi.fn(),
  providerDone: vi.fn(),
  recheck: vi.fn(),
  cancelSetup: vi.fn(),
  disconnect: vi.fn(),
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

const PEM = "-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEornek\n-----END PUBLIC KEY-----\n";
const FINGERPRINT = "a".repeat(64);

const APPLE_A = { id: "apple-a", name: "Apple Ads · Örnek uygulama A", service: "apple_ads", mode: "device_push" } as const;

function candidate(overrides: Partial<BusinessDeviceCandidate>): BusinessDeviceCandidate {
  return {
    agentId: "agent-a",
    agentName: "Örnek ajan A",
    environmentId: "env-a",
    environmentName: "Örnek ortam A",
    deviceId: "device-a",
    deviceName: "Örnek Mac A",
    availability: "available",
    availabilityMessage: null,
    allowed: true,
    blockedReason: null,
    ...overrides,
  };
}

let source: BusinessSourceView;
let setup: BusinessDeviceSetupView | null;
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

async function renderPage(sourceId = "apple-a") {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/TES/finance/sources/${sourceId}/device-setup`]}>
          <Routes>
            <Route path="/:companyPrefix/finance/sources/:sourceId/device-setup" element={<SourceDeviceFlowPage />} />
            <Route path="*" element={<p>other page</p>} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await waitFor(() => expect(container.querySelector("[data-finance-step]")).not.toBeNull());
}

const step = (key: string) => container.querySelector<HTMLElement>(`[data-finance-step="${key}"]`);
const states = () =>
  [...container.querySelectorAll("[data-finance-step]")].map(
    (node) => `${node.getAttribute("data-finance-step")}:${node.getAttribute("data-step-state")}`,
  );
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined;

describe("Finans › Cihazda kurulum", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    source = sourceView(APPLE_A, { displayStatus: "setting_up" });
    setup = null;
    financeApi.access.mockReset().mockResolvedValue(financeAccess());
    // Read only for the finance time zone of the times on the page.
    financeApi.sources.mockReset().mockImplementation(async () => ({
      month: SAMPLE_MONTH,
      asOfDay: SAMPLE_AS_OF,
      financeTimeZone: SAMPLE_TIME_ZONE,
      sources: [source],
    }));
    financeApi.sourceSetup.mockReset().mockImplementation(async () => ({ source, setup }));
    financeApi.deviceCandidates.mockReset().mockResolvedValue({
      candidates: [
        candidate({}),
        candidate({
          agentId: "agent-b",
          agentName: "Örnek ajan B",
          environmentId: "env-b",
          environmentName: "Örnek ortam B",
          deviceId: "device-b",
          deviceName: "Örnek Mac B",
          allowed: false,
          blockedReason: "apple_device_in_use",
        }),
      ],
    });
    financeApi.startDeviceSetup.mockReset();
    financeApi.providerDone.mockReset();
    financeApi.recheck.mockReset();
    financeApi.cancelSetup.mockReset();
    financeApi.disconnect.mockReset();
    setBreadcrumbs.mockReset();
    location = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn(async () => undefined) },
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("starts on the device choice: allowed devices can be picked, the Apple rule blocks the other", async () => {
    source = sourceView(APPLE_A, { displayStatus: "not_connected" });
    financeApi.startDeviceSetup.mockImplementation(async () => {
      setup = setupView("task_queued", ["done", "current"], { run: { state: "queued", waitReason: null } });
      return setup;
    });
    await renderPage();
    expect(states()).toEqual([
      "choose_device:current",
      "device_setup:waiting",
      "public_key:waiting",
      "provider_user:waiting",
      "device_ids:waiting",
      "check:waiting",
      "schedule:waiting",
    ]);
    expect(step("choose_device")?.getAttribute("aria-current")).toBe("step");
    expect(step("choose_device")?.textContent).toContain("sıradaki adım");
    expect(step("schedule")?.textContent).toContain("sırada");
    expect(container.textContent).toContain("Yol: Cihaz gönderir · Akış: Cihazda kurulum");
    expect(container.textContent).not.toContain("Baştan göster");

    await waitFor(() => expect(step("choose_device")?.querySelectorAll('[role="radio"]')).toHaveLength(2));
    const [macA, macB] = [...step("choose_device")!.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    expect(step("choose_device")?.querySelector('[role="radiogroup"]')).not.toBeNull();
    expect(macA?.getAttribute("aria-checked")).toBe("true");
    expect(macA?.textContent).toContain("Örnek Mac A");
    expect(macA?.textContent).toContain("Örnek ajan A · çevrimiçi");
    expect(macB?.getAttribute("aria-disabled")).toBe("true");
    expect(macB?.textContent).toContain("Apple kuralı: bu cihaz başka bir ürünün Apple Ads kaynağına bağlı");
    // A blocked device cannot be chosen.
    await act(async () => macB!.click());
    expect(macA?.getAttribute("aria-checked")).toBe("true");

    await act(async () => buttonIn(step("choose_device"), "Bu cihazda başlat")!.click());
    await waitFor(() =>
      expect(financeApi.startDeviceSetup).toHaveBeenCalledWith("company-1", "apple-a", { agentId: "agent-a", environmentId: "env-a" }),
    );
    // The device's agent runs the setup: the task waits in line.
    await waitFor(() => expect(step("device_setup")?.getAttribute("data-step-state")).toBe("current"));
    expect(step("choose_device")?.textContent).toContain("Örnek Mac A seçildi");
    expect(step("device_setup")?.textContent).toContain("Görev sırada; cihazın ajanı başlayınca kurulum çalışır.");
    const task = [...step("device_setup")!.querySelectorAll("a")].find((anchor) => anchor.textContent === "Kurulum görevi: TES-12");
    expect(task?.getAttribute("href")).toBe("/TES/issues/TES-12");
    expect(step("device_setup")?.querySelector('[role="status"]')).not.toBeNull();
  });

  it("shows why the task waits", async () => {
    setup = setupView("task_queued", ["done", "current"], { run: { state: "waiting", waitReason: "Cihaz çevrimdışı" } });
    await renderPage();
    expect(step("device_setup")?.textContent).toContain("Bekliyor: Cihaz çevrimdışı");
  });

  it("shows the public key to copy and takes the owner's Yaptım", async () => {
    setup = setupView("keys_reported", ["done", "done", "done", "current"], {
      providerKey: { publicKeyPem: PEM, fingerprint: FINGERPRINT, reused: false },
    });
    financeApi.providerDone.mockImplementation(async () => {
      setup = setupView("provider_done", ["done", "done", "done", "done", "current"], {
        providerKey: { publicKeyPem: PEM, fingerprint: FINGERPRINT, reused: false },
      });
      return setup;
    });
    await renderPage();
    expect(states()).toEqual([
      "choose_device:done",
      "device_setup:done",
      "public_key:done",
      "provider_user:current",
      "device_ids:waiting",
      "check:waiting",
      "schedule:waiting",
    ]);
    expect(step("public_key")?.textContent).toContain("Açık anahtar hazır");
    expect(step("device_setup")?.textContent).toContain("Kurulum tamam · Çalıştıran: Örnek ajan A · kurulum işi");
    expect(step("public_key")?.querySelector("pre")).toBeNull();

    // The public key is public: shown on demand and copied.
    const show = buttonIn(step("public_key"), "Anahtarı göster")!;
    expect(show.getAttribute("aria-expanded")).toBe("false");
    await act(async () => show.click());
    expect(buttonIn(step("public_key"), "Anahtarı gizle")?.getAttribute("aria-expanded")).toBe("true");
    expect(step("public_key")?.querySelector("pre")?.textContent).toBe(PEM.trim());
    await act(async () => buttonIn(step("public_key"), "Kopyala")!.click());
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(PEM.trim()));
    await waitFor(() => expect(buttonIn(step("public_key"), "Kopyalandı")).toBeDefined());

    // The owner's step in Apple Ads.
    expect(step("provider_user")?.textContent).toContain("(senin adımın)");
    expect(step("provider_user")?.textContent).toContain("Bu adımı Örnek Mac A cihazından yap.");
    expect(step("provider_user")?.textContent).toContain("API rolü olan bir kullanıcı ekle. Yalnız okuma ('API Read Only') yeterli");
    expect(step("provider_user")?.querySelector('[role="note"]')?.textContent).toContain("ajanlar Apple Ads'te senin onayın olmadan hiçbir şeyi değiştirmez");
    // Review 1a #14: a one-shot action, announced as a plain button (no toggle that never reads pressed), with what
    // pressing it records; its result is announced once the step folds away.
    const done = buttonIn(step("provider_user"), "Yaptım")!;
    expect(done.hasAttribute("aria-pressed")).toBe(false);
    expect(done.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(document.getElementById(done.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      "Kullanıcıyı açıp açık anahtarı yapıştırdıktan sonra bas; adım tamamlandı olarak kaydedilir.",
    );
    await act(async () => done.click());
    await waitFor(() => expect(financeApi.providerDone).toHaveBeenCalledWith("company-1", "setup-1"));
    await waitFor(() => expect(step("device_ids")?.getAttribute("data-step-state")).toBe("current"));
    expect([...container.querySelectorAll('[role="status"]')].map((node) => node.textContent)).toContain(
      "Kaydedildi: API kullanıcısı açıldı. Sıradaki adım: kimlikleri cihazda yaz.",
    );
  });

  it("shows the one command to run on the device, copies it and waits for it", async () => {
    setup = setupView("provider_done", ["done", "done", "done", "done", "current"]);
    await renderPage();
    expect(step("provider_user")?.textContent).toContain("API kullanıcısı açıldı");
    expect(step("device_ids")?.textContent).toContain("Örnek Mac A cihazında Terminal'i aç ve şu komutu çalıştır.");
    // The command comes from the setup view as the server built it (the kit's fixed invocation).
    expect(step("device_ids")?.querySelector("code")?.textContent).toBe(SAMPLE_CONFIGURE_COMMAND);
    await act(async () => buttonIn(step("device_ids"), "Kopyala")!.click());
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(SAMPLE_CONFIGURE_COMMAND));
    expect(step("device_ids")?.textContent).toContain("Bu değerler Paperclip'e girmez.");
    expect(step("device_ids")?.querySelector('[role="status"]')?.textContent).toBe("Cihaz bekliyor…");
    expectNoExitAddressText(container);
  });

  it("shows a blocked check with its results and opens a re-check task", async () => {
    setup = setupView("check_failed", ["done", "done", "done", "done", "done", "blocked"], {
      check: checkView({ passed: false, code: "scope_too_broad", roles: ["API Account Manager"] }),
    });
    financeApi.recheck.mockResolvedValue(setup);
    await renderPage();
    expect(step("check")?.getAttribute("data-step-state")).toBe("blocked");
    expect(step("check")?.textContent).toContain("takıldı");
    const results = step("check")?.querySelector('[data-finance-check="failed"]');
    expect(results?.textContent).toContain("Okuma: başarılı · 2 reklam kampanyası görüldü");
    // Read, roles and accounts only: no exit-address row.
    expect(results?.querySelectorAll("li")).toHaveLength(3);
    expect(step("check")?.textContent).toContain("Rol: API Account Manager");
    expect(step("check")?.textContent).not.toContain("Yazma yetkisi: yok");
    expect(step("check")?.querySelector('[role="alert"]')?.textContent).toBe(
      "Kontrol geçmedi: Apple'ın listesinde kullanıcının rolü görünmüyor: Apple Ads'te kullanıcıya bir API rolü ver ve tekrar kontrol et.",
    );
    expectNoExitAddressText(container);
    await act(async () => buttonIn(step("check"), "Tekrar kontrol et")!.click());
    await waitFor(() => expect(financeApi.recheck).toHaveBeenCalledWith("company-1", "setup-1"));
  });

  it("says why a re-check could not open", async () => {
    setup = setupView("check_failed", ["done", "done", "done", "done", "done", "blocked"], {
      check: checkView({ passed: false, code: "read_failed", readOk: false, roles: [], currency: null, timeZone: null }),
    });
    financeApi.recheck.mockRejectedValue(new ApiError("Open", 409, { error: "Open", code: "device_recheck_open" }));
    await renderPage();
    await act(async () => buttonIn(step("check"), "Tekrar kontrol et")!.click());
    await waitFor(() =>
      expect([...step("check")!.querySelectorAll('[role="alert"]')].map((node) => node.textContent)).toContain(
        "Kontrol görevi zaten açık; cihazın ajanı çalıştırınca sonuç gelir.",
      ),
    );
  });

  it("waits for the first send once the key is active, then says it is connected", async () => {
    setup = setupView("active", ["done", "done", "done", "done", "done", "done", "current"]);
    await renderPage();
    expect(step("schedule")?.getAttribute("aria-current")).toBe("step");
    expect(step("schedule")?.textContent).toContain("yalnız bu kaynağa rakam yazabilir, hiçbir şeyi okuyamaz");
    expect(step("schedule")?.textContent).toContain("Zamanlayıcı: her sabah 05:00 UTC.");
    expect(step("schedule")?.textContent).toContain("İlk çalışma son 88 günü gönderir.");
    expect(step("schedule")?.querySelector('[role="status"]')?.textContent).toBe("İlk gönderim bekleniyor…");
    expect(container.querySelector("[data-finance-linked]")).toBeNull();
    // Review 1a #12: the key is activated, so cancelling the setup would not stop the device: the connection is cut
    // with "Bağlantıyı kes" instead; starting over stays.
    expect(buttonIn(container, "Kurulumu iptal et")).toBeUndefined();
    expect(buttonIn(container, "Bağlantıyı kes")).toBeDefined();
    expect(buttonIn(container, "Baştan başlat")).toBeDefined();
  });

  it("cuts an activated setup's connection with Bağlantıyı kes and says so, never 'cancelled' (review 1a #12)", async () => {
    source = sourceView(APPLE_A, { displayStatus: "connected" });
    setup = setupView("active", ["done", "done", "done", "done", "done", "done", "current"], {
      providerKey: { publicKeyPem: PEM, fingerprint: FINGERPRINT, reused: false },
      check: checkView(),
      deviceKey: { keyId: "key-1", fingerprint: FINGERPRINT, state: "active" },
    });
    financeApi.disconnect.mockImplementation(async () => {
      // The server revokes the key and closes the open setup as cancelled.
      source = sourceView(APPLE_A, { displayStatus: "not_connected" });
      setup = { ...setup!, status: "cancelled", deviceKey: { keyId: "key-1", fingerprint: FINGERPRINT, state: "revoked" } };
      return source;
    });
    await renderPage();
    await act(async () => buttonIn(container, "Bağlantıyı kes")!.click());
    await waitFor(() => expect(financeApi.disconnect).toHaveBeenCalledWith("company-1", "apple-a", {}));
    await waitFor(() => expect(container.querySelector('[data-finance-setup-closed="disconnected"]')).not.toBeNull());
    expect(container.textContent).toContain("Bağlantı kesildi; cihazın gönderme anahtarı iptal edildi.");
    expect(container.textContent).not.toContain("Kurulum iptal edildi.");
    expect(financeApi.cancelSetup).not.toHaveBeenCalled();
  });

  it("says a stale cancel hit a setup that is already active, and offers Bağlantıyı kes after reading it again (1b polish)", async () => {
    // The page still shows the setup waiting for its check; meanwhile the device's check passed and activated it.
    setup = setupView("provider_done", ["done", "done", "done", "done", "current"], {
      providerKey: { publicKeyPem: PEM, fingerprint: FINGERPRINT, reused: false },
    });
    financeApi.cancelSetup.mockImplementation(async () => {
      source = sourceView(APPLE_A, { displayStatus: "connected" });
      setup = setupView("active", ["done", "done", "done", "done", "done", "done", "current"], {
        providerKey: { publicKeyPem: PEM, fingerprint: FINGERPRINT, reused: false },
        check: checkView(),
        deviceKey: { keyId: "key-1", fingerprint: FINGERPRINT, state: "active" },
      });
      throw new ApiError("Activated", 409, { error: "Activated", code: "device_setup_wrong_state" });
    });
    await renderPage();
    const reads = financeApi.sourceSetup.mock.calls.length;
    await act(async () => buttonIn(container, "Kurulumu iptal et")!.click());
    await waitFor(() => expect(financeApi.cancelSetup).toHaveBeenCalledWith("company-1", "setup-1"));
    await waitFor(() =>
      expect([...container.querySelectorAll('[role="alert"]')].map((node) => node.textContent)).toContain(
        "Kurulum zaten etkin; durdurmak için Bağlantıyı kes.",
      ),
    );
    expect(container.textContent).not.toContain("Kurulum bu adıma henüz gelmedi.");
    // The page reads the setup again: the activated setup offers Bağlantıyı kes, no longer Kurulumu iptal et.
    await waitFor(() => expect(financeApi.sourceSetup.mock.calls.length).toBeGreaterThan(reads));
    await waitFor(() => expect(buttonIn(container, "Bağlantıyı kes")).toBeDefined());
    expect(buttonIn(container, "Kurulumu iptal et")).toBeUndefined();
  });

  it("says a setup that is over still sends with its key and offers Bağlantıyı kes (review 1a #12)", async () => {
    source = sourceView(APPLE_A, { displayStatus: "connected" });
    setup = setupView("cancelled", ["done", "done", "done", "done", "done", "done", "current"], {
      check: checkView(),
      deviceKey: { keyId: "key-1", fingerprint: FINGERPRINT, state: "active" },
    });
    financeApi.disconnect.mockResolvedValue(source);
    await renderPage();
    const note = container.querySelector<HTMLElement>('[data-finance-setup-closed="cancelled"]');
    expect(note?.hasAttribute("data-finance-keeps-sending")).toBe(true);
    expect(note?.textContent).toContain(
      "Cihaz bu kurulumun etkinleştirdiği anahtarla göndermeye devam ediyor; durdurmak için Bağlantıyı kes.",
    );
    await act(async () => buttonIn(container, "Bağlantıyı kes")!.click());
    await waitFor(() => expect(financeApi.disconnect).toHaveBeenCalledWith("company-1", "apple-a", {}));
  });

  it("marks steps 3–5 as done earlier on this device when the kit reused its key and ids (§9.12)", async () => {
    setup = setupView(
      "active",
      ["done", "done", "done", "done", "done", "done", "current"],
      { providerKey: { publicKeyPem: PEM, fingerprint: FINGERPRINT, reused: true }, check: checkView() },
      ["public_key", "provider_user", "device_ids"],
    );
    await renderPage();
    for (const key of ["public_key", "provider_user", "device_ids"]) {
      expect(step(key)?.getAttribute("data-step-state"), key).toBe("done");
      expect(step(key)?.textContent, key).toContain("Bu cihazda daha önce yapıldı");
    }
    expect(step("public_key")?.textContent).not.toContain("Açık anahtar hazır");
    expect(step("provider_user")?.textContent).not.toContain("API kullanıcısı açıldı");
    expect(step("device_ids")?.textContent).not.toContain("Kimlikler cihazda kaydedildi");
    // Nothing of them waits for the owner: no key to show, no "Yaptım", no command to run.
    expect(buttonIn(step("public_key"), "Anahtarı göster")).toBeUndefined();
    expect(buttonIn(container, "Yaptım")).toBeUndefined();
    expect(container.querySelector("code")).toBeNull();
    // The check and the device setup keep their own words.
    expect(step("check")?.textContent).toContain("Kapsam kanıtı tamam");
    expect(step("device_setup")?.textContent).not.toContain("Bu cihazda daha önce yapıldı");
    expect(step("schedule")?.getAttribute("data-step-state")).toBe("current");
  });

  it("warns when the kit on the device is not the expected one, and the setup goes on", async () => {
    setup = setupView("keys_reported", ["done", "done", "done", "current"], {
      providerKey: { publicKeyPem: PEM, fingerprint: FINGERPRINT, reused: false },
      kitDrift: {
        expectedVersion: "1.1.0",
        expectedSha256: "b".repeat(64),
        reportedVersion: "1.0.9",
        reportedSha256: "c".repeat(64),
        matches: false,
      },
    });
    await renderPage();
    const note = container.querySelector<HTMLElement>("[data-finance-kit-drift]");
    expect(note?.getAttribute("role")).toBe("status");
    expect(note?.textContent).toContain("Cihazdaki araç beklenen sürüm değil");
    expect(note?.textContent).toContain(`Beklenen: 1.1.0 · SHA-256 ${"b".repeat(12)}…`);
    expect(note?.textContent).toContain(`Cihazın bildirdiği: 1.0.9 · SHA-256 ${"c".repeat(12)}…`);
    expect(note?.textContent).toContain("Bu yalnız bir uyarıdır; kurulumu durdurmaz.");
    // Ayarlar (where the expected kit is typed) is a phase-1b page: nothing links to it yet.
    expect(note?.querySelector("a")).toBeNull();
    // A warning, never a block: the owner's step stays open.
    expect(buttonIn(step("provider_user"), "Yaptım")?.disabled).toBe(false);
  });

  it("shows no kit warning when the kit matches, or when only a version is expected and it matches", async () => {
    setup = setupView("keys_reported", ["done", "done", "done", "current"], {
      providerKey: { publicKeyPem: PEM, fingerprint: FINGERPRINT, reused: false },
      kitDrift: { expectedVersion: "1.1.0", expectedSha256: null, reportedVersion: "1.1.0", reportedSha256: "c".repeat(64), matches: true },
    });
    await renderPage();
    expect(container.querySelector("[data-finance-kit-drift]")).toBeNull();
  });

  it("names only what Ayarlar expects in the kit warning", async () => {
    setup = setupView("keys_reported", ["done", "done", "done", "current"], {
      providerKey: { publicKeyPem: PEM, fingerprint: FINGERPRINT, reused: false },
      kitDrift: { expectedVersion: null, expectedSha256: "b".repeat(64), reportedVersion: "1.1.0", reportedSha256: "c".repeat(64), matches: false },
    });
    await renderPage();
    const note = container.querySelector<HTMLElement>("[data-finance-kit-drift]");
    expect(note?.textContent).toContain(`Beklenen: SHA-256 ${"b".repeat(12)}…`);
  });

  it("shows a connected setup with every step done and the way back", async () => {
    source = sourceView(APPLE_A, { displayStatus: "connected" });
    setup = setupView("connected", ["done", "done", "done", "done", "done", "done", "done"], {
      providerKey: { publicKeyPem: PEM, fingerprint: FINGERPRINT, reused: false },
      check: checkView(),
    });
    await renderPage();
    expect(states().every((entry) => entry.endsWith(":done"))).toBe(true);
    expect(container.querySelector("[data-finance-status]")?.textContent).toBe("Bağlı");
    expect(container.querySelector("[data-finance-linked]")?.textContent).toContain("Bağlı · gönderim her sabah 05:00 UTC");
    expect(step("check")?.textContent).toContain("Kapsam kanıtı tamam");
    await act(async () => buttonIn(step("check"), "Sonuçları göster")!.click());
    expect(step("check")?.querySelector('[data-finance-check="passed"]')?.textContent).toContain("Yazma yetkisi: yok");
    expect(step("check")?.textContent).toContain("Finans bu anahtarla yalnız okur; Apple Ads'te hiçbir şeyi değiştirmez.");
    expectNoExitAddressText(container);
    // A working connection needs no reminder about the Apple user.
    expect(container.textContent).not.toContain("API kullanıcısını kaldırmak");
    expect(buttonIn(container, "Baştan başlat")).toBeDefined();
    expect([...container.querySelectorAll("a")].some((anchor) => anchor.textContent?.trim() === "Kaynaklara dön")).toBe(true);
    // Re-setup chooses the device again; the current setup can be kept.
    await act(async () => buttonIn(container, "Baştan başlat")!.click());
    await waitFor(() => expect(step("choose_device")?.getAttribute("data-step-state")).toBe("current"));
    expect(buttonIn(container, "Şimdiki kurulumla devam et")).toBeDefined();
  });

  it("explains a failed setup and an expired one, and offers a new start", async () => {
    setup = setupView("failed", ["done", "blocked"], { failureCode: "node_missing", run: { state: "failed", waitReason: null } });
    await renderPage();
    expect(step("device_setup")?.getAttribute("data-step-state")).toBe("blocked");
    expect(step("device_setup")?.querySelector('[role="alert"]')?.textContent).toBe("Cihazda Node.js yok.");
    expect(container.querySelector('[data-finance-setup-closed="failed"]')?.textContent).toContain(
      "Kurulum başarısız oldu: Cihazda Node.js yok.",
    );
    expect(buttonIn(container, "Baştan başlat")).toBeDefined();

    act(() => root.unmount());
    root = createRoot(container);
    setup = setupView("expired", ["done", "current"]);
    await renderPage();
    expect(container.querySelector('[data-finance-setup-closed="expired"]')?.textContent).toContain(
      "Kurulum 7 gün içinde bitmediği için süresi doldu.",
    );
    expect(step("choose_device")?.getAttribute("data-step-state")).toBe("current");
    // Apple never got a public key from this setup: nothing to remove there.
    expect(container.textContent).not.toContain("API kullanıcısını kaldırmak");
  });

  it("after a disconnect, says so, reminds about the Apple Ads user and starts again from the device choice", async () => {
    source = sourceView(APPLE_A, { displayStatus: "not_connected" });
    setup = setupView("connected", ["done", "done", "done", "done", "done", "done", "done"], {
      providerKey: { publicKeyPem: PEM, fingerprint: FINGERPRINT, reused: false },
      check: checkView(),
    });
    financeApi.startDeviceSetup.mockResolvedValue(setupView("task_queued", ["done", "current"]));
    await renderPage();
    const notice = container.querySelector<HTMLElement>('[data-finance-setup-closed="disconnected"]');
    expect(notice?.getAttribute("role")).toBe("status");
    expect(notice?.textContent).toContain("Bağlantı kesildi; cihazın gönderme anahtarı iptal edildi.");
    expect(notice?.textContent).toContain(
      "Apple Ads'te bu kaynak için açtığın API kullanıcısını kaldırmak senin işindir; kaldırılana dek cihazdaki anahtar Apple Ads'te geçerli kalır.",
    );
    // The old setup no longer reads as connected.
    expect(container.querySelector("[data-finance-linked]")).toBeNull();
    expect(step("choose_device")?.getAttribute("data-step-state")).toBe("current");
    await waitFor(() => expect(step("choose_device")?.querySelectorAll('[role="radio"]').length).toBe(2));
    await act(async () => buttonIn(step("choose_device"), "Bu cihazda başlat")!.click());
    await waitFor(() =>
      expect(financeApi.startDeviceSetup).toHaveBeenCalledWith("company-1", "apple-a", { agentId: "agent-a", environmentId: "env-a" }),
    );
  });

  it("reminds about the Apple Ads user when a setup that gave Apple its key was cancelled", async () => {
    source = sourceView(APPLE_A, { displayStatus: "not_connected" });
    setup = setupView("cancelled", ["done", "done", "done", "current"], {
      providerKey: { publicKeyPem: PEM, fingerprint: FINGERPRINT, reused: false },
    });
    await renderPage();
    const notice = container.querySelector('[data-finance-setup-closed="cancelled"]');
    expect(notice?.textContent).toContain("Kurulum iptal edildi.");
    expect(notice?.textContent).toContain("Apple Ads'te bu kaynak için açtığın API kullanıcısını kaldırmak senin işindir");
    expect(step("choose_device")?.getAttribute("data-step-state")).toBe("current");
  });

  it("restarts over an open setup when the owner starts again", async () => {
    setup = setupView("keys_reported", ["done", "done", "done", "current"], {
      providerKey: { publicKeyPem: PEM, fingerprint: FINGERPRINT, reused: true },
    });
    financeApi.startDeviceSetup.mockResolvedValue(setup);
    await renderPage();
    await act(async () => buttonIn(container, "Baştan başlat")!.click());
    await waitFor(() => expect(step("choose_device")?.querySelectorAll('[role="radio"]').length).toBe(2));
    await act(async () => buttonIn(step("choose_device"), "Bu cihazda başlat")!.click());
    await waitFor(() =>
      expect(financeApi.startDeviceSetup).toHaveBeenCalledWith("company-1", "apple-a", {
        agentId: "agent-a",
        environmentId: "env-a",
        restart: true,
      }),
    );
  });

  it("re-checks a connected setup from its footer and follows the task to its result (decision 12(a))", async () => {
    source = sourceView(APPLE_A, { displayStatus: "connected" });
    const deviceKey = { keyId: "key-1", fingerprint: FINGERPRINT, state: "active" as const };
    // An old year keeps the times "25 Kas 05:08" and "26 Kas 09:30" whatever day the test runs.
    setup = setupView("connected", ["done", "done", "done", "done", "done", "done", "done"], {
      check: checkView({ at: "2020-11-25T02:08:00.000Z" }),
      deviceKey,
      run: { state: "succeeded", waitReason: null },
    });
    financeApi.recheck.mockImplementation(async () => {
      // The task waits for the Mac: the refreshed view says why.
      setup = { ...setup!, run: { state: "waiting", waitReason: "Cihaz çevrimdışı" } };
      return setup;
    });
    await renderPage();
    await waitFor(() => expect(step("check")?.textContent).toContain("Kapsam kanıtı tamam · son kontrol 25 Kas 05:08"));
    expect(container.querySelector("[data-finance-linked]")).not.toBeNull();
    expect(container.querySelector("[data-finance-last-check]")).toBeNull();
    // The check step is done and folded: the button is in the footer, next to "Baştan başlat".
    expect(buttonIn(step("check"), "Tekrar kontrol et")).toBeUndefined();
    await act(async () => buttonIn(container, "Tekrar kontrol et")!.click());
    await waitFor(() => expect(financeApi.recheck).toHaveBeenCalledWith("company-1", "setup-1"));
    await waitFor(() =>
      expect(container.querySelector('[data-finance-recheck="asked"]')?.textContent).toBe("Kontrol görevi bekliyor: Cihaz çevrimdışı"),
    );

    // The device's agent ran the check: a newer check arrived and passed.
    setup = { ...setup!, run: { state: "succeeded", waitReason: null }, check: checkView({ at: "2020-11-26T06:30:00.000Z" }) };
    await act(async () => {
      await client.invalidateQueries();
    });
    await waitFor(() =>
      expect(container.querySelector('[data-finance-recheck="passed"]')?.textContent).toBe("Kontrol geçti (26 Kas 09:30)."),
    );
    expect(container.querySelector('[data-finance-recheck="asked"]')).toBeNull();
    expect(step("check")?.textContent).toContain("son kontrol 26 Kas 09:30");
  });

  it("says a re-check task opened while its run has not shown up yet", async () => {
    source = sourceView(APPLE_A, { displayStatus: "connected" });
    setup = setupView("connected", ["done", "done", "done", "done", "done", "done", "done"], {
      check: checkView(),
      deviceKey: { keyId: "key-1", fingerprint: FINGERPRINT, state: "active" },
      run: { state: null, waitReason: null },
    });
    financeApi.recheck.mockImplementation(async () => setup);
    await renderPage();
    await act(async () => buttonIn(container, "Tekrar kontrol et")!.click());
    await waitFor(() =>
      expect(container.querySelector('[data-finance-recheck="asked"]')?.textContent).toBe(
        "Kontrol görevi açıldı; cihazın ajanı çalıştırınca sonuç burada görünür.",
      ),
    );
  });

  it("follows the re-check task's run: running, failed, or ended without a result", async () => {
    source = sourceView(APPLE_A, { displayStatus: "connected" });
    setup = setupView("connected", ["done", "done", "done", "done", "done", "done", "done"], {
      check: checkView(),
      deviceKey: { keyId: "key-1", fingerprint: FINGERPRINT, state: "active" },
      run: { state: null, waitReason: null },
    });
    financeApi.recheck.mockImplementation(async () => {
      setup = { ...setup!, run: { state: "running", waitReason: null } };
      return setup;
    });
    await renderPage();
    await act(async () => buttonIn(container, "Tekrar kontrol et")!.click());
    await waitFor(() =>
      expect(container.querySelector('[data-finance-recheck="asked"]')?.textContent).toBe("Cihazın ajanı kontrolü çalıştırıyor."),
    );

    // The run failed before the check posted anything: a blocker, said as one.
    setup = { ...setup!, run: { state: "failed", waitReason: null } };
    await act(async () => {
      await client.invalidateQueries();
    });
    await waitFor(() =>
      expect(container.querySelector('[data-finance-recheck="runFailed"] [role="alert"]')?.textContent).toBe(
        "Kontrol işi başarısız oldu; Tekrar kontrol et ile yeniden dene.",
      ),
    );

    // The run ended but no check arrived (the kit printed an error code): where to look.
    setup = { ...setup!, run: { state: "succeeded", waitReason: null } };
    await act(async () => {
      await client.invalidateQueries();
    });
    await waitFor(() =>
      expect(container.querySelector('[data-finance-recheck="noResult"]')?.textContent).toBe(
        "Kontrol görevi bitti ama sonuç gelmedi; cihazın yazdığı kod görevin yorumunda.",
      ),
    );

    // Starting over made a new setup whose own check passed: the request belonged to the old one, so no
    // "Kontrol geçti" is claimed for it.
    setup = setupView("active", ["done", "done", "done", "done", "done", "done", "current"], {
      id: "setup-2",
      check: checkView({ at: "2020-11-27T09:00:00.000Z" }),
      deviceKey: { keyId: "key-2", fingerprint: FINGERPRINT, state: "active" },
    });
    await act(async () => {
      await client.invalidateQueries();
    });
    await waitFor(() => expect(step("schedule")?.getAttribute("data-step-state")).toBe("current"));
    expect(container.querySelector("[data-finance-recheck]")).toBeNull();
    expect(buttonIn(container, "Tekrar kontrol et")).toBeDefined();
  });

  it("warns when the last check could not read Apple on an activated key, and the source keeps sending", async () => {
    source = sourceView(APPLE_A, { displayStatus: "connected" });
    setup = setupView("connected", ["done", "done", "done", "done", "done", "done", "done"], {
      check: checkView({ passed: false, code: "read_failed", readOk: false, at: "2020-11-25T02:08:00.000Z" }),
      deviceKey: { keyId: "key-1", fingerprint: FINGERPRINT, state: "active" },
    });
    await renderPage();
    await waitFor(() =>
      expect(container.querySelector('[data-finance-last-check="kept"]')?.textContent).toBe(
        "Son kontrol (25 Kas 05:08) Apple'ı okuyamadı; kaynak çalışmaya devam ediyor.",
      ),
    );
    expect(container.querySelector('[data-finance-last-check="kept"]')?.getAttribute("role")).toBe("status");
    // A warning only: still connected, and the summary does not present the failed check as the proof.
    expect(container.querySelector("[data-finance-linked]")).not.toBeNull();
    expect(step("check")?.getAttribute("data-step-state")).toBe("done");
    expect(step("check")?.textContent).not.toContain("son kontrol");
    expect(buttonIn(container, "Tekrar kontrol et")).toBeDefined();
    await act(async () => buttonIn(step("check"), "Sonuçları göster")!.click());
    expect(step("check")?.querySelector('[data-finance-check="failed"]')?.textContent).toContain("Okuma başarısız");
    // Only one way to ask again on the screen.
    expect([...container.querySelectorAll("button")].filter((button) => button.textContent?.trim() === "Tekrar kontrol et")).toHaveLength(1);
  });

  it("shows a check that stopped a sending source in its blocked step: the reason, what to fix and no Bağlı", async () => {
    // A connected setup whose re-check found a wider role: the key went back to pending, the source to setting up,
    // and the server blocks step 6 while the setup stays connected (step 7 waits for a passing check).
    source = sourceView(APPLE_A, { displayStatus: "setting_up", lastSuccessAt: "2020-11-24T02:08:00.000Z" });
    const tooBroad = checkView({ passed: false, code: "scope_too_broad", roles: ["API Account Manager"], at: "2020-11-25T02:08:00.000Z" });
    const pendingKey = { keyId: "key-1", fingerprint: FINGERPRINT, state: "pending" as const };
    setup = setupView("connected", ["done", "done", "done", "done", "done", "blocked", "waiting"], { check: tooBroad, deviceKey: pendingKey });
    financeApi.recheck.mockResolvedValue(setup);
    await renderPage();
    const stopped = () => container.querySelector<HTMLElement>('[data-finance-last-check="stopped"]');
    await waitFor(() => expect(step("check")?.querySelector('[data-finance-last-check="stopped"]')).not.toBeNull());
    expect(stopped()?.textContent).toContain(
      "Gönderim durdu: son kontrol (25 Kas 05:08) geçmedi. Apple'ın listesinde kullanıcının rolü görünmüyor: Apple Ads'te kullanıcıya bir API rolü ver ve tekrar kontrol et.",
    );
    expect(stopped()?.textContent).toContain(
      "Apple Ads'te kullanıcının erişimini düzeltip Tekrar kontrol et; kontrol geçince gönderim yeniden başlar.",
    );
    // Said once, in the step; the step's own setup-time line is not repeated.
    expect(container.querySelectorAll("[data-finance-last-check]")).toHaveLength(1);
    expect(step("check")?.textContent).not.toContain("Kontrol geçmedi:");
    expect(container.querySelector("[data-finance-linked]")).toBeNull();
    expect([...container.querySelectorAll("button")].filter((button) => button.textContent?.trim() === "Tekrar kontrol et")).toHaveLength(1);
    await act(async () => buttonIn(step("check"), "Tekrar kontrol et")!.click());
    await waitFor(() => expect(financeApi.recheck).toHaveBeenCalledWith("company-1", "setup-1"));
    await waitFor(() => expect(step("check")?.querySelector('[data-finance-recheck="asked"]')).not.toBeNull());

    // Whatever step a server marks, the stop is said once: with every step done, the note sits above the steps.
    act(() => root.unmount());
    root = createRoot(container);
    setup = setupView("connected", ["done", "done", "done", "done", "done", "done", "done"], { check: tooBroad, deviceKey: pendingKey });
    await renderPage();
    await waitFor(() => expect(stopped()).not.toBeNull());
    expect(step("check")?.querySelector("[data-finance-last-check]")).toBeNull();
    expect(container.querySelector("[data-finance-linked]")).toBeNull();
    expect(buttonIn(container, "Tekrar kontrol et")).toBeDefined();
  });

  it("says why a re-check of a connected setup could not open", async () => {
    source = sourceView(APPLE_A, { displayStatus: "connected" });
    setup = setupView("connected", ["done", "done", "done", "done", "done", "done", "done"], {
      check: checkView(),
      deviceKey: { keyId: "key-1", fingerprint: FINGERPRINT, state: "active" },
    });
    financeApi.recheck.mockRejectedValue(new ApiError("Open", 409, { error: "Open", code: "device_recheck_open" }));
    await renderPage();
    await act(async () => buttonIn(container, "Tekrar kontrol et")!.click());
    await waitFor(() =>
      expect([...container.querySelectorAll('[role="alert"]')].map((node) => node.textContent)).toContain(
        "Kontrol görevi zaten açık; cihazın ajanı çalıştırınca sonuç gelir.",
      ),
    );
    expect(container.querySelector("[data-finance-recheck]")).toBeNull();
  });

  it("shows a source in Hata with its reason instead of Bağlı or a wait (review 1a #10)", async () => {
    // A refused batch put the source in Hata while its setup reads connected.
    source = sourceView(APPLE_A, { displayStatus: "error", statusCode: "fx_rate_missing", device: deviceView() });
    setup = setupView("connected", ["done", "done", "done", "done", "done", "done", "done"], { check: checkView() });
    await renderPage();
    const error = () => container.querySelector<HTMLElement>("[data-finance-source-error]");
    await waitFor(() => expect(error()).not.toBeNull());
    expect(error()?.textContent).toBe("HataBir para biriminin kuru eksik; kur girilince eksik günler kendiliğinden dolar.");
    expect(container.querySelector("[data-finance-linked]")).toBeNull();

    // The first send was refused: the setup still waits for its first accepted batch.
    act(() => root.unmount());
    root = createRoot(container);
    setup = setupView("active", ["done", "done", "done", "done", "done", "done", "current"], { check: checkView() });
    await renderPage();
    await waitFor(() => expect(error()).not.toBeNull());
    expect(step("schedule")?.textContent).not.toContain("İlk gönderim bekleniyor…");

    // A check that stopped the key (Hata with the check's code, D2) is told once, by the check's own note.
    act(() => root.unmount());
    root = createRoot(container);
    source = sourceView(APPLE_A, { displayStatus: "error", statusCode: "scope_too_broad", device: deviceView({ keyState: "pending" }) });
    setup = setupView("connected", ["done", "done", "done", "done", "done", "blocked", "waiting"], {
      check: checkView({ passed: false, code: "scope_too_broad", roles: ["API Account Manager"] }),
      deviceKey: { keyId: "key-1", fingerprint: FINGERPRINT, state: "pending" },
    });
    await renderPage();
    await waitFor(() => expect(container.querySelector('[data-finance-last-check="stopped"]')).not.toBeNull());
    expect(error()).toBeNull();
    expect(buttonIn(step("check"), "Tekrar kontrol et")).toBeDefined();
  });

  it("marks the rules after the first failing one as not checked (review 1a #11)", async () => {
    setup = setupView("check_failed", ["done", "done", "done", "done", "done", "blocked"], {
      check: checkView({ passed: false, code: "read_failed", readOk: false, roles: ["API Account Manager"], accountCount: 0 }),
    });
    await renderPage();
    const rules = () =>
      [...step("check")!.querySelectorAll("[data-check-rule]")].map((row) => `${row.getAttribute("data-check-rule")}:${row.textContent}`);
    expect(rules()).toEqual([
      "failed:Okuma başarısız · geçmedi",
      "not_checked:Rol: API Account Manager · kontrol edilmedi",
      "not_checked:Hesap sayısı · kontrol edilmedi",
    ]);

    act(() => root.unmount());
    root = createRoot(container);
    setup = setupView("check_failed", ["done", "done", "done", "done", "done", "blocked"], {
      check: checkView({ passed: false, code: "account_count", roles: ["API Account Manager"], accountCount: 2 }),
    });
    await renderPage();
    expect(rules()).toEqual([
      "passed:Okuma: başarılı · 2 reklam kampanyası görüldü · geçti",
      "not_checked:Rol: API Account Manager · kontrol edilmedi",
      "failed:2 hesap görüldü · geçmedi",
    ]);
  });

  it("links the setup's re-check task (D8)", async () => {
    source = sourceView(APPLE_A, { displayStatus: "connected", device: deviceView() });
    setup = setupView("connected", ["done", "done", "done", "done", "done", "done", "done"], {
      check: checkView(),
      deviceKey: { keyId: "key-1", fingerprint: FINGERPRINT, state: "active" },
      recheckTask: { issueId: "issue-15", identifier: "TES-15", status: "done" },
    });
    await renderPage();
    const link = container.querySelector<HTMLAnchorElement>("[data-finance-recheck-task] a");
    expect(link?.textContent).toBe("Kontrol görevi: TES-15");
    expect(link?.getAttribute("href")).toBe("/TES/issues/TES-15");
  });

  it("follows a re-check on the setup the server answered with, from that setup's own last check (review 1a #6)", async () => {
    // The page shows an open re-setup whose new key failed its check; the server gives the task to the setup that
    // holds the working key, answers with that setup and shows it again (here the re-setup ended meanwhile).
    source = sourceView(APPLE_A, { displayStatus: "connected", device: deviceView() });
    const working = setupView("connected", ["done", "done", "done", "done", "done", "done", "done"], {
      id: "setup-1",
      check: checkView({ at: "2020-11-25T02:08:00.000Z" }),
      deviceKey: { keyId: "key-1", fingerprint: FINGERPRINT, state: "active" },
      run: { state: "queued", waitReason: null },
    });
    setup = setupView("check_failed", ["done", "done", "done", "done", "done", "blocked"], {
      id: "setup-2",
      check: checkView({ passed: false, code: "account_count", accountCount: 2, at: "2020-11-26T02:08:00.000Z" }),
      deviceKey: { keyId: "key-2", fingerprint: FINGERPRINT, state: "pending" },
    });
    financeApi.recheck.mockImplementation(async () => {
      setup = working;
      return working;
    });
    await renderPage();
    await act(async () => buttonIn(step("check"), "Tekrar kontrol et")!.click());
    await waitFor(() => expect(financeApi.recheck).toHaveBeenCalledWith("company-1", "setup-2"));
    // Read again, the page shows the answered setup: its task waits; its older passing check is not the result.
    await waitFor(() =>
      expect(container.querySelector('[data-finance-recheck="asked"]')?.textContent).toBe(
        "Kontrol görevi açıldı; cihazın ajanı çalıştırınca sonuç burada görünür.",
      ),
    );
    expect(container.querySelector('[data-finance-recheck="passed"]')).toBeNull();

    // The device's agent ran the check on that setup: its newer check is the result.
    setup = { ...working, run: { state: "succeeded", waitReason: null }, check: checkView({ at: "2020-11-27T06:30:00.000Z" }) };
    await act(async () => {
      await client.invalidateQueries();
    });
    await waitFor(() =>
      expect(container.querySelector('[data-finance-recheck="passed"]')?.textContent).toBe("Kontrol geçti (27 Kas 09:30)."),
    );
  });

  it("says the working connection keeps sending while a new setup is open (review 1a #6)", async () => {
    // The server shows the open re-setup; the earlier setup's key still sends.
    source = sourceView(APPLE_A, { displayStatus: "connected", device: deviceView(), openSetupId: "setup-1" });
    setup = setupView("task_queued", ["done", "current"], { run: { state: "queued", waitReason: null } });
    await renderPage();
    expect(container.querySelector("[data-finance-live-during-setup]")?.textContent).toBe(
      "Şu anki bağlantı çalışmaya devam ediyor: yeni kurulumun anahtarı kontrolü geçene dek cihaz önceki anahtarla gönderir.",
    );
    expect(step("device_setup")?.getAttribute("data-step-state")).toBe("current");
  });

  it("names a setup the kit could not finish because the Apple key serves another source", async () => {
    setup = setupView("failed", ["done", "blocked"], { failureCode: "device_provider_key_in_use", run: { state: "succeeded", waitReason: null } });
    await renderPage();
    expect(step("device_setup")?.querySelector('[role="alert"]')?.textContent).toBe(
      "Bu Apple anahtarı bu şirkette başka bir kaynakta kullanılıyor. Bir Mac yalnız bir Apple Ads kaynağına bağlanır.",
    );
  });

  it("sends a key-entry source to its key flow", async () => {
    source = sourceView({ id: "adapty-a", name: "Adapty · Örnek uygulama A", service: "adapty", mode: "server_pull" });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={["/TES/finance/sources/adapty-a/device-setup"]}>
            <Routes>
              <Route path="/:companyPrefix/finance/sources/:sourceId/device-setup" element={<SourceDeviceFlowPage />} />
              <Route path="*" element={<p>other page</p>} />
            </Routes>
            <LocationProbe />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await waitFor(() => expect(location).toBe("/TES/finance/sources/adapty-a/connect"));
  });
});
