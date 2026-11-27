// @vitest-environment jsdom
import { act, createElement, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  AGENT_INTEGRATION_CATALOG,
  AGENT_INTEGRATION_NO_AUTO_TEST_MESSAGE,
  agentIntegrationEntryFromDefinition,
  getAgentIntegration,
  type AgentIntegrationCatalogEntry,
  type AgentIntegrationGrantView,
  type AgentIntegrationKey,
  type AgentIntegrationState,
  type AgentIntegrationsResponse,
  type CompanyIntegrationDefinitionView,
} from "@paperclipai/shared";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  catalog: vi.fn(),
  catalogForCompany: vi.fn(),
  listForAgent: vi.fn(),
  listForCompany: vi.fn(),
  brief: vi.fn(),
  events: vi.fn(),
  grant: vi.fn(),
  test: vi.fn(),
  rotate: vi.fn(),
  revoke: vi.fn(),
  definitions: vi.fn(),
  createDefinition: vi.fn(),
  updateDefinition: vi.fn(),
  archiveDefinition: vi.fn(),
}));
const pushToast = vi.hoisted(() => vi.fn());

vi.mock("../../../api/agentIntegrations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../api/agentIntegrations")>();
  return { ...actual, agentIntegrationsApi: api };
});
vi.mock("../../../context/ToastContext", () => ({ useToastActions: () => ({ pushToast }) }));
// Render the company-aware Link as a plain anchor so no router is needed.
vi.mock("@/lib/router", () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => createElement("a", { href: to, ...rest }, children),
}));

import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { AgentPermissionsTab } from "./AgentPermissionsTab";
import { CredentialField } from "./CredentialField";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The definition form's checkboxes measure themselves; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const DAY = 24 * 60 * 60 * 1000;

/** A company-defined system ("Başka bir sistem tanımla") as the server returns it. */
const SENTRY: CompanyIntegrationDefinitionView = {
  id: "def-sentry",
  companyId: "company-1",
  key: "custom-sentry",
  name: "Sentry",
  description: "Hata kayıtlarını okumak.",
  envVars: [
    { name: "SENTRY_AUTH_TOKEN", label: { tr: "Erişim anahtarı", en: "Auth token" }, secret: true, required: true },
    { name: "SENTRY_REGION", label: { tr: "Bölge", en: "Region" }, secret: false, required: false },
  ],
  instructions: { tr: ["sentry.io'da Auth Tokens sayfasını aç."], en: [] },
  recommendedLimits: { allowed: [{ tr: "Hata kayıtlarını okuma", en: "Reading events" }], needsDecision: [] },
  renewDays: 90,
  createdByUserId: "user-1",
  archivedAt: null,
  createdAt: "2026-11-26T09:00:00.000Z",
  updatedAt: "2026-11-26T09:00:00.000Z",
  agents: [],
};
const SENTRY_ENTRY = agentIntegrationEntryFromDefinition(SENTRY);

function entryOf(key: AgentIntegrationKey): AgentIntegrationCatalogEntry {
  return key === SENTRY_ENTRY.key ? SENTRY_ENTRY : getAgentIntegration(key)!;
}

function grant(key: AgentIntegrationKey, overrides: Partial<AgentIntegrationGrantView> = {}): AgentIntegrationGrantView {
  const entry = entryOf(key);
  return {
    id: `grant-${key}`,
    agentId: "agent-1",
    integrationKey: key,
    status: "connected",
    limits: { allowed: ["Kayıtları okuyabilir."], needsDecision: ["Silme için önce karar kartı açar."] },
    envVars: entry.envVars.map((envVar) => ({ name: envVar.name, secret: envVar.secret, required: envVar.required, inAgentEnv: true })),
    expiresAt: null,
    lastCheckedAt: null,
    lastCheckOk: null,
    lastCheckMessage: null,
    lastCheckCode: null,
    lastCheckParams: null,
    grantedBy: { userId: "user-1", name: "Deniz" },
    createdAt: "2026-11-02T09:00:00.000Z",
    updatedAt: "2026-11-02T09:00:00.000Z",
    ...overrides,
  };
}

function state(key: AgentIntegrationKey, overrides: Partial<AgentIntegrationState> = {}): AgentIntegrationState {
  return {
    ...entryOf(key),
    status: "not_connected",
    statusMessage: null,
    statusCode: null,
    statusParams: null,
    grant: null,
    unmanagedEnvVars: [],
    ...overrides,
  };
}

const BRIEF_TEXT =
  "## Yetkilerin\n\nPaperclip bu özeti her çalışmada yetkilerinden yeniden oluşturur.\n\n- DigitalOcean (bağlı) · ortam değişkeni: DIGITALOCEAN_ACCESS_TOKEN" +
  // The run text's second part: the active rules of the agent's room.
  "\n\n## Odanın kalıcı kuralları\n\nPaperclip bu listeyi her çalışmada odanın açık kurallarından yeniden oluşturur.\n\n" +
  "### Teknoloji\n- Sunucu güncellemeleri izinli saat penceresinde yapılır.";

