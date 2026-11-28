/**
 * Test data for the agent work page (fork): a believable company built
 * relative to `now`. Used by the unit and render tests only.
 */
import {
  appearanceForPalette,
  type AgentWorkActiveRun,
  type AgentWorkAgent,
  type AgentWorkBlockedTask,
  type AgentWorkFlow,
  type AgentWorkFlowItem,
  type AgentWorkFlowStage,
  type AgentWorkResponse,
  type AgentWorkRoom,
  type CompanyFlowWaits,
} from "@paperclipai/shared";
import { HOUR_MS, MINUTE_MS } from "./time";

export const TECH_ROOM: AgentWorkRoom = { id: "room-tech", key: "teknoloji", name: "Teknoloji", color: null, sortOrder: 10 };
export const MARKETING_ROOM: AgentWorkRoom = { id: "room-marketing", key: "pazarlama", name: "Pazarlama", color: null, sortOrder: 20 };
/** Fork (agent work UX): a room the owner's order puts before Pazarlama although its sort order is later. */
export const CREATIVE_ROOM: AgentWorkRoom = { id: "room-creative", key: "kreatif", name: "Kreatif stüdyo", color: null, sortOrder: 30 };

/** Fork (agent work UX §C2): an active run, by default one started for its task. */
export function activeRun(
  fields: Partial<AgentWorkActiveRun> & Pick<AgentWorkActiveRun, "id" | "status" | "createdAt">,
): AgentWorkActiveRun {
  return {
    issue: null,
    restricted: false,
    invocationSource: "assignment",
    startedAt: null,
    lane: "normal",
    wake: { code: "assigned", issue: null, issueStatus: null, actor: null },
    queuePosition: null,
    ...fields,
  };
}

export function makeAgent(fields: Partial<AgentWorkAgent> & Pick<AgentWorkAgent, "id" | "name">): AgentWorkAgent {
  return {
    role: "engineer",
    title: null,
    status: "idle",
    appearance: appearanceForPalette("arctic-blue"),
    room: null,
    maxConcurrentRuns: 1,
    chatLaneSlots: 0,
    activeRuns: [],
    timelineRuns: [],
    queued: { count: 0, items: [] },
    waiting: [],
    limitWait: null,
    lastRunAt: null,
    state: "idle",
    stateReason: "idle",
    roomLead: false,
    blocked: { count: 0, hiddenCount: 0, items: [], byKind: {} },
    notStarted: { count: 0 },
    estimate: { runMs: 30 * MINUTE_MS, basis: "default", sampleCount: 0 },
    plan: [],
    ...fields,
    // By default the plan lists all of the agent's next work.
    planTotal: fields.planTotal ?? fields.plan?.length ?? 0,
  };
}

/** Fork (agent work UX §C3): a blocked task, by default one nobody explained. */
export function blockedTask(
  fields: Partial<AgentWorkBlockedTask> & Pick<AgentWorkBlockedTask, "id" | "title">,
): AgentWorkBlockedTask {
  return {
    identifier: null,
    priority: "medium",
    since: null,
    kind: "missing",
    note: null,
    person: null,
    untilAt: null,
    release: null,
    resumeAt: null,
    blockers: [],
    hiddenBlockerCount: 0,
    resolvedBlockers: [],
    hiddenResolvedBlockerCount: 0,
    pendingDecision: false,
    queuePosition: null,
    ...fields,
  };
}

export function flowItem(fields: Partial<AgentWorkFlowItem>): AgentWorkFlowItem {
  return {
    issue: null,
    run: null,
    assigneeAgentId: null,
    assigneeUserName: null,
    since: null,
    deciders: [],
    waitingForSlot: false,
    ...fields,
  };
}

export function emptyStage(): AgentWorkFlowStage {
  return { count: 0, oldestSince: null, items: [] };
}

export function emptyFlow(): AgentWorkFlow {
  return {
    queued: emptyStage(),
    running: emptyStage(),
    inReview: emptyStage(),
    waitingDecision: emptyStage(),
    doneToday: emptyStage(),
  };
}

/** Fork (flow-waits): a company where nothing waits unassigned or with a coordinator. */
export function emptyFlowWaits(now: number): CompanyFlowWaits {
  const empty = { count: 0, oldestSince: null, oldestTask: null, rooms: [] };
  return { companyId: "company-a", generatedAt: new Date(now).toISOString(), unassigned: empty, coordinator: { ...empty, rooms: [] } };
}

