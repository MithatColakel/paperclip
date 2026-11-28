// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DecisionHistoryResponse } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { FollowUpChip } from "./FollowUpChip";

const departmentsApi = vi.hoisted(() => ({ decisionHistory: vi.fn() }));

vi.mock("@/api/departments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/departments")>()),
  departmentsApi,
}));
vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES" } }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const response = (idleOver24h: number): DecisionHistoryResponse => ({
  companyId: "company-1",
  view: "history",
  days: 30,
  since: "2026-10-28T00:00:00.000Z",
  items: [],
  summary: { openApproved: idleOver24h + 1, idleOver24h },
  truncated: false,
});

let container: HTMLDivElement;
let root: Root;

async function settle() {
  for (let attempt = 0; attempt < 5; attempt++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <FollowUpChip companyId="company-1" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await settle();
}

describe("FollowUpChip", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    departmentsApi.decisionHistory.mockReset();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("says how much approved work has not moved for a day and opens the history tab", async () => {
    departmentsApi.decisionHistory.mockResolvedValue(response(2));
    await render();
    expect(departmentsApi.decisionHistory).toHaveBeenCalledWith("company-1", 30);
    const link = container.querySelector("a")!;
    expect(link.textContent).toBe("Takipte: 2 onayladığın iş 24 saattir hareketsiz");
    expect(link.getAttribute("href")).toBe("/TES/decision-center?tab=history");
  });

  it("shows nothing when no approved work is idle, or when the history cannot be read", async () => {
    departmentsApi.decisionHistory.mockResolvedValue(response(0));
    await render();
    expect(container.innerHTML).toBe("");

    await act(async () => root.unmount());
    root = createRoot(container);
    departmentsApi.decisionHistory.mockRejectedValue(new Error("down"));
    await render();
    expect(container.innerHTML).toBe("");
  });

  it("speaks English when the viewer switched", async () => {
    await i18n.changeLanguage("en");
    try {
      departmentsApi.decisionHistory.mockResolvedValue(response(1));
      await render();
      expect(container.querySelector("a")?.textContent).toBe("Following up: 1 task you approved has not moved for 24 hours");
    } finally {
      await i18n.changeLanguage("tr");
    }
  });
});
