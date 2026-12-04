import { describe, expect, it } from "vitest";
import {
  CREATIVE_STAGES,
  CREATIVE_STAGE_LABELS,
  DESIGN_STAGE_LABELS,
  type CreativeComment,
  type CreativeItemSummary,
  type CreativeStage,
  type DecisionCenterItem,
  type RoadmapItemStatus,
} from "@paperclipai/shared";
import en from "../../../i18n/fork/en/creative.json";
import tr from "../../../i18n/fork/tr/creative.json";
import { formatMetricValue, isCurrencyUnit } from "./CreativePerformanceCard";
import {
  CLOSED_VISIBLE_DAYS,
  designProductChips,
  KEYBOARD_PIN_START,
  VERDICT_TONE,
  activityText,
  boardVerdict,
  briefDescription,
  canDecideCreative,
  cardPreview,
  commentMoments,
  describeDueDate,
  designStageKeyForCard,
  emptyDraft,
  filterItems,
  formatMediaTime,
  groupByStage,
  initialsOf,
  isCompanyOwner,
  isPastDeadline,
  isUuid,
  latestAgentMessages,
  latestVersion,
  matchesKind,
  matchesView,
  mediaKindOf,
  movePin,
  numberedImagePins,
  openSourceOptions,
  parseIsoDay,
  parseMediaTime,
  pendingDecisionIdsForViewer,
  pendingDecisionMode,
  pickVersion,
  pinFromClick,
  pinPercent,
  creativeSourceName,
  roadmapItemName,
  sortVersions,
  splitOldClosed,
  stageLabelKey,
  stageSteps,
  toCreateCreativeItem,
  verdictLabelKey,
} from "./creative-model";

type BoardItem = Pick<
  CreativeItemSummary,
  | "id"
  | "issueId"
  | "kind"
  | "stage"
  | "dueDate"
  | "updatedAt"
  | "requestedByDepartment"
  | "latestVersionDecisionPending"
  | "latestVersionDecisionInteractionId"
>;

function boardItem(overrides: Partial<BoardItem> = {}): BoardItem {
  return {
    id: "item-1",
    issueId: "issue-1",
    kind: "creative",
    stage: "brief",
    dueDate: null,
    updatedAt: "2026-11-20T10:00:00.000Z",
    requestedByDepartment: null,
    latestVersionDecisionPending: false,
    latestVersionDecisionInteractionId: null,
    ...overrides,
  };
}

const marketing = { id: "room-m", key: "pazarlama", name: "Pazarlama", color: null };
const technology = { id: "room-t", key: "teknoloji", name: "Teknoloji", color: null };

function comment(overrides: Partial<CreativeComment> = {}): CreativeComment {
  return {
    mediaId: null,
    id: "comment-1",
    versionId: "version-1",
    author: { kind: "user", id: "user-1", name: "Berfu" },
    body: "Not",
    mediaTimeSec: null,
    pinX: null,
    pinY: null,
    createdAt: "2026-11-20T10:00:00.000Z",
    ...overrides,
  };
}

function decision(overrides: Partial<DecisionCenterItem> = {}): DecisionCenterItem {
  return {
    routeId: "route-1",
    subjectKind: "interaction",
    subjectId: "interaction-1",
    kind: "request_confirmation",
    status: "pending",
    issue: { id: "issue-1", identifier: "TES-1", title: "Task" },
    title: null,
    summary: null,
    category: "creative",
    department: null,
    card: null,
    urgency: "normal",
    deadlineAt: null,
    escalated: false,
    deciders: [],
    isMine: true,
    createdByAgent: null,
    createdAt: "2026-11-20T10:00:00.000Z",
    payload: {},
    ...overrides,
  };
}