function fixture(overrides: Partial<AgentIntegrationsResponse> = {}): AgentIntegrationsResponse {
  const now = Date.now();
  return {
    companyId: "company-1",
    agentId: "agent-1",
    agentName: "Test Ajanı",
    canManage: true,
    ...overrides,
    integrations: overrides.integrations ?? AGENT_INTEGRATION_CATALOG.map((entry) => {
      if (entry.key === "digitalocean") {
        return state("digitalocean", {
          status: "connected",
          grant: grant("digitalocean", {
            expiresAt: new Date(now + 64 * DAY).toISOString(),
            lastCheckedAt: new Date(now - 60_000).toISOString(),
            lastCheckOk: true,
            lastCheckMessage: "DigitalOcean anahtarı çalışıyor.",
          }),
        });
      }
      if (entry.key === "github") {
        return state("github", {
          status: "connected",
          grant: grant("github", { lastCheckMessage: AGENT_INTEGRATION_NO_AUTO_TEST_MESSAGE }),
        });
      }
      if (entry.key === "firebase") {
        return state("firebase", {
          status: "error",
          grant: grant("firebase", {
            status: "error",
            lastCheckedAt: new Date(now - DAY).toISOString(),
            lastCheckOk: false,
            lastCheckMessage: "Firebase anahtarı kabul etmedi.",
          }),
        });
      }
      return state(entry.key);
    }),
  };
}

let container: HTMLDivElement;
let root: Root;

async function flush() {
  for (let index = 0; index < 6; index += 1) {
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
  }
}

async function render(agentStatus: string | null = "idle") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <AgentPermissionsTab agentId="agent-1" agentStatus={agentStatus} />
      </QueryClientProvider>,
    );
  });
  await flush();
  return client;
}

/** The list response with one system replaced, as the server returns it after a change. */
function withState(response: AgentIntegrationsResponse, next: AgentIntegrationState): AgentIntegrationsResponse {
  return { ...response, integrations: response.integrations.map((item) => (item.key === next.key ? next : item)) };
}

async function pressEscape() {
  await act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
  await flush();
}

function buttons(scope: ParentNode = document.body) {
  return [...scope.querySelectorAll("button")];
}

function button(text: string, scope: ParentNode = document.body) {
  const found = buttons(scope).find((item) => item.textContent?.trim() === text || item.getAttribute("aria-label") === text);
  if (!found) throw new Error(`button "${text}" not found`);
  return found;
}

function card(name: string) {
  const found = [...document.querySelectorAll("article")].find((item) => item.querySelector("h4")?.textContent === name);
  if (!found) throw new Error(`card "${name}" not found`);
  return found;
}

function dialog() {
  return document.querySelector<HTMLElement>("[role=dialog], [role=alertdialog]");
}

async function click(element: Element) {
  await act(async () => {
    (element as HTMLElement).click();
  });
  await flush();
}

async function typeInto(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeAll(async () => {
  await i18n.changeLanguage("tr");
});

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  for (const mock of Object.values(api)) mock.mockReset();
  pushToast.mockReset();
  api.listForAgent.mockResolvedValue(fixture());
  api.events.mockResolvedValue([]);
  api.brief.mockResolvedValue({ companyId: "company-1", agentId: "agent-1", agentName: "Test Ajanı", text: BRIEF_TEXT, systems: 1 });
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  document.body.innerHTML = "";
});

