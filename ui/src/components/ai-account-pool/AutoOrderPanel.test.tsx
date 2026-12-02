// @vitest-environment jsdom

import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiAccountProviderQuota, CompanyAiAccountOption, CompanyAiAccountOrderResponse } from "@paperclipai/shared";
import { aiAccountPoolKeys } from "@/api/ai-account-pool";
import { ApiError } from "@/api/client";
import {
  AI_ACCOUNT_BINDING_STATE_TEXT,
  NO_USAGE_CAP_TEXT,
  USAGE_CAP_FIELD_HINT,
  USAGE_CAP_INPUT_ERROR,
} from "@/lib/ai-account-pool";
import { AutoOrderPanel } from "./AutoOrderPanel";

const poolApi = vi.hoisted(() => ({ setCompanyOrder: vi.fn(), update: vi.fn() }));
const invalidatePool = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("@/api/ai-account-pool", async () => {
  const actual = await vi.importActual<typeof import("@/api/ai-account-pool")>("@/api/ai-account-pool");
  return { ...actual, aiAccountPoolApi: poolApi, invalidateAiAccountPoolQueries: invalidatePool };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Local times, so the expectations hold in any time zone.
const NOW = new Date(2026, 9, 16, 12, 0);
const TODAY_18 = new Date(2026, 9, 16, 18, 0);
const COMPANY_ID = "company-1";

function quota(usedPercent: number): AiAccountProviderQuota {
  return {
    observedAt: new Date(2026, 9, 16, 11, 0).toISOString(),
    status: "allowed",
    usingOverage: false,
    windows: [{ id: "five_hour", usedPercent, resetsAt: TODAY_18.toISOString(), status: "allowed" }],
  };
}

function option(overrides: Partial<CompanyAiAccountOption>): CompanyAiAccountOption {
  return {
    id: "acct",
    label: "Account",
    credentialType: "subscription",
    plan: null,
    owner: { userId: "user-me", name: "Me", email: "me@example.com" },
    ownedByMe: true,
    state: "active",
    exhaustedUntil: null,
    limitSource: null,
    limitReason: null,
    providerQuota: null,
    usageCapPercent: null,
    autoOrderPosition: null,
    canBind: true,
    agents: [],
    devices: [],
    ...overrides,
  };
}

// The caller's own account first, without a cap; then another member's, held back by its 90% cap.
const HOUSE = option({ id: "acct-house", label: "House token", plan: "Max 20x", autoOrderPosition: 0, providerQuota: quota(40) });
const ADA = option({
  id: "acct-ada",
  label: "Ada Max",
  owner: { userId: "user-ada", name: "Ada", email: "ad•••@example.com" },
  ownedByMe: false,
  state: "limited",
  exhaustedUntil: TODAY_18.toISOString(),
  limitSource: "provider",
  limitReason: "usage_cap",
  usageCapPercent: 90,
  autoOrderPosition: 1,
  providerQuota: quota(93),
});
const LIN = option({
  id: "acct-lin",
  label: "Lin Pro",
  owner: { userId: "user-lin", name: "Lin", email: "li•••@example.com" },
  ownedByMe: false,
  usageCapPercent: 80,
});

function order(overrides: Partial<CompanyAiAccountOrderResponse> = {}): CompanyAiAccountOrderResponse {
  return { accountIds: [HOUSE.id, ADA.id], autoAgentCount: 2, canChange: true, updatedAt: null, ...overrides };
}

let container: HTMLDivElement;
let root: Root | null;
let client: QueryClient;

beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = null;
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  container.remove();
  document.body.innerHTML = "";
});

async function settle() {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function render(props: Partial<ComponentProps<typeof AutoOrderPanel>> = {}) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={client}>
        <AutoOrderPanel companyId={COMPANY_ID} order={order()} accounts={[HOUSE, ADA, LIN]} now={NOW} {...props} />
      </QueryClientProvider>,
    );
  });
  await settle();
}

function orderedRows() {
  return [...container.querySelectorAll<HTMLElement>("ol[aria-label='Automatic account order'] > li")];
}

function orderedLabels() {
  return orderedRows().map((row) => row.getAttribute("aria-label"));
}

function row(label: string) {
  return orderedRows().find((element) => element.getAttribute("aria-label") === label);
}

function buttonByLabel(label: string) {
  return container.querySelector<HTMLButtonElement>(`button[aria-label='${label}']`);
}

function buttonByText(text: string, scope: ParentNode = container) {
  return [...scope.querySelectorAll<HTMLButtonElement>("button")].find((element) => element.textContent?.trim() === text);
}

