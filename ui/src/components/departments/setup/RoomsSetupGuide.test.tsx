// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../../../i18n";
import { onboardingStepForCompany } from "../../../lib/onboarding-route";
import { FirstAgentCard } from "./FirstAgentCard";
import { RoomlessBand } from "./RoomlessBand";
import { RoomsSetupGuide } from "./RoomsSetupGuide";

/**
 * Fork (UI tour A1, A3): the setup guide that stands in for the rooms, the
 * one-line band on pages that work without rooms, and Bina's first-agent card.
 */

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  setupPreview: vi.fn(),
  openOnboarding: vi.fn(),
}));

vi.mock("@/api/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/access")>()),
  accessApi: { getCurrentBoardAccess: mocks.access },
}));
vi.mock("@/api/roomSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/roomSettings")>()),
  roomSettingsApi: { setupPreview: mocks.setupPreview },
}));
vi.mock("@/context/DialogContext", () => ({ useDialogActions: () => ({ openOnboarding: mocks.openOnboarding }) }));
vi.mock("@/lib/router", () => ({
  Link: ({ to, children, className, ...rest }: { to: string; children: ReactNode; className?: string }) => (
    <a href={to} className={className} {...rest}>
      {children}
    </a>
  ),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PREVIEW = {
  companyId: "company-1",
  preset: "app_company",
  name: "Uygulama şirketi",
  rooms: [
    {
      key: "yonetim",
      name: "Yönetim ofisi",
      description: "Strateji ve bütçe.",
      color: null,
      categories: ["budget", "strategy"],
      state: "new",
      departmentId: null,
    },
    {
      key: "teknoloji",
      name: "Teknoloji",
      description: "Uygulamalar ve sunucular.",
      color: null,
      categories: ["technical"],
      state: "new",
      departmentId: null,
    },
  ],
  categoryMoves: [],
  routing: [],
  owners: [],
  timing: {},
};

function setRole(role: "owner" | "admin" | "member") {
  mocks.access.mockResolvedValue({
    user: null,
    userId: `${role}-1`,
    isInstanceAdmin: false,
    companyIds: ["company-1"],
    memberships: [{ companyId: "company-1", membershipRole: role, status: "active" }],
    source: "session",
    keyId: null,
  });
}

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function render(node: ReactNode) {
  await act(async () => {
    root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
  });
}

async function until(check: () => void) {
  await act(async () => {
    await vi.waitFor(check);
  });
}

const link = (text: string) => [...container.querySelectorAll("a")].find((anchor) => anchor.textContent === text);
const button = (text: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find((entry) => entry.textContent === text);

describe("RoomsSetupGuide", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    mocks.access.mockReset();
    mocks.setupPreview.mockReset();
    mocks.openOnboarding.mockReset();
    mocks.setupPreview.mockResolvedValue(PREVIEW);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(() => {
    act(() => root.unmount());
    client.clear();
    container.remove();
  });

  it("shows the ready-made rooms and sends owners to the setup", async () => {
    setRole("owner");
    await render(<RoomsSetupGuide companyId="company-1" />);
    await until(() => expect(link("Odaları kur")).toBeDefined());
    expect(container.querySelector("h2")?.textContent).toBe("Bu şirkette odalar henüz kurulmadı");
    expect(container.textContent).toContain("Odalar şirketin bölümleridir");
    expect(container.textContent).toContain("Odalar kurulunca her karar, türüne göre doğru kişiye gider.");
    const chips = [...container.querySelectorAll('ul[aria-label="Hazır yapının odaları"] li')].map((item) => item.textContent);
    expect(chips).toEqual(["Yönetim ofisi", "Teknoloji"]);
    expect(link("Odaları kur")?.getAttribute("href")).toBe("/company/settings/rooms?setup=1");
    expect(mocks.setupPreview).toHaveBeenCalledWith("company-1", "app_company");
  });

  it("lets an admin look first: each room with what it decides", async () => {
    setRole("admin");
    await render(<RoomsSetupGuide companyId="company-1" />);
    await until(() => expect(button("Önce bak")?.disabled).toBe(false));
    const look = button("Önce bak")!;
    const details = container.querySelector<HTMLElement>(`#${CSS.escape(look.getAttribute("aria-controls") ?? "")}`);
    expect(look.getAttribute("aria-expanded")).toBe("false");
    expect(details?.hidden).toBe(true);
    await act(async () => look.click());
    expect(button("Gizle")?.getAttribute("aria-expanded")).toBe("true");
    expect(details?.hidden).toBe(false);
    expect(details?.textContent).toContain("Strateji ve bütçe.");
    expect(details?.textContent).toContain("Verdiği kararlar: Bütçe ve para, Strateji");
    // Look first (left) and set up (right) share one row.
    expect(button("Gizle")?.parentElement).toBe(link("Odaları kur")?.parentElement);
  });

  it("tells everyone else that the owner sets the rooms up", async () => {
    setRole("member");
    await render(<RoomsSetupGuide companyId="company-1" headingLevel="h1" />);
    await until(() => expect(container.textContent).toContain("Odaları şirket sahibi kurar."));
    expect(container.querySelector("h1")?.textContent).toBe("Bu şirkette odalar henüz kurulmadı");
    expect(link("Karar merkezine git")?.getAttribute("href")).toBe("/decision-center");
    expect(link("Odaları kur")).toBeUndefined();
    expect(button("Önce bak")).toBeUndefined();
  });

  it("says so when the ready-made rooms cannot be read", async () => {
    setRole("owner");
    mocks.setupPreview.mockRejectedValue(new Error("down"));
    await render(<RoomsSetupGuide companyId="company-1" />);
    await until(() => expect(container.textContent).toContain("Hazır odalar şu an gösterilemiyor."));
    expect(button("Önce bak")?.disabled).toBe(true);
    expect(link("Odaları kur")).toBeDefined();
  });
});

describe("RoomlessBand", () => {
  beforeEach(() => {
    mocks.access.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(() => {
    act(() => root.unmount());
    client.clear();
    container.remove();
  });

  it("gives owners and admins the Kur link", async () => {
    setRole("admin");
    await render(<RoomlessBand companyId="company-1" />);
    await until(() => expect(link("Kur")).toBeDefined());
    // One line, as the plan writes it: no full stop before the middle dot.
    expect(container.querySelector('[data-testid="roomless-band"]')?.textContent).toBe(
      "Odalar kurulunca kararlar türüne göre doğru kişiye gider · Kur",
    );
    expect(link("Kur")?.getAttribute("href")).toBe("/company/settings/rooms?setup=1");
    expect(link("Kur")?.getAttribute("aria-label")).toBe("Odaları kur");
  });

  it("shows the sentence alone to members, and when access cannot be read", async () => {
    setRole("member");
    await render(<RoomlessBand companyId="company-1" />);
    await until(() => expect(mocks.access).toHaveBeenCalled());
    await until(() => expect(container.textContent).toBe("Odalar kurulunca kararlar türüne göre doğru kişiye gider"));
    expect(link("Kur")).toBeUndefined();

    act(() => root.unmount());
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mocks.access.mockRejectedValue(new Error("no access"));
    await render(<RoomlessBand companyId="company-1" />);
    await until(() => expect(mocks.access).toHaveBeenCalledTimes(2));
    expect(link("Kur")).toBeUndefined();
  });
});

describe("FirstAgentCard", () => {
  function setCompanyRole(role: "owner" | "member") {
    mocks.access.mockReset();
    mocks.access.mockResolvedValue({
      user: null,
      userId: `${role}-9`,
      isInstanceAdmin: false,
      companyIds: ["company-9"],
      memberships: [{ companyId: "company-9", membershipRole: role, status: "active" }],
      source: "session",
      keyId: null,
    });
  }

  beforeEach(() => {
    mocks.openOnboarding.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(() => {
    act(() => root.unmount());
    client.clear();
    container.remove();
  });

  it("opens Paperclip's onboarding wizard at the agent step for this company", async () => {
    setCompanyRole("owner");
    await render(<FirstAgentCard companyId="company-9" />);
    await until(() => expect(container.querySelector("h2")?.textContent).toBe("İlk ajanı ekle"));
    await act(async () => button("İlk ajanı ekle")?.click());
    expect(mocks.openOnboarding).toHaveBeenCalledWith({ companyId: "company-9", initialStep: onboardingStepForCompany() });
  });

  it("tells a member that the owner adds the first agent, with no wizard to open", async () => {
    setCompanyRole("member");
    await render(<FirstAgentCard companyId="company-9" />);
    await until(() => expect(container.querySelector("h2")?.textContent).toBe("Henüz ajan yok"));
    expect(container.textContent).toContain("İlk ajanı şirket sahibi ekler.");
    expect(container.querySelector("button")).toBeNull();
    expect(mocks.openOnboarding).not.toHaveBeenCalled();
  });
});