describe("AgentPermissionsTab", () => {
  it("shows the summary, one card per system and the agent's permission summary", async () => {
    await render();

    expect(api.listForAgent).toHaveBeenCalledWith("agent-1");
    expect(api.brief).toHaveBeenCalledWith("agent-1");
    expect(api.events).toHaveBeenCalledWith("agent-1");
    const text = document.body.textContent ?? "";
    expect(text).toContain("Bu ajanın yetkileri");
    expect(text).toContain("2 bağlı");
    expect(text).toContain("5 bağlı değil");
    expect(text).toContain("1 sorunlu");
    expect(document.querySelectorAll("article")).toHaveLength(AGENT_INTEGRATION_CATALOG.length);

    const digitalocean = card("DigitalOcean");
    expect(digitalocean.textContent).toContain("Bağlı");
    expect(digitalocean.textContent).toContain("karar ister");
    expect(digitalocean.textContent).toContain("Ekleyen: Deniz");
    expect(digitalocean.textContent).toMatch(/bugün \d{2}[.:]\d{2} · başarılı/);
    expect(digitalocean.textContent).toContain("64 gün kaldı");
    expect(digitalocean.textContent).toContain("90 günde bir yenilenir");

    const firebase = card("Firebase");
    expect(firebase.textContent).toContain("Hata");
    // The provider's words appear once (reason line), not again under "Son kontrol".
    expect(firebase.textContent?.split("Firebase anahtarı kabul etmedi.")).toHaveLength(2);
    // The first card is the one with a problem.
    expect(document.querySelector("article h4")?.textContent).toBe("Firebase");

    // Systems without a key cannot be tested or renewed.
    const github = card("GitHub");
    expect(buttons(github).map((item) => item.textContent)).toEqual(["Yetkiyi kaldır"]);
    expect(buttons(card("Cloudflare")).map((item) => item.textContent)).toEqual(["Yetki ver", "Ayrıntı"]);

    // A neutral title: the run text holds the permission summary and the room rules.
    expect(text).toContain("Ajanın her çalışmada aldığı özet");
    // The summary is the server's text, exactly what every run gets; it is no longer a preview.
    // Each part has its own labelled box; together they hold the text word for word.
    const briefBoxes = [...document.querySelectorAll("pre")];
    expect(briefBoxes.map((item) => item.textContent).join("\n\n")).toBe(BRIEF_TEXT);
    expect(briefBoxes.map((item) => document.getElementById(item.getAttribute("aria-labelledby") ?? "")?.textContent))
      .toEqual(["Yetki özeti", "Oda kuralları"]);
    expect(text).not.toContain("Önizleme");
    expect(text).not.toContain("gönderilmiyor");
    // Permission changes are logged against the agent's record, so the link scopes by entity.
    const activityLink = [...document.querySelectorAll("a")].find((item) => item.textContent === "Etkinlikte gör");
    expect(activityLink?.getAttribute("href")).toBe("/activity?entityType=agent&entityId=agent-1&action=agent.");
    expect(text).toContain("gizli · yalnız bu ajan");
  });

  it("tests a connection and shows the result on the card", async () => {
    const tested = state("digitalocean", {
      status: "connected",
      grant: grant("digitalocean", { lastCheckedAt: new Date().toISOString(), lastCheckOk: true }),
    });
    api.test.mockImplementation(async () => {
      api.listForAgent.mockResolvedValue(withState(fixture(), tested));
      return tested;
    });
    await render();

    const testButton = button("Bağlantıyı dene", card("DigitalOcean"));
    expect(testButton.getAttribute("aria-label")).toBe("Bağlantıyı dene: DigitalOcean");
    await click(testButton);

    expect(api.test).toHaveBeenCalledWith("grant-digitalocean");
    const status = card("DigitalOcean").querySelector("[role=status]");
    expect(status?.textContent).toMatch(/Bağlantı denendi · \d{2}[.:]\d{2} · başarılı/);
  });

  it("drops the inline test result once a renewal checked the key again", async () => {
    const firstCheck = new Date(Date.now() - 5 * 60_000).toISOString();
    const secondCheck = new Date().toISOString();
    const testedAt = (at: string) =>
      state("digitalocean", { status: "connected", grant: grant("digitalocean", { lastCheckedAt: at, lastCheckOk: true }) });
    api.test
      .mockImplementationOnce(async () => {
        api.listForAgent.mockResolvedValue(withState(fixture(), testedAt(firstCheck)));
        return testedAt(firstCheck);
      })
      .mockImplementationOnce(async () => {
        api.listForAgent.mockResolvedValue(withState(fixture(), testedAt(secondCheck)));
        return testedAt(secondCheck);
      });
    api.rotate.mockResolvedValue(state("digitalocean", { status: "partial", grant: grant("digitalocean", { status: "partial" }) }));
    await render();

    await click(button("Bağlantıyı dene", card("DigitalOcean")));
    expect(card("DigitalOcean").querySelector("[role=status]")?.textContent).toContain("Bağlantı denendi");

    await click(button("Anahtarı yenile", card("DigitalOcean")));
    await typeInto(dialog()!.querySelector<HTMLInputElement>("input[type=password]")!, "do-new-value");
    await click(button("Anahtarı yenile", dialog()!));
    expect(api.test).toHaveBeenCalledTimes(2);
    await click(button("Bitti"));

    expect(card("DigitalOcean").querySelector("[role=status]")).toBeNull();
    expect(card("DigitalOcean").textContent).toMatch(/Son kontrol.*başarılı/);
  });

  it("gives a permission through the four steps, tests it and forgets the key", async () => {
    const cloudflare = getAgentIntegration("cloudflare")!;
    api.grant.mockResolvedValue(state("cloudflare", { status: "partial", grant: grant("cloudflare", { status: "partial" }) }));
    api.test.mockResolvedValue(
      state("cloudflare", {
        status: "connected",
        grant: grant("cloudflare", { lastCheckedAt: new Date().toISOString(), lastCheckOk: true }),
      }),
    );
    await render();

    await click(button("Yetki ver", card("Cloudflare")));
    expect(dialog()?.textContent).toContain("Cloudflare yetkisi ver");
    expect(dialog()?.textContent).toContain(cloudflare.instructions.tr[0]!);
    expect(dialog()?.querySelector("[aria-current=step]")?.textContent).toContain("Talimat");

    await click(button("Devam"));
    const tokenInput = dialog()!.querySelector<HTMLInputElement>("input[type=password]");
    expect(tokenInput).not.toBeNull();

    // An empty key keeps the wizard on step 2 and says why.
    await click(button("Devam"));
    expect(dialog()?.textContent).toContain("Bu alan gerekli.");
    expect(dialog()?.querySelector("[aria-current=step]")?.textContent).toContain("Anahtar");

    await typeInto(tokenInput!, "  cf-test-value  ");
    await click(button("Göster"));
    expect(tokenInput!.type).toBe("text");
    await click(button("Devam"));

    const limitBoxes = [...dialog()!.querySelectorAll<HTMLTextAreaElement>("fieldset textarea")];
    expect(limitBoxes.map((box) => box.value)).toEqual([
      ...cloudflare.recommendedLimits.allowed.map((item) => item.tr),
      ...cloudflare.recommendedLimits.needsDecision.map((item) => item.tr),
    ]);

    await click(button("Devam"));
    expect(dialog()?.textContent).toContain("CLOUDFLARE_API_TOKEN · gizli");
    expect(dialog()?.textContent).toContain("1 izinli · 1 karar ister");

    await click(button("Kaydet ve dene"));

    expect(api.grant).toHaveBeenCalledWith("agent-1", "cloudflare", {
      credentials: { CLOUDFLARE_API_TOKEN: "cf-test-value" },
      limits: {
        allowed: [cloudflare.recommendedLimits.allowed[0]!.tr],
        needsDecision: [cloudflare.recommendedLimits.needsDecision[0]!.tr],
      },
    });
    expect(api.test).toHaveBeenCalledWith("grant-cloudflare");
    expect(dialog()?.textContent).toContain("Yetki kaydedildi.");
    expect(dialog()?.textContent).toContain("Bağlantı başarılı");
    expect(document.body.innerHTML).not.toContain("cf-test-value");

    await click(button("Bitti"));
    expect(dialog()).toBeNull();
  });

  it("clears the key after a refused save and points back to the key step", async () => {
    api.grant.mockRejectedValue(new ApiError("exists", 409, { error: "exists", code: "agent_integration_exists" }));
    await render();

    await click(button("Yetki ver", card("Cloudflare")));
    await click(button("Devam"));
    await typeInto(dialog()!.querySelector<HTMLInputElement>("input[type=password]")!, "cf-test-value");
    await click(button("Devam"));
    await click(button("Devam"));
    await click(button("Kaydet ve dene"));

    expect(api.test).not.toHaveBeenCalled();
    expect(dialog()?.querySelector("[role=alert]")?.textContent).toContain("Bu ajanda bu sistemin yetkisi zaten var");
    expect(document.body.innerHTML).not.toContain("cf-test-value");
    expect(button("Kaydet ve dene").disabled).toBe(true);

    await click(button("Anahtar adımına dön"));
    expect(dialog()?.textContent).toContain("Güvenlik için anahtar alanları temizlendi");
    expect(dialog()!.querySelector<HTMLInputElement>("input[type=password]")?.value).toBe("");
  });

  it("grants a system without a key from the picker, with its note and no key form", async () => {
    api.grant.mockResolvedValue(
      state("adapty", { status: "connected", grant: grant("adapty", { lastCheckMessage: AGENT_INTEGRATION_NO_AUTO_TEST_MESSAGE }) }),
    );
    await render();

    await click(button("Yetki ekle"));
    const picker = dialog()!;
    expect(picker.textContent).toContain("Bu ajanda henüz olmayan sistemler.");
    expect(buttons(picker).filter((item) => item.textContent === "Seç")).toHaveLength(5);

    await click(button("Seç: Adapty"));
    expect(dialog()?.textContent).toContain("Adapty yetkisi ver");
    await click(button("Devam"));
    expect(dialog()?.textContent).toContain("Anahtar gerekmez");
    expect(dialog()?.textContent).toContain("Cihazdaki oturum");
    expect(dialog()!.querySelector("input")).toBeNull();
    await click(button("Devam"));
    await click(button("Devam"));
    expect(dialog()?.textContent).toContain("Anahtar saklanmaz");

    await click(button("Yetkiyi ver"));
    expect(api.grant).toHaveBeenCalledWith("agent-1", "adapty", expect.objectContaining({ credentials: {} }));
    expect(api.test).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain("Yetki kaydedildi.");
  });

  it("removes a permission only after the confirmation", async () => {
    api.revoke.mockResolvedValue({ integration: state("github"), message: "İzin kaldırıldı." });
    await render();

    await click(button("Yetkiyi kaldır", card("GitHub")));
    const confirm = document.querySelector("[role=alertdialog]")!;
    expect(confirm.textContent).toContain("GitHub yetkisi kaldırılsın mı?");
    expect(api.revoke).not.toHaveBeenCalled();

    await click(button("Yetkiyi kaldır", confirm));
    expect(api.revoke).toHaveBeenCalledWith("grant-github");
    expect(pushToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Yetki kaldırıldı. Erişimi sistemin kendi tarafında da kapat.", tone: "success" }),
    );
    expect(document.querySelector("[role=alertdialog]")).toBeNull();
  });

  it("renews a key with only the changed values", async () => {
    api.rotate.mockResolvedValue(state("firebase", { status: "connected", grant: grant("firebase") }));
    await render();

    await click(button("Anahtarı yenile", card("Firebase")));
    const renew = dialog()!;
    expect(renew.textContent).toContain("Firebase anahtarını yenile");
    expect(button("Anahtarı yenile", renew).disabled).toBe(true);

    await typeInto(renew.querySelector<HTMLInputElement>("input[type=text]")!, "project-2");
    await click(button("Anahtarı yenile", renew));

    expect(api.rotate).toHaveBeenCalledWith("grant-firebase", { credentials: { FIREBASE_PROJECT_ID: "project-2" } });
    expect(api.test).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain("Anahtar yenilendi.");
  });

  it("explains when the person may not see permissions", async () => {
    api.listForAgent.mockRejectedValue(new ApiError("Company owner or admin access required", 403, { error: "x" }));
    await render();

    expect(document.querySelector("[role=alert]")?.textContent).toContain(
      "Buna iznin yok. Yetkileri şirket üyeleri görür; yalnız şirket sahibi ve yöneticileri değiştirir.",
    );
    expect(buttons().map((item) => item.textContent)).not.toContain("Yeniden dene");
  });

  it("does not offer new permissions for a closed agent", async () => {
    await render("terminated");

    expect(button("Yetki ekle").disabled).toBe(true);
    expect(button("Yetki ver", card("Cloudflare")).disabled).toBe(true);
    expect(document.body.textContent).toContain("Bu ajan kapatıldı; yeni yetki verilemez.");
  });

  it("names the system in every card action for screen readers", async () => {
    await render();

    expect(button("Yetki ver", card("Cloudflare")).getAttribute("aria-label")).toBe("Yetki ver: Cloudflare");
    expect(button("Ayrıntı", card("Cloudflare")).getAttribute("aria-label")).toBe("Ayrıntı: Cloudflare");
    expect(button("Anahtarı yenile", card("Firebase")).getAttribute("aria-label")).toBe("Anahtarı yenile: Firebase");
    expect(button("Yetkiyi kaldır", card("GitHub")).getAttribute("aria-label")).toBe("Yetkiyi kaldır: GitHub");
  });

  it("returns the focus to the button that opened a dialog", async () => {
    await render();

    // Wizard from a card, closed with Cancel.
    const grantButton = button("Yetki ver", card("Cloudflare"));
    await click(grantButton);
    expect(dialog()?.contains(document.activeElement)).toBe(true);
    await click(button("Vazgeç", dialog()!));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(grantButton);

    // Renewal closed with Esc.
    const renewButton = button("Anahtarı yenile", card("Firebase"));
    await click(renewButton);
    await pressEscape();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(renewButton);

    // Removal confirm closed with Esc.
    const revokeButton = button("Yetkiyi kaldır", card("GitHub"));
    await click(revokeButton);
    expect(document.querySelector("[role=alertdialog]")).not.toBeNull();
    await pressEscape();
    expect(document.querySelector("[role=alertdialog]")).toBeNull();
    expect(document.activeElement).toBe(revokeButton);
  });

  it("returns the focus to 'Yetki ekle' from the picker, and leaves it in the wizard when one opens", async () => {
    await render();
    const addButton = button("Yetki ekle");

    await click(addButton);
    expect(dialog()?.textContent).toContain("Bu ajanda henüz olmayan sistemler.");
    await pressEscape();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(addButton);

    await click(addButton);
    await click(button("Seç: AppsFlyer"));
    const wizard = dialog()!;
    expect(wizard.textContent).toContain("AppsFlyer yetkisi ver");
    expect(wizard.contains(document.activeElement)).toBe(true);

    // The picker's button is gone, so closing the wizard lands on "Yetki ekle".
    await click(button("Vazgeç", wizard));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(addButton);
  });

  it("asks for a refused renewal's cleared key again before it can be sent", async () => {
    const firebase = getAgentIntegration("firebase")!;
    const jsonVar = firebase.envVars.find((envVar) => envVar.secret)!;
    api.rotate
      .mockRejectedValueOnce(new ApiError("Agent configuration changed while saving", 409, { error: "x" }))
      .mockResolvedValueOnce(state("firebase", { status: "connected", grant: grant("firebase") }));
    await render();

    await click(button("Anahtarı yenile", card("Firebase")));
    const renew = dialog()!;
    await typeInto(renew.querySelector<HTMLInputElement>("input[type=text]")!, "project-2");
    await typeInto(renew.querySelector<HTMLTextAreaElement>("textarea")!, '{"key":"svc-secret-1"}');
    await click(button("Anahtarı yenile", renew));

    expect(api.rotate).toHaveBeenCalledTimes(1);
    const alert = renew.querySelector("[role=alert]");
    expect(alert?.textContent).toContain("Ajanın ayarları bu sırada değişti; sayfayı yenileyip tekrar dene.");
    expect(renew.textContent).toContain("Güvenlik için anahtar alanları temizlendi; yeniden yapıştır.");
    expect(document.body.innerHTML).not.toContain("svc-secret-1");
    // The project ID is kept, the service-account file is not: no second request with only the ID.
    expect(renew.querySelector<HTMLInputElement>("input[type=text]")?.value).toBe("project-2");
    expect(renew.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("");
    expect(renew.textContent).toContain("Bu alan gerekli.");
    expect(button("Anahtarı yenile", renew).disabled).toBe(true);

    await typeInto(renew.querySelector<HTMLTextAreaElement>("textarea")!, '{"key":"svc-secret-2"}');
    expect(button("Anahtarı yenile", renew).disabled).toBe(false);
    await click(button("Anahtarı yenile", renew));

    expect(api.rotate).toHaveBeenLastCalledWith("grant-firebase", {
      credentials: { FIREBASE_PROJECT_ID: "project-2", [jsonVar.name]: '{"key":"svc-secret-2"}' },
    });
    expect(dialog()?.textContent).toContain("Anahtar yenilendi.");
  });

  it("does not close while a save runs", async () => {
    api.grant.mockReturnValue(new Promise(() => {}));
    await render();

    await click(button("Yetki ver", card("Adapty")));
    await click(button("Devam"));
    await click(button("Devam"));
    await click(button("Devam"));
    await click(button("Yetkiyi ver"));
    expect(dialog()?.textContent).toContain("Kaydediliyor…");

    await pressEscape();
    expect(dialog()).not.toBeNull();
    expect(buttons(dialog()!).some((item) => item.textContent === "Close")).toBe(false);
  });

  it("keeps the cards when a background refresh fails", async () => {
    const client = await render();
    api.listForAgent.mockRejectedValue(new ApiError("Server down", 500, { error: "Server down" }));

    await act(async () => {
      await client.invalidateQueries({ queryKey: ["agent-integrations", "agent", "agent-1"] });
    });
    await flush();

    expect(card("DigitalOcean")).toBeTruthy();
    const alert = document.querySelector("[role=alert]");
    expect(alert?.textContent).toContain("Yetkiler yenilenemedi; gösterilen bilgiler eski olabilir.");

    api.listForAgent.mockResolvedValue(fixture());
    await click(button("Yeniden dene", alert!));
    expect(document.body.textContent).not.toContain("Yetkiler yenilenemedi");
  });

  it("moves a limit line to the other list in step 3", async () => {
    const cloudflare = getAgentIntegration("cloudflare")!;
    api.grant.mockResolvedValue(state("cloudflare", { status: "partial", grant: grant("cloudflare", { status: "partial" }) }));
    api.test.mockResolvedValue(state("cloudflare", { status: "partial", grant: grant("cloudflare", { status: "partial" }) }));
    await render();

    await click(button("Yetki ver", card("Cloudflare")));
    await click(button("Devam"));
    await typeInto(dialog()!.querySelector<HTMLInputElement>("input[type=password]")!, "cf-test-value");
    await click(button("Devam"));

    const [allowedList, decisionList] = [...dialog()!.querySelectorAll("fieldset")];
    expect(allowedList!.querySelectorAll("textarea")).toHaveLength(1);
    await click(button("Şu listeye taşı: Önce karar isteyenler · satır 1", allowedList));

    const [allowedAfter, decisionAfter] = [...dialog()!.querySelectorAll("fieldset")];
    expect(allowedAfter!.querySelectorAll("textarea")).toHaveLength(0);
    expect([...decisionAfter!.querySelectorAll("textarea")].map((box) => box.value)).toEqual([
      cloudflare.recommendedLimits.needsDecision[0]!.tr,
      cloudflare.recommendedLimits.allowed[0]!.tr,
    ]);
    // The moved line keeps the focus in its new list.
    expect(document.activeElement).toBe(decisionAfter!.querySelectorAll("textarea")[1]);
    expect(decisionList).toBe(decisionAfter);

    await click(button("Devam"));
    await click(button("Kaydet ve dene"));
    expect(api.grant).toHaveBeenCalledWith("agent-1", "cloudflare", {
      credentials: { CLOUDFLARE_API_TOKEN: "cf-test-value" },
      limits: {
        allowed: [],
        needsDecision: [cloudflare.recommendedLimits.needsDecision[0]!.tr, cloudflare.recommendedLimits.allowed[0]!.tr],
      },
    });
  });

  it("shows the summary's empty state when the agent holds no permission", async () => {
    api.brief.mockResolvedValue({ companyId: "company-1", agentId: "agent-1", agentName: "Test Ajanı", text: null, systems: 0 });
    await render();

    expect(document.querySelector("pre")).toBeNull();
    expect(document.body.textContent).toContain("Bu ajanın yetkisi yok, uyacağı açık bir oda kuralı da yok; çalışmalarına bir şey eklenmez.");
  });

  it("lets a member who is not owner or admin only look", async () => {
    api.listForAgent.mockResolvedValue(fixture({ canManage: false }));
    await render();

    expect(buttons().map((item) => item.textContent)).not.toContain("Yetki ekle");
    expect(document.body.textContent).toContain("Yetkileri yalnız şirket sahibi ve yöneticileri verir ve değiştirir; sen yalnız görebilirsin.");
    expect(buttons(card("DigitalOcean")).map((item) => item.textContent)).toEqual([]);
    expect(buttons(card("Cloudflare")).map((item) => item.textContent)).toEqual(["Ayrıntı"]);
  });

  it("shows a provider's check message in the person's language from its code", async () => {
    const failing = state("digitalocean", {
      status: "error",
      grant: grant("digitalocean", {
        status: "error",
        lastCheckedAt: new Date().toISOString(),
        lastCheckOk: false,
        lastCheckMessage: "DigitalOcean anahtarı kabul etmedi (HTTP 401): anahtar yanlış, silinmiş veya süresi dolmuş.",
        lastCheckCode: "provider_rejected",
        lastCheckParams: { system: "DigitalOcean", status: 401 },
      }),
    });
    api.listForAgent.mockResolvedValue(withState(fixture(), failing));
    await i18n.changeLanguage("en");
    try {
      await render();
      const text = card("DigitalOcean").textContent ?? "";
      expect(text).toContain("DigitalOcean did not accept the key (HTTP 401): it is wrong, deleted or expired.");
      expect(text).not.toContain("kabul etmedi");
      // Shown once: in the reason line, not again under "Last check".
      expect(text.split("did not accept the key")).toHaveLength(2);
      expect(document.body.textContent).toContain("The agent gets the text in Turkish.");
    } finally {
      await i18n.changeLanguage("tr");
    }
  });

  it("defines a system that is not in the list and goes straight on to give it", async () => {
    const created = { ...SENTRY };
    api.createDefinition.mockImplementation(async () => {
      api.listForAgent.mockResolvedValue(
        fixture({ integrations: [...fixture().integrations, state(SENTRY_ENTRY.key)] }),
      );
      return created;
    });
    await render();

    await click(button("Yetki ekle"));
    await click(button("Başka bir sistem tanımla"));
    const form = dialog()!;
    expect(form.textContent).toContain("Başka bir sistem tanımla");
    expect(form.querySelector("input[type=password]")).toBeNull();

    // Saving with problems marks them and sends nothing.
    await click(button("Tanımla ve yetki ver", form));
    expect(api.createDefinition).not.toHaveBeenCalled();
    expect(form.textContent).toContain("Sistemin adını yaz.");

    const [nameInput, variableInput] = [...form.querySelectorAll<HTMLInputElement>("input")];
    await typeInto(nameInput!, "Sentry");
    await typeInto(variableInput!, "digitalocean access token");
    await click(button("Tanımla ve yetki ver", form));
    expect(api.createDefinition).not.toHaveBeenCalled();
    expect(form.textContent).toContain("Bu ad başka bir sistemde kullanılıyor: DigitalOcean.");

    await typeInto(variableInput!, "sentry auth token");
    expect(variableInput!.value).toBe("SENTRY_AUTH_TOKEN");
    const [purpose, , , allowed] = [...form.querySelectorAll<HTMLTextAreaElement>("textarea")];
    await typeInto(purpose!, "Hata kayıtlarını okumak.");
    await typeInto(allowed!, "Hata kayıtlarını okuma");
    await click(button("Tanımla ve yetki ver", form));

    expect(api.createDefinition).toHaveBeenCalledWith("company-1", {
      name: "Sentry",
      description: "Hata kayıtlarını okumak.",
      envVars: [{ name: "SENTRY_AUTH_TOKEN", secret: true, required: true }],
      instructions: { tr: [], en: [] },
      recommendedLimits: { allowed: [{ tr: "Hata kayıtlarını okuma", en: "" }], needsDecision: [] },
      renewDays: 90,
    });
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ tone: "success" }));
    expect(dialog()?.textContent).toContain("Sentry yetkisi ver");
  });

  it("gives a company system: optional variables may stay empty and the check calls no provider", async () => {
    api.listForAgent.mockResolvedValue(fixture({ integrations: [...fixture().integrations, state(SENTRY_ENTRY.key)] }));
    api.grant.mockResolvedValue(state(SENTRY_ENTRY.key, { status: "connected", grant: grant(SENTRY_ENTRY.key) }));
    api.test.mockResolvedValue(
      state(SENTRY_ENTRY.key, {
        status: "connected",
        grant: grant(SENTRY_ENTRY.key, {
          lastCheckedAt: new Date().toISOString(),
          lastCheckOk: true,
          lastCheckMessage: "Gerekli değişkenler ajanın ortamında; sistemin kendisi denenmedi.",
          lastCheckCode: "bindings_ok",
        }),
      }),
    );
    await render();

    const sentryCard = card("Sentry");
    expect(sentryCard.textContent).toContain("Şirket tanımı");
    await click(button("Yetki ver", sentryCard));
    expect(dialog()?.textContent).toContain("sentry.io'da Auth Tokens sayfasını aç.");
    // The last step checks variables; it is not a connection test.
    const steps = dialog()!.querySelector("ol[aria-label='Adımlar']")!;
    expect(steps.textContent).toContain("Kontrol");
    expect(steps.textContent).toContain("değişken kontrolü");
    expect(steps.textContent).not.toContain("bağlantı testi");
    await click(button("Devam"));
    expect(dialog()?.textContent).toContain("İsteğe bağlı; boş bırakabilirsin.");
    await typeInto(dialog()!.querySelector<HTMLInputElement>("input[type=password]")!, "sntrys-value");
    await click(button("Devam"));
    await click(button("Devam"));
    expect(dialog()?.textContent).toContain("SENTRY_REGION · boş bırakıldı");
    expect(dialog()?.textContent).toContain("sistemin kendisi denenmez");

    await click(button("Kaydet ve kontrol et"));
    expect(api.grant).toHaveBeenCalledWith("agent-1", "custom-sentry", {
      credentials: { SENTRY_AUTH_TOKEN: "sntrys-value" },
      limits: { allowed: ["Hata kayıtlarını okuma"], needsDecision: [] },
    });
    expect(api.test).toHaveBeenCalledWith("grant-custom-sentry");
    expect(dialog()?.textContent).toContain("Değişkenler yerinde");
    expect(dialog()?.textContent).toContain("Gerekli değişkenler ajanın ortamında; sistemin kendisi denenmedi.");
    expect(document.body.innerHTML).not.toContain("sntrys-value");
  });

  it("says a missing variable of a company system once and reports its check as a variable check", async () => {
    const missingToken = (checkedAt: string | null) =>
      state(SENTRY_ENTRY.key, {
        status: "error",
        statusCode: "missing_env",
        statusParams: { names: "SENTRY_AUTH_TOKEN" },
        grant: grant(SENTRY_ENTRY.key, {
          status: "error",
          envVars: [
            { name: "SENTRY_AUTH_TOKEN", secret: true, required: true, inAgentEnv: false },
            { name: "SENTRY_REGION", secret: false, required: false, inAgentEnv: false },
          ],
          lastCheckedAt: checkedAt,
          lastCheckOk: checkedAt ? false : null,
          lastCheckMessage: checkedAt ? "Gerekli değişken ajanın ortamında yok (SENTRY_AUTH_TOKEN); anahtarı yenile." : null,
          lastCheckCode: checkedAt ? "bindings_missing" : null,
          lastCheckParams: checkedAt ? { names: "SENTRY_AUTH_TOKEN" } : null,
        }),
      });
    const checkedAt = new Date().toISOString();
    api.events.mockResolvedValue([{
      id: "event-1",
      companyId: "company-1",
      actorType: "user",
      actorId: "user-1",
      action: "agent.integration.tested",
      entityType: "agent",
      entityId: "agent-1",
      agentId: null,
      runId: null,
      details: { integrationKey: "custom-sentry", integrationName: "Sentry", ok: false, messageCode: "bindings_missing" },
      createdAt: checkedAt,
    }]);
    api.listForAgent.mockResolvedValue(fixture({ integrations: [...fixture().integrations, missingToken(null)] }));
    api.test.mockImplementation(async () => {
      api.listForAgent.mockResolvedValue(fixture({ integrations: [...fixture().integrations, missingToken(checkedAt)] }));
      return missingToken(checkedAt);
    });
    await render();

    // The rail's recent changes call it a variable check too.
    expect(document.body.textContent).toContain("Sentry değişkenleri kontrol edildi · eksik var");
    expect(document.body.textContent).not.toContain("Sentry bağlantısı denendi");

    await click(button("Değişkenleri kontrol et", card("Sentry")));
    expect(api.test).toHaveBeenCalledWith("grant-custom-sentry");
    const sentry = card("Sentry");
    // The reason line names the variable; "Son kontrol" does not repeat it in other words.
    expect(sentry.textContent?.match(/SENTRY_AUTH_TOKEN\)/g)).toHaveLength(1);
    expect(sentry.textContent).toContain("Anahtar ajanın ortamında yok (SENTRY_AUTH_TOKEN); anahtarı yenile.");
    expect(sentry.textContent).not.toContain("Gerekli değişken ajanın ortamında yok");
    expect(sentry.textContent).toMatch(/Son kontrol.*başarısız/);
    // No connection is made for a company system, so the result does not say "Bağlantı denendi".
    expect(sentry.querySelector("[role=status]")?.textContent).toMatch(/Değişkenler kontrol edildi · \d{2}[.:]\d{2} · eksik var\./);
    expect(sentry.textContent).not.toContain("Bağlantı denendi");

    // Renewing puts the variable back; the renewal dialog reports a variable check, not a connection.
    const fixed = state(SENTRY_ENTRY.key, {
      status: "connected",
      grant: grant(SENTRY_ENTRY.key, {
        lastCheckedAt: new Date().toISOString(),
        lastCheckOk: true,
        lastCheckMessage: "Gerekli değişkenler ajanın ortamında; sistemin kendisi denenmedi.",
        lastCheckCode: "bindings_ok",
      }),
    });
    api.rotate.mockResolvedValue(state(SENTRY_ENTRY.key, { status: "connected", grant: grant(SENTRY_ENTRY.key) }));
    api.test.mockResolvedValue(fixed);
    await click(button("Anahtarı yenile", card("Sentry")));
    await typeInto(dialog()!.querySelector<HTMLInputElement>("input[type=password]")!, "sntrys-renewed");
    await click(button("Anahtarı yenile", dialog()!));
    expect(api.rotate).toHaveBeenCalledWith("grant-custom-sentry", { credentials: { SENTRY_AUTH_TOKEN: "sntrys-renewed" } });
    expect(dialog()?.textContent).toContain("Değişkenler yerinde");
    expect(dialog()?.textContent).toContain("Gerekli değişkenler ajanın ortamında; sistemin kendisi denenmedi.");
    expect(dialog()?.textContent).toMatch(/Kontrol edildi · bugün/);
    expect(dialog()?.textContent).not.toContain("Bağlantı başarılı");
    expect(document.body.innerHTML).not.toContain("sntrys-renewed");
  });
});

