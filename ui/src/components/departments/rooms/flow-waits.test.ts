import { describe, expect, it } from "vitest";
import type { DepartmentFlowWaits, FlowWaitTask } from "@paperclipai/shared";
import { i18n } from "../../../i18n";
import { HOUR_MS, type Translate } from "../../../pages/departments/agent-work/time";
import {
  coordinatorSummary,
  hasFlowWaits,
  unassignedSummary,
  unlistedCount,
  waitAge,
  waitTaskDetails,
  waitTaskHref,
} from "./flow-waits";

const NOW = Date.parse("2026-11-26T20:00:00Z");
const DAY_MS = 24 * HOUR_MS;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

function translator(language: "tr" | "en"): Translate {
  const fixed = i18n.getFixedT(language, "fork");
  return (key, options) => String(fixed(key, options ?? {}));
}

function task(fields: Partial<FlowWaitTask> = {}): FlowWaitTask {
  return {
    id: "issue-1",
    identifier: "TES-12",
    title: "Panel F3 sayfası",
    status: "todo",
    priority: "medium",
    since: ago(4 * DAY_MS),
    sinceBasis: "created",
    roadmapItem: null,
    ...fields,
  };
}

function waits(unassigned: number, coordinator: number): Pick<DepartmentFlowWaits, "unassigned" | "coordinator"> {
  return {
    unassigned: { count: unassigned, oldestSince: unassigned ? ago(DAY_MS) : null, top: [] },
    coordinator: { count: coordinator, oldestSince: coordinator ? ago(DAY_MS) : null, top: [], agent: null },
  };
}

describe("room waits", () => {
  it("shows the card only when a task waits", () => {
    expect(hasFlowWaits(undefined)).toBe(false);
    expect(hasFlowWaits(waits(0, 0))).toBe(false);
    expect(hasFlowWaits(waits(2, 0))).toBe(true);
    expect(hasFlowWaits(waits(0, 1))).toBe(true);
  });

  it("says in one plain sentence how many tasks wait and for how long", () => {
    const tr = translator("tr");
    const en = translator("en");
    const list = { count: 3, oldestSince: ago(4 * DAY_MS + 3 * HOUR_MS) };
    expect(unassignedSummary(list, NOW, tr)).toBe("3 iş kimseye atanmamış · en eskisi 4 gün 3 sa");
    expect(unassignedSummary({ count: 1, oldestSince: ago(4 * DAY_MS) }, NOW, en)).toBe("1 task has no assignee · oldest 4 d");
    expect(unassignedSummary(list, NOW, en)).toBe("3 tasks have no assignee · oldest 4 d 3 h");
    expect(coordinatorSummary({ count: 2, oldestSince: ago(3 * DAY_MS) }, NOW, tr)).toBe(
      "2 yapım işi 24 saatten uzun süredir koordinatörde bekliyor · en eskisi 3 gün",
    );
    expect(coordinatorSummary({ count: 1, oldestSince: ago(30 * HOUR_MS) }, NOW, en)).toBe(
      "1 build task has waited with the coordinator for over 24 hours · oldest 1 d 6 h",
    );
  });

  it("measures a wait from its start and never below zero", () => {
    const tr = translator("tr");
    expect(waitAge(ago(2 * HOUR_MS), NOW, tr)).toBe("2 sa");
    expect(waitAge(new Date(NOW + HOUR_MS).toISOString(), NOW, tr)).toBe("1 dakikadan az");
    expect(waitAge(null, NOW, tr)).toBe("1 dakikadan az");
  });

  it("counts the tasks the card does not name", () => {
    expect(unlistedCount({ count: 8, top: [task(), task({ id: "issue-2" })] })).toBe(6);
    expect(unlistedCount({ count: 1, top: [task()] })).toBe(0);
  });

  it("links a task by its key and describes its wait, release and backlog state", () => {
    const tr = translator("tr");
    const en = translator("en");
    expect(waitTaskHref(task())).toBe("/issues/TES-12");
    expect(waitTaskHref(task({ identifier: null }))).toBe("/issues/issue-1");
    expect(waitTaskDetails(task(), NOW, tr)).toBe("Bekleme süresi: 4 gün");
    expect(
      waitTaskDetails(
        task({ status: "backlog", since: ago(DAY_MS), roadmapItem: { id: "r", kind: "release", title: "Panel 2.0" } }),
        NOW,
        tr,
      ),
    ).toBe("Bekleme süresi: 1 gün · Sürüm: Panel 2.0 · Durum: Başlatılmadı");
    expect(
      waitTaskDetails(task({ roadmapItem: { id: "c", kind: "campaign", title: "Black Friday" } }), NOW, en),
    ).toBe("Wait time: 4 d · Campaign: Black Friday");
  });
});