describe("groupByStage", () => {
  it("always shows the flow columns in CREATIVE_STAGES order", () => {
    const columns = groupByStage([]);
    expect(columns.map((column) => column.stage)).toEqual([
      "brief",
      "script",
      "draft",
      "revision",
      "final",
      "live",
      "measuring",
    ]);
    expect(columns.every((column) => column.items.length === 0)).toBe(true);
  });

  it("adds an end-state column only while it holds work, still in CREATIVE_STAGES order", () => {
    const columns = groupByStage([
      boardItem({ id: "a", stage: "cancelled" }),
      boardItem({ id: "b", stage: "stopped" }),
      boardItem({ id: "c", stage: "draft" }),
    ]);
    const stages = columns.map((column) => column.stage);
    expect(stages).toEqual(["brief", "script", "draft", "revision", "final", "live", "measuring", "stopped", "cancelled"]);
    expect(stages).not.toContain("finished");
    const order = stages.map((stage) => CREATIVE_STAGES.indexOf(stage));
    expect([...order].sort((x, y) => x - y)).toEqual(order);
  });

  it("puts the earliest due date first, undated last, then the latest change", () => {
    const columns = groupByStage([
      boardItem({ id: "undated-old", stage: "draft", updatedAt: "2026-11-01T00:00:00.000Z" }),
      boardItem({ id: "late", stage: "draft", dueDate: "2026-12-10" }),
      boardItem({ id: "undated-new", stage: "draft", updatedAt: "2026-11-25T00:00:00.000Z" }),
      boardItem({ id: "soon", stage: "draft", dueDate: "2026-11-28" }),
    ]);
    const draft = columns.find((column) => column.stage === "draft");
    expect(draft?.items.map((item) => item.id)).toEqual(["soon", "late", "undated-new", "undated-old"]);
  });

  it("leaves closed pieces older than the limit off the board, never open ones", () => {
    const now = new Date("2026-11-26T12:00:00.000Z");
    const old = "2026-10-01T00:00:00.000Z";
    const recent = "2026-11-20T00:00:00.000Z";
    const { recent: kept, old: hidden } = splitOldClosed(
      [
        boardItem({ id: "old-cancelled", stage: "cancelled", updatedAt: old }),
        boardItem({ id: "old-finished", stage: "finished", updatedAt: old }),
        boardItem({ id: "new-stopped", stage: "stopped", updatedAt: recent }),
        boardItem({ id: "old-but-open", stage: "draft", updatedAt: old }),
        boardItem({ id: "old-measuring", stage: "measuring", updatedAt: old }),
      ],
      now,
    );
    expect(hidden.map((item) => item.id)).toEqual(["old-cancelled", "old-finished"]);
    expect(kept.map((item) => item.id)).toEqual(["new-stopped", "old-but-open", "old-measuring"]);
    expect(CLOSED_VISIBLE_DAYS).toBe(30);
    const edge = new Date(now.getTime() - CLOSED_VISIBLE_DAYS * 86_400_000).toISOString();
    expect(splitOldClosed([boardItem({ stage: "cancelled", updatedAt: edge })], now).old).toHaveLength(0);
  });
});

describe("stage wording", () => {
  it("uses the design wording for design proposals only where DESIGN_STAGE_LABELS has one", () => {
    expect(stageLabelKey("final", "design")).toBe("creative.designStages.final");
    expect(stageLabelKey("live", "design")).toBe("creative.designStages.live");
    expect(stageLabelKey("draft", "design")).toBe("creative.stages.draft");
    expect(stageLabelKey("final", "creative")).toBe("creative.stages.final");
    expect(stageLabelKey("final", "all")).toBe("creative.stages.final");
  });

  it("gives a design card its own stage word only where the column says something else", () => {
    expect(designStageKeyForCard("design", "final", "all", "approved")).toBe("creative.designStages.final");
    expect(designStageKeyForCard("design", "live", "creative")).toBe("creative.designStages.live");
    expect(designStageKeyForCard("design", "final", "design")).toBeNull();
    expect(designStageKeyForCard("design", "draft", "all")).toBeNull();
    expect(designStageKeyForCard("creative", "final", "all")).toBeNull();
  });

  it("says Approved on a design card in final only when its newest version was approved", () => {
    expect(designStageKeyForCard("design", "final", "all", "rejected")).toBe("creative.stages.final");
    expect(designStageKeyForCard("design", "final", "creative", "changes_requested")).toBe("creative.stages.final");
    expect(designStageKeyForCard("design", "final", "all", "pending")).toBe("creative.stages.final");
    expect(designStageKeyForCard("design", "final", "all", null)).toBe("creative.stages.final");
    expect(designStageKeyForCard("design", "final", "all", "approved")).toBe("creative.designStages.final");
    // An answered choice card is a decider's yes too.
    expect(designStageKeyForCard("design", "final", "all", "answered")).toBe("creative.designStages.final");
  });

  it("keeps the Turkish copy identical to the shared stage labels", () => {
    for (const stage of CREATIVE_STAGES) {
      expect(tr.creative.stages[stage]).toBe(CREATIVE_STAGE_LABELS[stage]);
    }
    for (const [stage, label] of Object.entries(DESIGN_STAGE_LABELS)) {
      expect(tr.creative.designStages[stage as "final" | "live"]).toBe(label);
    }
  });
});