async function click(element: HTMLElement | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => {
    element!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  await settle();
}

async function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function capInput(accountId: string) {
  return container.querySelector<HTMLInputElement>(`#auto-order-cap-${accountId}`);
}

describe("AutoOrderPanel", () => {
  it("lists the order with each account's place, owner, state, usage and cap, and who follows it", async () => {
    await render();
    expect(container.querySelector("[data-testid='auto-order-followers']")?.textContent).toBe("2 agents follow this order.");
    expect(orderedLabels()).toEqual(["House token", "Ada Max"]);
    expect(orderedRows().map((element) => element.getAttribute("data-order-position"))).toEqual(["1", "2"]);

    const house = row("House token")!;
    expect(house.textContent).toContain("Yours · Max 20x");
    expect(house.querySelector("[data-account-state='active']")?.textContent).toBe("Active");
    expect(house.querySelector("[data-testid='provider-quota-five_hour']")?.textContent).toContain("40% used");
    // Its owner is the caller: the cap is editable, and an empty one means no cap.
    expect(capInput(HOUSE.id)?.value).toBe("");
    expect(house.textContent).toContain(NO_USAGE_CAP_TEXT);

    const ada = row("Ada Max")!;
    expect(ada.textContent).toContain("Owner Ada");
    expect(ada.querySelector("[data-account-state='limited']")?.textContent).toBe("Usage cap reached (90%) · resets 18:00");
    expect(ada.querySelector("[data-testid='provider-quota-five_hour']")?.textContent).toContain("93% used · cap 90% reached");
    expect(ada.querySelector("[data-usage-cap-marker='90']")).not.toBeNull();
    // Another member's cap is read-only.
    expect(capInput(ADA.id)).toBeNull();
    expect(ada.querySelector("[data-usage-cap]")?.textContent).toBe("Usage cap: 90%");

    // An account outside the order can be added; nothing is saved until Save.
    const notInOrder = container.querySelector("[role='region'][aria-label='Not in the order']")!;
    expect(notInOrder.textContent).toContain("Lin Pro");
    expect(buttonByText("Save order")?.disabled).toBe(true);
    expect(buttonByText("Discard changes")?.disabled).toBe(true);
    expect(poolApi.setCompanyOrder).not.toHaveBeenCalled();
  });

  it("reorders, removes and adds accounts, then saves the whole order once", async () => {
    const saved = order({ accountIds: [ADA.id, LIN.id] });
    poolApi.setCompanyOrder.mockResolvedValue(saved);
    await render();
    expect(buttonByLabel("Move House token up")?.disabled).toBe(true);
    expect(buttonByLabel("Move Ada Max down")?.disabled).toBe(true);

    await click(buttonByLabel("Move Ada Max up"));
    expect(orderedLabels()).toEqual(["Ada Max", "House token"]);
    expect(buttonByText("Save order")?.disabled).toBe(false);
    expect(container.textContent).toContain("Agents follow the saved order until you save.");

    await click(buttonByLabel("Remove House token from the order"));
    await click(buttonByLabel("Add Lin Pro to the order"));
    expect(orderedLabels()).toEqual(["Ada Max", "Lin Pro"]);
    // A removed account can be added back.
    expect(buttonByLabel("Add House token to the order")).not.toBeNull();

    await click(buttonByText("Save order"));
    expect(poolApi.setCompanyOrder).toHaveBeenCalledTimes(1);
    expect(poolApi.setCompanyOrder).toHaveBeenCalledWith(COMPANY_ID, { accountIds: [ADA.id, LIN.id] });
    expect(client.getQueryData(aiAccountPoolKeys.companyOrder(COMPANY_ID))).toEqual(saved);
    expect(invalidatePool).toHaveBeenCalled();
    // Saved: the draft is gone, so nothing is left to save.
    expect(buttonByText("Save order")?.disabled).toBe(true);
  });

  it("discards an unsaved change", async () => {
    await render();
    await click(buttonByLabel("Move House token down"));
    expect(orderedLabels()).toEqual(["Ada Max", "House token"]);
    await click(buttonByText("Discard changes"));
    expect(orderedLabels()).toEqual(["House token", "Ada Max"]);
    expect(buttonByText("Save order")?.disabled).toBe(true);
  });

  it("shows a refused save inline and keeps the draft", async () => {
    poolApi.setCompanyOrder.mockRejectedValue(new ApiError("In use", 409, {
      error: "Agents still follow the automatic order.",
      code: "ai_account_auto_order_in_use",
      details: { code: "ai_account_auto_order_in_use" },
    }));
    await render();
    await click(buttonByLabel("Remove House token from the order"));
    await click(buttonByLabel("Remove Ada Max from the order"));
    expect(orderedRows()).toHaveLength(0);
    // Emptying the order while agents follow it: the page says so before the server does.
    expect(container.textContent).toContain("2 agents follow this order. Give them a fixed account before you empty the order.");

    await click(buttonByText("Save order"));
    expect(poolApi.setCompanyOrder).toHaveBeenCalledWith(COMPANY_ID, { accountIds: [] });
    expect(container.querySelector("[role='alert']")?.textContent).toBe(
      "Agents still follow the automatic account order. Give them a fixed account before you empty the order.",
    );
    expect(buttonByText("Save order")?.disabled).toBe(false);
  });

  it("drops an account that is no longer available here when the order is saved, and says so on its row", async () => {
    poolApi.setCompanyOrder.mockResolvedValue(order({ accountIds: [ADA.id, HOUSE.id] }));
    await render({ order: order({ accountIds: ["acct-gone", HOUSE.id, ADA.id] }) });
    const gone = row(AI_ACCOUNT_BINDING_STATE_TEXT.account_unavailable)!;
    expect(gone.getAttribute("data-order-position")).toBe("1");
    expect(gone.textContent).toContain("Saving the order drops it.");

    await click(buttonByLabel("Move Ada Max up"));
    await click(buttonByText("Save order"));
    expect(poolApi.setCompanyOrder).toHaveBeenCalledWith(COMPANY_ID, { accountIds: [ADA.id, HOUSE.id] });
  });

  it("is read-only for a member who is not a company admin", async () => {
    await render({ order: order({ canChange: false, autoAgentCount: 1 }) });
    expect(container.textContent).toContain("1 agent follows this order.");
    expect(container.textContent).toContain("Only a company admin can change the order.");
    expect(orderedLabels()).toEqual(["House token", "Ada Max"]);
    expect(buttonByLabel("Move Ada Max up")).toBeNull();
    expect(buttonByLabel("Remove House token from the order")).toBeNull();
    expect(container.querySelector("[aria-label='Not in the order']")).toBeNull();
    expect(buttonByText("Save order")).toBeUndefined();
    // The caller still sets the cap of their own account.
    expect(capInput(HOUSE.id)).not.toBeNull();
  });

  it("says when the order is empty, and offers the company's accounts to a company admin", async () => {
    await render({ order: order({ accountIds: [], autoAgentCount: 0 }) });
    expect(container.textContent).toContain("No agent follows this order yet.");
    expect(container.textContent).toContain("No account is in the order yet. Add the accounts below, first choice first.");
    await click(buttonByLabel("Add House token to the order"));
    expect(orderedLabels()).toEqual(["House token"]);
    expect(buttonByText("Save order")?.disabled).toBe(false);
    await act(async () => root?.unmount());
    root = null;

    await render({ order: order({ accountIds: [], autoAgentCount: 0, canChange: false }) });
    expect(container.textContent).toContain("No account is in the order yet. A company admin sets it.");
  });

  it("waits for the company's accounts, and says when they cannot load", async () => {
    await render({ accounts: undefined });
    expect(container.textContent).toBe("Loading…");
    await act(async () => root?.unmount());
    root = null;

    await render({ accounts: undefined, accountsError: new ApiError("Forbidden", 403, { error: "Forbidden" }) });
    expect(container.querySelector("[role='alert']")?.textContent).toContain("Could not load this company's Claude accounts.");
  });

  it("lets the owner set, change and remove the usage cap of their own account", async () => {
    poolApi.update.mockResolvedValue({});
    await render();
    const input = capInput(HOUSE.id)!;
    const saveCap = () => buttonByText("Save cap", row("House token")!);
    expect(saveCap()?.disabled).toBe(true);

    await type(input, "150");
    expect(row("House token")!.textContent).toContain(USAGE_CAP_INPUT_ERROR);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(saveCap()?.disabled).toBe(true);

    await type(input, "90");
    expect(row("House token")!.textContent).toContain(USAGE_CAP_FIELD_HINT);
    expect(saveCap()?.disabled).toBe(false);
    await click(saveCap());
    expect(poolApi.update).toHaveBeenCalledWith(HOUSE.id, { usageCapPercent: 90 });
    expect(invalidatePool).toHaveBeenCalled();
  });

  it("removes a cap with an empty field or 100, which both mean up to the provider's limit", async () => {
    poolApi.update.mockResolvedValue({});
    const capped = { ...HOUSE, usageCapPercent: 85 };
    await render({ accounts: [capped, ADA, LIN] });
    const input = capInput(HOUSE.id)!;
    expect(input.value).toBe("85");
    expect(row("House token")!.querySelector("[data-usage-cap-marker='85']")).not.toBeNull();

    await type(input, "100");
    expect(row("House token")!.textContent).toContain(NO_USAGE_CAP_TEXT);
    await click(buttonByText("Save cap", row("House token")!));
    expect(poolApi.update).toHaveBeenLastCalledWith(HOUSE.id, { usageCapPercent: null });

    await type(input, "");
    await click(buttonByText("Save cap", row("House token")!));
    expect(poolApi.update).toHaveBeenLastCalledWith(HOUSE.id, { usageCapPercent: null });
  });

  it("shows a refused cap change inline", async () => {
    poolApi.update.mockRejectedValue(new ApiError("Forbidden", 403, { error: "Forbidden" }));
    await render();
    await type(capInput(HOUSE.id)!, "90");
    await click(buttonByText("Save cap", row("House token")!));
    expect(row("House token")!.querySelector("[role='alert']")?.textContent).toBe("You do not have access to this.");
  });
});
