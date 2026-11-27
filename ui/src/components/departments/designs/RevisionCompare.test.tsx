// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { i18n } from "../../../i18n";
import { RevisionCompare, type CompareOption } from "./RevisionCompare";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPTIONS: CompareOption[] = [
  { key: "v-2", label: "Öneri 1 · v2", attachment: { url: "/api/attachments/a-2/content", contentType: "image/png" } },
  { key: "v-1", label: "Öneri 1 · v1", attachment: { url: "/api/attachments/a-1/content", contentType: "image/png" } },
  { key: "baseline", label: "Uygulamadaki · 5.0.8", attachment: { url: "/api/attachments/a-0/content", contentType: "image/png" } },
];

let container: HTMLDivElement;
let root: Root;

async function render(options: CompareOption[], left: string | null, right: string | null) {
  await act(async () => {
    root.render(<RevisionCompare options={options} defaultLeft={left} defaultRight={right} />);
  });
}

async function choose(element: HTMLSelectElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
  });
}

function images() {
  return [...container.querySelectorAll("img")].map((image) => image.getAttribute("src"));
}

function modeButton(text: string) {
  return [...container.querySelectorAll("button")].find((button) => button.textContent === text)!;
}

describe("RevisionCompare", () => {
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

  it("shows two revisions side by side, from two pickers", async () => {
    await render(OPTIONS, "baseline", "v-2");
    expect(images()).toEqual(["/api/attachments/a-0/content", "/api/attachments/a-2/content"]);
    const [left, right] = [...container.querySelectorAll("select")];
    expect(container.querySelector(`label[for='${left!.id}']`)?.textContent).toBe("Sol taraf");
    expect(container.querySelector(`label[for='${right!.id}']`)?.textContent).toBe("Sağ taraf");
    await choose(left!, "v-1");
    expect(images()).toEqual(["/api/attachments/a-1/content", "/api/attachments/a-2/content"]);
    expect(container.querySelector("img")?.getAttribute("alt")).toBe("Görsel: Öneri 1 · v1");
  });

  it("switches between side by side and the selected one only", async () => {
    await render(OPTIONS, "baseline", "v-2");
    expect(modeButton("Yan yana").getAttribute("aria-pressed")).toBe("true");
    await click(modeButton("Yalnız seçilen"));
    expect(modeButton("Yalnız seçilen").getAttribute("aria-pressed")).toBe("true");
    expect(images()).toEqual(["/api/attachments/a-2/content"]);
    await click(modeButton("Yan yana"));
    expect(images()).toHaveLength(2);
  });

  it("says so when there are not two pictures to compare", async () => {
    await render(OPTIONS.slice(0, 1), "v-2", null);
    expect(container.textContent).toContain("Karşılaştırmak için en az iki görsel gerekir.");
    expect(container.querySelector("select")).toBeNull();
  });
});