/** Fork (flow-waits): three unassigned tasks in two rooms and one build task held by a coordinator. */
export function sampleFlowWaits(now: number): CompanyFlowWaits {
  const ago = (ms: number) => new Date(now - ms).toISOString();
  return {
    companyId: "company-a",
    generatedAt: new Date(now).toISOString(),
    unassigned: {
      count: 3,
      oldestSince: ago(4 * 24 * HOUR_MS),
      oldestTask: issue("issue-31", "TST-31", "Panel F3 sayfası"),
      rooms: [
        { room: TECH_ROOM, count: 2, oldestSince: ago(4 * 24 * HOUR_MS) },
        { room: MARKETING_ROOM, count: 1, oldestSince: ago(30 * HOUR_MS) },
      ],
    },
    coordinator: {
      count: 1,
      oldestSince: ago(2 * 24 * HOUR_MS),
      oldestTask: issue("issue-32", "TST-32", "Panel tablosu"),
      rooms: [{ room: TECH_ROOM, count: 1, oldestSince: ago(2 * 24 * HOUR_MS) }],
    },
  };
}

const issue = (id: string, identifier: string, title: string) => ({ id, identifier, title });

/** Two agents working (one at its limit, one with a private run and a queued run), two waiting, two idle. */
export function sampleResponse(now: number): AgentWorkResponse {
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const ayse = { userId: "user-ayse", name: "Ayşe" };
  const tst1 = issue("issue-1", "TST-1", "Bağlantı hataları ölçümü");
  const tst3 = issue("issue-3", "TST-3", "Ülke A alan adı");
  const tst4 = issue("issue-4", "TST-4", "Yedek TCP testi");

  const backend = makeAgent({
    id: "agent-backend",
    name: "BackendEngineer",
    status: "running",
    room: TECH_ROOM,
    maxConcurrentRuns: 2,
    activeRuns: [
      activeRun({ id: "run-be-1", status: "running", issue: tst1, createdAt: ago(46 * MINUTE_MS), startedAt: ago(45 * MINUTE_MS) }),
      activeRun({
        id: "run-be-2",
        status: "running",
        invocationSource: "timer",
        createdAt: ago(21 * MINUTE_MS),
        startedAt: ago(20 * MINUTE_MS),
        wake: { code: "timer", issue: null, issueStatus: null, actor: null },
      }),
    ],
    timelineRuns: [
      { id: "run-be-0", status: "succeeded", issue: tst3, restricted: false, invocationSource: "assignment", startedAt: ago(3 * HOUR_MS), finishedAt: ago(2 * HOUR_MS) },
      { id: "run-be-1", status: "running", issue: tst1, restricted: false, invocationSource: "assignment", startedAt: ago(45 * MINUTE_MS), finishedAt: null },
      { id: "run-be-2", status: "running", issue: null, restricted: false, invocationSource: "timer", startedAt: ago(20 * MINUTE_MS), finishedAt: null },
    ],
    queued: {
      count: 3,
      items: [
        { ...tst3, status: "todo", priority: "critical", waitingDecision: true },
        { ...issue("issue-9", "TST-9", "Veri silme planı"), status: "todo", priority: "medium", waitingDecision: false },
        { ...issue("issue-10", "TST-10", "Sunucu sürümü"), status: "todo", priority: "low", waitingDecision: false },
      ],
    },
    waiting: [
      {
        subjectKind: "interaction",
        subjectId: "interaction-1",
        issue: tst3,
        question: "Ülke A için yeni alan adına geçelim mi?",
        room: TECH_ROOM,
        deciders: [ayse],
        urgency: "normal",
        since: ago(4 * HOUR_MS),
        deadlineAt: null,
      },
    ],
    lastRunAt: ago(20 * MINUTE_MS),
    state: "running",
    stateReason: "running",
    // Fork (agent work UX §C3): three blocked tasks the viewer may read (one waits for a task, one's blocker
    // finished so it waits for its turn, one says nothing), and one it may not read.
    blocked: {
      count: 4,
      hiddenCount: 1,
      byKind: { task: 1, unblocked: 1, missing: 1 },
      items: [
        blockedTask({
          ...issue("issue-12", "TST-12", "Ödeme ekranı düzeltmesi"),
          priority: "high",
          since: ago(5 * HOUR_MS),
          kind: "task",
          blockers: [
            {
              ...issue("issue-90", "TST-90", "Sunucu taşıma"),
              status: "in_progress",
              holder: { kind: "agent", id: "agent-qa", name: "QA" },
              release: null,
            },
          ],
        }),
        blockedTask({
          ...issue("issue-14", "TST-14", "Bildirim ayarı"),
          since: ago(3 * HOUR_MS),
          kind: "unblocked",
          resolvedBlockers: [
            {
              ...issue("issue-15", "TST-15", "Sunucu listesi güncellemesi"),
              status: "done",
              holder: { kind: "agent", id: "agent-qa", name: "QA" },
              release: null,
            },
          ],
        }),
        blockedTask({ ...issue("issue-13", "TST-13", "Mağaza metni"), since: ago(2 * HOUR_MS), kind: "missing" }),
      ],
    },
    estimate: { runMs: 38 * MINUTE_MS, basis: "agent", sampleCount: 6 },
    plan: [
      { kind: "task", runId: null, issue: tst3, restricted: false, queuePosition: null, lane: "normal", priority: "critical" },
      { kind: "task", runId: null, issue: issue("issue-9", "TST-9", "Veri silme planı"), restricted: false, queuePosition: null, lane: "normal", priority: "medium" },
      { kind: "task", runId: null, issue: issue("issue-10", "TST-10", "Sunucu sürümü"), restricted: false, queuePosition: null, lane: "normal", priority: "low" },
    ],
  });

  const qa = makeAgent({
    id: "agent-qa",
    name: "QA",
    role: "qa",
    status: "running",
    room: TECH_ROOM,
    maxConcurrentRuns: 2,
    activeRuns: [
      activeRun({ id: "run-qa-1", status: "running", restricted: true, createdAt: ago(11 * MINUTE_MS), startedAt: ago(10 * MINUTE_MS) }),
      activeRun({
        id: "run-qa-2",
        status: "queued",
        issue: tst4,
        invocationSource: "automation",
        createdAt: ago(3 * MINUTE_MS),
        wake: { code: "blockers_resolved", issue: issue("issue-16", "TST-16", "Sunucu listesi"), issueStatus: "done", actor: null },
        queuePosition: 1,
      }),
    ],
    timelineRuns: [
      { id: "run-qa-1", status: "running", issue: null, restricted: true, invocationSource: "assignment", startedAt: ago(10 * MINUTE_MS), finishedAt: null },
    ],
    lastRunAt: ago(10 * MINUTE_MS),
    state: "running",
    stateReason: "running",
    estimate: { runMs: 20 * MINUTE_MS, basis: "agent", sampleCount: 3 },
    plan: [{ kind: "run", runId: "run-qa-2", issue: tst4, restricted: false, queuePosition: 1, lane: "normal", priority: null }],
  });

  const guard = makeAgent({
    id: "agent-guard",
    name: "AppReviewGuard",
    room: TECH_ROOM,
    limitWait: { kind: "ai_account", reason: "usage_limit", since: ago(2 * HOUR_MS), resumeAt: new Date(now + 10 * HOUR_MS).toISOString() },
    lastRunAt: ago(30 * HOUR_MS),
    state: "waiting",
    stateReason: "limit",
  });

  const ios = makeAgent({
    id: "agent-ios",
    name: "TabletEngineer",
    room: TECH_ROOM,
    queued: { count: 6, items: [{ ...issue("issue-20", "TST-20", "Ürün B 7.7 işleri"), status: "todo", priority: "high", waitingDecision: false }] },
    lastRunAt: ago(26 * HOUR_MS),
    state: "queued",
    stateReason: "queued_tasks",
    // Fork (agent work UX §C4): tasks in its backlog, not started yet.
    notStarted: { count: 29 },
    plan: [
      { kind: "task", runId: null, issue: issue("issue-20", "TST-20", "Ürün B 7.7 işleri"), restricted: false, queuePosition: null, lane: "normal", priority: "high" },
    ],
  });

  const writer = makeAgent({ id: "agent-writer", name: "Metin Yazarı", room: MARKETING_ROOM, lastRunAt: ago(26 * HOUR_MS) });
  const paused = makeAgent({ id: "agent-paused", name: "Deneme", status: "paused" });

  return {
    companyId: "company-a",
    generatedAt: new Date(now).toISOString(),
    window: { start: ago(12 * HOUR_MS), end: new Date(now).toISOString() },
    dayStart: ago(10 * HOUR_MS),
    agents: [guard, backend, paused, writer, qa, ios],
    flowWaits: emptyFlowWaits(now),
    flow: {
      queued: {
        // TST-4's run is queued: not running yet, so the task is still in the queue.
        count: 13,
        oldestSince: ago(2 * 24 * HOUR_MS),
        items: [
          flowItem({ issue: tst3, assigneeAgentId: backend.id, assigneeUserName: null, since: ago(5 * HOUR_MS), deciders: [] }),
          flowItem({ issue: tst4, assigneeAgentId: qa.id, since: ago(6 * HOUR_MS), waitingForSlot: true }),
          flowItem({ issue: issue("issue-20", "TST-20", "Ürün B 7.7 işleri"), assigneeAgentId: ios.id, assigneeUserName: null, since: ago(26 * HOUR_MS), deciders: [] }),
          flowItem({ issue: issue("issue-11", "TST-11", "Kampanya görseli"), assigneeAgentId: null, assigneeUserName: null, since: ago(3 * HOUR_MS), deciders: [] }),
        ],
      },
      running: {
        // TST-1, the timer run without a task, and QA's run on a task the viewer cannot read.
        count: 3,
        oldestSince: ago(45 * MINUTE_MS),
        items: [
          flowItem({ issue: tst1, assigneeAgentId: backend.id, assigneeUserName: null, since: ago(45 * MINUTE_MS), deciders: [] }),
          flowItem({ run: { id: "run-be-2", invocationSource: "timer" }, assigneeAgentId: backend.id, since: ago(20 * MINUTE_MS) }),
        ],
      },
      inReview: {
        count: 1,
        oldestSince: ago(3 * HOUR_MS),
        items: [flowItem({ issue: issue("issue-5", "TST-5", "Panel düzeltmesi"), assigneeAgentId: qa.id, assigneeUserName: null, since: ago(3 * HOUR_MS), deciders: [] })],
      },
      waitingDecision: {
        count: 1,
        oldestSince: ago(4 * HOUR_MS),
        items: [flowItem({ issue: tst3, assigneeAgentId: backend.id, assigneeUserName: null, since: ago(4 * HOUR_MS), deciders: [ayse] })],
      },
      doneToday: {
        count: 2,
        oldestSince: null,
        items: [
          flowItem({ issue: issue("issue-6", "TST-6", "Bildirim metni"), assigneeAgentId: qa.id, assigneeUserName: null, since: ago(HOUR_MS), deciders: [] }),
          flowItem({ issue: issue("issue-7", "TST-7", "Fiyat kontrolü"), assigneeAgentId: null, assigneeUserName: "Ali", since: ago(2 * HOUR_MS), deciders: [] }),
        ],
      },
    },
  };
}

