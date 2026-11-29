// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessFinanceAccess } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { MonthCloseLink, MonthCloseSection, monthCloseLinkVisible } from "./MonthCloseLink";
import { financeAccess } from "./finance-test-fixtures";

/**
 * Fork (finance, phase 3): the links to Ay kapanışı on Genel bakış (the note box) and Kaynaklar ("Ay sonu
 * karşılaştırması", which moved to the close page, doc §11.4 #21): owners only, hidden until `monthClose` is on, and
 * opening the viewed month once it has ended, else the month before.
 */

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

// Each test states the phase flag it needs, whatever the build's `BUSINESS_FINANCE_FEATURES` says.
const on = (overrides: Partial<BusinessFinanceAccess> = {}) =>
  financeAccess({ features: { ...financeAccess().features, monthClose: true }, ...overrides });
const off = () => financeAccess({ features: { ...financeAccess().features, monthClose: false } });

async function render(node: ReactNode) {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={["/TES/finance/overview"]}>{node}</MemoryRouter>);
  });
}

describe("Finans › links to Ay kapanışı", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("shows for owners once monthClose is on", () => {
    expect(monthCloseLinkVisible(on())).toBe(true);
    expect(monthCloseLinkVisible(off())).toBe(false);
    expect(monthCloseLinkVisible(on({ role: "marketing_decider" }))).toBe(false);
    expect(monthCloseLinkVisible(null)).toBe(false);
  });

  it("opens last month's close from the running month, and the viewed month's close once it ended", async () => {
    await render(<MonthCloseLink access={on()} month="2026-12" asOfDay="2026-12-03" />);
    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/TES/finance/close/2026-11");
    expect(link?.textContent).toBe("Kasım 2026 kapanışını aç");

    await render(<MonthCloseLink access={on()} month="2026-10" asOfDay="2026-12-03" />);
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/TES/finance/close/2026-10");
  });

  it("draws nothing while the phase is off", async () => {
    await render(
      <>
        <MonthCloseLink access={off()} month="2026-12" asOfDay="2026-12-03" />
        <MonthCloseSection access={off()} month="2026-12" asOfDay="2026-12-03" />
      </>,
    );
    expect(container.innerHTML).toBe("");
  });

  it("keeps Kaynaklar's month-end comparison as a pointer to the close page", async () => {
    await render(<MonthCloseSection access={on()} month="2026-12" asOfDay="2026-12-03" />);
    const section = container.querySelector("[data-finance-close-section]");
    expect(section?.querySelector("h2")?.textContent).toBe("Ay sonu karşılaştırması");
    expect(section?.textContent).toContain(
      "Ay kapanınca günlük kayıtların toplamı faturalarla ve mağaza ödeme raporuyla karşılaştırılır; fark listesi ay kapanışı sayfasındadır.",
    );
    expect(section?.querySelector("a")?.getAttribute("href")).toBe("/TES/finance/close/2026-11");
  });
});
