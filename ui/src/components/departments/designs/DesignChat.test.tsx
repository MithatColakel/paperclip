// @vitest-environment jsdom

import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesignRevision, DesignScreenActivityEntry, DesignScreenComment } from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
import { i18n } from "../../../i18n";
import { DesignChat } from "./DesignChat";

const designScreensApi = vi.hoisted(() => ({ comment: vi.fn() }));
const heartbeatsApi = vi.hoisted(() => ({ liveRunsForIssue: vi.fn() }));
vi.mock("@/api/designScreens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/designScreens")>()),
  designScreensApi,
}));
vi.mock("@/api/heartbeats", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/heartbeats")>()),
  heartbeatsApi,
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const V2: DesignRevision = {
  key: "version-2",
  kind: "version",
  proposal: { id: "proposal-1", issueId: "issue-1", identifier: "TES-7", title: "Ana ekran", stage: "revision", ordinal: 1 },
  versionId: "version-2",
  versionNumber: 2,
  label: "Öneri 1 · v2",
  attachment: { id: "a-2", contentType: "image/png", url: "/api/attachments/a-2/content" },
  note: "Düğme büyüdü",
  createdBy: { kind: "agent", id: "agent-1", name: "SecurezoneDesigner" },
  verdict: "pending",
  isLive: false,
  createdAt: "2026-11-27T10:00:00.000Z",
};

const COMMENT: DesignScreenComment = {
  mediaId: null,
  id: "comment-1",
  proposalId: "proposal-1",
  versionId: "version-2",
  author: { kind: "user", id: "user-1", name: "Berfu" },
  body: "Yeşil daha koyu olsun",
  mediaTimeSec: null,
  pinX: 0.4,
  pinY: 0.6,
  createdAt: "2026-11-27T11:00:00.000Z",
};

let container: HTMLDivElement;
let root: Root;
const onOpenRoles = vi.fn();

const DECISION_V1: DesignScreenActivityEntry = {
  id: "act-1",
  proposalId: "proposal-1",
  kind: "decision_answered",
  actor: { kind: "user", name: "Berfu" },
  stage: null,
  previousStage: null,
  versionNumber: 1,
  outcome: "changes_requested",
  roadmapItem: null,
  createdAt: "2026-11-27T09:00:00.000Z",
};

interface HarnessProps {
  designerName: string | null;
  open: boolean;
  /** Fork (design fix): what the open proposal is for. */
  openIntent?: "fix" | "change" | null;
  pin?: { x: number; y: number } | null;
  activity?: DesignScreenActivityEntry[];
  retired?: boolean;
}

function Harness(props: HarnessProps) {
  const [draft, setDraft] = useState("");
  const [pin, setPin] = useState(props.pin ?? null);
  return (
    <DesignChat
      screenId="screen-1"
      comments={[COMMENT]}
      revisions={[V2]}
      activity={props.activity ?? [DECISION_V1]}
      openProposal={
        props.open ? { issueId: "issue-1", assigneeName: "SecurezoneDesigner", intent: props.openIntent } : null
      }
      designerName={props.designerName}
      retired={props.retired}
      baselineVersionLabel="5.0.8"
      selectedRevision={V2}
      draftPin={pin}
      onClearPin={() => setPin(null)}
      draft={draft}
      onDraftChange={setDraft}
      onOpenRoles={onOpenRoles}
    />
  );
}

async function render(props: HarnessProps) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <Harness {...props} />
      </QueryClientProvider>,
    );
  });
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function waitFor(assertion: () => void) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 40; attempt++) {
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

async function typeInto(element: HTMLTextAreaElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
  });
}

function button(text: string) {
  const match = [...container.querySelectorAll("button")].find((item) => item.textContent?.trim() === text);
  expect(match, `Missing button "${text}"`).toBeTruthy();
  return match as HTMLButtonElement;
}