describe("board filters", () => {
  const items = [
    boardItem({
      id: "m",
      issueId: "issue-m",
      requestedByDepartment: marketing,
      // v1 waited on another person's card; the task's other questions do not count.
      latestVersionDecisionPending: true,
      latestVersionDecisionInteractionId: "card-m",
    }),
    boardItem({
      id: "t",
      issueId: "issue-t",
      kind: "design",
      requestedByDepartment: technology,
      latestVersionDecisionPending: true,
      latestVersionDecisionInteractionId: "card-t",
    }),
    boardItem({ id: "none", issueId: "issue-none", latestVersionDecisionInteractionId: "card-old" }),
  ];

  it("filters by the requesting room's key", () => {
    const none = new Set<string>();
    expect(items.filter((item) => matchesView(item, "marketing", none)).map((item) => item.id)).toEqual(["m"]);
    expect(items.filter((item) => matchesView(item, "technology", none)).map((item) => item.id)).toEqual(["t"]);
    expect(items.filter((item) => matchesView(item, "all", none))).toHaveLength(3);
  });

  it("keeps only pieces whose newest version waits for the viewer's decision", () => {
    const mine = pendingDecisionIdsForViewer([
      decision({ subjectId: "card-t", issue: { id: "issue-t", identifier: "TES-2", title: "Design" } }),
      decision({ subjectId: "card-m", isMine: false, issue: { id: "issue-m", identifier: "TES-1", title: "Video" } }),
      // Another question on a piece's task is mine, but it is not the newest version's card.
      decision({ subjectId: "question-none", issue: { id: "issue-none", identifier: "TES-3", title: "Image" } }),
      decision({ subjectId: "approval", subjectKind: "approval", issue: null }),
    ]);
    expect([...mine].sort()).toEqual(["card-t", "question-none"]);
    expect(items.filter((item) => matchesView(item, "mine", mine)).map((item) => item.id)).toEqual(["t"]);
    // A card that is no longer pending drops out even while the viewer's list still has it.
    const answered = boardItem({ ...items[1], latestVersionDecisionPending: false });
    expect(matchesView(answered, "mine", mine)).toBe(false);
  });

  it("filters by kind and combines both filters", () => {
    expect(items.filter((item) => matchesKind(item, "design")).map((item) => item.id)).toEqual(["t"]);
    expect(filterItems(items, { view: "marketing", kind: "design", mineDecisionIds: new Set() })).toEqual([]);
    expect(filterItems(items, { view: "all", kind: "creative", mineDecisionIds: new Set() }).map((item) => item.id)).toEqual([
      "m",
      "none",
    ]);
  });
});

describe("media time", () => {
  it("formats seconds as m:ss and h:mm:ss", () => {
    expect(formatMediaTime(0)).toBe("0:00");
    expect(formatMediaTime(13)).toBe("0:13");
    expect(formatMediaTime(13.9)).toBe("0:13");
    expect(formatMediaTime(75)).toBe("1:15");
    expect(formatMediaTime(600)).toBe("10:00");
    expect(formatMediaTime(3723)).toBe("1:02:03");
    expect(formatMediaTime(-4)).toBe("0:00");
    expect(formatMediaTime(Number.NaN)).toBe("0:00");
  });

  it("reads seconds or a player time and rejects anything else", () => {
    expect(parseMediaTime("")).toEqual({ ok: true, value: null });
    expect(parseMediaTime("  ")).toEqual({ ok: true, value: null });
    expect(parseMediaTime("13")).toEqual({ ok: true, value: 13 });
    expect(parseMediaTime("0:13")).toEqual({ ok: true, value: 13 });
    expect(parseMediaTime("1:05")).toEqual({ ok: true, value: 65 });
    expect(parseMediaTime("1:02:03")).toEqual({ ok: true, value: 3723 });
    expect(parseMediaTime("0:75")).toEqual({ ok: false });
    expect(parseMediaTime("1:2:3:4")).toEqual({ ok: false });
    expect(parseMediaTime("abc")).toEqual({ ok: false });
    expect(parseMediaTime("-3")).toEqual({ ok: false });
    expect(parseMediaTime("36001")).toEqual({ ok: false });
  });

  it("round-trips what it formats", () => {
    for (const seconds of [0, 9, 59, 60, 61, 3599, 3600, 35_999]) {
      expect(parseMediaTime(formatMediaTime(seconds))).toEqual({ ok: true, value: seconds });
    }
  });

  it("tells images, videos and other files apart", () => {
    expect(mediaKindOf("image/png")).toBe("image");
    expect(mediaKindOf("VIDEO/MP4")).toBe("video");
    expect(mediaKindOf("application/pdf")).toBe("other");
    expect(mediaKindOf(null)).toBe("other");
  });
});

