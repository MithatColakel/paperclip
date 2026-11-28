/**
 * Pure status helpers for releases and campaigns (fork): the step order the
 * stepper shows, the allowed next moves, status colours and small formatters.
 */
import {
  CAMPAIGN_STATUSES,
  RELEASE_PLATFORMS,
  RELEASE_STATUSES,
  ROADMAP_TERMINAL_STATUSES,
  type PerformanceSummary,
  type ReleasePlatform,
  type ReleaseStatus,
  type RoadmapChecklistItem,
  type RoadmapItemKind,
  type RoadmapItemStatus,
} from "@paperclipai/shared";

/** Colour groups of the timeline legend. */
export const STATUS_TONES = ["idea", "planned", "active", "testing", "waiting", "ready", "live", "ended"] as const;
export type StatusTone = (typeof STATUS_TONES)[number];

/**
 * Text on a solid status fill. The fills are light enough in both themes for
 * dark text (AA on the green), so the page's darkest semantic colour is used:
 * the foreground in the light theme, the background in the dark theme.
 */
export const STATUS_FILL_TEXT = "text-foreground dark:text-background";

const TONE_BY_STATUS: Record<RoadmapItemStatus, StatusTone> = {
  idea: "idea",
  planned: "planned",
  in_progress: "active",
  preparing: "active",
  testing: "testing",
  in_review: "waiting",
  measuring: "waiting",
  ready: "ready",
  released: "live",
  live: "live",
  finished: "ended",
  stopped: "ended",
  cancelled: "ended",
};

export function statusTone(status: string): StatusTone {
  return TONE_BY_STATUS[status as RoadmapItemStatus] ?? "planned";
}

export interface ToneSurface {
  /** Classes of the bar, pill or legend swatch. */
  className: string;
  /**
   * Base hue for the shared `.status-chip` / `.status-fill` helpers: a status
   * colour from the token layer (`ui/src/index.css`); null for neutral tones.
   */
  hue: string | null;
}

/**
 * How each tone looks. Every tone differs in fill or border so the legend
 * never shows two identical swatches: tinted chips for the working stages
 * (ideas get a dashed edge), a solid green for live plans, and a neutral grey
 * fill for plans that are over (finished, stopped, cancelled).
 */
export const TONE_SURFACE: Record<StatusTone, ToneSurface> = {
  idea: { className: "status-chip border border-dashed", hue: "--status-task-backlog" },
  planned: { className: "status-chip border", hue: "--status-task-backlog" },
  active: { className: "status-chip border", hue: "--status-task-in_progress" },
  testing: { className: "status-chip border", hue: "--status-task-in_review" },
  waiting: { className: "status-chip border", hue: "--status-task-todo" },
  ready: { className: "status-chip border", hue: "--status-task-done" },
  live: {
    className: `status-fill border border-transparent font-semibold ${STATUS_FILL_TEXT}`,
    hue: "--status-task-icon-done",
  },
  ended: { className: "border border-transparent bg-muted-foreground/50 text-foreground", hue: null },
};

/** The statuses of a kind, in the shared order. */
export function statusOrder(kind: RoadmapItemKind): readonly RoadmapItemStatus[] {
  return kind === "release" ? RELEASE_STATUSES : CAMPAIGN_STATUSES;
}

/** Platforms whose releases never wait for a store review. */
const NO_STORE_PLATFORMS: readonly ReleasePlatform[] = ["web", "backend", "server", "panel"];

/** The release platform stored on the plan when it was created; null when there is none. */
export function planPlatform(item: { kind: RoadmapItemKind; metadata: Record<string, unknown> | null }): ReleasePlatform | null {
  const value = item.metadata?.platform;
  if (item.kind !== "release" || typeof value !== "string") return null;
  return (RELEASE_PLATFORMS as readonly string[]).includes(value) ? (value as ReleasePlatform) : null;
}

/**
 * Store apps (iOS, macOS, Android) wait for the store's review before they
 * are out. Web, backend, server and panel releases go from ready straight to
 * released. An unknown or "other" platform keeps the review step, because a
 * product whose platform could not be guessed may still be a store app.
 */
