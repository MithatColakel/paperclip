// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DECISIONS_ONLY_IN_CENTER, decisionsOnlyInCenter, useDecisionsOnlyInCenter } from "../../../../lib/fork-decisions";

const departmentsApi = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("../../../../api/departments", () => ({ departmentsApi }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function Probe({ companyId }: { companyId: string | null }) {
  return <span data-testid="value">{String(useDecisionsOnlyInCenter(companyId))}</span>;
}

const value = () => container.querySelector('[data-testid="value"]')?.textContent;

async function render(node: ReactNode) {
  await act(async () => {
    root.render(node);
  });
}

describe("the one switch (lib/fork-decisions.ts)", () => {
  beforeEach(() => {
    departmentsApi.list.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("is on in the fork, and the rule needs both the switch and rooms", () => {
    expect(DECISIONS_ONLY_IN_CENTER).toBe(true);
    expect(decisionsOnlyInCenter(true, true)).toBe(true);
    // Turning the switch off brings every answer button back, rooms or not.
    expect(decisionsOnlyInCenter(false, true)).toBe(false);
    expect(decisionsOnlyInCenter(true, false)).toBe(false);
  });

  it("is true for a company with rooms", async () => {
    departmentsApi.list.mockResolvedValue({ companyId: "company-1", enabled: true, departments: [], categoryRoutes: {} });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <QueryClientProvider client={client}>
        <Probe companyId="company-1" />
      </QueryClientProvider>,
    );
    await act(async () => {
      await vi.waitFor(() => expect(value()).toBe("true"));
    });
    expect(departmentsApi.list).toHaveBeenCalledWith("company-1");
  });

  it("stays false for a company without rooms, and while the room list fails", async () => {
    departmentsApi.list.mockResolvedValue({ companyId: "company-1", enabled: false, departments: [], categoryRoutes: {} });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <QueryClientProvider client={client}>
        <Probe companyId="company-1" />
      </QueryClientProvider>,
    );
    await act(async () => {
      await vi.waitFor(() => expect(departmentsApi.list).toHaveBeenCalled());
    });
    expect(value()).toBe("false");

    departmentsApi.list.mockRejectedValue(new Error("Network down"));
    const failing = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <QueryClientProvider client={failing}>
        <Probe companyId="company-2" />
      </QueryClientProvider>,
    );
    await act(async () => {
      await vi.waitFor(() => expect(departmentsApi.list).toHaveBeenCalledWith("company-2"));
    });
    expect(value()).toBe("false");
  });

  it("stays false and fetches nothing outside a QueryClientProvider or without a company", async () => {
    departmentsApi.list.mockResolvedValue({ companyId: "company-1", enabled: true, departments: [], categoryRoutes: {} });
    await render(<Probe companyId="company-1" />);
    expect(value()).toBe("false");
    const client = new QueryClient();
    await render(
      <QueryClientProvider client={client}>
        <Probe companyId={null} />
      </QueryClientProvider>,
    );
    expect(value()).toBe("false");
    expect(departmentsApi.list).not.toHaveBeenCalled();
  });
});
