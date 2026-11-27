// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Issue, IssueReleaseTag } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { IssueReleaseTagSlot } from "./IssueReleaseTag";

const releaseWork = vi.hoisted(() => ({
  loadIssueReleaseTag: vi.fn(),
  releaseWorkApi: {
    issueTags: vi.fn(),
    blockWithReason: vi.fn(),
    setWaitReason: vi.fn(),
    clearWaitReason: vi.fn(),
    syncLabels: vi.fn(),
  },
}));
const pushToast = vi.hoisted(() => vi.fn());

vi.mock("../../../api/releaseWork", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/releaseWork")>()),
  loadIssueReleaseTag: releaseWork.loadIssueReleaseTag,
  releaseWorkApi: releaseWork.releaseWorkApi,
}));
vi.mock("../../../context/ToastContext", () => ({ useOptionalToastActions: () => ({ pushToast }) }));
vi.mock("@/lib/router", async () => ({
  ...(await import("react-router-dom")),
  useActiveCompanyPrefix: () => "TES",
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const COMPANY = "company-1";
const RELEASE_ID = "3f2b7c1e-8d4a-4b6f-9a2e-5c7d1e0f4a21";

function issue(status: Issue["status"]): Pick<Issue, "id" | "companyId" | "status"> {
  return { id: "issue-1", companyId: COMPANY, status };
}

function tag(overrides: Partial<IssueReleaseTag> = {}): IssueReleaseTag {
  return {
    issueId: "issue-1",
    release: { id: RELEASE_ID, label: "Securezone iOS 5.0.9", version: "5.0.9", status: "testing", projectId: "p1", archived: false },
    wait: null,
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

function queryClient(roomsEnabled: boolean | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  if (roomsEnabled !== null) client.setQueryData(["departments", COMPANY], { companyId: COMPANY, enabled: roomsEnabled, departments: [] });
  return client;
}

async function render(node: React.ReactNode, client: QueryClient | null) {
  await act(async () => {
    root.render(
      client ? (
        <QueryClientProvider client={client}>
          <MemoryRouter>{node}</MemoryRouter>
        </QueryClientProvider>
      ) : (
        <MemoryRouter>{node}</MemoryRouter>
      ),
    );
  });
  // The tag query resolves on the next ticks.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

function setInput(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!;
  setter.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(async () => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  releaseWork.loadIssueReleaseTag.mockReset();
  Object.values(releaseWork.releaseWorkApi).forEach((fn) => fn.mockReset());
  pushToast.mockReset();
  await i18n.changeLanguage("tr");
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

describe("IssueReleaseTagSlot", () => {
  it("renders nothing outside a query provider (upstream screens and tests stay as they are)", async () => {
    await render(<IssueReleaseTagSlot issue={issue("todo")} />, null);
    expect(container.innerHTML).toBe("");
    expect(releaseWork.loadIssueReleaseTag).not.toHaveBeenCalled();
  });

  it("asks for nothing while the company's rooms are not known to be set up", async () => {
    await render(<IssueReleaseTagSlot issue={issue("todo")} />, queryClient(null));
    expect(container.innerHTML).toBe("");
    await render(<IssueReleaseTagSlot issue={issue("todo")} />, queryClient(false));
    expect(container.innerHTML).toBe("");
    expect(releaseWork.loadIssueReleaseTag).not.toHaveBeenCalled();
  });

  it("shows the release chip and what a blocked task waits for in a task row", async () => {
    releaseWork.loadIssueReleaseTag.mockResolvedValue(
      tag({ wait: { reason: null, blockers: [{ id: "b1", identifier: "TES-5", title: "Backend", status: "todo" }], hiddenBlockerCount: 0, pendingDecision: false } }),
    );
    await render(<IssueReleaseTagSlot issue={issue("blocked")} />, queryClient(true));
    expect(releaseWork.loadIssueReleaseTag).toHaveBeenCalledWith(COMPANY, "issue-1");
    const chip = container.querySelector<HTMLAnchorElement>('[data-testid="issue-release-chip"]')!;
    expect(chip.querySelector('[data-size="wide"]')!.textContent).toBe("Securezone iOS 5.0.9");
    // A phone row shows the version only; the link's name keeps the whole label.
    expect(chip.querySelector('[data-size="phone"]')!.textContent).toBe("5.0.9");
    expect(chip.getAttribute("href")).toBe(`/roadmap/${RELEASE_ID}`);
    // The link's name starts with the text a row shows (WCAG 2.5.3).
    expect(chip.getAttribute("aria-label")).toBe("Securezone iOS 5.0.9 · Testte");
    const waitChip = container.querySelector('[data-testid="issue-wait-chip"]')!;
    expect(waitChip.querySelector('[data-size="wide"]')!.textContent).toBe("Bekliyor: TES-5");
    // A phone row drops the "Bekliyor:" word (the clock says it); screen readers still hear it.
    expect(waitChip.querySelector('[data-size="phone"]')!.textContent).toBe("TES-5");
    expect(waitChip.querySelector(".sr-only")!.textContent).toBe("Bekliyor: TES-5");
    // Rows never offer the editor.
    expect(container.querySelector("button")).toBeNull();
  });

  it("hides the wait of a task that is no longer blocked", async () => {
    releaseWork.loadIssueReleaseTag.mockResolvedValue(
      tag({ wait: { reason: null, blockers: [], hiddenBlockerCount: 0, pendingDecision: true } }),
    );
    await render(<IssueReleaseTagSlot issue={issue("done")} />, queryClient(true));
    expect(container.querySelector('[data-testid="issue-wait-chip"]')).toBeNull();
    expect(container.querySelector('[data-testid="issue-release-chip"]')).not.toBeNull();
  });

  it("puts a task on hold from the task page with what it waits for", async () => {
    releaseWork.loadIssueReleaseTag.mockResolvedValue(tag());
    releaseWork.releaseWorkApi.blockWithReason.mockResolvedValue({ id: "issue-1", status: "blocked" });
    await render(<IssueReleaseTagSlot issue={issue("in_progress")} variant="header" />, queryClient(true));
    const chip = container.querySelector('[data-testid="issue-release-chip"]')!;
    expect(chip.textContent).toBe("Sürüm: Securezone iOS 5.0.9· Testte");
    expect(chip.getAttribute("aria-label")).toBe("Sürüm: Securezone iOS 5.0.9 · Testte");
    // A task that never moved shows no move.
    expect(container.querySelector('[data-testid="issue-release-move"]')).toBeNull();

    const hold = Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes("Beklet"))!;
    // Named by its visible word, so "click Beklet" works; the hint is only its description.
    expect(hold.getAttribute("aria-label")).toBeNull();
    expect(hold.getAttribute("title")).toBeNull();
    const hint = document.getElementById(hold.getAttribute("aria-describedby")!)!;
    expect(hint.textContent).toBe("Görevi beklemeye al ve neyi beklediğini yaz");
    await act(async () => hold.click());
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Görevi beklemeye al");
    const device = Array.from(dialog.querySelectorAll("button")).find((button) => button.textContent === "Cihaz")!;
    await act(async () => device.click());
    expect(device.getAttribute("aria-pressed")).toBe("true");

    const submit = Array.from(dialog.querySelectorAll("button")).find((button) => button.textContent === "Beklemeye al")!;
    await act(async () => submit.click());
    expect(dialog.querySelector('[role="alert"]')!.textContent).toBe("Neyi beklediğini yaz.");
    expect(releaseWork.releaseWorkApi.blockWithReason).not.toHaveBeenCalled();

    await act(async () => setInput(dialog.querySelector("textarea")!, "  Berna iPhone'unda cihaz testi "));
    await act(async () => submit.click());
    expect(releaseWork.releaseWorkApi.blockWithReason).toHaveBeenCalledWith("issue-1", {
      kind: "device",
      note: "Berna iPhone'unda cihaz testi",
      untilAt: null,
    });
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Görev beklemeye alındı", tone: "success" }));
  });

  it("shows on the task page that the task moved from another release; rows stay compact", async () => {
    const moved = tag({
      release: {
        id: RELEASE_ID,
        label: "Securezone iOS 5.0.9",
        version: "5.0.9",
        status: "testing",
        projectId: "p1",
        archived: false,
        movedFrom: { releaseId: "r-508", label: "Securezone iOS 5.0.8", at: "2026-11-26T12:00:00.000Z" },
      },
    });
    releaseWork.loadIssueReleaseTag.mockResolvedValue(moved);
    await render(<IssueReleaseTagSlot issue={issue("done")} variant="header" />, queryClient(true));
    const note = container.querySelector('[data-testid="issue-release-move"]')!;
    expect(note.textContent).toBe("Taşındı: 5.0.8 → 5.0.9 · 26 Kas");
    expect(note.getAttribute("title")).toBe("Sürüm değişti: Securezone iOS 5.0.8 → Securezone iOS 5.0.9, 26 Kasım 2026");

    await render(<IssueReleaseTagSlot issue={issue("done")} />, queryClient(true));
    expect(container.querySelector('[data-testid="issue-release-move"]')).toBeNull();
    expect(container.querySelector('[data-testid="issue-release-chip"]')).not.toBeNull();
  });

  it("edits the wait of a blocked task and shows the server's refusal in the viewer's language", async () => {
    releaseWork.loadIssueReleaseTag.mockResolvedValue(
      tag({
        wait: {
          reason: { kind: "person", note: "Mithat'ın onayı", untilAt: null, waitingOnUserId: null, waitingOnUserName: null, updatedAt: "2026-11-26T10:00:00.000Z" },
          blockers: [],
          hiddenBlockerCount: 0,
          pendingDecision: false,
        },
      }),
    );
    releaseWork.releaseWorkApi.clearWaitReason.mockRejectedValue(
      new ApiError("x", 422, { error: "x", code: "wait_reason_still_needed" }),
    );
    await i18n.changeLanguage("en");
    await render(<IssueReleaseTagSlot issue={issue("blocked")} variant="header" />, queryClient(true));
    expect(container.querySelector('[data-testid="issue-wait-chip"]')!.textContent).toBe("Waiting: Mithat'ın onayı");
    const edit = container.querySelector<HTMLButtonElement>('button[aria-label="Change what it waits for"]')!;
    await act(async () => edit.click());
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector("textarea")!.value).toBe("Mithat'ın onayı");
    const remove = Array.from(dialog.querySelectorAll("button")).find((button) => button.textContent === "Remove reason")!;
    await act(async () => remove.click());
    expect(dialog.querySelector('[role="alert"]')!.textContent).toContain("Nothing else explains this hold");
  });
});
