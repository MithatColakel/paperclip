// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DecisionCenterMedia } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { DecisionMedia } from "./DecisionMedia";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const media: DecisionCenterMedia[] = [
  { attachmentId: "img-1", url: "/api/attachments/img-1/content", contentType: "image/png", caption: "Açık tema" },
  { attachmentId: "vid-1", url: "/api/attachments/vid-1/content", contentType: "video/mp4", caption: "15 sn dikey" },
  { attachmentId: "img-2", url: "/api/attachments/img-2/content", contentType: "image/jpeg", caption: null },
  { attachmentId: "pdf-1", url: "/api/attachments/pdf-1/content", contentType: "application/pdf", caption: "Brief" },
];

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function waitFor(assertion: () => void) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 50; attempt++) {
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

async function render(list: DecisionCenterMedia[]) {
  await act(async () => {
    root.render(<DecisionMedia media={list} question="Açılış ekranı bu olsun mu?" />);
  });
}

describe("DecisionMedia", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("shows pictures as buttons, videos as players and other files as links, each with its caption", async () => {
    await render(media);
    const list = container.querySelector("ul")!;
    expect(list.getAttribute("aria-label")).toBe("Görseller ve videolar");
    const images = [...container.querySelectorAll("button img")];
    expect(images.map((image) => image.getAttribute("src"))).toEqual([
      "/api/attachments/img-1/content",
      "/api/attachments/img-2/content",
    ]);
    expect(images[1]!.getAttribute("alt")).toBe("Görsel 3");
    const video = container.querySelector("video")!;
    expect(video.getAttribute("src")).toBe("/api/attachments/vid-1/content");
    expect(video.hasAttribute("controls")).toBe(true);
    expect(video.getAttribute("preload")).toBe("metadata");
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/api/attachments/pdf-1/content");
    expect([...container.querySelectorAll("figcaption")].map((caption) => caption.textContent)).toEqual([
      "Açık tema",
      "15 sn dikey",
      "Brief",
    ]);
    expect(container.querySelector("button")?.getAttribute("aria-label")).toBe("Büyüt: Açık tema");
  });

  it("opens a picture large in a dialog with the question and its caption", async () => {
    await render(media);
    await act(async () => {
      (container.querySelector("button") as HTMLButtonElement).click();
    });
    const dialog = document.querySelector("[role='dialog']")!;
    expect(dialog).toBeTruthy();
    expect(dialog.textContent).toContain("Açılış ekranı bu olsun mu?");
    expect(dialog.textContent).toContain("Açık tema");
    expect(dialog.querySelector("img")?.getAttribute("src")).toBe("/api/attachments/img-1/content");
  });

  it("puts the focus back on the small picture when the large one closes", async () => {
    await render(media);
    const second = container.querySelectorAll("button")[1] as HTMLButtonElement;
    // A click (Safari does not focus a clicked button), then Esc.
    await act(async () => second.click());
    expect(document.querySelector("[role='dialog'] img")?.getAttribute("src")).toBe("/api/attachments/img-2/content");
    act(() => {
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    await waitFor(() => expect(document.querySelector("[role='dialog']")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(second));
  });

  it("shows nothing for a card without pictures", async () => {
    await render([]);
    expect(container.innerHTML).toBe("");
  });
});
