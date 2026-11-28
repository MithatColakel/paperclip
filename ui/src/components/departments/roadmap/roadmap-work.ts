/**
 * Pure helpers of the roadmap's release rows and of the open tasks with no
 * release (fork, the owner's UX list of 2026-11-27, B2–B5): the order of the
 * rows, a row's task numbers, the releases a task can go into and the
 * products listed for a room.
 */
import {
  ROADMAP_TERMINAL_STATUSES,
  type RoadmapItemSummary,
  type RoadmapUnassignedPage,
  type RoadmapUnassignedProduct,
  type RoadmapUnassignedTask,
  type RoadmapWaitingTask,
} from "@paperclipai/shared";
import { ApiError } from "../../../api/client";
// Fork (roadmap B4, review fixes): a blocking task is named the way "Ajanların işleri" names it.
import { blockerText } from "../../../pages/departments/agent-work/wording";
import { waitText } from "../releases/release-tag-format";
import { taskStatusLabel } from "../task-status";
import { dayNumber, planDates, planRoomId } from "./roadmap-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

const NO_DAY = Number.MAX_SAFE_INTEGER;

/** A release's one name ("Securezone iOS 5.0.9"), else its title. */
export function releaseName(item: Pick<RoadmapItemSummary, "displayLabel" | "title">): string {
  return item.displayLabel?.trim() ? item.displayLabel : item.title;
}

/** The day a plan is drawn to end on, estimates included; `NO_DAY` when it has none. */
function endDay(item: RoadmapItemSummary): number {
  return dayNumber(planDates(item).targetDate) ?? NO_DAY;
}

function versionOrder(a: RoadmapItemSummary, b: RoadmapItemSummary): number {
  return releaseName(a).localeCompare(releaseName(b), undefined, { numeric: true });
}

/** 0 running, 1 released (or finished), 2 cancelled. */
function rowGroup(item: RoadmapItemSummary): number {
  if (item.status === "cancelled") return 2;
  return ROADMAP_TERMINAL_STATUSES.includes(item.status) ? 1 : 0;
}

/** When a plan was released (or ended), in ms; 0 when unknown. */
function endedAt(item: RoadmapItemSummary): number {
  const time = item.completedAt ? Date.parse(item.completedAt) : Number.NaN;
  return Number.isNaN(time) ? 0 : time;
}

/**
 * The release rows: running releases first, the soonest end first (an
 * estimated end counts, no end comes last); then released ones, the newest
 * first; then cancelled ones. Ties go in version order ("9.9" before "9.10").
 */
export function orderReleaseRows(items: readonly RoadmapItemSummary[]): RoadmapItemSummary[] {
  return items
    .filter((item) => item.kind === "release")
    .sort((a, b) => {
      const group = rowGroup(a) - rowGroup(b);
      if (group !== 0) return group;
      if (rowGroup(a) === 0) return endDay(a) - endDay(b) || versionOrder(a, b);
      return endedAt(b) - endedAt(a) || versionOrder(a, b);
    });
}

export interface ReleaseTaskCounts {
  total: number;
  done: number;
  open: number;
  /** Blocked tasks the viewer may read; null when the list did not name them (no wide task access). */
  waiting: number | null;
}

/** A release row's task numbers: done and open of every task, waiting of the tasks the viewer may read. */
export function releaseTaskCounts(item: Pick<RoadmapItemSummary, "issueCounts" | "waiting">): ReleaseTaskCounts {
  return {
    total: item.issueCounts.total,
    done: item.issueCounts.done,
    open: item.issueCounts.open,
    waiting: item.waiting ? item.waiting.total : null,
  };
}

/**
 * B5: a release still being planned or built (`planned`, `in_progress`). A
 * release in test, ready or in store review is close to going out: a task is
 * never put into it by default.
 */
export function isEarlyRelease(item: Pick<RoadmapItemSummary, "status">): boolean {
  return item.status === "planned" || item.status === "in_progress";
}

/**
 * B5: the releases an open task of a product can go into: the product's
 * releases that are still running (not released, cancelled or archived).
 * Releases still being planned or built come first, then the ones close to
 * going out (testing, ready, in store review); in each group the soonest end
 * first, undated ones last in version order.
 */
export function linkTargets(items: readonly RoadmapItemSummary[], projectId: string): RoadmapItemSummary[] {
  return items
    .filter(
      (item) =>
        item.kind === "release" &&
        item.projectId === projectId &&
        !item.archivedAt &&
        !ROADMAP_TERMINAL_STATUSES.includes(item.status),
    )
    .sort(
      (a, b) =>
        Number(!isEarlyRelease(a)) - Number(!isEarlyRelease(b)) || endDay(a) - endDay(b) || versionOrder(a, b),
    );
}

