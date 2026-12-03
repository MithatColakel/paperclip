// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DepartmentSummary } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { DecisionTodayRail } from "./DecisionTodayRail";
import { NO_VALUE, OWNERS_VALUE } from "./decision-list-model";

vi.mock("@/context/CompanyContext", () => ({
  useCompany: () => ({ selectedCompanyId: "company-1", selectedCompany: { id: "company-1", issuePrefix: "TES" } }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function room(key: string, name: string, deciders: string[] = []): DepartmentSummary {
  return {
    id: `room-${key}`,
    companyId: "company-1",
    key,
    name,
    description: null,
    color: null,
    leadAgentId: null,
    sortOrder: 0,
    archivedAt: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    leadAgent: null,
    members: deciders.map((person, index) => ({ userId: `u-${index}`, name: person, role: "decider" as const })),
    agents: [],
    projects: [],
    categories: [],
    standingRules: [],
    stats: { runningAgents: 0, pendingDecisions: 0, doneToday: 0, openTasks: 0 },
  };
}

const departments = [room("teknoloji", "Teknoloji", ["Ayşe"]), room("pazarlama", "Pazarlama")];

async function render(props: Partial<Parameters<typeof DecisionTodayRail>[0]> = {}) {
  const onShowMine = vi.fn();
  const onPickRoom = vi.fn();
  await act(async () => {
    root.render(
      <MemoryRouter>
        <DecisionTodayRail
          today={{ waiting: 4, urgent: 1, overdue: 2 }}
          departments={departments}
          counts={{ mine: 4, all: 6, byDepartment: { teknoloji: 3, pazarlama: 2 }, unrouted: 1 }}
          selectedRoom={null}
          roomPowers={null}
          onShowMine={onShowMine}
          onPickRoom={onPickRoom}
          {...props}
        />
      </MemoryRouter>,
    );
  });
  return { onShowMine, onPickRoom };
}

function buttonNamed(label: string) {
  const match = [...container.querySelectorAll("button")].find((entry) => entry.getAttribute("aria-label") === label);
  expect(match, `Missing button "${label}"`).toBeTruthy();
  return match as HTMLButtonElement;
}

describe("DecisionTodayRail", () => {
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
  });

  it("counts today's waiting, urgent and overdue decisions and filters by them", async () => {
    const { onShowMine } = await render();
    expect(container.textContent).toContain("Bugün");
    await act(async () => buttonNamed("Acil kararları göster: 1").click());
    expect(onShowMine).toHaveBeenLastCalledWith("urgent");
    await act(async () => buttonNamed("Süresi geçen kararları göster: 2").click());
    expect(onShowMine).toHaveBeenLastCalledWith("overdue");
    await act(async () => buttonNamed("Sana gelen kararları göster: 4").click());
    expect(onShowMine).toHaveBeenLastCalledWith(null);
  });

  it("lists what waits in each room and filters by a room, a second click clears it", async () => {
    const { onPickRoom } = await render({ selectedRoom: "teknoloji" });
    const roomButtons = [...container.querySelectorAll("button[aria-pressed]")];
    expect(roomButtons.map((entry) => entry.textContent)).toEqual(["TeknolojiAyşe3", "PazarlamaŞirket sahibi2", "Odaya yönlenmemiş1"]);
    expect(roomButtons[0]!.getAttribute("aria-pressed")).toBe("true");
    await act(async () => (roomButtons[0] as HTMLButtonElement).click());
    expect(onPickRoom).toHaveBeenLastCalledWith(null);
    await act(async () => (roomButtons[2] as HTMLButtonElement).click());
    expect(onPickRoom).toHaveBeenLastCalledWith(NO_VALUE);
    expect(container.textContent).toContain("Neden bana geldi?");
    expect(container.textContent).toContain("Süre kuralları");
  });

  // Fork (finance, decision 6 of the phase-2 integration).
  it("lists finance cards that go to the company's owners as their own group, out of the cards no room got", async () => {
    const { onPickRoom } = await render({
      counts: { mine: 4, all: 9, byDepartment: { teknoloji: 3, pazarlama: 2 }, unrouted: 4 },
      ownersCount: 3,
      selectedRoom: OWNERS_VALUE,
    });
    const roomButtons = [...container.querySelectorAll("button[aria-pressed]")];
    expect(roomButtons.map((entry) => entry.textContent)).toEqual([
      "TeknolojiAyşe3",
      "PazarlamaŞirket sahibi2",
      "Sahip kararlarıŞirket sahibi3",
      "Odaya yönlenmemiş1",
    ]);
    expect(roomButtons[2]!.getAttribute("aria-pressed")).toBe("true");
    await act(async () => (roomButtons[2] as HTMLButtonElement).click());
    expect(onPickRoom).toHaveBeenLastCalledWith(null);

    // Only owners' finance cards without a room: no "Odaya yönlenmemiş" row.
    const second = await render({ counts: { mine: 2, all: 7, byDepartment: { teknoloji: 3, pazarlama: 2 }, unrouted: 2 }, ownersCount: 2 });
    const rows = [...container.querySelectorAll("button[aria-pressed]")];
    expect(rows.map((entry) => entry.textContent)).toEqual(["TeknolojiAyşe3", "PazarlamaŞirket sahibi2", "Sahip kararlarıŞirket sahibi2"]);
    await act(async () => (rows[2] as HTMLButtonElement).click());
    expect(second.onPickRoom).toHaveBeenLastCalledWith(OWNERS_VALUE);
  });

  it("names each open room with the decision types it takes, from the room list", async () => {
    await render({
      departments: [
        { ...room("teknoloji", "Teknoloji", ["Ayşe"]), categories: ["technical"] },
        { ...room("kreatif", "Kreatif Stüdyo"), categories: ["creative", "design"] },
        { ...room("eski", "Eski oda"), categories: ["budget"], archivedAt: "2026-11-02T00:00:00.000Z" },
        room("bos", "Boş oda"),
      ],
    });
    const list = container.querySelector('ul[aria-label="Odalar ve karar türleri"]');
    // Renamed rooms read their own names; archived rooms and rooms without types are left out.
    expect([...(list?.querySelectorAll("li") ?? [])].map((entry) => entry.textContent)).toEqual([
      "Teknoloji: Teknik",
      "Kreatif Stüdyo: Tasarım, Video ve kreatif",
    ]);
    // Fork (2026-12-03, one rule): no room for the type, or no Responsible person, means the owner.
    expect(container.textContent).toContain("Türü hiçbir odaya bağlı değilse ya da odanın sorumlusu yoksa karar şirket sahibine gelir.");
    expect(container.textContent).not.toContain("Pazarlama ve Kreatif");
  });

  it("shows the filtered room's powers with a link to its rules", async () => {
    await render({
      selectedRoom: "pazarlama",
      roomPowers: { key: "pazarlama", name: "Pazarlama", categories: ["marketing", "pricing"], activeRules: 2 },
    });
    expect(container.textContent).toContain("Pazarlama yetkileri");
    expect(container.textContent).toContain("Pazarlama");
    expect(container.textContent).toContain("Fiyatlama");
    expect(container.textContent).toContain("Açık kural sayısı: 2");
    const rules = [...container.querySelectorAll("a")].find((entry) => entry.textContent === "Odanın kurallarını gör")!;
    expect(rules.getAttribute("href")).toBe("/TES/rooms/pazarlama?tab=rules");
  });

  it("leaves the powers out when no single room is filtered", async () => {
    await render();
    expect(container.textContent).not.toContain("yetkileri");
  });
});
