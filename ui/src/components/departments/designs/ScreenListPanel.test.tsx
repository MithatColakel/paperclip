// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesignScreen } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { ScreenListPanel } from "./ScreenListPanel";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function screen(index: number, area: string, overrides: Partial<DesignScreen> = {}): DesignScreen {
  return {
    id: `screen-${index}`,
    companyId: "company-1",
    projectId: "project-1",
    area,
    name: `Ekran ${index}`,
    platform: "ios",
    status: "live",
    current: null,
    lastProposal: null,
    live: { attachmentId: `a-${index}`, url: `/api/attachments/a-${index}/content`, versionLabel: null, source: "baseline" },
    latestRevision: null,
    openProposal: null,
    sourceUrl: null,
    notes: null,
    sortOrder: index,
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

/** A long product: 30 screens in 8 areas (a real product has close to a hundred). */
const AREAS = ["Ana", "Paywall", "Ayarlar", "Sunucular", "Giriş", "Ödeme", "Bildirim", "Yardım"];
const LONG = Array.from({ length: 30 }, (_, index) =>
  screen(index + 1, AREAS[index % AREAS.length]!, index === 1 ? { name: "WATCH_ADS · iPad", status: "changing" } : {}),
);

let container: HTMLDivElement;
let root: Root;
const onSelect = vi.fn();

async function render(screens: DesignScreen[], selectedId: string | null = screens[0]?.id ?? null) {
  await act(async () => {
    root.render(<ScreenListPanel screens={screens} selectedId={selectedId} onSelect={onSelect} />);
  });
}

async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
  });
}

async function typeInto(element: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function choose(select: HTMLSelectElement, value: string) {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

const rows = () => [...container.querySelectorAll<HTMLButtonElement>("ul[aria-label='Ekranlar'] button")];
const search = () => container.querySelector<HTMLInputElement>("input[aria-label='Ekran ara']");
const viewButton = (label: string) => container.querySelector<HTMLButtonElement>(`[role='group'][aria-label='Görünüm'] button[aria-label='${label}']`);

describe("ScreenListPanel", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("tr");
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    onSelect.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("keeps a short list as picture cards with area chips and no search", async () => {
    await render([screen(1, "Ana"), screen(2, "Paywall")]);
    expect(search()).toBeNull();
    expect(container.querySelector("[role='group'][aria-label='Görünüm']")).toBeNull();
    expect(container.querySelector("[role='group'][aria-label='Alanlar']")).toBeTruthy();
    expect(container.querySelector("ul[aria-label='Ekranlar']")?.className).toContain("grid");
    expect(rows()).toHaveLength(2);
  });

  it("scrolls a long list inside its own panel: sticky on wide screens, capped above the screen on narrow ones", async () => {
    await render(LONG);
    const panel = container.querySelector("section")!;
    expect(panel.className).toContain("lg:sticky");
    expect(panel.className).toContain("lg:max-h-(--sz-calc-33)");
    const box = container.querySelector("ul[aria-label='Ekranlar']")!.parentElement!;
    expect(box.className).toContain("overflow-y-auto");
    expect(box.className).toContain("max-h-(--sz-50vh)");
    expect(box.className).toContain("lg:flex-1");
    expect(panel.querySelector("h2")?.textContent).toBe("Ekranlar 30");
  });

  it("starts a long list as compact rows that mark only the screens being changed, and switches to pictures", async () => {
    await render(LONG);
    const list = container.querySelector("ul[aria-label='Ekranlar']")!;
    expect(list.className).toContain("flex-col");
    expect(rows()).toHaveLength(30);
    expect(viewButton("Liste")?.getAttribute("aria-pressed")).toBe("true");
    // A screen being changed shows its chip; one as in the app says so to screen readers only.
    expect(rows()[1]!.textContent).toBe("Paywall · WATCH_ADS · iPadDeğişiyor");
    expect(rows()[1]!.querySelector(".status-chip")).toBeTruthy();
    expect(rows()[0]!.querySelector(".status-chip")).toBeNull();
    expect(rows()[0]!.querySelector(".sr-only")?.textContent).toBe("Uygulamada");

    await click(viewButton("Görseller")!);
    expect(viewButton("Görseller")?.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector("ul[aria-label='Ekranlar']")?.className).toContain("grid");
    expect(rows()).toHaveLength(30);
  });

  it("finds screens by name or area, says how many show, and offers to clear when nothing matches", async () => {
    await render(LONG);
    await typeInto(search()!, "watch ipad");
    expect(rows().map((row) => row.textContent)).toEqual(["Paywall · WATCH_ADS · iPadDeğişiyor"]);
    expect(container.textContent).toContain("30 ekrandan 1 tanesi gösteriliyor");

    await typeInto(search()!, "odeme");
    expect(rows()).toHaveLength(4);
    expect(rows().every((row) => row.textContent?.startsWith("Ödeme · "))).toBe(true);

    await typeInto(search()!, "yok böyle bir ekran");
    expect(rows()).toHaveLength(0);
    expect(container.textContent).toContain("Eşleşen ekran yok.");
    const clear = [...container.querySelectorAll("button")].find((entry) => entry.textContent === "Filtreyi temizle")!;
    await click(clear);
    expect(search()!.value).toBe("");
    expect(rows()).toHaveLength(30);
  });

  it("picks the area from one select when there are many, with counts that follow the search", async () => {
    await render(LONG);
    expect(container.querySelector("[role='group'][aria-label='Alanlar']")).toBeNull();
    const select = container.querySelector<HTMLSelectElement>("select")!;
    expect(container.querySelector(`label[for='${select.id}']`)?.textContent).toBe("Alanlar");
    expect([...select.options].slice(0, 3).map((option) => option.textContent)).toEqual(["Tümü (30)", "Ana (4)", "Paywall (4)"]);
    await choose(select, "Paywall");
    expect(rows()).toHaveLength(4);
    await typeInto(search()!, "ipad");
    expect([...select.options].slice(0, 3).map((option) => option.textContent)).toEqual(["Tümü (1)", "Ana (0)", "Paywall (1)"]);
    expect(rows()).toHaveLength(1);
  });

  it("says when the screen on show is hidden by the filter, and brings it back", async () => {
    await render(LONG, "screen-2");
    await typeInto(search()!, "ekran 3");
    expect(rows().some((row) => row.getAttribute("aria-pressed") === "true")).toBe(false);
    expect(container.textContent).toContain("Açık ekran bu filtrede yok: Paywall · WATCH_ADS · iPad");
    const clear = [...container.querySelectorAll("button")].find((entry) => entry.textContent === "Filtreyi temizle")!;
    await click(clear);
    expect(container.textContent).not.toContain("Açık ekran bu filtrede yok");
    expect(rows().find((row) => row.getAttribute("aria-pressed") === "true")?.dataset.screenId).toBe("screen-2");
  });

  it("opens the screen that is picked", async () => {
    await render(LONG);
    await click(rows()[5]!);
    expect(onSelect).toHaveBeenCalledWith("screen-6");
  });
});