export function hasStoreReview(platform: string | null | undefined): boolean {
  return !platform || !(NO_STORE_PLATFORMS as readonly string[]).includes(platform);
}

export function isTerminalStatus(status: string): boolean {
  return ROADMAP_TERMINAL_STATUSES.includes(status);
}

/** A plan can be cancelled until it is released, finished, stopped or already cancelled. */
export function canCancel(status: string): boolean {
  return !isTerminalStatus(status);
}

/**
 * The steps of the stepper: the shared status order without `cancelled`. A
 * campaign ends either finished or stopped, so its last step is the one it
 * reached (finished by default). A release to a platform without a store
 * skips the store review, unless the plan already sits in that step.
 */
export function stepperStatuses(
  kind: RoadmapItemKind,
  current: string,
  platform?: string | null,
): RoadmapItemStatus[] {
  if (kind === "release") {
    const skipReview = !hasStoreReview(platform) && current !== "in_review";
    return RELEASE_STATUSES.filter((status) => status !== "cancelled" && !(skipReview && status === "in_review"));
  }
  const last: RoadmapItemStatus = current === "stopped" ? "stopped" : "finished";
  const flow: RoadmapItemStatus[] = CAMPAIGN_STATUSES.filter(
    (status) => status !== "cancelled" && status !== "stopped" && status !== "finished",
  );
  return [...flow, last];
}

export type StepState = "done" | "current" | "upcoming";

export function stepStates(
  kind: RoadmapItemKind,
  current: string,
  platform?: string | null,
): Array<{ status: RoadmapItemStatus; state: StepState }> {
  const steps = stepperStatuses(kind, current, platform);
  const index = steps.indexOf(current as RoadmapItemStatus);
  return steps.map((status, position) => ({
    status,
    state: index === -1 || position > index ? "upcoming" : position < index ? "done" : "current",
  }));
}

// ---------------------------------------------------------------------------
// Fork (roadmap B4): a release's way in the owner's six words
// ---------------------------------------------------------------------------

/**
 * The owner's words for a release's way (UX list 2026-11-27, B4): planlandı →
 * yapılıyor → test → inceleme → mağaza → yayında. They map one to one onto the
 * stored release statuses, in their order:
 *
 *   planned     → `planned`   (planlandı)
 *   in_progress → `building`  (yapılıyor)
 *   testing     → `testing`   (test)
 *   ready       → `review`    (inceleme: tested; the release candidate is checked against the store rules
 *                              and by the owner's device test before it goes out)
 *   in_review   → `store`     (mağaza: in the store's review)
 *   released    → `live`      (yayında)
 *
 * `cancelled` has no step.
 */
export const RELEASE_FLOW_STEPS = ["planned", "building", "testing", "review", "store", "live"] as const;
export type ReleaseFlowStep = (typeof RELEASE_FLOW_STEPS)[number];

export const RELEASE_FLOW_STEP_BY_STATUS: Record<Exclude<ReleaseStatus, "cancelled">, ReleaseFlowStep> = {
  planned: "planned",
  in_progress: "building",
  testing: "testing",
  ready: "review",
  in_review: "store",
  released: "live",
};

export interface ReleaseFlowEntry {
  step: ReleaseFlowStep;
  /** The stored status behind the step. */
  status: RoadmapItemStatus;
  state: StepState;
}

/**
 * A release's steps with the current one marked, the same steps as the
 * release page's stepper: a release to a platform without a store skips the
 * store step unless it sits in it. A cancelled release has every step ahead
 * (`cancelled: true`).
 */
export function releaseFlow(status: string, platform?: string | null): { steps: ReleaseFlowEntry[]; cancelled: boolean } {
  const steps = stepStates("release", status, platform).flatMap((entry) => {
    const step = RELEASE_FLOW_STEP_BY_STATUS[entry.status as Exclude<ReleaseStatus, "cancelled">];
    return step ? [{ step, status: entry.status, state: entry.state }] : [];
  });
  return { steps, cancelled: status === "cancelled" };
}

