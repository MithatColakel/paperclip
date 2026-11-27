/** Test data builders for the Building and room pages (tests only). */
import type {
  DecisionCenterItem,
  DepartmentSummary,
  RoadmapItemSummary,
} from "@paperclipai/shared";

export function makeRoom(overrides: Partial<DepartmentSummary> = {}): DepartmentSummary {
  return {
    id: "room-tech",
    companyId: "company-1",
    key: "teknoloji",
    name: "Teknoloji",
    description: "Uygulamalar ve sunucular.",
    color: null,
    leadAgentId: null,
    sortOrder: 0,
    archivedAt: null,
    createdAt: "2026-11-01T09:00:00.000Z",
    updatedAt: "2026-11-01T09:00:00.000Z",
    leadAgent: null,
    members: [],
    agents: [],
    projects: [],
    categories: ["technical"],
    standingRules: [],
    stats: { runningAgents: 0, pendingDecisions: 0, doneToday: 0, openTasks: 0 },
    ...overrides,
  };
}

export function makeItem(overrides: Partial<RoadmapItemSummary> = {}): RoadmapItemSummary {
  return {
    id: "item-1",
    companyId: "company-1",
    kind: "release",
    projectId: null,
    departmentId: null,
    title: "Sürüm 1.0",
    label: null,
    status: "planned",
    startDate: null,
    targetDate: null,
    completedAt: null,
    summary: null,
    notes: null,
    checklist: [],
    metadata: {},
    dependsOnItemId: null,
    sortOrder: 0,
    createdByUserId: null,
    createdByAgentId: null,
    archivedAt: null,
    createdAt: "2026-11-01T09:00:00.000Z",
    updatedAt: "2026-11-01T09:00:00.000Z",
    project: null,
    department: null,
    issueCounts: { total: 0, done: 0, open: 0 },
    pendingDecisions: 0,
    performance: null,
    ...overrides,
  };
}

export function makeDecision(overrides: Partial<DecisionCenterItem> = {}): DecisionCenterItem {
  return {
    routeId: "route-1",
    subjectKind: "interaction",
    subjectId: "interaction-1",
    kind: "request_confirmation",
    status: "pending",
    issue: { id: "issue-1", identifier: "TES-1", title: "Görev" },
    title: null,
    summary: null,
    category: "technical",
    department: { id: "room-tech", key: "teknoloji", name: "Teknoloji", color: null },
    card: null,
    urgency: "normal",
    deadlineAt: null,
    escalated: false,
    deciders: [],
    isMine: true,
    createdByAgent: null,
    createdAt: "2026-11-26T08:00:00.000Z",
    payload: {},
    ...overrides,
  };
}