describe("CredentialField", () => {
  const privateKey = getAgentIntegration("apple_ads")!.envVars.find((envVar) => envVar.name === "APPLE_ADS_PRIVATE_KEY")!;

  function Harness() {
    const [value, setValue] = useState("");
    return <CredentialField envVar={privateKey} language="tr" idPrefix="test" value={value} onChange={setValue} />;
  }

  it("folds a pasted key file away and shows it only on request", async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    const textarea = container.querySelector("textarea")!;
    expect(container.textContent).toContain("Özel anahtar (private-key.pem içeriği)");

    await act(async () => {
      textarea.dispatchEvent(new Event("paste", { bubbles: true }));
    });
    await typeInto(textarea, "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----");
    await flush();

    expect(container.querySelector("textarea")).toBeNull();
    expect(container.textContent).toContain("Değer girildi · 57 karakter · gizli");
    expect(container.innerHTML).not.toContain("BEGIN PRIVATE KEY");
    expect(document.activeElement?.textContent).toBe("Göster");

    await click(button("Göster", container));
    expect(container.querySelector("textarea")?.value).toContain("BEGIN PRIVATE KEY");

    await click(button("Gizle", container));
    expect(container.querySelector("textarea")).toBeNull();

    await click(button("Temizle", container));
    expect(container.querySelector("textarea")?.value).toBe("");
  });
});
