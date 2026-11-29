// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../../../i18n";
import { DecisionFilters } from "./DecisionFilters";
import { NO_VALUE, OWNERS_VALUE, parseDecisionListQuery, type DecisionListQuery } from "./decision-list-model";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const rooms = [
  { value: "teknoloji", name: "Teknoloji" },
  { value: "pazarlama", name: "Pazarlama" },
  { value: NO_VALUE, name: null },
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

async function render(query: DecisionListQuery, onChange = vi.fn()) {
  await act(async () => {
    root.render(<DecisionFilters query={query} rooms={rooms} types={["technical", "pricing", NO_VALUE]} onChange={onChange} />);
  });
  return onChange;
}

async function choose(select: HTMLSelectElement, value: string) {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function selectLabelled(scope: ParentNode, label: string): HTMLSelectElement {
  const match = [...scope.querySelectorAll("label")].find((entry) => entry.textContent === label);
  expect(match, `Missing field "${label}"`).toBeTruthy();
  return document.getElementById(match!.htmlFor) as HTMLSelectElement;
}

describe("DecisionFilters", () => {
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

  it("lists rooms, types, urgencies and the order with plain words", async () => {
    await render(parseDecisionListQuery(new URLSearchParams("room=pazarlama&type=pricing&urgency=overdue&sort=oldest")));
    const room = selectLabelled(container, "Oda");
    expect([...room.options].map((option) => option.textContent)).toEqual(["Tümü", "Teknoloji", "Pazarlama", "Odaya yönlenmemiş"]);
    expect(room.value).toBe("pazarlama");
    const type = selectLabelled(container, "Tür");
    expect([...type.options].map((option) => option.textContent)).toEqual(["Tümü", "Teknik", "Fiyatlama", "Türü yok"]);
    expect(type.value).toBe("pricing");
    const urgency = selectLabelled(container, "Aciliyet");
    expect([...urgency.options].map((option) => option.textContent)).toEqual(["Tümü", "Acil", "Normal", "Süresi geçen"]);
    expect(urgency.value).toBe("overdue");
    const sort = selectLabelled(container, "Sırala");
    expect([...sort.options].map((option) => option.textContent)).toEqual(["Önce acil", "Önce eski"]);
    expect(sort.value).toBe("oldest");
  });

  // Fork (finance, decision 6 of the phase-2 integration).
  it("names the owners' finance cards as their own room choice", async () => {
    const onChange = vi.fn();
    await act(async () => {
      root.render(
        <DecisionFilters
          query={parseDecisionListQuery(new URLSearchParams(`room=${OWNERS_VALUE}`))}
          rooms={[{ value: "pazarlama", name: "Pazarlama" }, { value: OWNERS_VALUE, name: null }, { value: NO_VALUE, name: null }]}
          types={["budget"]}
          onChange={onChange}
        />,
      );
    });
    const room = selectLabelled(container, "Oda");
    expect([...room.options].map((option) => option.textContent)).toEqual(["Tümü", "Pazarlama", "Sahip kararları", "Odaya yönlenmemiş"]);
    expect(room.value).toBe(OWNERS_VALUE);
    await choose(room, NO_VALUE);
    expect(onChange).toHaveBeenLastCalledWith({ room: NO_VALUE });
    try {
      await act(async () => {
        await i18n.changeLanguage("en");
      });
      expect([...selectLabelled(container, "Room").options].map((option) => option.textContent)).toContain("Owner decisions");
    } finally {
      await act(async () => {
        await i18n.changeLanguage("tr");
      });
    }
  });

  it("reports each change and clears all three filters at once", async () => {
    const onChange = await render(parseDecisionListQuery(new URLSearchParams("type=technical")));
    await choose(selectLabelled(container, "Oda"), "teknoloji");
    expect(onChange).toHaveBeenLastCalledWith({ room: "teknoloji" });
    await choose(selectLabelled(container, "Tür"), "");
    expect(onChange).toHaveBeenLastCalledWith({ type: null });
    await choose(selectLabelled(container, "Aciliyet"), "urgent");
    expect(onChange).toHaveBeenLastCalledWith({ urgency: "urgent" });
    await choose(selectLabelled(container, "Sırala"), "oldest");
    expect(onChange).toHaveBeenLastCalledWith({ sort: "oldest" });
    const clear = [...container.querySelectorAll("button")].find((entry) => entry.textContent === "Süzgeçleri temizle")!;
    await act(async () => clear.click());
    expect(onChange).toHaveBeenLastCalledWith({ room: null, type: null, urgency: null });
  });

  it("opens the filters in a sheet from the bottom on a phone, with the count and a clear and done footer", async () => {
    const onChange = await render(parseDecisionListQuery(new URLSearchParams("room=teknoloji&urgency=urgent")));
    const open = [...container.querySelectorAll("button")].find((entry) => entry.textContent?.includes("Süzgeçler (2)"))!;
    expect(open.className).toContain("h-11");
    await act(async () => open.click());
    const sheet = document.querySelector("[role='dialog']")!;
    expect(sheet.textContent).toContain("Süzgeçler ve sıra");
    const room = selectLabelled(sheet, "Oda");
    expect(room.className).toContain("h-11");
    await choose(room, "pazarlama");
    expect(onChange).toHaveBeenLastCalledWith({ room: "pazarlama" });
    const footer = [...sheet.querySelectorAll("button")].filter((entry) => ["Süzgeçleri temizle", "Tamam"].includes(entry.textContent ?? ""));
    // Clear on the left, the primary "Tamam" on the right.
    expect(footer.map((entry) => entry.textContent)).toEqual(["Süzgeçleri temizle", "Tamam"]);
    await act(async () => footer[1]!.click());
    expect(document.querySelector("[role='dialog']")).toBeNull();
    // The focus goes back to the button that opened the sheet.
    await waitFor(() => expect(document.activeElement).toBe(open));
  });
});
