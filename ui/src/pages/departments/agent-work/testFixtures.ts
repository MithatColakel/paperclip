/**
 * Test data for the agent work page (fork): a believable company built
 * relative to `now`. Used by the unit and render tests only.
 */
import {
  appearanceForPalette,
  type AgentWorkAgent,
  type AgentWorkFlow,
  type AgentWorkFlowItem,
  type AgentWorkFlowStage,
  type AgentWorkResponse,
  type AgentWorkRoom,
  type CompanyFlowWaits,
} from "@paperclipai/shared";
import { HOUR_MS, MINUTE_MS } from "./time";

export const TECH_ROOM: AgentWorkRoom = { id: "room-tech", key: "teknoloji", name: "Teknoloji", color: null };
export const MARKETING_ROOM: AgentWorkRoom = { id: "room-marketing", key: "pazarlama", name: "Pazarlama", color: null };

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
      oldestTask: issue("issue-31", "VPN-31", "Panel F3 sayfası"),
      rooms: [
        { room: TECH_ROOM, count: 2, oldestSince: ago(4 * 24 * HOUR_MS) },
        { room: MARKETING_ROOM, count: 1, oldestSince: ago(30 * HOUR_MS) },
      ],
    },
    coordinator: {
      count: 1,
      oldestSince: ago(2 * 24 * HOUR_MS),
      oldestTask: issue("issue-32", "VPN-32", "Panel tablosu"),
      rooms: [{ room: TECH_ROOM, count: 1, oldestSince: ago(2 * 24 * HOUR_MS) }],
    },
  };
}

const issue = (id: string, identifier: string, title: string) => ({ id, identifier, title });

