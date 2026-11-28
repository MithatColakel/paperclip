// @vitest-environment jsdom

import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../App";

/**
 * Fork (UI tour A1): the app opens on Bina — the root address and a company's
 * own address both land there — while the old dashboard keeps its address
 * ("Daha fazla › Eski pano"). Drives the real route table.
 */

// jsdom rejects a CSS rule stitches inserts while <App>'s import graph loads (see App.cases-routing.test.tsx).
vi.hoisted(() => {
  const sheetProto = window.CSSStyleSheet.prototype as unknown as {
    insertRule: (rule: string, index?: number) => number;
    __forkHomePatched?: boolean;
  };
  if (!sheetProto.__forkHomePatched) {
    const original = sheetProto.insertRule;
    sheetProto.insertRule = function patched(this: CSSStyleSheet, rule: string, index?: number) {
      try {
        return original.call(this, rule, index);
      } catch {
        try {
          return original.call(this, ".fork-home-noop{}", index);
        } catch {
          return this.cssRules?.length ?? 0;
        }
      }
    };
    sheetProto.__forkHomePatched = true;
  }
});

vi.mock("../../../components/Layout", async () => {
  const { Outlet } = await import("react-router-dom");
  return { Layout: () => <Outlet /> };
});
vi.mock("../../../components/OnboardingWizardVariant", () => ({ OnboardingWizardVariant: () => null }));
vi.mock("../../../components/CloudAccessGate", async () => {
  const { Outlet } = await import("react-router-dom");
  return { CloudAccessGate: () => <Outlet /> };
});

function Sentinel({ name }: { name: string }) {
  const location = useLocation();
  return <div data-testid="page">{`${name} ${location.pathname}`}</div>;
}
vi.mock("../../../pages/departments/Building", () => ({ Building: () => <Sentinel name="BUILDING" /> }));
vi.mock("../../../pages/Dashboard", () => ({ Dashboard: () => <Sentinel name="DASHBOARD" /> }));

const TES = { id: "company-1", name: "Test", issuePrefix: "TES", status: "active" };
vi.mock("../../../context/CompanyContext", () => ({
  useCompany: () => ({ companies: [TES], selectedCompanyId: TES.id, selectedCompany: TES, loading: false }),
  CompanyProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

describe("the app opens on Bina (A1)", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) flushSync(() => root?.unmount());
    root = null;
    container.remove();
  });

  function renderAt(path: string) {
    root = createRoot(container);
    flushSync(() => {
      root?.render(
        <MemoryRouter initialEntries={[path]}>
          <App />
        </MemoryRouter>,
      );
    });
  }

  it("sends the root address to the company's Bina", async () => {
    renderAt("/");
    await vi.waitFor(() => expect(container.textContent).toContain("BUILDING /TES/building"));
  });

  it("opens a company's own address on Bina", async () => {
    renderAt("/TES");
    await vi.waitFor(() => expect(container.textContent).toContain("BUILDING /TES/building"));
  });

  it("keeps the old dashboard at its address", async () => {
    renderAt("/TES/dashboard");
    await vi.waitFor(() => expect(container.textContent).toContain("DASHBOARD /TES/dashboard"));
  });
});
