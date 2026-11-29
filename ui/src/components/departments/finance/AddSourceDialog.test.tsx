// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { AddSourceDialog } from "./AddSourceDialog";

/**
 * Fork (finance, decision 8 of round 6): "Kaynak ekle" with a typed name the server's cleaning leaves empty: 422
 * `source_name_invalid` is said at the name field, which is marked invalid until it changes; other refusals stay at
 * the foot of the form.
 */

const financeApi = vi.hoisted(() => ({ createSource: vi.fn() }));
const projectsApi = vi.hoisted(() => ({ list: vi.fn() }));

vi.mock("@/api/business-finance", () => ({ businessFinanceApi: financeApi }));
vi.mock("@/api/projects", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/projects")>()),
  projectsApi,
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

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

async function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <AddSourceDialog open onOpenChange={() => undefined} companyId="company-1" sources={[]} initialService="adapty" onCreated={() => undefined} />
      </QueryClientProvider>,
    );
  });
  await waitFor(() => expect(document.body.querySelectorAll('[role="dialog"] option').length).toBeGreaterThan(1));
  return document.body.querySelector<HTMLElement>('[role="dialog"]')!;
}

function setValue(element: HTMLInputElement | HTMLSelectElement, value: string, event: "input" | "change") {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
  element.dispatchEvent(new Event(event, { bubbles: true }));
}

const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((button) => button.textContent?.trim() === text) as HTMLButtonElement | undefined;

describe("Finans › Kaynak ekle", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    financeApi.createSource.mockReset();
    projectsApi.list.mockReset().mockResolvedValue([{ id: "project-a", name: "Örnek uygulama A", archivedAt: null }] as unknown as Project[]);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("says a typed name that cleans to nothing at the name field and marks it until it changes", async () => {
    financeApi.createSource.mockRejectedValue(
      new ApiError("Invalid", 422, { error: "Invalid", code: "source_name_invalid", details: { field: "name" } }),
    );
    const dialog = await renderDialog();
    const name = dialog.querySelector<HTMLInputElement>("input")!;
    await act(async () => setValue(dialog.querySelector("select")!, "project-a", "change"));
    await act(async () => setValue(name, "$|;", "input"));
    await act(async () => buttonIn(dialog, "Ekle ve bağla")!.click());
    await waitFor(() => expect(financeApi.createSource).toHaveBeenCalledWith("company-1", { service: "adapty", projectId: "project-a", name: "$|;" }));
    await waitFor(() => expect(name.getAttribute("aria-invalid")).toBe("true"));
    const describedBy = name.getAttribute("aria-describedby");
    const alerts = [...dialog.querySelectorAll('[role="alert"]')];
    // Said once, under the field it is about.
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.id).toBe(describedBy);
    expect(alerts[0]?.textContent).toBe(
      "Bu ad yalnız izin verilmeyen işaretlerden oluşuyor. Harf ya da rakam içeren bir ad yaz ya da alanı boş bırak.",
    );

    await act(async () => setValue(name, "$|; Örnek", "input"));
    expect(name.hasAttribute("aria-invalid")).toBe(false);
    expect(dialog.querySelector('[role="alert"]')).toBeNull();
  });

  it("keeps any other refusal at the foot of the form", async () => {
    financeApi.createSource.mockRejectedValue(new ApiError("Exists", 409, { error: "Exists", code: "source_exists" }));
    const dialog = await renderDialog();
    await act(async () => setValue(dialog.querySelector("select")!, "project-a", "change"));
    await act(async () => buttonIn(dialog, "Ekle ve bağla")!.click());
    await waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("Bu ürün için bu kaynak zaten var."));
    expect(dialog.querySelector("input")?.hasAttribute("aria-invalid")).toBe(false);
  });
});