/**
 * Where a plan can move next; the first entry is the main move. A live
 * campaign moves to measuring (or is stopped); a measured campaign finishes,
 * goes back to live, or is stopped. Finished plans have no next move.
 */
export function nextStatuses(kind: RoadmapItemKind, current: string, platform?: string | null): RoadmapItemStatus[] {
  if (isTerminalStatus(current)) return [];
  if (kind === "campaign" && current === "live") return ["measuring", "stopped"];
  if (kind === "campaign" && current === "measuring") return ["finished", "live", "stopped"];
  const steps = stepperStatuses(kind, current, platform);
  const index = steps.indexOf(current as RoadmapItemStatus);
  if (index === -1) return [];
  const next = steps[index + 1];
  return next ? [next] : [];
}

/**
 * Where "Reopen" takes a plan that is over: a cancelled plan goes back to
 * planned, a stopped campaign back to live, and a released or finished plan
 * back to the stage before its last one. Running plans return null.
 */
export function reopenStatus(kind: RoadmapItemKind, current: string, platform?: string | null): RoadmapItemStatus | null {
  if (current === "cancelled") return "planned";
  if (kind === "campaign" && current === "stopped") return "live";
  if (!isTerminalStatus(current)) return null;
  const steps = stepperStatuses(kind, current, platform);
  const index = steps.indexOf(current as RoadmapItemStatus);
  return index > 0 ? steps[index - 1]! : null;
}

/** Moves that end a plan early ask for a confirmation first. */
export function needsConfirmation(target: RoadmapItemStatus): boolean {
  return target === "cancelled" || target === "stopped";
}

// ---------------------------------------------------------------------------
// Tasks inside a plan
// ---------------------------------------------------------------------------

export const PRIORITY_ORDER = ["critical", "high", "medium", "low"] as const;
const CLOSED_TASK_STATUSES = ["done", "cancelled"];

export function priorityRank(priority: string | null | undefined): number {
  const index = PRIORITY_ORDER.indexOf(priority as (typeof PRIORITY_ORDER)[number]);
  return index === -1 ? PRIORITY_ORDER.length : index;
}

/** Highest priority first, then open before closed; otherwise the server order stays. */
export function sortPlanTasks<T extends { priority: string | null; status: string }>(tasks: readonly T[]): T[] {
  return tasks
    .map((task, index) => ({ task, index }))
    .sort((a, b) => {
      const byPriority = priorityRank(a.task.priority) - priorityRank(b.task.priority);
      if (byPriority !== 0) return byPriority;
      const closedA = CLOSED_TASK_STATUSES.includes(a.task.status) ? 1 : 0;
      const closedB = CLOSED_TASK_STATUSES.includes(b.task.status) ? 1 : 0;
      return closedA - closedB || a.index - b.index;
    })
    .map(({ task }) => task);
}

// ---------------------------------------------------------------------------
// Checklist
// ---------------------------------------------------------------------------

function isoOrNull(value: string | null | undefined): string | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/**
 * The checklist with one step ticked or unticked, ready to PATCH: a ticked
 * step records when it was done, an unticked one clears it, and every stored
 * time is normalised so the server's validation accepts the whole list.
 */
export function toggleChecklist(
  checklist: readonly RoadmapChecklistItem[],
  key: string,
  done: boolean,
  now: Date = new Date(),
): RoadmapChecklistItem[] {
  return checklist.map((entry) => {
    if (entry.key !== key) return { ...entry, doneAt: entry.done ? isoOrNull(entry.doneAt) : null };
    return { ...entry, done, doneAt: done ? now.toISOString() : null };
  });
}

export function checklistProgress(checklist: readonly RoadmapChecklistItem[]): { done: number; total: number } {
  return { done: checklist.filter((entry) => entry.done).length, total: checklist.length };
}

// ---------------------------------------------------------------------------
// Checklist owners, platforms, performance
// ---------------------------------------------------------------------------

export const CHECKLIST_OWNER_ROLES = ["company_owner", "deciders", "agents"] as const;
export type ChecklistOwnerRole = (typeof CHECKLIST_OWNER_ROLES)[number];