/** Two agents working (one at its limit, one with a private run and a queued run), two waiting, two idle. */
export function sampleResponse(now: number): AgentWorkResponse {
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const mithat = { userId: "user-mithat", name: "Mithat" };
  const vpn1 = issue("issue-1", "VPN-1", "Bağlantı hataları ölçümü");
  const vpn3 = issue("issue-3", "VPN-3", "Somali alan adı");
  const vpn4 = issue("issue-4", "VPN-4", "Yedek TCP testi");

  const backend = makeAgent({
    id: "agent-backend",
    name: "BackendEngineer",
    status: "running",
    room: TECH_ROOM,
    maxConcurrentRuns: 2,
    activeRuns: [
      { id: "run-be-1", status: "running", issue: vpn1, restricted: false, invocationSource: "assignment", createdAt: ago(46 * MINUTE_MS), startedAt: ago(45 * MINUTE_MS), lane: "normal" },
      { id: "run-be-2", status: "running", issue: null, restricted: false, invocationSource: "timer", createdAt: ago(21 * MINUTE_MS), startedAt: ago(20 * MINUTE_MS), lane: "normal" },
    ],
    timelineRuns: [
      { id: "run-be-0", status: "succeeded", issue: vpn3, restricted: false, invocationSource: "assignment", startedAt: ago(3 * HOUR_MS), finishedAt: ago(2 * HOUR_MS) },
      { id: "run-be-1", status: "running", issue: vpn1, restricted: false, invocationSource: "assignment", startedAt: ago(45 * MINUTE_MS), finishedAt: null },
      { id: "run-be-2", status: "running", issue: null, restricted: false, invocationSource: "timer", startedAt: ago(20 * MINUTE_MS), finishedAt: null },
    ],
    queued: {
      count: 3,
      items: [
        { ...vpn3, status: "todo", priority: "critical", waitingDecision: true },
        { ...issue("issue-9", "VPN-9", "Veri silme planı"), status: "todo", priority: "medium", waitingDecision: false },
        { ...issue("issue-10", "VPN-10", "Sunucu sürümü"), status: "todo", priority: "low", waitingDecision: false },
      ],
    },
    waiting: [
      {
        subjectKind: "interaction",
        subjectId: "interaction-1",
        issue: vpn3,
        question: "Somali için yeni alan adına geçelim mi?",
        room: TECH_ROOM,
        deciders: [mithat],
        urgency: "normal",
        since: ago(4 * HOUR_MS),
        deadlineAt: null,
      },
    ],
    lastRunAt: ago(20 * MINUTE_MS),
  });

  const qa = makeAgent({
    id: "agent-qa",
    name: "QA",
    role: "qa",
    status: "running",
    room: TECH_ROOM,
    maxConcurrentRuns: 2,
    activeRuns: [
      { id: "run-qa-1", status: "running", issue: null, restricted: true, invocationSource: "assignment", createdAt: ago(11 * MINUTE_MS), startedAt: ago(10 * MINUTE_MS), lane: "normal" },
      { id: "run-qa-2", status: "queued", issue: vpn4, restricted: false, invocationSource: "assignment", createdAt: ago(3 * MINUTE_MS), startedAt: null, lane: "normal" },
    ],
    timelineRuns: [
      { id: "run-qa-1", status: "running", issue: null, restricted: true, invocationSource: "assignment", startedAt: ago(10 * MINUTE_MS), finishedAt: null },
    ],
    lastRunAt: ago(10 * MINUTE_MS),
  });

  const guard = makeAgent({
    id: "agent-guard",
    name: "AppReviewGuard",
    room: TECH_ROOM,
    limitWait: { kind: "ai_account", reason: "usage_limit", since: ago(2 * HOUR_MS), resumeAt: new Date(now + 10 * HOUR_MS).toISOString() },
    lastRunAt: ago(30 * HOUR_MS),
  });

  const ios = makeAgent({
    id: "agent-ios",
    name: "SecurefieldiOS",
    room: TECH_ROOM,
    queued: { count: 6, items: [{ ...issue("issue-20", "VPN-20", "SecureField 7.7 işleri"), status: "todo", priority: "high", waitingDecision: false }] },
    lastRunAt: ago(26 * HOUR_MS),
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
        // VPN-4's run is queued: not running yet, so the task is still in the queue.
        count: 13,
        oldestSince: ago(2 * 24 * HOUR_MS),
        items: [
          flowItem({ issue: vpn3, assigneeAgentId: backend.id, assigneeUserName: null, since: ago(5 * HOUR_MS), deciders: [] }),
          flowItem({ issue: vpn4, assigneeAgentId: qa.id, since: ago(6 * HOUR_MS), waitingForSlot: true }),
          flowItem({ issue: issue("issue-20", "VPN-20", "SecureField 7.7 işleri"), assigneeAgentId: ios.id, assigneeUserName: null, since: ago(26 * HOUR_MS), deciders: [] }),
          flowItem({ issue: issue("issue-11", "VPN-11", "Kampanya görseli"), assigneeAgentId: null, assigneeUserName: null, since: ago(3 * HOUR_MS), deciders: [] }),
        ],
      },
      running: {
        // VPN-1, the timer run without a task, and QA's run on a task the viewer cannot read.
        count: 3,
        oldestSince: ago(45 * MINUTE_MS),
        items: [
          flowItem({ issue: vpn1, assigneeAgentId: backend.id, assigneeUserName: null, since: ago(45 * MINUTE_MS), deciders: [] }),
          flowItem({ run: { id: "run-be-2", invocationSource: "timer" }, assigneeAgentId: backend.id, since: ago(20 * MINUTE_MS) }),
        ],
      },
      inReview: {
        count: 1,
        oldestSince: ago(3 * HOUR_MS),
        items: [flowItem({ issue: issue("issue-5", "VPN-5", "Panel düzeltmesi"), assigneeAgentId: qa.id, assigneeUserName: null, since: ago(3 * HOUR_MS), deciders: [] })],
      },
      waitingDecision: {
        count: 1,
        oldestSince: ago(4 * HOUR_MS),
        items: [flowItem({ issue: vpn3, assigneeAgentId: backend.id, assigneeUserName: null, since: ago(4 * HOUR_MS), deciders: [mithat] })],
      },
      doneToday: {
        count: 2,
        oldestSince: null,
        items: [
          flowItem({ issue: issue("issue-6", "VPN-6", "Bildirim metni"), assigneeAgentId: qa.id, assigneeUserName: null, since: ago(HOUR_MS), deciders: [] }),
          flowItem({ issue: issue("issue-7", "VPN-7", "Fiyat kontrolü"), assigneeAgentId: null, assigneeUserName: "Berfu", since: ago(2 * HOUR_MS), deciders: [] }),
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
      { id: "run-pm-1", status: "running", issue: issue("issue-40", "VPN-40", "Sürüm planı"), restricted: false, invocationSource: "assignment", createdAt: ago(31 * MINUTE_MS), startedAt: ago(30 * MINUTE_MS), lane: "normal" },
      { id: "run-pm-2", status: "running", issue: null, restricted: true, invocationSource: "on_demand", createdAt: ago(2 * MINUTE_MS), startedAt: ago(MINUTE_MS), lane: "chat" },
      { id: "run-pm-3", status: "queued", issue: null, restricted: true, invocationSource: "on_demand", createdAt: ago(MINUTE_MS), startedAt: null, lane: "chat" },
    ],
    lastRunAt: ago(MINUTE_MS),
  });
}
