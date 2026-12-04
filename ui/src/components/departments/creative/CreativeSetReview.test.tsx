// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreativeComment, CreativeVersion, CreativeVersionMedia } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { CreativeSetReview } from "./CreativeSetReview";
import { mediaName, pickMedia, setCounts, setGroups } from "./creative-model";

const mocks = vi.hoisted(() => ({ creative: { setMediaVerdict: vi.fn() } }));
vi.mock("../../../api/creative", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/creative")>()),
  creativeApi: mocks.creative,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function media(position: number, locale: string, values: Partial<CreativeVersionMedia> = {}): CreativeVersionMedia {
  return {
    id: `m-${locale}-${position}`,
    versionId: "v-1",
    position,
    attachment: { id: `a-${locale}-${position}`, contentType: "image/png", url: `/files/${locale}-${position}.png` },
    label: null,
    locale,
    device: "iphone-6.9",
    caption: null,
    verdict: null,
    verdictByName: null,
    verdictAt: null,
    verdictCarried: false,
    commentCount: 0,
    ...values,
  };
}

const SET = [
  media(0, "en-GB", { label: "1", verdict: "ok", verdictByName: "Kerem" }),
  media(1, "en-GB", { label: "2", verdict: "fix", commentCount: 1 }),
  media(2, "he", { label: "1" }),
  media(3, "he", { label: "2", verdict: "ok", verdictCarried: true }),
];

function version(values: Partial<CreativeVersion> = {}): CreativeVersion {
  return {
    id: "v-1",
    creativeItemId: "piece-1",
    versionNumber: 2,
    attachment: SET[0]!.attachment,
    stage: "draft",
    note: null,
    createdByAgent: null,
    createdByUserId: null,
    createdByUserName: null,
    verdict: "pending",
    decisionInteractionId: "card-1",
    decision: null,
    decidedByName: null,
    decisionNote: null,
    createdAt: "2026-12-04T10:00:00.000Z",
    media: SET,
    ...values,
  };
}

const PIN_COMMENT: CreativeComment = {
  id: "c-1",
  versionId: "v-1",
  mediaId: "m-en-GB-1",
  author: { kind: "user", id: "u-1", name: "Kerem" },
  body: "Telefon yamuk",
  mediaTimeSec: null,
  pinX: 0.5,
  pinY: 0.5,
  createdAt: "2026-12-04T10:05:00.000Z",
};

describe("set model", () => {
  it("groups by language in order, names pictures, counts marks and opens on the first to fix", () => {
    expect(setGroups(SET).map((group) => [group.locale, group.items.map((entry) => entry.position)])).toEqual([
      ["en-GB", [0, 1]],
      ["he", [2, 3]],
    ]);
    expect(mediaName(SET[1]!)).toBe("2 · en-GB");
    expect(mediaName(media(4, "he"))).toBe("5 · he");
    expect(setCounts(SET)).toEqual({ ok: 2, fix: 1, open: 1 });
    expect(pickMedia(SET, null)?.id).toBe("m-en-GB-1");
    expect(pickMedia(SET, "m-he-3")?.id).toBe("m-he-3");
    expect(pickMedia(SET, "gone")?.id).toBe("m-en-GB-1");
  });
});

describe("CreativeSetReview", () => {
  let container: HTMLDivElement;
  let root: Root;
  let client: QueryClient;
  const onSelectMedia = vi.fn();
  const onPickPoint = vi.fn();

  beforeEach(async () => {
    vi.clearAllMocks();
    await i18n.changeLanguage("tr");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mocks.creative.setMediaVerdict.mockResolvedValue({ id: "x", verdict: "ok", verdictAt: null, commentId: null });
  });

  afterEach(() => {
    act(() => root.unmount());
    client.clear();
    container.remove();
  });

  async function render(props: { canMark: boolean; selectedMediaId?: string | null; draftPin?: { x: number; y: number } | null }) {
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <CreativeSetReview
            version={version()}
            comments={[PIN_COMMENT]}
            canMark={props.canMark}
            selectedMediaId={props.selectedMediaId ?? null}
            onSelectMedia={onSelectMedia}
            draftPin={props.draftPin ?? null}
            onPickPoint={onPickPoint}
          />
        </QueryClientProvider>,
      );
    });
  }

  const button = (text: string) =>
    [...container.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === text) ?? null;

  it("shows the set by language with its counts and the picture to fix large, with its pin", async () => {
    await render({ canMark: false });
    const text = container.textContent ?? "";
    expect(text).toContain("Set · 4 görsel");
    expect(text).toContain("2 tamam");
    expect(text).toContain("1 düzeltilecek");
    expect(text).toContain("1 bakılmadı");
    const thumbs = [...container.querySelectorAll("button[aria-pressed]")];
    expect(thumbs.map((thumb) => thumb.getAttribute("aria-label"))).toEqual([
      "Görsel 1 · en-GB (tamam); büyüt",
      "Görsel 2 · en-GB (düzeltilecek); büyüt",
      "Görsel 1 · he (bakılmadı); büyüt",
      "Görsel 2 · he (tamam); büyüt",
    ]);
    expect(thumbs[1]!.getAttribute("aria-pressed")).toBe("true");
    expect(text).toContain("v2 · 2 · en-GB");
    // The shown picture's own pin, numbered on it.
    expect(container.querySelector("span[title='Telefon yamuk']")?.textContent).toBe("1");
    // People who do not decide see no marks to set.
    expect(button("Tamam")).toBeNull();

    await act(async () => {
      (thumbs[2] as HTMLButtonElement).click();
    });
    expect(onSelectMedia).toHaveBeenCalledWith("m-he-2");
  });

  it("says when an ok came from the previous version", async () => {
    await render({ canMark: false, selectedMediaId: "m-he-3" });
    expect(container.textContent).toContain("Önceki sürümde onaylandı, değişmedi.");
  });

  it("marks a picture fine and moves on to the next picture nobody looked at", async () => {
    await render({ canMark: true, selectedMediaId: "m-en-GB-1" });
    await act(async () => {
      button("Tamam")!.click();
    });
    await act(async () => {
      await vi.waitFor(() => expect(onSelectMedia).toHaveBeenCalledWith("m-he-2"));
    });
    expect(mocks.creative.setMediaVerdict).toHaveBeenCalledWith("m-en-GB-1", { verdict: "ok" });
  });

  it("marks a picture to fix with a note at the picked point", async () => {
    await render({ canMark: true, selectedMediaId: "m-he-2", draftPin: { x: 0.25, y: 0.75 } });
    await act(async () => {
      button("Düzelt…")!.click();
    });
    const note = container.querySelector("textarea") as HTMLTextAreaElement;
    expect(note).not.toBeNull();
    expect(container.textContent).toContain("%25");
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setValue.call(note, "Sayfa sağa kaymış");
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      button("Düzelt olarak işaretle")!.click();
    });
    await act(async () => {
      await vi.waitFor(() => expect(mocks.creative.setMediaVerdict).toHaveBeenCalled());
    });
    expect(mocks.creative.setMediaVerdict).toHaveBeenCalledWith("m-he-2", {
      verdict: "fix",
      note: "Sayfa sağa kaymış",
      pinX: 0.25,
      pinY: 0.75,
    });
    expect(onPickPoint).toHaveBeenCalledWith(null);
  });
});
