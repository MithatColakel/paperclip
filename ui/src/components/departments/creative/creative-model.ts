/**
 * Pure helpers of the creative pipeline and the creative item page (fork).
 * Kept free of React so they can be tested on their own.
 */
import {
  CREATIVE_CLOSED_STAGES,
  CREATIVE_CLOSED_VISIBLE_DAYS,
  CREATIVE_STAGES,
  DESIGN_STAGE_LABELS,
  ROADMAP_TERMINAL_STATUSES,
  type CreateCreativeItem,
  type CreativeActivityEntry,
  type CreativeBrief,
  type CreativeComment,
  type CreativeItemKind,
  type CreativeItemSummary,
  type CreativeStage,
  type CreativeVersion,
  type CreativeVersionMedia,
  type CreativeVersionDecision,
  type CreativeVersionVerdict,
  type DecisionCenterItem,
  type RoadmapItemKind,
  type RoadmapItemSummary,
} from "@paperclipai/shared";

// ---------------------------------------------------------------------------
// Stages
// ---------------------------------------------------------------------------

/** The production flow every piece walks through; these columns always show. */
export const PIPELINE_FLOW_STAGES: readonly CreativeStage[] = [
  "brief",
  "script",
  "draft",
  "revision",
  "final",
  "live",
  "measuring",
];

/** End states: a column appears only while it holds work. */
export const TERMINAL_STAGES: readonly CreativeStage[] = CREATIVE_CLOSED_STAGES;

export type KindFilter = "all" | CreativeItemKind;

/**
 * i18n key of a stage name. Design proposals use their own wording for the
 * stages listed in `DESIGN_STAGE_LABELS` ("Onaylandı", "Uygulamada").
 */
export function stageLabelKey(stage: CreativeStage, kind: KindFilter): string {
  if (kind === "design" && stage in DESIGN_STAGE_LABELS) return `creative.designStages.${stage}`;
  return `creative.stages.${stage}`;
}

/**
 * On a board column named in creative wording ("Son hali"), a design
 * proposal still says where it is in design wording ("Onaylandı"). Null when
 * the column already says it, or the piece is not a design proposal.
 * "Onaylandı" claims a decider's yes (an approved card, or an answered
 * choice), so a piece in `final` whose newest version has none keeps the
 * plain stage name ("Son hali").
 */
export function designStageKeyForCard(
  kind: CreativeItemKind,
  stage: CreativeStage,
  boardKind: KindFilter,
  latestVersionVerdict: CreativeVersionVerdict | null = null,
): string | null {
  if (kind !== "design" || boardKind === "design" || !(stage in DESIGN_STAGE_LABELS)) return null;
  if (stage === "final" && latestVersionVerdict !== "approved" && latestVersionVerdict !== "answered") {
    return `creative.stages.${stage}`;
  }
  return `creative.designStages.${stage}`;
}

/** Status hue (an existing CSS variable) a stage pill is tinted with. */
export const STAGE_TONE: Record<CreativeStage, string> = {
  brief: "--status-task-backlog",
  script: "--status-task-todo",
  draft: "--status-task-in_progress",
  revision: "--status-task-todo",
  final: "--status-task-done",
  live: "--status-task-done",
  measuring: "--status-task-in_review",
  stopped: "--status-task-blocked",
  finished: "--status-task-cancelled",
  cancelled: "--status-task-cancelled",
};

export interface StageColumn<T> {
  stage: CreativeStage;
  items: T[];
}

function dueSortValue(dueDate: string | null) {
  return dueDate ?? "9999-12-31";
}

/** Earliest due date first (no date last), then the most recently changed. */
export function compareForBoard(
  a: Pick<CreativeItemSummary, "dueDate" | "updatedAt">,
  b: Pick<CreativeItemSummary, "dueDate" | "updatedAt">,
) {
  const due = dueSortValue(a.dueDate).localeCompare(dueSortValue(b.dueDate));
  if (due !== 0) return due;
  return b.updatedAt.localeCompare(a.updatedAt);
}

/**
 * One column per stage in `CREATIVE_STAGES` order. The flow stages always get
 * a column; end states only when they hold work.
 */