describe("versions and pins", () => {
  const versions = [
    { id: "v1", versionNumber: 1 },
    { id: "v3", versionNumber: 3 },
    { id: "v2", versionNumber: 2 },
  ];

  it("picks the chosen version, or the newest one", () => {
    expect(latestVersion(versions)?.id).toBe("v3");
    expect(latestVersion([])).toBeNull();
    expect(pickVersion(versions, null)?.id).toBe("v3");
    expect(pickVersion(versions, "v1")?.id).toBe("v1");
    expect(pickVersion(versions, "missing")?.id).toBe("v3");
    expect(pickVersion([], "v1")).toBeNull();
    expect(sortVersions(versions).map((version) => version.id)).toEqual(["v3", "v2", "v1"]);
  });

  it("numbers one version's image pins in writing order", () => {
    const pins = numberedImagePins(
      [
        comment({ id: "a", pinX: 0.1, pinY: 0.2 }),
        comment({ id: "b" }),
        comment({ id: "c", versionId: "version-2", pinX: 0.5, pinY: 0.5 }),
        comment({ id: "d", pinX: 0.9, pinY: 0.8 }),
      ],
      "version-1",
    );
    expect(pins.map((pin) => [pin.comment.id, pin.number, pin.x, pin.y])).toEqual([
      ["a", 1, 0.1, 0.2],
      ["d", 2, 0.9, 0.8],
    ]);
  });

  it("lists one version's commented moments without repeats", () => {
    const moments = commentMoments(
      [
        comment({ id: "a", mediaTimeSec: 11 }),
        comment({ id: "b", mediaTimeSec: 3 }),
        comment({ id: "c", mediaTimeSec: 11 }),
        comment({ id: "d", versionId: "version-2", mediaTimeSec: 1 }),
      ],
      "version-1",
    );
    expect(moments).toEqual([3, 11]);
  });

  it("turns a click into a clamped 0..1 point", () => {
    const box = { left: 100, top: 50, width: 200, height: 400 };
    expect(pinFromClick({ clientX: 150, clientY: 150 }, box)).toEqual({ x: 0.25, y: 0.25 });
    expect(pinFromClick({ clientX: 500, clientY: 0 }, box)).toEqual({ x: 1, y: 0 });
    expect(pinFromClick({ clientX: 1, clientY: 1 }, { left: 0, top: 0, width: 0, height: 10 })).toBeNull();
    expect(pinPercent(0.256)).toBe(26);
    expect(pinPercent(2)).toBe(100);
  });

  it("starts a keyboard pin in the middle and moves it with the arrow keys", () => {
    expect(KEYBOARD_PIN_START).toEqual({ x: 0.5, y: 0.5 });
    expect(movePin({ x: 0.5, y: 0.5 }, "ArrowRight")).toEqual({ x: 0.52, y: 0.5 });
    expect(movePin({ x: 0.5, y: 0.5 }, "ArrowUp", true)).toEqual({ x: 0.5, y: 0.4 });
    expect(movePin({ x: 0.01, y: 0.99 }, "ArrowLeft")).toEqual({ x: 0, y: 0.99 });
    expect(movePin({ x: 0.5, y: 0.99 }, "ArrowDown", true)).toEqual({ x: 0.5, y: 1 });
    expect(movePin({ x: 0.5, y: 0.5 }, "Enter")).toBeNull();
  });
});