describe("DesignChat", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    designScreensApi.comment.mockReset();
    heartbeatsApi.liveRunsForIssue.mockReset().mockResolvedValue([{ id: "run-1", status: "running" }]);
    onOpenRoles.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("shows one timeline of decisions, revisions and messages, and the designer at work", async () => {
    await render({ designerName: "SecurezoneDesigner", open: true });
    const lines = [...container.querySelectorAll("ol > li")].map((line) => line.textContent ?? "");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("Karar · v1: Düzeltme istendi");
    expect(lines[1]).toContain("Yeni revizyon: Öneri 1 · v2");
    expect(lines[1]).toContain("Karar bekliyor");
    expect(lines[2]).toContain("Berfu");
    expect(lines[2]).toContain("Öneri 1 · v2");
    expect(lines[2]).toContain("Görselde: %40 / %60");
    await waitFor(() => expect(container.textContent).toContain("Çalışıyor"));
    expect(heartbeatsApi.liveRunsForIssue).toHaveBeenCalledWith("issue-1");
  });

  it("writes to the screen about the selected revision and the picked point", async () => {
    designScreensApi.comment.mockResolvedValue({ comment: {}, proposal: {}, openedProposal: false });
    await render({ designerName: "SecurezoneDesigner", open: true, pin: { x: 0.25, y: 0.5 } });
    expect(container.textContent).toContain("Revizyon: Öneri 1 · v2");
    const box = container.querySelector<HTMLTextAreaElement>("#design-chat-body")!;
    expect(button("Gönder").disabled).toBe(true);
    await typeInto(box, "Başlık biraz küçülsün");
    await click(button("Gönder"));
    await waitFor(() => expect(designScreensApi.comment).toHaveBeenCalledTimes(1));
    expect(designScreensApi.comment).toHaveBeenCalledWith("screen-1", {
      body: "Başlık biraz küçülsün",
      versionId: "version-2",
      pinX: 0.25,
      pinY: 0.5,
    });
    await waitFor(() => expect(container.textContent).toContain("Gönderildi."));
    expect(box.value).toBe("");
  });

  it("drops the point with the revision: a message without a picture carries no point", async () => {
    designScreensApi.comment.mockResolvedValue({ comment: {}, proposal: {}, openedProposal: false });
    await render({ designerName: "SecurezoneDesigner", open: true, pin: { x: 0.25, y: 0.5 } });
    expect(container.textContent).toContain("%25");
    const remove = container.querySelector<HTMLButtonElement>("button[aria-label='Revizyonu çıkar']");
    expect(remove).not.toBeNull();
    await click(remove!);
    expect(container.textContent).not.toContain("Revizyon: Öneri 1 · v2");
    expect(container.textContent).not.toContain("%25");
    await typeInto(container.querySelector<HTMLTextAreaElement>("#design-chat-body")!, "Genel olarak sade olsun");
    await click(button("Gönder"));
    await waitFor(() => expect(designScreensApi.comment).toHaveBeenCalledTimes(1));
    expect(designScreensApi.comment).toHaveBeenCalledWith("screen-1", {
      body: "Genel olarak sade olsun",
      versionId: null,
      pinX: null,
      pinY: null,
    });
  });

  it("reads the screen again when the designer's run ends", async () => {
    heartbeatsApi.liveRunsForIssue.mockResolvedValueOnce([{ id: "run-1", status: "running" }]).mockResolvedValue([]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <Harness designerName="SecurezoneDesigner" open />
        </QueryClientProvider>,
      );
    });
    await waitFor(() => expect(container.textContent).toContain("Çalışıyor"));
    expect(invalidate).not.toHaveBeenCalled();
    await act(async () => {
      await client.refetchQueries({ queryKey: ["issues", "live-runs", "issue-1"] });
    });
    await waitFor(() => expect(container.textContent).toContain("Boşta"));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["designs"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["creative"] });
  });

  it("says a message opens a task for the designer when nothing is open", async () => {
    await render({ designerName: "SecurezoneDesigner", open: false });
    // Fork (design fix): a new proposal is a fix by default.
    expect(container.textContent).toContain("Yazdığınızda SecurezoneDesigner için bir düzeltme işi açılır.");
    expect(heartbeatsApi.liveRunsForIssue).not.toHaveBeenCalled();
  });

  it("opens a fix by default and a design change when that is picked (design fix)", async () => {
    designScreensApi.comment.mockResolvedValue({ comment: {}, proposal: {}, openedProposal: true });
    await render({ designerName: "SecurezoneDesigner", open: false });
    const fix = button("Düzeltme");
    const change = button("Tasarım değişikliği");
    expect(fix.getAttribute("aria-pressed")).toBe("true");
    expect(change.getAttribute("aria-pressed")).toBe("false");
    const box = container.querySelector<HTMLTextAreaElement>("#design-chat-body")!;
    await typeInto(box, "Paywall bozuk");
    await click(button("Gönder"));
    await waitFor(() => expect(designScreensApi.comment).toHaveBeenCalledTimes(1));
    expect(designScreensApi.comment).toHaveBeenLastCalledWith("screen-1", expect.objectContaining({ body: "Paywall bozuk", intent: "fix" }));

    await click(button("Tasarım değişikliği"));
    expect(button("Tasarım değişikliği").getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("Yazdığınızda SecurezoneDesigner için bir tasarım değişikliği işi açılır.");
    expect(container.textContent).toContain("Reddedilirse kapanabilir.");
    await typeInto(box, "Yeni bir karşılama ekranı");
    await click(button("Gönder"));
    await waitFor(() => expect(designScreensApi.comment).toHaveBeenCalledTimes(2));
    expect(designScreensApi.comment).toHaveBeenLastCalledWith(
      "screen-1",
      expect.objectContaining({ body: "Yeni bir karşılama ekranı", intent: "change" }),
    );
    // After a message the choice is back on the default.
    await waitFor(() => expect(button("Düzeltme").getAttribute("aria-pressed")).toBe("true"));
  });

  it("offers no choice while a proposal is open and names what it is for (design fix)", async () => {
    await render({ designerName: "SecurezoneDesigner", open: true, openIntent: "fix" });
    expect(container.textContent).not.toContain("Bu mesaj ne için?");
    expect(container.querySelector("[data-testid='design-chat-open-intent']")?.textContent).toBe("Açık iş: Düzeltme");
  });

  it("explains a missing designer and links to the roles", async () => {
    designScreensApi.comment.mockRejectedValue(
      new ApiError("Bu ürünün tasarımcısı seçilmedi.", 422, { code: "design_roles_missing", details: { params: { projectId: "p" } } }),
    );
    await render({ designerName: "SecurezoneDesigner", open: false });
    await typeInto(container.querySelector<HTMLTextAreaElement>("#design-chat-body")!, "Renkler değişsin");
    await click(button("Gönder"));
    await waitFor(() => expect(container.querySelector("[role='alert']")?.textContent).toContain("Bu ürünün tasarımcısı ya da uygulayanı seçilmedi."));
    await click(button("Rolleri seç"));
    expect(onOpenRoles).toHaveBeenCalledTimes(1);
  });

  it("keeps the box closed without a designer", async () => {
    await render({ designerName: null, open: false });
    expect(container.querySelector<HTMLTextAreaElement>("#design-chat-body")!.disabled).toBe(true);
    expect(container.textContent).toContain("Bu ürünün tasarımcısı seçilmedi; mesaj gönderilemez.");
  });

  it("still takes a message for an open proposal when the product has no designer any more", async () => {
    designScreensApi.comment.mockResolvedValue({ comment: {}, proposal: {}, openedProposal: false });
    await render({ designerName: null, open: true });
    const box = container.querySelector<HTMLTextAreaElement>("#design-chat-body")!;
    expect(box.disabled).toBe(false);
    expect(container.textContent).toContain("Mesajın tasarımcıya doğrudan gider; PM'i beklemez.");
    await typeInto(box, "Başlık ortalansın");
    await click(button("Gönder"));
    await waitFor(() => expect(designScreensApi.comment).toHaveBeenCalledTimes(1));
  });

  it("closes the box on a retired screen and says why", async () => {
    await render({ designerName: "SecurezoneDesigner", open: true, retired: true });
    expect(container.querySelector<HTMLTextAreaElement>("#design-chat-body")!.disabled).toBe(true);
    expect(button("Gönder").disabled).toBe(true);
    expect(container.textContent).toContain("Bu ekran artık kullanılmıyor; buraya mesaj yazılmaz.");
  });

  it("names a decided revision as the revision list does, for any proposal of the screen", async () => {
    await render({
      designerName: "SecurezoneDesigner",
      open: false,
      activity: [
        { ...DECISION_V1, id: "act-2", versionNumber: 2, outcome: "approved", createdAt: "2026-11-27T12:00:00.000Z" },
        { ...DECISION_V1, id: "act-3", kind: "build_task_created", outcome: null, versionNumber: 2, createdAt: "2026-11-27T12:01:00.000Z" },
      ],
    });
    const lines = [...container.querySelectorAll("ol > li")].map((line) => line.textContent ?? "");
    expect(lines.some((line) => line.includes("Karar · Öneri 1 · v2: Onaylandı"))).toBe(true);
    expect(lines.some((line) => line.includes("Yapım görevi açıldı"))).toBe(true);
  });

  it("says in the viewer's language when the open task takes no message from them", async () => {
    designScreensApi.comment.mockRejectedValue(
      new ApiError("You may not comment on this task", 403, { error: "You may not comment on this task", code: "issue_write_denied" }),
    );
    await render({ designerName: "SecurezoneDesigner", open: true });
    await typeInto(container.querySelector<HTMLTextAreaElement>("#design-chat-body")!, "Bir soru");
    await click(button("Gönder"));
    await waitFor(() => expect(container.querySelector("[role='alert']")?.textContent).toContain("Bu ekranın açık işine yazma iznin yok."));
    expect(container.querySelector("[role='alert']")?.textContent).not.toContain("You may not");
  });
});
