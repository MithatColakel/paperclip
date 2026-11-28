// @vitest-environment jsdom

import { act, useEffect, type ReactNode } from "react";
import { readFileSync } from "node:fs";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BreadcrumbProvider, useBreadcrumbs } from "../../../context/BreadcrumbContext";
import { ForkShellProvider } from "../../../lib/fork-home";
import { BreadcrumbBar } from "../../BreadcrumbBar";

/**
 * Fork (UI tour A1, final round): exits that led to Paperclip's dashboard open
 * Bina inside the fork shell. The breadcrumb bar's hook covers every page whose
 * first crumb is the company's name (settings, access, connections, import and
 * export, plugins, adapters, join requests, tools); archiving a project or a
 * company lands on Bina too. Outside the shell everything stays upstream's.
 */

vi.mock("@/lib/router", () => ({
  Link: ({ children, className, to }: { children: ReactNode; className?: string; to: string }) => (
    <a className={className} href={to}>
      {children}
    </a>
  ),
}));
vi.mock("../../../context/SidebarContext", () => ({
  useSidebar: () => ({ collapsed: false, isMobile: false, toggleCollapsed: vi.fn(), toggleSidebar: vi.fn() }),
}));
vi.mock("../../../context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { issuePrefix: "TES" } }),
}));
vi.mock("../../../context/PanelContext", () => ({
  usePanel: () => ({ panelVisible: true, togglePanelVisible: vi.fn() }),
}));
vi.mock("@/plugins/slots", () => ({ usePluginSlots: () => ({ slots: [] }), PluginSlotOutlet: () => null }));
vi.mock("@/plugins/launchers", () => ({
  usePluginLaunchers: () => ({ launchers: [] }),
  PluginLauncherOutlet: () => null,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function SettingsCrumbs({ companyHref }: { companyHref: string }) {
  const { setBreadcrumbs } = useBreadcrumbs();
  useEffect(() => {
    setBreadcrumbs([
      { label: "Örnek Şirket", href: companyHref },
      { label: "Members", href: "/company/settings/members" },
      { label: "Invites" },
    ]);
  }, [companyHref, setBreadcrumbs]);
  return null;
}

describe("exits to the old dashboard inside the fork shell", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function render(node: ReactNode) {
    await act(async () => {
      root.render(<BreadcrumbProvider>{node}</BreadcrumbProvider>);
    });
  }

  const hrefOf = (label: string) =>
    [...container.querySelectorAll("a")].find((anchor) => anchor.textContent === label)?.getAttribute("href") ?? null;

  it("opens Bina from the company crumb of a settings page", async () => {
    await render(
      <ForkShellProvider>
        <SettingsCrumbs companyHref="/dashboard" />
        <BreadcrumbBar />
      </ForkShellProvider>,
    );
    expect(hrefOf("Örnek Şirket")).toBe("/building");
    // Any other crumb keeps its own address.
    expect(hrefOf("Members")).toBe("/company/settings/members");
  });

  it("keeps the dashboard crumb outside the fork shell", async () => {
    await render(
      <>
        <SettingsCrumbs companyHref="/dashboard" />
        <BreadcrumbBar />
      </>,
    );
    expect(hrefOf("Örnek Şirket")).toBe("/dashboard");
  });

  // The page hooks are one line each; these checks keep them in place on an upstream sync.
  it("keeps the archive exits and the breadcrumb hook wired", () => {
    const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    const project = source("../../../pages/ProjectDetail.tsx");
    expect(project).toContain("const forkHomePath = useForkHomePath();");
    expect(project).toContain("navigate(forkHomePath);");
    const settings = source("../../../pages/CompanySettings.tsx");
    expect(settings).toContain("const forkHomePath = useForkHomePath();");
    expect(settings).toContain("navigate(`/${departure.company.issuePrefix}${forkHomePath}`, { replace: true });");
    const bar = source("../../BreadcrumbBar.tsx");
    expect(bar.match(/to=\{resolveForkHomePath\(forkShellActive, crumb\.href\)\}/g)?.length).toBe(2);
  });
});