describe("who decides", () => {
  const viewer = {
    userId: "user-1",
    memberships: [{ companyId: "company-1", membershipRole: "member", status: "active" }],
  };
  const owner = { ...viewer, memberships: [{ companyId: "company-1", membershipRole: "owner", status: "active" }] };

  it("lets the people the card was routed to decide", () => {
    expect(canDecideCreative({ companyId: "company-1", decision: { isMine: true }, viewer })).toBe(true);
  });

  it("lets a company owner decide a card routed to someone else", () => {
    expect(canDecideCreative({ companyId: "company-1", decision: { isMine: false }, viewer: owner })).toBe(true);
    expect(isCompanyOwner(owner, "company-1")).toBe(true);
    const ownerElsewhere = { ...viewer, memberships: [{ companyId: "company-2", membershipRole: "owner", status: "active" }] };
    expect(isCompanyOwner(ownerElsewhere, "company-1")).toBe(false);
    expect(canDecideCreative({ companyId: "company-1", decision: { isMine: false }, viewer: ownerElsewhere })).toBe(false);
    const formerOwner = { ...viewer, memberships: [{ companyId: "company-1", membershipRole: "owner", status: "removed" }] };
    expect(isCompanyOwner(formerOwner, "company-1")).toBe(false);
  });

  it("keeps everyone else, unknown viewers and unknown cards out", () => {
    expect(canDecideCreative({ companyId: "company-1", decision: { isMine: false }, viewer })).toBe(false);
    expect(canDecideCreative({ companyId: "company-1", decision: { isMine: true }, viewer: null })).toBe(false);
    expect(canDecideCreative({ companyId: "company-1", decision: null, viewer: owner })).toBe(false);
  });

  it("answers in place only a yes/no card", () => {
    expect(pendingDecisionMode({ kind: "request_confirmation" })).toBe("answer");
    expect(pendingDecisionMode({ kind: "ask_user_questions" })).toBe("in_task");
    expect(pendingDecisionMode(null)).toBe("in_task");
  });

  it("knows when a decision deadline has passed", () => {
    const now = new Date("2026-11-26T12:00:00.000Z");
    expect(isPastDeadline("2026-11-26T11:59:00.000Z", now)).toBe(true);
    expect(isPastDeadline("2026-11-26T12:01:00.000Z", now)).toBe(false);
    expect(isPastDeadline(null, now)).toBe(false);
    expect(isPastDeadline("soon", now)).toBe(false);
  });

  it("shows people by first initial and agents by a two-letter code", () => {
    expect(initialsOf("Berfu Yılmaz")).toBe("B");
    expect(initialsOf("Kreatif Yönetmen", "agent")).toBe("KY");
    expect(initialsOf("Designer", "agent")).toBe("DE");
    expect(initialsOf(null)).toBe("?");
  });
});

describe("dates and names", () => {
  const now = new Date(2026, 10, 26, 15, 0);

  it("reads a day without shifting it across time zones", () => {
    const day = parseIsoDay("2026-11-28");
    expect([day?.getFullYear(), day?.getMonth(), day?.getDate()]).toEqual([2026, 10, 28]);
    expect(parseIsoDay("soon")).toBeNull();
  });

  const piece = (dueDate: string | null, stage: CreativeStage, kind: "creative" | "design" = "creative") => ({
    dueDate,
    stage,
    kind,
  });

  it("names today, tomorrow and missed due dates", () => {
    expect(describeDueDate(piece(null, "draft"), "tr", now)).toEqual({ kind: "none" });
    expect(describeDueDate(piece("2026-11-26", "draft"), "tr", now)).toEqual({ kind: "today" });
    expect(describeDueDate(piece("2026-11-27", "draft"), "tr", now)).toEqual({ kind: "tomorrow" });
    expect(describeDueDate(piece("2026-11-30", "draft"), "tr", now)).toEqual({ kind: "date", date: "30 Kas" });
    expect(describeDueDate(piece("2026-11-24", "final"), "en", now)).toEqual({ kind: "overdue", date: "Nov 24" });
  });

  it("does not call a piece that is already out overdue", () => {
    expect(describeDueDate(piece("2026-11-24", "live"), "tr", now)).toEqual({ kind: "date", date: "24 Kas" });
    expect(describeDueDate(piece("2026-11-24", "measuring"), "tr", now).kind).toBe("date");
  });

  it("does not call an approved design proposal overdue", () => {
    expect(describeDueDate(piece("2026-11-24", "final", "design"), "tr", now)).toEqual({ kind: "date", date: "24 Kas" });
    expect(describeDueDate(piece("2026-11-24", "revision", "design"), "tr", now).kind).toBe("overdue");
  });

  it("only treats real ids as ids", () => {
    expect(isUuid("9af4bf50-a10d-4ad1-a84d-d6db0045fb03")).toBe(true);
    expect(isUuid("9AF4BF50-A10D-4AD1-A84D-D6DB0045FB03")).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isUuid("")).toBe(false);
    expect(isUuid(undefined)).toBe(false);
  });

  it("adds a release label only when the title lacks it", () => {
    expect(roadmapItemName("Demo app", "1.2 (1)")).toBe("Demo app 1.2 (1)");
    expect(roadmapItemName("Demo app 1.2 (1)", "1.2 (1)")).toBe("Demo app 1.2 (1)");
    expect(roadmapItemName("Winter campaign", null)).toBe("Winter campaign");
  });

  it("names a piece's release like the label its tasks carry when the server sends that name", () => {
    expect(creativeSourceName({ title: "Demo uygulaması 1.2 (1)", displayLabel: "Demo uygulaması iOS 1.2 (1)" }, "1.2 (1)")).toBe(
      "Demo uygulaması iOS 1.2 (1)",
    );
    expect(creativeSourceName({ title: "Demo app" }, "1.2 (1)")).toBe("Demo app 1.2 (1)");
  });
});