export function groupByStage<T extends Pick<CreativeItemSummary, "stage" | "dueDate" | "updatedAt">>(
  items: readonly T[],
): StageColumn<T>[] {
  const buckets = new Map<CreativeStage, T[]>(CREATIVE_STAGES.map((stage) => [stage, []]));
  for (const item of items) buckets.get(item.stage)?.push(item);
  return CREATIVE_STAGES.filter(
    (stage) => PIPELINE_FLOW_STAGES.includes(stage) || (buckets.get(stage)?.length ?? 0) > 0,
  ).map((stage) => ({ stage, items: [...(buckets.get(stage) ?? [])].sort(compareForBoard) }));
}

/** Closed pieces (stopped, finished, cancelled) stay on the board this many days after their last change. */
export const CLOSED_VISIBLE_DAYS = CREATIVE_CLOSED_VISIBLE_DAYS;

/**
 * Splits off closed pieces whose last change is older than `days`, so the end
 * columns do not grow for ever. Open pieces always stay.
 */
export function splitOldClosed<T extends Pick<CreativeItemSummary, "stage" | "updatedAt">>(
  items: readonly T[],
  now = new Date(),
  days = CLOSED_VISIBLE_DAYS,
): { recent: T[]; old: T[] } {
  const cutoff = now.getTime() - days * 86_400_000;
  const recent: T[] = [];
  const old: T[] = [];
  for (const item of items) {
    const changed = Date.parse(item.updatedAt);
    if (TERMINAL_STAGES.includes(item.stage) && Number.isFinite(changed) && changed < cutoff) old.push(item);
    else recent.push(item);
  }
  return { recent, old };
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export type PipelineView = "all" | "marketing" | "technology" | "mine";

/** Requesting rooms the board has a tab for (keys of the company presets). */
/** Fork (owner, 2026-12-03): one "Ürün tasarımları" chip on the pipeline. */
export interface DesignProductChip {
  id: string;
  name: string;
  /** Catalogued screens; null while the product's catalog has not loaded. */
  screenCount: number | null;
}

/**
 * The products shown as design chips: every product with a design piece on the board, plus every product whose
 * catalog names a designer or holds screens, so each app's designs stay one click away even on an empty board.
 */
export function designProductChips(
  pieceProducts: readonly { id: string; name: string }[],
  catalogs: readonly { project: { id: string; name: string }; screenCount: number; hasDesigner: boolean }[],
): DesignProductChip[] {
  const chips = new Map<string, DesignProductChip>();
  for (const product of pieceProducts) chips.set(product.id, { id: product.id, name: product.name, screenCount: null });
  for (const catalog of catalogs) {
    if (!chips.has(catalog.project.id) && !catalog.hasDesigner && catalog.screenCount === 0) continue;
    chips.set(catalog.project.id, { id: catalog.project.id, name: catalog.project.name, screenCount: catalog.screenCount });
  }
  return [...chips.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export const VIEW_ROOM_KEYS: Record<"marketing" | "technology", string> = {
  marketing: "pazarlama",
  technology: "teknoloji",
};

/** Decision cards the viewer may answer that wait now (decision center, view=mine). */
export function pendingDecisionIdsForViewer(items: readonly DecisionCenterItem[]): Set<string> {
  const ids = new Set<string>();
  for (const item of items) {
    if (item.isMine && item.subjectKind === "interaction") ids.add(item.subjectId);
  }
  return ids;
}

type ViewItem = Pick<
  CreativeItemSummary,
  "requestedByDepartment" | "latestVersionDecisionPending" | "latestVersionDecisionInteractionId"
>;

/**
 * "Kararımı bekleyenler" holds the pieces whose newest version waits for a
 * decision the viewer may give; another open question on the task does not count.
 */
export function matchesView(item: ViewItem, view: PipelineView, mineDecisionIds: ReadonlySet<string>): boolean {
  if (view === "all") return true;
  if (view === "mine") {
    return (
      item.latestVersionDecisionPending &&
      item.latestVersionDecisionInteractionId !== null &&
      mineDecisionIds.has(item.latestVersionDecisionInteractionId)
    );
  }
  return item.requestedByDepartment?.key === VIEW_ROOM_KEYS[view];
}

export function matchesKind(item: Pick<CreativeItemSummary, "kind">, kind: KindFilter): boolean {
  return kind === "all" || item.kind === kind;
}

export function filterItems<T extends ViewItem & Pick<CreativeItemSummary, "kind">>(
  items: readonly T[],
  filter: { view: PipelineView; kind: KindFilter; mineDecisionIds: ReadonlySet<string> },
): T[] {
  return items.filter(
    (item) => matchesKind(item, filter.kind) && matchesView(item, filter.view, filter.mineDecisionIds),
  );
}

// ---------------------------------------------------------------------------
// Decisions on versions
// ---------------------------------------------------------------------------

/** i18n key of a version's verdict, the same on the board card, the version pill and the decision panel. */
export function verdictLabelKey(verdict: Exclude<CreativeVersionVerdict, "none">): string {
  return `creative.item.versions.verdict.${verdict}`;
}

/** Status hue (an existing CSS variable) a verdict is tinted with; the decision center uses the same hues. */
export const VERDICT_TONE: Record<Exclude<CreativeVersionVerdict, "none">, string> = {
  pending: "--status-task-todo",
  approved: "--status-task-done",
  answered: "--status-task-done",
  rejected: "--status-task-blocked",
  changes_requested: "--status-task-in_progress",
  cancelled: "--status-task-cancelled",
};

/** The verdict a board card shows: a decision that waits, or a "no" the maker has to act on. */
export function boardVerdict(
  item: Pick<CreativeItemSummary, "latestVersionVerdict">,
): "pending" | "rejected" | "changes_requested" | null {
  const verdict = item.latestVersionVerdict;
  return verdict === "pending" || verdict === "rejected" || verdict === "changes_requested" ? verdict : null;
}

/** The card's picture: the newest version's file, else the task's newest image or video. */
export function cardPreview(
  item: Pick<CreativeItemSummary, "latestVersionPreview" | "preview">,
): CreativeItemSummary["preview"] {
  return item.latestVersionPreview ?? item.preview;
}

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------

export type MediaKind = "image" | "video" | "other";

export function mediaKindOf(contentType: string | null | undefined): MediaKind {
  if (!contentType) return "other";
  const type = contentType.toLowerCase();
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  return "other";
}

/** Seconds as m:ss (or h:mm:ss from one hour), as video players show them. */
export function formatMediaTime(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = String(safe % 60).padStart(2, "0");
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`;
  return `${minutes}:${seconds}`;
}

/** The longest moment a comment can point at (the server's limit: 10 hours). */
export const MAX_MEDIA_TIME_SEC = 36_000;

export type ParsedMediaTime = { ok: true; value: number | null } | { ok: false };

/**
 * Reads the optional "second" field of the comment box: empty, a number of
 * seconds ("13") or a player time ("0:13", "1:02:03").
 */
export function parseMediaTime(input: string): ParsedMediaTime {
  const value = input.trim();
  if (value.length === 0) return { ok: true, value: null };
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    return seconds <= MAX_MEDIA_TIME_SEC ? { ok: true, value: seconds } : { ok: false };
  }
  const parts = value.split(":");
  if (parts.length < 2 || parts.length > 3 || parts.some((part) => !/^\d+$/.test(part))) return { ok: false };
  const numbers = parts.map(Number);
  const [first, ...rest] = numbers;
  if (rest.some((part) => part >= 60)) return { ok: false };
  const seconds = rest.reduce((total, part) => total * 60 + part, first);
  return seconds <= MAX_MEDIA_TIME_SEC ? { ok: true, value: seconds } : { ok: false };
}

/** A 0..1 pin coordinate as a whole percentage. */
export function pinPercent(value: number): number {
  return Math.round(Math.min(1, Math.max(0, value)) * 100);
}

function clampPin(value: number) {
  return Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000;
}

/** Pin position of a click inside a box, clamped to 0..1 and rounded to 3 decimals. */
export function pinFromClick(
  click: { clientX: number; clientY: number },
  box: { left: number; top: number; width: number; height: number },
): { x: number; y: number } | null {
  if (box.width <= 0 || box.height <= 0) return null;
  return { x: clampPin((click.clientX - box.left) / box.width), y: clampPin((click.clientY - box.top) / box.height) };
}

/** Where a pin placed with the keyboard starts: the middle of the image. */
export const KEYBOARD_PIN_START = { x: 0.5, y: 0.5 } as const;

/**
 * Moves a pin with the arrow keys: 2% a press, 10% with Shift. Null for any
 * other key, so the caller leaves it alone.
 */
export function movePin(
  pin: { x: number; y: number },
  key: string,
  large = false,
): { x: number; y: number } | null {
  const step = large ? 0.1 : 0.02;
  switch (key) {
    case "ArrowLeft":
      return { x: clampPin(pin.x - step), y: pin.y };
    case "ArrowRight":
      return { x: clampPin(pin.x + step), y: pin.y };
    case "ArrowUp":
      return { x: pin.x, y: clampPin(pin.y - step) };
    case "ArrowDown":
      return { x: pin.x, y: clampPin(pin.y + step) };
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Versions and comments
// ---------------------------------------------------------------------------

export function latestVersion<T extends Pick<CreativeVersion, "versionNumber">>(versions: readonly T[]): T | null {
  let best: T | null = null;
  for (const version of versions) {
    if (!best || version.versionNumber > best.versionNumber) best = version;
  }
  return best;
}

/** The version the person picked, or the newest one when nothing (or a missing one) is picked. */
export function pickVersion<T extends Pick<CreativeVersion, "id" | "versionNumber">>(
  versions: readonly T[],
  selectedId: string | null,
): T | null {
  if (selectedId) {
    const picked = versions.find((version) => version.id === selectedId);
    if (picked) return picked;
  }
  return latestVersion(versions);
}

/** Newest version first. */
export function sortVersions<T extends Pick<CreativeVersion, "versionNumber">>(versions: readonly T[]): T[] {
  return [...versions].sort((a, b) => b.versionNumber - a.versionNumber);
}

export interface NumberedPin {
  comment: CreativeComment;
  number: number;
  x: number;
  y: number;
}

/** Image pins of one version, numbered in the order they were written. */
export function numberedImagePins(comments: readonly CreativeComment[], versionId: string | null): NumberedPin[] {
  const pins: NumberedPin[] = [];
  for (const comment of comments) {
    if (comment.versionId !== versionId || comment.pinX === null || comment.pinY === null) continue;
    pins.push({ comment, number: pins.length + 1, x: comment.pinX, y: comment.pinY });
  }
  return pins;
}

// ---------------------------------------------------------------------------
// Fork (creative sets, owner 2026-12-04): a version that is a set of pictures
// ---------------------------------------------------------------------------

/** Pinned comments on one picture of a set, numbered as that picture shows them. */
export function numberedMediaPins(comments: readonly CreativeComment[], mediaId: string): NumberedPin[] {
  const pins: NumberedPin[] = [];
  for (const comment of comments) {
    if (comment.mediaId !== mediaId || comment.pinX === null || comment.pinY === null) continue;
    pins.push({ comment, number: pins.length + 1, x: comment.pinX, y: comment.pinY });
  }
  return pins;
}

/** The set's pictures by store language, in the set's order (languages in the order they first appear). */
export function setGroups(media: readonly CreativeVersionMedia[]): Array<{ locale: string | null; items: CreativeVersionMedia[] }> {
  const groups: Array<{ locale: string | null; items: CreativeVersionMedia[] }> = [];
  for (const entry of [...media].sort((a, b) => a.position - b.position)) {
    const group = groups.find((candidate) => candidate.locale === entry.locale);
    if (group) group.items.push(entry);
    else groups.push({ locale: entry.locale, items: [entry] });
  }
  return groups;
}

/** A picture's short name: its slot label (else its place in the set) and its language: "2 · en-GB". */
export function mediaName(media: Pick<CreativeVersionMedia, "label" | "position" | "locale">): string {
  const slot = media.label ?? String(media.position + 1);
  return media.locale ? `${slot} · ${media.locale}` : slot;
}

/** How many pictures of a set are fine, to fix, or not looked at yet. */
export function setCounts(media: readonly CreativeVersionMedia[]): { ok: number; fix: number; open: number } {
  let ok = 0;
  let fix = 0;
  for (const entry of media) {
    if (entry.verdict === "ok") ok += 1;
    else if (entry.verdict === "fix") fix += 1;
  }
  return { ok, fix, open: media.length - ok - fix };
}

/** The picture to show: the chosen one when it is in the set, else the first to fix, else the first not looked at, else the first. */
export function pickMedia(media: readonly CreativeVersionMedia[], selectedId: string | null): CreativeVersionMedia | null {
  const sorted = [...media].sort((a, b) => a.position - b.position);
  return (
    sorted.find((entry) => entry.id === selectedId)
    ?? sorted.find((entry) => entry.verdict === "fix")
    ?? sorted.find((entry) => entry.verdict === null)
    ?? sorted[0]
    ?? null
  );
}

/** The version as the media viewer reads it, showing one picture of its set. */
export function versionShowingMedia(version: CreativeVersion, media: CreativeVersionMedia): CreativeVersion {
  return { ...version, attachment: media.attachment };
}

/** Moments of one version people commented on, earliest first, without repeats. */
export function commentMoments(comments: readonly CreativeComment[], versionId: string | null): number[] {
  const moments = new Set<number>();
  for (const comment of comments) {
    if (comment.versionId === versionId && comment.mediaTimeSec !== null) moments.add(comment.mediaTimeSec);
  }
  return [...moments].sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

export interface ViewerAccess {
  userId: string;
  memberships?: Array<{ companyId: string; membershipRole: string | null; status: string }>;
}

export function isCompanyOwner(viewer: ViewerAccess | null | undefined, companyId: string): boolean {
  const membership = viewer?.memberships?.find((item) => item.companyId === companyId && item.status === "active");
  return membership?.membershipRole === "owner";
}

/**
 * A routed card is answered by the deciders it was routed to or a company
 * owner (the server's rule). The version's card already says whether it is
 * the viewer's (`isMine`, from the card's own route), so that is what counts
 * here, not the current routing of the piece's kind. Without a card nobody
 * answers here.
 */
export function canDecideCreative(input: {
  companyId: string;
  decision: Pick<CreativeVersionDecision, "isMine"> | null;
  viewer: ViewerAccess | null | undefined;
}): boolean {
  if (!input.viewer || !input.decision) return false;
  return input.decision.isMine || isCompanyOwner(input.viewer, input.companyId);
}

/**
 * What the decision panel shows for a version that waits for a decision: the
 * answer buttons for a yes/no card; otherwise (a card with options) a way to
 * answer in the task.
 */
export type PendingDecisionMode = "answer" | "in_task";

export function pendingDecisionMode(decision: Pick<CreativeVersionDecision, "kind"> | null): PendingDecisionMode {
  return decision?.kind === "request_confirmation" ? "answer" : "in_task";
}

/** Whether a decision deadline has passed. */
export function isPastDeadline(deadlineAt: string | null | undefined, now = new Date()): boolean {
  if (!deadlineAt) return false;
  const time = Date.parse(deadlineAt);
  return Number.isFinite(time) && time < now.getTime();
}

/** People show their first initial; agents a two-letter code (the prototype's avatar rule). */
export function initialsOf(name: string | null | undefined, kind: "user" | "agent" = "user"): string {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (kind === "user") return words[0].slice(0, 1).toLocaleUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toLocaleUpperCase();
  return `${words[0][0]}${words[1][0]}`.toLocaleUpperCase();
}

// ---------------------------------------------------------------------------
// Dates and context
// ---------------------------------------------------------------------------

/** A `YYYY-MM-DD` day as a local date (no time-zone shift). */
export function parseIsoDay(value: string | null | undefined): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? "");
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function localeOf(language: string) {
  return language === "tr" ? "tr-TR" : "en-US";
}

export function formatDay(value: string | null | undefined, language: string): string | null {
  const date = parseIsoDay(value);
  if (!date) return null;
  return new Intl.DateTimeFormat(localeOf(language), { day: "numeric", month: "short" }).format(date);
}

export function formatDateTime(iso: string, language: string): string {
  return new Intl.DateTimeFormat(localeOf(language), {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export type DueState =
  | { kind: "none" }
  | { kind: "today" }
  | { kind: "tomorrow" }
  | { kind: "overdue"; date: string }
  | { kind: "date"; date: string };

/** Stages after which a missed due date no longer matters (the piece is out). */
const DUE_DONE_STAGES: readonly CreativeStage[] = ["live", "measuring", "stopped", "finished", "cancelled"];

/**
 * Whether a missed due date still matters at this stage. A design proposal is
 * done once it is approved (`final` is "Onaylandı" for designs); a marketing
 * piece only once it is out.
 */
export function dueDateSettled(stage: CreativeStage, kind: CreativeItemKind): boolean {
  if (kind === "design" && stage === "final") return true;
  return DUE_DONE_STAGES.includes(stage);
}

export function describeDueDate(
  item: { dueDate: string | null | undefined; stage: CreativeStage; kind: CreativeItemKind },
  language: string,
  now = new Date(),
): DueState {
  const date = parseIsoDay(item.dueDate);
  if (!date) return { kind: "none" };
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((date.getTime() - today.getTime()) / 86_400_000);
  const label = formatDay(item.dueDate, language) ?? "";
  if (days < 0) {
    return dueDateSettled(item.stage, item.kind) ? { kind: "date", date: label } : { kind: "overdue", date: label };
  }
  if (days === 0) return { kind: "today" };
  if (days === 1) return { kind: "tomorrow" };
  return { kind: "date", date: label };
}

/**
 * A piece's release or campaign as every screen names it: the server's one
 * name (`source.displayLabel`), else its title with the roadmap label.
 */
export function creativeSourceName(
  source: { title: string; displayLabel?: string },
  label: string | null | undefined,
): string {
  return source.displayLabel?.trim() ? source.displayLabel : roadmapItemName(source.title, label);
}

/** A release or campaign name: its title, plus its label (e.g. a build number) when the title lacks it. */
export function roadmapItemName(title: string, label: string | null | undefined): string {
  const extra = label?.trim();
  if (!extra || title.includes(extra)) return title;
  return `${title} ${extra}`;
}

export function sourceKindKey(kind: RoadmapItemKind) {
  return `creative.sourceKinds.${kind}` as const;
}

/** A path id the server can look up (the server answers other ids with an error, not "not found"). */
export function isUuid(value: string | null | undefined): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value ?? "");
}

// ---------------------------------------------------------------------------
// New item form
// ---------------------------------------------------------------------------

/** Releases and campaigns a new piece can still be made for: not archived, not released, finished, stopped or cancelled. */
export function openSourceOptions<T extends Pick<RoadmapItemSummary, "status" | "archivedAt">>(items: readonly T[]): T[] {
  return items.filter((item) => !item.archivedAt && !ROADMAP_TERMINAL_STATUSES.includes(item.status));
}

export interface NewCreativeDraft {
  kind: CreativeItemKind;
  title: string;
  requestedByDepartmentId: string;
  sourceItemId: string;
  /** The product (project); follows the chosen release or campaign until it is picked by hand. */
  projectId: string;
  format: string;
  channel: string;
  dueDate: string;
  goal: string;
  audience: string;
  message: string;
  successMetric: string;
}

export function emptyDraft(): NewCreativeDraft {
  return {
    kind: "creative",
    title: "",
    requestedByDepartmentId: "",
    sourceItemId: "",
    projectId: "",
    format: "",
    channel: "",
    dueDate: "",
    goal: "",
    audience: "",
    message: "",
    successMetric: "",
  };
}

function textOrNull(value: string) {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function briefOf(draft: NewCreativeDraft): CreativeBrief {
  const brief: CreativeBrief = {};
  const goal = textOrNull(draft.goal);
  const audience = textOrNull(draft.audience);
  const message = textOrNull(draft.message);
  const successMetric = textOrNull(draft.successMetric);
  if (goal) brief.goal = goal;
  if (audience) brief.audience = audience;
  if (message) brief.message = message;
  if (successMetric) brief.successMetric = successMetric;
  return brief;
}

/**
 * The body of `POST /companies/:companyId/creative-items` for a task that now
 * exists. With a source, the server also puts the task into that release or
 * campaign, with the brief's goal as its line there.
 */
export function toCreateCreativeItem(draft: NewCreativeDraft, issueId: string): CreateCreativeItem {
  return {
    issueId,
    kind: draft.kind,
    projectId: textOrNull(draft.projectId),
    sourceItemId: textOrNull(draft.sourceItemId),
    requestedByDepartmentId: textOrNull(draft.requestedByDepartmentId),
    brief: briefOf(draft),
    stage: "brief",
    format: textOrNull(draft.format),
    channel: textOrNull(draft.channel),
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(draft.dueDate) ? draft.dueDate : null,
  };
}

/**
 * The task description: the brief in plain lines, so the agent doing the work
 * reads it in the task too. `labels` are already translated.
 */
export function briefDescription(
  draft: NewCreativeDraft,
  labels: Record<"goal" | "audience" | "message" | "successMetric" | "format" | "channel" | "dueDate", string>,
): string {
  const rows: Array<[string, string]> = [
    [labels.goal, draft.goal],
    [labels.audience, draft.audience],
    [labels.message, draft.message],
    [labels.successMetric, draft.successMetric],
    [labels.format, draft.format],
    [labels.channel, draft.channel],
    [labels.dueDate, draft.dueDate],
  ];
  return rows
    .map(([label, value]) => [label, value.trim()] as const)
    .filter(([, value]) => value.length > 0)
    .map(([label, value]) => `${label}: ${value}`)
    .join("\n");
}

export type StepState = "done" | "current" | "upcoming";

/**
 * The stage stepper: flow stages before the current one are done. An end
 * state is added after the flow; a stopped or finished piece went through it
 * all, a cancelled one is shown without done steps.
 */
export function stageSteps(stage: CreativeStage): Array<{ stage: CreativeStage; state: StepState }> {
  const index = PIPELINE_FLOW_STAGES.indexOf(stage);
  if (index >= 0) {
    return PIPELINE_FLOW_STAGES.map((step, position) => ({
      stage: step,
      state: position < index ? "done" : position === index ? "current" : "upcoming",
    }));
  }
  const before: StepState = stage === "cancelled" ? "upcoming" : "done";
  return [...PIPELINE_FLOW_STAGES.map((step) => ({ stage: step, state: before })), { stage, state: "current" }];
}

// ---------------------------------------------------------------------------
// Activity ("Etkinlik")
// ---------------------------------------------------------------------------

/**
 * How one history line reads: an i18n key, plain values, and values that are
 * i18n keys themselves (stage names, outcomes) for the caller to translate.
 */
export interface ActivityText {
  key: string;
  values: Record<string, string>;
  keyValues: Record<string, string>;
}

const ACTIVITY_KEY = "creative.item.activity.";

export function activityText(
  entry: Pick<CreativeActivityEntry, "kind" | "stage" | "previousStage" | "versionNumber" | "outcome" | "roadmapItem">,
  kind: CreativeItemKind,
): ActivityText {
  const version = entry.versionNumber ? `v${entry.versionNumber}` : null;
  const line = (key: string, values: Record<string, string> = {}, keyValues: Record<string, string> = {}): ActivityText => ({
    key: ACTIVITY_KEY + key,
    values,
    keyValues,
  });
  switch (entry.kind) {
    case "created":
      return line("created");
    case "stage_changed":
      if (!entry.stage) return line("updated");
      return entry.previousStage
        ? line("stageChanged", {}, { from: stageLabelKey(entry.previousStage, kind), to: stageLabelKey(entry.stage, kind) })
        : line("stageSet", {}, { to: stageLabelKey(entry.stage, kind) });
    case "version_added":
      return version ? line("versionAdded", { version }) : line("versionAddedPlain");
    case "commented":
      return line("commented");
    case "decision_asked":
      return version ? line("decisionAskedFor", { version }) : line("decisionAsked");
    case "decision_answered": {
      const outcome = { outcome: `${ACTIVITY_KEY}outcome.${entry.outcome ?? "cancelled"}` };
      return version ? line("decisionAnsweredFor", { version }, outcome) : line("decisionAnswered", {}, outcome);
    }
    case "decision_escalated":
      return line("decisionEscalated");
    case "linked":
      return line(entry.roadmapItem?.kind === "release" ? "linkedRelease" : "linkedCampaign", {
        title: entry.roadmapItem?.title ?? "",
      });
    // Fork (design revisions): the approval opened the build task for the product's builder.
    case "build_task_created":
      return version ? line("buildTaskCreatedFor", { version }) : line("buildTaskCreated");
    default:
      return line("updated");
  }
}

// ---------------------------------------------------------------------------
// Agent messages
// ---------------------------------------------------------------------------

export interface AgentMessage {
  id: string;
  agentId: string;
  body: string;
  createdAt: string;
}

function toIsoString(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

/**
 * The newest agent-written comments of a task (deleted ones left out), newest
 * first, at most `limit`. `comments` come newest first from the task's API.
 */
export function latestAgentMessages(
  comments: ReadonlyArray<{
    id: string;
    authorAgentId: string | null;
    body: string;
    deletedAt?: Date | string | null;
    createdAt: Date | string;
  }>,
  limit: number,
): AgentMessage[] {
  const messages: AgentMessage[] = [];
  for (const comment of comments) {
    if (messages.length >= limit) break;
    if (!comment.authorAgentId || comment.deletedAt) continue;
    messages.push({
      id: comment.id,
      agentId: comment.authorAgentId,
      body: comment.body,
      createdAt: toIsoString(comment.createdAt),
    });
  }
  return messages;
}
