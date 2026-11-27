/**
 * Fork (flow-waits): plain sentences for a room's waits ("Bekleyen işler",
 * plan §7.12). Pure; the card passes the clock and the translator in.
 */
import type { DepartmentFlowWaits, FlowWaitList, FlowWaitTask } from "@paperclipai/shared";
import { DEPARTMENT_COORDINATOR_IDLE_HOURS } from "@paperclipai/shared";
import { elapsedSince, formatDuration, type Translate } from "../../../pages/departments/agent-work/time";

/** True when the room has a task with no owner, or build work its coordinator holds. */
export function hasFlowWaits(waits: Pick<DepartmentFlowWaits, "unassigned" | "coordinator"> | null | undefined): boolean {
  return Boolean(waits && (waits.unassigned.count > 0 || waits.coordinator.count > 0));
}

/** "4 gün 3 sa": how long ago a wait began (zero for a missing or future time). */
export function waitAge(since: string | null, now: number, t: Translate): string {
  return formatDuration(elapsedSince(since, now), t);
}

/** "3 iş kimseye atanmamış · en eskisi 4 gün 3 sa". */
export function unassignedSummary(list: Pick<FlowWaitList, "count" | "oldestSince">, now: number, t: Translate): string {
  return t("rooms.waits.unassignedSummary", { count: list.count, age: waitAge(list.oldestSince, now, t) });
}

/** "2 yapım işi 24 saatten uzun süredir koordinatörde bekliyor · en eskisi 3 gün". */
export function coordinatorSummary(list: Pick<FlowWaitList, "count" | "oldestSince">, now: number, t: Translate): string {
  return t("rooms.waits.coordinatorSummary", {
    count: list.count,
    hours: DEPARTMENT_COORDINATOR_IDLE_HOURS,
    age: waitAge(list.oldestSince, now, t),
  });
}

/** Waiting tasks the card does not name. */
export function unlistedCount(list: Pick<FlowWaitList, "count" | "top">): number {
  return Math.max(0, list.count - list.top.length);
}

/** The task page: by its key (TES-12) when it has one. */
export function waitTaskHref(task: Pick<FlowWaitTask, "id" | "identifier">): string {
  return `/issues/${task.identifier ?? task.id}`;
}

/** The small line under a task: how long it has waited, its release or campaign, and "in the backlog". */
export function waitTaskDetails(task: FlowWaitTask, now: number, t: Translate): string {
  const parts = [t("rooms.waits.waiting", { age: waitAge(task.since, now, t) })];
  if (task.roadmapItem) {
    parts.push(t(task.roadmapItem.kind === "campaign" ? "rooms.waits.campaign" : "rooms.waits.release", { title: task.roadmapItem.title }));
  }
  if (task.status === "backlog") parts.push(t("rooms.waits.backlog"));
  return parts.join(" · ");
}