describe("new item form", () => {
  const draft = {
    ...emptyDraft(),
    kind: "design" as const,
    title: "  Settings screen  ",
    requestedByDepartmentId: "room-t",
    sourceItemId: "",
    projectId: "project-1",
    format: " 9:16 ",
    channel: "",
    dueDate: "2026-12-03",
    goal: "Make it simpler",
    audience: " ",
    message: "",
    successMetric: "Fewer support mails",
  };

  it("builds the create body with trimmed values and nulls for blanks", () => {
    expect(toCreateCreativeItem(draft, "issue-9")).toEqual({
      issueId: "issue-9",
      kind: "design",
      projectId: "project-1",
      sourceItemId: null,
      requestedByDepartmentId: "room-t",
      brief: { goal: "Make it simpler", successMetric: "Fewer support mails" },
      stage: "brief",
      format: "9:16",
      channel: null,
      dueDate: "2026-12-03",
    });
    expect(toCreateCreativeItem({ ...draft, dueDate: "03.12.2026" }, "issue-9").dueDate).toBeNull();
    expect(toCreateCreativeItem({ ...draft, projectId: "" }, "issue-9").projectId).toBeNull();
  });

  it("offers only releases and campaigns that are still open", () => {
    const options = openSourceOptions([
      { id: "live", status: "live", archivedAt: null },
      { id: "planned", status: "planned", archivedAt: null },
      { id: "released", status: "released", archivedAt: null },
      { id: "finished", status: "finished", archivedAt: null },
      { id: "stopped", status: "stopped", archivedAt: null },
      { id: "cancelled", status: "cancelled", archivedAt: null },
      { id: "archived", status: "live", archivedAt: "2026-11-01T00:00:00.000Z" },
    ] satisfies Array<{ id: string; status: RoadmapItemStatus; archivedAt: string | null }>);
    expect(options.map((item) => item.id)).toEqual(["live", "planned"]);
  });

  it("writes the brief into the task description, one line per filled field", () => {
    const labels = {
      goal: "Goal",
      audience: "Audience",
      message: "Message",
      successMetric: "Success",
      format: "Format",
      channel: "Channel",
      dueDate: "Due",
    };
    expect(briefDescription(draft, labels)).toBe(
      ["Goal: Make it simpler", "Success: Fewer support mails", "Format: 9:16", "Due: 2026-12-03"].join("\n"),
    );
    expect(briefDescription(emptyDraft(), labels)).toBe("");
  });
});

describe("stage stepper", () => {
  it("marks the flow before the current stage done", () => {
    const steps = stageSteps("revision");
    expect(steps.map((step) => step.state)).toEqual(["done", "done", "done", "current", "upcoming", "upcoming", "upcoming"]);
  });

  it("adds the end state after a completed flow", () => {
    const stopped = stageSteps("stopped");
    expect(stopped).toHaveLength(8);
    expect(stopped.slice(0, 7).every((step) => step.state === "done")).toBe(true);
    expect(stopped[7]).toEqual({ stage: "stopped", state: "current" });
  });

  it("shows a cancelled piece without done steps", () => {
    const cancelled = stageSteps("cancelled");
    expect(cancelled.slice(0, 7).every((step) => step.state === "upcoming")).toBe(true);
    expect(cancelled[7]).toEqual({ stage: "cancelled" as CreativeStage, state: "current" });
  });
});

describe("performance numbers", () => {
  it("puts the percent sign where each language puts it", () => {
    expect(formatMetricValue(8, "%", "tr")).toBe("%8");
    expect(formatMetricValue(8, "%", "en")).toBe("8%");
    expect(formatMetricValue(48300, null, "tr")).toBe("48.300");
    expect(formatMetricValue(48300, " ", "en")).toBe("48,300");
    expect(formatMetricValue(2.456, "sn", "tr")).toBe("2,46 sn");
  });

  it("shows money with two decimals, the sign where each language puts it", () => {
    expect(formatMetricValue(1.4, "$", "tr")).toBe("1,40 $");
    expect(formatMetricValue(1.4, "$", "en")).toBe("$1.40");
    expect(formatMetricValue(12, "€", "tr")).toBe("12,00 €");
    expect(formatMetricValue(1250.5, "USD", "en")).toBe("1,250.50 USD");
    expect(isCurrencyUnit("₺")).toBe(true);
    expect(isCurrencyUnit("TRY")).toBe(true);
    expect(isCurrencyUnit("sn")).toBe(false);
    expect(isCurrencyUnit("%")).toBe(false);
    expect(isCurrencyUnit(null)).toBe(false);
  });
});