/** B5: the release a task goes into with one click: the first one still being planned or built; none otherwise. */
export function defaultLinkTarget(targets: readonly RoadmapItemSummary[]): RoadmapItemSummary | null {
  return targets.find(isEarlyRelease) ?? null;
}

/**
 * B5: the open tasks of a product with no release that the page names: the
 * list's first page, then the pages loaded after it, each task once (a task
 * put into a release meanwhile shifts the pages).
 */
export function mergeTaskPages(
  first: readonly RoadmapUnassignedTask[],
  pages: ReadonlyArray<Pick<RoadmapUnassignedPage, "tasks">>,
): RoadmapUnassignedTask[] {
  const seen = new Set<string>();
  const merged: RoadmapUnassignedTask[] = [];
  for (const task of [...first, ...pages.flatMap((page) => page.tasks)]) {
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    merged.push(task);
  }
  return merged;
}

/** Blocking tasks named on a waiting task before "+N". */
const NAMED_BLOCKERS = 2;

/**
 * B4: what a waiting task waits for, in words: its stated wait (with its
 * date), else the tasks it waits for with who holds them and their status
 * ("TES-53 · Backend Engineer · yapılıyor", as "Ajanların işleri" says it),
 * else a decision, else "no reason given".
 */
export function waitingTaskText(task: Pick<RoadmapWaitingTask, "wait" | "blockerHolders">, t: Translate, locale: string): string {
  const wait = task.wait;
  if (!wait) return t("releases.tag.noReason");
  const plain = waitText(wait, t, locale);
  if (plain.source !== "blockers" || wait.blockers.length === 0) return plain.what;
  const named = wait.blockers
    .slice(0, NAMED_BLOCKERS)
    .map((blocker) => blockerText({ ...blocker, holder: task.blockerHolders?.[blocker.id] ?? null, release: null }, t));
  const rest = wait.blockers.length - named.length + wait.hiddenBlockerCount;
  const list = named.join("; ");
  return rest > 0 ? t("releases.tag.moreBlockers", { list, count: rest }) : list;
}

/**
 * B5: the products listed under "tasks not in a release" for the room filter
 * (`all` keeps every product): the products of the company's rooms in the
 * rooms' order, then products in no room; by name inside a room.
 */
export function unassignedGroups(
  products: readonly RoadmapUnassignedProduct[],
  roomOrder: ReadonlyArray<{ id: string }>,
  roomId: string,
  collator: Intl.Collator = new Intl.Collator("tr"),
): RoadmapUnassignedProduct[] {
  const rank = new Map(roomOrder.map((room, index) => [room.id, index]));
  const roomRank = (product: RoadmapUnassignedProduct) =>
    product.department ? rank.get(product.department.id) ?? roomOrder.length : roomOrder.length + 1;
  return products
    .filter((product) => product.total > 0)
    .filter((product) => roomId === "all" || product.department?.id === roomId)
    .sort((a, b) => roomRank(a) - roomRank(b) || collator.compare(a.projectName, b.projectName));
}

/**
 * B5: why the server refused to put a task into a release, when it is the
 * release-work rule (`release_wait_is_not_blocked` on the link path): a task
 * of the release waits for this one (`waiting`), or this task waits for a
 * task of the release (`blockers`). The tasks are the ones the viewer may
 * read; the rest are only counted. Null for any other failure.
 */
export function releaseLinkRefusal(
  error: unknown,
): { kind: "waiting" | "blockers"; tasks: string[]; hiddenCount: number } | null {
  if (!(error instanceof ApiError)) return null;
  const body = (error.body ?? {}) as { code?: unknown; details?: { params?: Record<string, unknown> } };
  const params = body.details?.params;
  if (body.code !== "release_wait_is_not_blocked" || !params || params.link !== true) return null;
  const names = (value: unknown) =>
    Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : null;
  const hiddenCount = typeof params.hiddenCount === "number" && params.hiddenCount > 0 ? params.hiddenCount : 0;
  const waiting = names(params.waiting);
  if (waiting) return { kind: "waiting", tasks: waiting, hiddenCount };
  const blockers = names(params.blockers);
  if (blockers) return { kind: "blockers", tasks: blockers, hiddenCount };
  return null;
}

/** A task's status in the fork's shared words ("Yapılıyor", see task-status.ts). */
export function taskStatusText(status: string, t: Translate): string {
  return taskStatusLabel(status, t);
}

/** B2: the room a plan is counted under in the room chips (its own, else its product's). */
export function countByRoom(items: readonly RoadmapItemSummary[], roomId: string | null): number {
  return roomId === null ? items.length : items.filter((item) => planRoomId(item) === roomId).length;
}