/**
 * Fork (chat lane, plan §7.13): the project manager at its limit of normal work
 * with a person's chat turn in its chat slot and a second one queued for it.
 */
export function chatLaneAgent(now: number) {
  const ago = (ms: number) => new Date(now - ms).toISOString();
  return makeAgent({
    id: "agent-pm",
    name: "Project Manager",
    role: "pm",
    status: "running",
    room: TECH_ROOM,
    maxConcurrentRuns: 1,
    chatLaneSlots: 1,
    activeRuns: [
      activeRun({ id: "run-pm-1", status: "running", issue: issue("issue-40", "TST-40", "Sürüm planı"), createdAt: ago(31 * MINUTE_MS), startedAt: ago(30 * MINUTE_MS) }),
      activeRun({ id: "run-pm-2", status: "running", restricted: true, invocationSource: "on_demand", createdAt: ago(2 * MINUTE_MS), startedAt: ago(MINUTE_MS), lane: "chat", wake: { code: "chat_message", issue: null, issueStatus: null, actor: null } }),
      activeRun({ id: "run-pm-3", status: "queued", restricted: true, invocationSource: "on_demand", createdAt: ago(MINUTE_MS), lane: "chat", wake: { code: "chat_message", issue: null, issueStatus: null, actor: null }, queuePosition: 1 }),
    ],
    state: "running",
    stateReason: "running",
    lastRunAt: ago(MINUTE_MS),
  });
}