describe("version verdicts", () => {
  const verdicts = ["pending", "approved", "rejected", "changes_requested", "answered", "cancelled"] as const;

  it("names every verdict in both languages and tints it", () => {
    for (const verdict of verdicts) {
      const [, , group, list, key] = verdictLabelKey(verdict).split(".");
      expect(group).toBe("versions");
      expect(list).toBe("verdict");
      expect((tr.creative.item.versions.verdict as Record<string, string>)[key!]).toBeTruthy();
      expect((en.creative.item.versions.verdict as Record<string, string>)[key!]).toBeTruthy();
      expect(VERDICT_TONE[verdict]).toMatch(/^--status-task-/);
    }
    expect(tr.creative.item.versions.verdict.rejected).toBe("Reddedildi");
    expect(tr.creative.item.versions.verdict.changes_requested).toBe("Düzeltme istendi");
    // A plain no and a request for changes never look alike.
    expect(VERDICT_TONE.rejected).not.toBe(VERDICT_TONE.changes_requested);
  });

  it("puts a waiting decision or a no the maker acts on on the board card", () => {
    expect(boardVerdict({ latestVersionVerdict: "pending" })).toBe("pending");
    expect(boardVerdict({ latestVersionVerdict: "rejected" })).toBe("rejected");
    expect(boardVerdict({ latestVersionVerdict: "changes_requested" })).toBe("changes_requested");
    expect(boardVerdict({ latestVersionVerdict: "approved" })).toBeNull();
    expect(boardVerdict({ latestVersionVerdict: "none" })).toBeNull();
    expect(boardVerdict({ latestVersionVerdict: null })).toBeNull();
  });

  it("shows the newest version's file on the card, else the task's newest picture", () => {
    const taskPicture = { attachmentId: "a-1", contentType: "image/png", url: "/api/attachments/a-1/content" };
    const versionFile = { attachmentId: "a-2", contentType: "video/mp4", url: "/api/attachments/a-2/content" };
    expect(cardPreview({ latestVersionPreview: versionFile, preview: taskPicture })).toBe(versionFile);
    expect(cardPreview({ latestVersionPreview: null, preview: taskPicture })).toBe(taskPicture);
    expect(cardPreview({ latestVersionPreview: null, preview: null })).toBeNull();
  });
});

/** Reads a dotted i18n key from a locale file ("creative.item.activity.created"). */
function lookup(file: unknown, key: string): unknown {
  return key.split(".").reduce<unknown>(
    (node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined),
    file,
  );
}