/** The server stores template owners as Turkish role names; both forms map to a role. */
const OWNER_ALIASES: Record<string, ChecklistOwnerRole> = {
  company_owner: "company_owner",
  deciders: "deciders",
  agents: "agents",
  "şirket sahibi": "company_owner",
  "karar verenler": "deciders",
  ajanlar: "agents",
};

/** A checklist owner as a known role, or null for a free-text owner (shown as written). */
export function checklistOwnerRole(owner: string | null | undefined): ChecklistOwnerRole | null {
  if (!owner) return null;
  return OWNER_ALIASES[owner.trim().toLocaleLowerCase("tr")] ?? null;
}

/**
 * The server's checklist templates (`RELEASE_CHECKLIST_TEMPLATES`,
 * `CAMPAIGN_CHECKLIST_TEMPLATE`) store their step labels in Turkish. Each known
 * label maps to a `roadmap.steps.*` message so the English screen can show it
 * translated; a step someone wrote or edited keeps its own text.
 */
const TEMPLATE_STEP_IDS: Record<string, string> = {
  "QA kontrolü": "qa_check",
  "Mağaza kuralları incelemesi": "store_rules_review",
  "Test build'i (TestFlight)": "testflight_build",
  "Cihaz testi": "device_test",
  "Mağaza sayfası ve yenilikler metni": "store_page_text",
  "Mağaza incelemesine gönderim": "submit_store_review",
  "Yayın ve ilk 7 gün izleme": "release_first_week",
  "Play kuralları incelemesi": "play_rules_review",
  "İç test build'i": "internal_test_build",
  "Play'e gönderim": "submit_play",
  "Aşamalı yayın ve izleme": "staged_rollout",
  "Test sunucusunda deneme sonuçları": "test_server_results",
  "Tek sunucuda deneme ve 30 dk izleme": "canary_server",
  "Bir bölge": "one_region",
  "Tüm sunucular (izinli saatlerde)": "all_servers",
  "Ülke bazında bağlantı kontrolü": "country_check",
  "Geri dönüş planı hazır": "rollback_ready",
  "Testler ve QA": "tests_and_qa",
  "Canlıya çıkış": "go_live",
  "30 dk izleme": "watch_30_min",
  "Tasarım onayı": "design_approval",
  "Canlı kontrol": "live_check",
  "Yayın": "release",
  "Brief, hedef kitle ve başarı ölçütü": "campaign_brief",
  "Kreatifler onaylandı": "creatives_approved",
  "Yayın planı (bildirim, reklam, mağaza)": "launch_plan",
  "Ölçüm ve devam / durdur kararı": "measure_decide",
};

/** The message id of a template step label, or null for a step with its own text. */
export function checklistStepId(label: string | null | undefined): string | null {
  if (!label) return null;
  return TEMPLATE_STEP_IDS[label.trim()] ?? null;
}

/** Same guess the server makes when a release names no platform: from the product name. */
export function guessReleasePlatform(projectName: string | null | undefined): ReleasePlatform {
  const name = (projectName ?? "").toLowerCase();
  if (/mac/.test(name)) return "macos";
  if (/ios|iphone/.test(name)) return "ios";
  if (/android/.test(name)) return "android";
  if (/panel|control center|admin/.test(name)) return "panel";
  if (/server|node|platform|sunucu/.test(name)) return "server";
  if (/backend|api/.test(name)) return "backend";
  return "other";
}

export const VERDICT_CSS_VAR: Record<PerformanceSummary["verdict"], string> = {
  no_data: "--status-task-backlog",
  on_target: "--status-task-done",
  below_target: "--status-task-blocked",
  mixed: "--status-task-todo",
};

/** A metric value with its unit; percentages use the locale's percent format. */
export function formatMetricValue(value: number, unit: string | null | undefined, locale: string): string {
  const trimmed = unit?.trim() ?? "";
  if (trimmed === "%") {
    return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(value / 100);
  }
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
  return trimmed ? `${number} ${trimmed}` : number;
}
