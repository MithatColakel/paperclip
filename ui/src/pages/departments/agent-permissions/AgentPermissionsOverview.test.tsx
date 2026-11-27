// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_INTEGRATION_CATALOG,
  agentIntegrationEntryFromDefinition,
  type CompanyAgentIntegrationsResponse,
  type CompanyIntegrationDefinitionView,
} from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { AgentPermissionsOverview } from "../AgentPermissionsOverview";

const mocks = vi.hoisted(() => ({
  api: {
    listForCompany: vi.fn(),
    definitions: vi.fn(),
    createDefinition: vi.fn(),
    updateDefinition: vi.fn(),
    archiveDefinition: vi.fn(),
  },
  setBreadcrumbs: vi.fn(),
  pushToast: vi.fn(),
}));

vi.mock("../../../api/agentIntegrations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/agentIntegrations")>()),
  agentIntegrationsApi: mocks.api,
}));
vi.mock("../../../context/CompanyContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../context/CompanyContext")>()),
  useCompany: () => ({
    selectedCompanyId: "company-1",
    selectedCompany: { id: "company-1", issuePrefix: "TES", name: "Test" },
    companies: [],
  }),
}));
vi.mock("../../../context/BreadcrumbContext", () => ({
  useBreadcrumbs: () => ({ setBreadcrumbs: mocks.setBreadcrumbs }),
}));
vi.mock("../../../context/ToastContext", () => ({ useToastActions: () => ({ pushToast: mocks.pushToast }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The definition form's checkboxes measure themselves; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const DAY = 24 * 60 * 60 * 1000;

const SENTRY: CompanyIntegrationDefinitionView = {
  id: "def-sentry",
  companyId: "company-1",
  key: "custom-sentry",
  name: "Sentry",
  description: "Hata kayıtlarını okumak.",
  envVars: [{ name: "SENTRY_AUTH_TOKEN", label: { tr: "Anahtar", en: "Token" }, secret: true, required: true }],
  instructions: { tr: [], en: [] },
  recommendedLimits: { allowed: [], needsDecision: [] },
  renewDays: 90,
  createdByUserId: "user-1",
  archivedAt: null,
  createdAt: "2026-11-26T09:00:00.000Z",
  updatedAt: "2026-11-26T09:00:00.000Z",
  agents: [{ agentId: "a-backend", name: "BackendEngineer" }],
};
const JIRA: CompanyIntegrationDefinitionView = {
  ...SENTRY,
  id: "def-jira",
  key: "custom-jira",
  name: "Jira",
  description: null,
  envVars: [],
  renewDays: null,
  agents: [],
};

function matrix(canManage = true): CompanyAgentIntegrationsResponse {
  const now = Date.now();
  const none = { status: "not_connected" as const, grantId: null, expiresAt: null };
  const cells = (overrides: CompanyAgentIntegrationsResponse["agents"][number]["integrations"]) => ({
    ...Object.fromEntries([...AGENT_INTEGRATION_CATALOG.map((entry) => entry.key), SENTRY.key].map((key) => [key, none])),
    ...overrides,
  });
  return {
    companyId: "company-1",
    canManage,
    integrations: [...AGENT_INTEGRATION_CATALOG, agentIntegrationEntryFromDefinition(SENTRY)],
    agents: [
      {
        agentId: "a-backend",
        name: "BackendEngineer",
        role: "engineer",
        status: "idle",
        integrations: cells({
          digitalocean: { status: "connected", grantId: "g1", expiresAt: new Date(now + 64 * DAY).toISOString() },
          [SENTRY.key]: { status: "connected", grantId: "g2", expiresAt: null },
        }),
      },
      {
        agentId: "a-ios",
        name: "SecurefieldiOS",
        role: "engineer",
        status: "idle",
        integrations: cells({
          apple_ads: { status: "partial", grantId: "g3", expiresAt: new Date(now + 3 * DAY).toISOString() },
        }),
      },
      { agentId: "a-pm", name: "PM", role: "pm", status: "idle", integrations: cells({}) },
    ],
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

async function render() {
  // The page retries a failed load twice; no waiting between tries in tests.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 }, mutations: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/TES/company/settings/agent-permissions"]}>
          <AgentPermissionsOverview />
        </MemoryRouter>
      </QueryClientProvider>,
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

async function click(element: Element) {
  await act(async () => {
    (element as HTMLElement).click();
  });
  await flush();
}

async function choose(select: HTMLSelectElement, value: string) {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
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

function rowNames() {
  return [...document.querySelectorAll("tbody th")].map((cell) => cell.querySelector("span span")?.textContent);
}

beforeAll(async () => {
  await i18n.changeLanguage("tr");
});

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  for (const mock of Object.values(mocks.api)) mock.mockReset();
  mocks.pushToast.mockReset();
  mocks.setBreadcrumbs.mockReset();
  mocks.api.listForCompany.mockResolvedValue(matrix());
  mocks.api.definitions.mockResolvedValue({ companyId: "company-1", canManage: true, definitions: [SENTRY, JIRA] });
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  document.body.innerHTML = "";
});

describe("AgentPermissionsOverview", () => {
  it("shows agents × systems with counts, status cells and links to each agent's permissions", async () => {
    await render();

    expect(mocks.api.listForCompany).toHaveBeenCalledWith("company-1");
    expect(mocks.api.definitions).toHaveBeenCalledWith("company-1", false);
    expect(mocks.setBreadcrumbs).toHaveBeenCalledWith([
      { label: "Ayarlar", href: "/company/settings" },
      { label: "Ajan yetkileri" },
    ]);
    const text = document.body.textContent ?? "";
    expect(text).toContain("Ajan yetkileri");
    expect(text).toContain("Yalnız genel bakış");
    expect(text).toContain("9 sistem");
    expect(text).toContain("3 ajan");
    expect(text).toContain("2 bağlantı");
    expect(text).toContain("1 sorunlu");

    expect(rowNames()).toEqual(["BackendEngineer", "SecurefieldiOS", "PM"]);
    const headers = [...document.querySelectorAll("thead th")].map((cell) => cell.textContent);
    expect(headers).toContain("Sentry");
    const cell = document.querySelector('a[aria-label="Ajanı aç: SecurefieldiOS · Apple Ads · Kurulum yarım"]');
    expect(cell?.getAttribute("href")).toBe("/TES/agents/a-ios/permissions");
    expect(cell?.textContent).toBe("Yarım");
    const open = document.querySelector('a[aria-label="Ajanı aç: PM"]');
    expect(open?.getAttribute("href")).toBe("/TES/agents/a-pm/permissions");
    expect(document.querySelector('a[aria-label="Ajanı aç: PM · Cloudflare · verilmedi"]')?.textContent).toBe("—");

    // Expiring soon: Apple Ads of SecurefieldiOS in 3 days.
    expect(text).toContain("Apple Ads · SecurefieldiOS");
    expect(text).toContain("3 gün kaldı");

    // Roles in the viewer's language, the system's code labelled as a code, an honest activity link.
    const roles = [...document.querySelectorAll("tbody th")].map((cell) => cell.querySelectorAll("span span")[1]?.textContent);
    expect(roles).toEqual(["Mühendis", "Mühendis", "Proje yöneticisi"]);
    expect(text).toContain("Sistem kodu");
    expect(text).not.toContain("Anahtar adı");
    const activity = [...document.querySelectorAll("a")].find((link) => link.textContent === "Ajan kayıtlarını Etkinlik'te gör");
    expect(activity?.getAttribute("href")).toBe("/TES/activity?action=agent.");
  });

  it("filters by system and status", async () => {
    await render();
    const [systemSelect, statusSelect] = [...document.querySelectorAll<HTMLSelectElement>("select")];

    await choose(statusSelect!, "problem");
    expect(rowNames()).toEqual(["SecurefieldiOS"]);
    await choose(statusSelect!, "notConnected");
    expect(rowNames()).toEqual(["PM"]);

    await choose(statusSelect!, "granted");
    await choose(systemSelect!, "custom-sentry");
    expect(rowNames()).toEqual(["BackendEngineer"]);
    expect([...document.querySelectorAll("thead th")].map((th) => th.textContent)).toEqual(["Ajan", "Sentry", "Ajanı aç"]);

    await choose(systemSelect!, "firebase");
    expect(document.body.textContent).toContain("Süzgeçlere uyan ajan yok.");
    await click(button("Süzgeçleri temizle"));
    expect(rowNames()).toEqual(["BackendEngineer", "SecurefieldiOS", "PM"]);
  });

  it("lists the company's own systems; archiving one an agent holds is refused up front", async () => {
    await render();

    const list = document.querySelector('[aria-label="Tanımlı sistemler listesi"]')!;
    expect(list.textContent).toContain("Sentry");
    expect(list.textContent).toContain("custom-sentry");
    expect(list.textContent).toContain("1 ajan kullanıyor · BackendEngineer");
    expect(list.textContent).toContain("Anahtarsız (kayıtlı izin)");

    await click(button("Arşivle: Sentry"));
    const confirm = document.querySelector("[role=alertdialog]")!;
    expect(confirm.textContent).toContain("Bu sistemi kullanan ajanlar var: BackendEngineer. Önce onların yetkisini kaldır.");
    expect(button("Arşivle", confirm).disabled).toBe(true);
    expect(mocks.api.archiveDefinition).not.toHaveBeenCalled();
  });

  it("archives a system nobody holds", async () => {
    mocks.api.archiveDefinition.mockResolvedValue({ ...JIRA, archivedAt: "2026-11-26T10:00:00.000Z" });
    await render();

    await click(button("Arşivle: Jira"));
    const confirm = document.querySelector("[role=alertdialog]")!;
    expect(confirm.textContent).toContain("anahtar adı yeniden kullanılmaz");
    await click(button("Arşivle", confirm));
    expect(mocks.api.archiveDefinition).toHaveBeenCalledWith("def-jira");
    expect(mocks.pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Sistem arşivlendi: Jira.", tone: "success" }));
  });

  it("shows the server's refusal when an archive loses a race", async () => {
    mocks.api.archiveDefinition.mockRejectedValue(
      new ApiError("held", 409, {
        error: "held",
        code: "agent_integration_definition_in_use",
        details: { agents: [{ agentId: "x", name: "NodeOps" }] },
      }),
    );
    await render();

    await click(button("Arşivle: Jira"));
    await click(button("Arşivle", document.querySelector("[role=alertdialog]")!));
    expect(document.querySelector("[role=alertdialog] [role=alert]")?.textContent).toContain(
      "Bu sistemi kullanan ajanlar var: NodeOps. Önce onların yetkisini kaldır.",
    );
  });

  it("edits a system; variables an agent holds keep their name and secrecy", async () => {
    mocks.api.updateDefinition.mockResolvedValue({ ...SENTRY, description: "Sürümleri de okur." });
    await render();

    await click(button("Düzenle: Sentry"));
    const form = document.querySelector<HTMLElement>("[role=dialog]")!;
    expect(form.textContent).toContain("Sistemi düzenle: Sentry");
    expect(form.textContent).toContain("var olan değişkenlerin adı ve gizliliği değişmez");
    const variableName = form.querySelector<HTMLInputElement>('input[value="SENTRY_AUTH_TOKEN"]')!;
    expect(variableName.disabled).toBe(true);
    expect(buttons(form).some((item) => item.getAttribute("aria-label") === "Sil: değişken 1")).toBe(false);

    await typeInto(form.querySelector<HTMLTextAreaElement>("textarea")!, "Sürümleri de okur.");
    await click(button("Kaydet", form));
    expect(mocks.api.updateDefinition).toHaveBeenCalledWith(
      "def-sentry",
      expect.objectContaining({
        name: "Sentry",
        description: "Sürümleri de okur.",
        envVars: [{ name: "SENTRY_AUTH_TOKEN", label: { tr: "Anahtar", en: "Token" }, secret: true, required: true }],
        renewDays: 90,
      }),
    );
    expect(mocks.pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Sistem kaydedildi: Sentry.", tone: "success" }));
  });

  it("defines a new system from the settings page with Cancel left and Save right", async () => {
    await render();
    await click(button("Yeni sistem tanımla"));
    const form = document.querySelector<HTMLElement>("[role=dialog]")!;
    expect(form.textContent).toContain("Başka bir sistem tanımla");
    const footerButtons = buttons(form).filter((item) => ["Vazgeç", "Kaydet"].includes(item.textContent?.trim() ?? ""));
    expect(footerButtons.map((item) => item.textContent?.trim())).toEqual(["Vazgeç", "Kaydet"]);
  });

  it("is read-only for members who are not owner or admin", async () => {
    mocks.api.listForCompany.mockResolvedValue(matrix(false));
    mocks.api.definitions.mockResolvedValue({ companyId: "company-1", canManage: false, definitions: [SENTRY] });
    await render();

    const texts = buttons().map((item) => item.textContent?.trim());
    expect(texts).not.toContain("Yeni sistem tanımla");
    expect(texts).not.toContain("Düzenle");
    expect(texts).not.toContain("Arşivle");
    expect(document.body.textContent).toContain("Sistemleri yalnız şirket sahibi ve yöneticileri tanımlar ve değiştirir.");
  });

  it("explains a failed load", async () => {
    mocks.api.listForCompany.mockRejectedValue(new ApiError("Server down", 500, { error: "Server down" }));
    await render();

    expect(document.querySelector("[role=alert]")?.textContent).toContain("Ajan yetkileri yüklenemedi.");
    expect(buttons().map((item) => item.textContent)).toContain("Yeniden dene");
  });

  it("speaks English when the person picked it", async () => {
    await i18n.changeLanguage("en");
    try {
      await render();
      const text = document.body.textContent ?? "";
      expect(text).toContain("Agent permissions");
      expect(text).toContain("Overview only");
      expect(text).toContain("9 systems");
      expect(text).toContain("2 connections");
      expect(document.querySelector('a[aria-label="Open agent: SecurefieldiOS · Apple Ads · Setup not finished"]')?.textContent).toBe(
        "Half done",
      );
    } finally {
      await i18n.changeLanguage("tr");
    }
  });
});