describe("activity lines", () => {
  const entry = (overrides: Partial<Parameters<typeof activityText>[0]>): Parameters<typeof activityText>[0] => ({
    kind: "created",
    stage: null,
    previousStage: null,
    versionNumber: null,
    outcome: null,
    roadmapItem: null,
    ...overrides,
  });

  it("names the stage move in the piece's own wording", () => {
    expect(activityText(entry({ kind: "stage_changed", stage: "final", previousStage: "revision" }), "design")).toEqual({
      key: "creative.item.activity.stageChanged",
      values: {},
      keyValues: { from: "creative.stages.revision", to: "creative.designStages.final" },
    });
    expect(activityText(entry({ kind: "stage_changed", stage: "live" }), "creative").key).toBe(
      "creative.item.activity.stageSet",
    );
    expect(activityText(entry({ kind: "stage_changed" }), "creative").key).toBe("creative.item.activity.updated");
  });

  it("says which version a decision was about, and how it ended", () => {
    expect(activityText(entry({ kind: "decision_answered", versionNumber: 2, outcome: "rejected" }), "creative")).toEqual({
      key: "creative.item.activity.decisionAnsweredFor",
      values: { version: "v2" },
      keyValues: { outcome: "creative.item.activity.outcome.rejected" },
    });
    expect(activityText(entry({ kind: "decision_answered" }), "creative")).toEqual({
      key: "creative.item.activity.decisionAnswered",
      values: {},
      keyValues: { outcome: "creative.item.activity.outcome.cancelled" },
    });
    expect(activityText(entry({ kind: "decision_asked", versionNumber: 3 }), "creative").values).toEqual({ version: "v3" });
    expect(activityText(entry({ kind: "version_added" }), "creative").key).toBe("creative.item.activity.versionAddedPlain");
  });

  it("says when an approved design's build task opened, for which version", () => {
    expect(activityText(entry({ kind: "build_task_created", versionNumber: 2 }), "design")).toEqual({
      key: "creative.item.activity.buildTaskCreatedFor",
      values: { version: "v2" },
      keyValues: {},
    });
    expect(activityText(entry({ kind: "build_task_created" }), "design").key).toBe("creative.item.activity.buildTaskCreated");
  });

  it("names the release or the campaign a task was put into", () => {
    const linked = (kind: "release" | "campaign") =>
      activityText(entry({ kind: "linked", roadmapItem: { id: "r", kind, title: "5.0.9" } }), "creative");
    expect(linked("release")).toMatchObject({ key: "creative.item.activity.linkedRelease", values: { title: "5.0.9" } });
    expect(linked("campaign").key).toBe("creative.item.activity.linkedCampaign");
  });

  it("has every line and outcome in both languages", () => {
    const kinds = ["created", "updated", "version_added", "commented", "decision_asked", "decision_answered", "decision_escalated", "linked", "build_task_created"] as const;
    const keys = new Set<string>();
    for (const kind of kinds) {
      for (const versionNumber of [null, 1]) {
        const text = activityText(entry({ kind, versionNumber, roadmapItem: { id: "r", kind: "release", title: "x" } }), "creative");
        keys.add(text.key);
        for (const value of Object.values(text.keyValues)) keys.add(value);
      }
    }
    for (const outcome of ["approved", "rejected", "changes_requested", "answered", "expired", "cancelled"]) {
      keys.add(`creative.item.activity.outcome.${outcome}`);
    }
    for (const key of keys) {
      expect(typeof lookup(tr, key), `tr ${key}`).toBe("string");
      expect(typeof lookup(en, key), `en ${key}`).toBe("string");
    }
    expect(lookup(tr, "creative.item.activity.outcome.changes_requested")).toBe("Düzeltme istendi");
    expect(lookup(tr, "creative.item.activity.outcome.rejected")).toBe("Reddedildi");
  });
});

describe("agent messages", () => {
  it("keeps the newest agent-written, not deleted comments, at most the limit", () => {
    const comments = [
      { id: "c-5", authorAgentId: "a-1", body: "son", createdAt: "2026-11-26T10:00:00.000Z" },
      { id: "c-4", authorAgentId: null, body: "kişi", createdAt: "2026-11-26T09:00:00.000Z" },
      { id: "c-3", authorAgentId: "a-2", body: "silindi", deletedAt: "2026-11-26T09:30:00.000Z", createdAt: "2026-11-26T08:00:00.000Z" },
      { id: "c-2", authorAgentId: "a-2", body: "önceki", createdAt: new Date("2026-11-26T07:00:00.000Z") },
      { id: "c-1", authorAgentId: "a-1", body: "ilk", createdAt: "2026-11-26T06:00:00.000Z" },
    ];
    expect(latestAgentMessages(comments, 2)).toEqual([
      { id: "c-5", agentId: "a-1", body: "son", createdAt: "2026-11-26T10:00:00.000Z" },
      { id: "c-2", agentId: "a-2", body: "önceki", createdAt: "2026-11-26T07:00:00.000Z" },
    ]);
    expect(latestAgentMessages([], 5)).toEqual([]);
  });
});

describe("designProductChips", () => {
  it("keeps products with design pieces and adds catalogued products with a designer or screens", () => {
    const chips = designProductChips(
      [{ id: "p-b", name: "App B" }],
      [
        { project: { id: "p-a", name: "App A" }, screenCount: 0, hasDesigner: true },
        { project: { id: "p-b", name: "App B" }, screenCount: 12, hasDesigner: true },
        { project: { id: "p-n", name: "Nodes" }, screenCount: 0, hasDesigner: false },
        { project: { id: "p-c", name: "Admin panel" }, screenCount: 4, hasDesigner: false },
      ],
    );
    expect(chips).toEqual([
      { id: "p-c", name: "Admin panel", screenCount: 4 },
      { id: "p-a", name: "App A", screenCount: 0 },
      { id: "p-b", name: "App B", screenCount: 12 },
    ]);
  });

  it("shows a piece's product before its catalog has loaded", () => {
    expect(designProductChips([{ id: "p1", name: "App" }], [])).toEqual([{ id: "p1", name: "App", screenCount: null }]);
  });
});
