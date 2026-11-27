/**
 * Fork: departments ("rooms"), decision routing by type, short decision cards,
 * releases and campaigns (roadmap) and creative production items.
 * Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md.
 */
import { z } from "zod";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const DECISION_CATEGORIES = [
  "technical",
  "design",
  "creative",
  "marketing",
  "pricing",
  "budget",
  "legal_privacy",
  "access_security",
  "strategy",
] as const;
export type DecisionCategory = (typeof DECISION_CATEGORIES)[number];

export const DECISION_CATEGORY_LABELS: Record<DecisionCategory, string> = {
  technical: "Teknik",
  design: "Tasarım",
  creative: "Video ve kreatif",
  marketing: "Pazarlama",
  pricing: "Fiyatlama",
  budget: "Bütçe ve para",
  legal_privacy: "Hukuk ve gizlilik",
  access_security: "Erişim ve güvenlik",
  strategy: "Strateji",
};

/** Categories whose cards must show the thing being decided (an image or a video). */
export const DECISION_CATEGORIES_REQUIRING_MEDIA: readonly DecisionCategory[] = ["design", "creative"];

export const DEPARTMENT_MEMBER_ROLES = ["decider", "member"] as const;
export type DepartmentMemberRole = (typeof DEPARTMENT_MEMBER_ROLES)[number];

export const DECISION_URGENCIES = ["normal", "urgent"] as const;
export type DecisionUrgency = (typeof DECISION_URGENCIES)[number];

/** Hours a decider has before the card is escalated to the company owners. */
export const DECISION_ESCALATION_HOURS: Record<DecisionUrgency, number> = { normal: 48, urgent: 4 };
/** Default answer-by time shown on the card. */
export const DECISION_DEADLINE_HOURS: Record<DecisionUrgency, number> = { normal: 24, urgent: 2 };

export const DECISION_SUBJECT_KINDS = ["interaction", "approval"] as const;
export type DecisionSubjectKind = (typeof DECISION_SUBJECT_KINDS)[number];

/**
 * How a routed decision ended (`decision_routes.outcome`, null while open;
 * the database accepts only these values). `rejected` is a plain no;
 * `changes_requested` is "no, change it and ask again" (an approval's
 * `revision_requested`); `answered` is a reply to a question that has no
 * yes/no. Upstream stores superseded and stale-target confirmations with
 * interaction status `expired`, so read the interaction's `result.outcome`
 * before its status when deriving this.
 */
export const DECISION_ROUTE_OUTCOMES = [
  "approved",
  "rejected",
  "changes_requested",
  "answered",
  "expired",
  "cancelled",
] as const;
export type DecisionRouteOutcome = (typeof DECISION_ROUTE_OUTCOMES)[number];

export const DECISION_CARD_LIMITS = {
  question: 100,
  what: 300,
  why: 300,
  ifYes: 240,
  ifNo: 240,
  mediaMax: 6,
  technicalDetails: 20_000,
  questionsMax: 1,
  itemsMax: 5,
  optionsMax: 5,
} as const;

export const ROADMAP_ITEM_KINDS = ["release", "campaign"] as const;
export type RoadmapItemKind = (typeof ROADMAP_ITEM_KINDS)[number];

export const RELEASE_STATUSES = [
  "planned",
  "in_progress",
  "testing",
  "ready",
  "in_review",
  "released",
  "cancelled",
] as const;
export type ReleaseStatus = (typeof RELEASE_STATUSES)[number];

/**
 * A campaign is prepared, goes live (advertised), is measured, and then either
 * continues (back to live), is stopped, or finishes.
 */
export const CAMPAIGN_STATUSES = [
  "idea",
  "planned",
  "preparing",
  "live",
  "measuring",
  "stopped",
  "finished",
  "cancelled",
] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export type RoadmapItemStatus = ReleaseStatus | CampaignStatus;

export const ROADMAP_STATUSES_BY_KIND: Record<RoadmapItemKind, readonly string[]> = {
  release: RELEASE_STATUSES,
  campaign: CAMPAIGN_STATUSES,
};

export const ROADMAP_DEFAULT_STATUS: Record<RoadmapItemKind, RoadmapItemStatus> = {
  release: "planned",
  campaign: "idea",
};

/** Statuses after which an item counts as finished (completedAt is set). */
export const ROADMAP_TERMINAL_STATUSES: readonly string[] = ["released", "finished", "stopped", "cancelled"];

/** What a release ships to; it picks the release checklist. */
export const RELEASE_PLATFORMS = ["ios", "macos", "android", "web", "backend", "server", "panel", "other"] as const;
export type ReleasePlatform = (typeof RELEASE_PLATFORMS)[number];

export const RELEASE_PLATFORM_LABELS: Record<ReleasePlatform, string> = {
  ios: "iOS uygulaması",
  macos: "macOS uygulaması",
  android: "Android uygulaması",
  web: "Web",
  backend: "Backend",
  server: "Sunucular",
  panel: "Yönetim paneli",
  other: "Diğer",
};

export interface RoadmapChecklistTemplateItem {
  key: string;
  label: string;
  /** `owner` names a role, never a person, so the same template fits every company. */
  owner?: "company_owner" | "deciders" | "agents" | null;
}

const APP_STORE_RELEASE: RoadmapChecklistTemplateItem[] = [
  { key: "qa", label: "QA kontrolü", owner: "agents" },
  { key: "store_rules", label: "Mağaza kuralları incelemesi", owner: "agents" },
  { key: "build", label: "Test build'i (TestFlight)", owner: "agents" },
  { key: "device_test", label: "Cihaz testi", owner: "deciders" },
  { key: "store_page", label: "Mağaza sayfası ve yenilikler metni", owner: "deciders" },
  { key: "submit", label: "Mağaza incelemesine gönderim", owner: "company_owner" },
  { key: "release", label: "Yayın ve ilk 7 gün izleme", owner: "company_owner" },
];

/** Default checklists per platform; a company can start from these in every product. */
export const RELEASE_CHECKLIST_TEMPLATES: Record<ReleasePlatform, RoadmapChecklistTemplateItem[]> = {
  ios: APP_STORE_RELEASE,
  macos: APP_STORE_RELEASE,
  android: [
    { key: "qa", label: "QA kontrolü", owner: "agents" },
    { key: "store_rules", label: "Play kuralları incelemesi", owner: "agents" },
    { key: "build", label: "İç test build'i", owner: "agents" },
    { key: "device_test", label: "Cihaz testi", owner: "deciders" },
    { key: "store_page", label: "Mağaza sayfası ve yenilikler metni", owner: "deciders" },
    { key: "submit", label: "Play'e gönderim", owner: "company_owner" },
    { key: "release", label: "Aşamalı yayın ve izleme", owner: "company_owner" },
  ],
  server: [
    { key: "release_test", label: "Test sunucusunda deneme sonuçları", owner: "agents" },
    { key: "canary", label: "Tek sunucuda deneme ve 30 dk izleme", owner: "agents" },
    { key: "region", label: "Bir bölge", owner: "agents" },
    { key: "fleet", label: "Tüm sunucular (izinli saatlerde)", owner: "agents" },
    { key: "country_check", label: "Ülke bazında bağlantı kontrolü", owner: "agents" },
    { key: "rollback", label: "Geri dönüş planı hazır", owner: "agents" },
  ],
  backend: [
    { key: "tests", label: "Testler ve QA", owner: "agents" },
    { key: "deploy", label: "Canlıya çıkış", owner: "agents" },
    { key: "watch", label: "30 dk izleme", owner: "agents" },
    { key: "rollback", label: "Geri dönüş planı hazır", owner: "agents" },
  ],
  panel: [
    { key: "qa", label: "QA kontrolü", owner: "agents" },
    { key: "design", label: "Tasarım onayı", owner: "deciders" },
    { key: "deploy", label: "Canlıya çıkış", owner: "agents" },
    { key: "check", label: "Canlı kontrol", owner: "agents" },
  ],
  web: [
    { key: "qa", label: "QA kontrolü", owner: "agents" },
    { key: "design", label: "Tasarım onayı", owner: "deciders" },
    { key: "deploy", label: "Yayın", owner: "agents" },
  ],
  other: [
    { key: "qa", label: "QA kontrolü", owner: "agents" },
    { key: "release", label: "Yayın", owner: "deciders" },
  ],
};

export const CAMPAIGN_CHECKLIST_TEMPLATE: RoadmapChecklistTemplateItem[] = [
  { key: "brief", label: "Brief, hedef kitle ve başarı ölçütü", owner: "deciders" },
  { key: "creative", label: "Kreatifler onaylandı", owner: "deciders" },
  { key: "schedule", label: "Yayın planı (bildirim, reklam, mağaza)", owner: "agents" },
  { key: "live_check", label: "Canlı kontrol", owner: "agents" },
  { key: "measure", label: "Ölçüm ve devam / durdur kararı", owner: "deciders" },
];

/** `creative`: marketing video, picture or copy. `design`: a product screen proposal. */
export const CREATIVE_ITEM_KINDS = ["creative", "design"] as const;
export type CreativeItemKind = (typeof CREATIVE_ITEM_KINDS)[number];

/**
 * Production stages. A marketing piece goes live (it is being advertised), is
 * measured, then continues (back to live), is stopped, or finishes. A design
 * proposal uses `final` for approved and `live` for shipped in the product.
 */
export const CREATIVE_STAGES = [
  "brief",
  "script",
  "draft",
  "revision",
  "final",
  "live",
  "measuring",
  "stopped",
  "finished",
  "cancelled",
] as const;
export type CreativeStage = (typeof CREATIVE_STAGES)[number];

export const CREATIVE_STAGE_LABELS: Record<CreativeStage, string> = {
  brief: "Brief",
  script: "Senaryo",
  draft: "Taslak",
  revision: "Düzeltme",
  final: "Son hali",
  live: "Yayında",
  measuring: "Ölçülüyor",
  stopped: "Durduruldu",
  finished: "Bitti",
  cancelled: "İptal",
};

export const DESIGN_STAGE_LABELS: Partial<Record<CreativeStage, string>> = {
  final: "Onaylandı",
  live: "Uygulamada",
};

export const DESIGN_SCREEN_STATUSES = ["live", "changing", "retired"] as const;
export type DesignScreenStatus = (typeof DESIGN_SCREEN_STATUSES)[number];

export const PERFORMANCE_SUBJECT_KINDS = ["roadmap_item", "creative_item"] as const;
export type PerformanceSubjectKind = (typeof PERFORMANCE_SUBJECT_KINDS)[number];

export interface OrganizationPresetRoom {
  key: string;
  name: string;
  description: string;
  color: string;
  categories: DecisionCategory[];
}

/**
 * Ready-made structures a company can apply in one step, so every company and
 * app gets the same rooms and routing. People are chosen when it is applied.
 */
export const ORGANIZATION_PRESETS: Record<string, { name: string; rooms: OrganizationPresetRoom[] }> = {
  app_company: {
    name: "Uygulama şirketi (4 oda)",
    rooms: [
      {
        key: "yonetim",
        name: "Yönetim ofisi",
        description: "Strateji, bütçe, erişim, hukuk ve odalar arası kararlar.",
        color: "#475569",
        categories: ["budget", "legal_privacy", "access_security", "strategy"],
      },
      {
        key: "teknoloji",
        name: "Teknoloji",
        description: "Uygulamalar, sunucular, backend ve panel.",
        color: "#4338ca",
        categories: ["technical"],
      },
      {
        key: "pazarlama",
        name: "Pazarlama ve büyüme",
        description: "Kampanyalar, bildirimler, mağaza sayfaları, reklamlar ve fiyatlama.",
        color: "#c2410c",
        categories: ["marketing", "pricing"],
      },
      {
        key: "kreatif",
        name: "Kreatif stüdyo",
        description: "Video, görsel, metin ve tüm tasarım onayları.",
        color: "#be185d",
        categories: ["design", "creative"],
      },
    ],
  },
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DecisionCardMedia {
  attachmentId: string;
  caption?: string | null;
}

export interface DecisionCard {
  question: string;
  what: string;
  why: string;
  ifYes: string;
  ifNo: string;
  media?: DecisionCardMedia[];
  technicalDetails?: string | null;
}

export interface DepartmentMemberSummary {
  userId: string;
  name: string | null;
  role: DepartmentMemberRole;
}

export interface DepartmentAgentSummary {
  id: string;
  name: string;
  title: string | null;
  status: string;
}

export interface DepartmentProjectSummary {
  id: string;
  name: string;
}

export interface DepartmentStandingRule {
  id: string;
  body: string;
  createdByUserId: string | null;
  createdAt: string;
  /** When the rule was switched off (agents no longer follow it); null while it is on. */
  archivedAt?: string | null;
}

export interface DepartmentStats {
  runningAgents: number;
  pendingDecisions: number;
  /**
   * Tasks finished in the last 24 hours, each in one room only (its agent's
   * room, else its product's room): the same numbers as
   * `DepartmentsTotals.doneLast24hByDepartment`.
   */
  doneToday: number;
  /**
   * The room's open tasks, as its open work and waits read them: of its products, of its agents, and linked
   * to its open releases and campaigns (every campaign for the room that decides marketing). A task can count
   * in two rooms; tasks the viewer may not read are not counted.
   */
  openTasks: number;
}

export interface Department {
  id: string;
  companyId: string;
  key: string;
  name: string;
  description: string | null;
  color: string | null;
  leadAgentId: string | null;
  sortOrder: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DepartmentSummary extends Department {
  leadAgent: DepartmentAgentSummary | null;
  members: DepartmentMemberSummary[];
  agents: DepartmentAgentSummary[];
  projects: DepartmentProjectSummary[];
  categories: DecisionCategory[];
  /** Rules the room's agents follow now (switched on). */
  standingRules: DepartmentStandingRule[];
  /**
   * Rules someone switched off, each with `archivedAt`, so a person can switch
   * one back on. Sent to board users only; agents get the active rules alone.
   */
  archivedStandingRules?: DepartmentStandingRule[];
  stats: DepartmentStats;
}

/**
 * Company-wide numbers for the Building page. Each task, decision and agent
 * is counted once, while room stats may count a task in two rooms (its
 * product's room and its agent's room).
 */
export interface DepartmentsTotals {
  /** Company agents running now. */
  runningAgents: number;
  /** Open routed decisions of the company. */
  pendingDecisions: number;
  /** Tasks finished in the last 24 hours. */
  doneLast24h: number;
  /**
   * The same tasks by room, each in one room only: its agent's room, else its
   * product's room (tasks in no room are left out), so the parts never add up
   * to more than `doneLast24h`. Keyed by department id.
   */
  doneLast24hByDepartment?: Record<string, number>;
  /** Tasks that are not done or cancelled (tasks the viewer may not read are not counted). */
  openTasks: number;
}

/** Issue priorities, highest first (the same values as the task priorities). */
export const DEPARTMENT_OPEN_WORK_PRIORITIES = ["critical", "high", "medium", "low"] as const;

/** A room's open tasks by priority, with the first few ("Önceliğe göre açık işler"). */
export interface DepartmentOpenWork {
  departmentId: string;
  /** The room's open tasks, each once: the same count as its `stats.openTasks` for the same viewer. */
  total: number;
  byPriority: Record<(typeof DEPARTMENT_OPEN_WORK_PRIORITIES)[number], number>;
  /** Highest priority first, then the most recently changed. */
  top: Array<{
    id: string;
    identifier: string | null;
    title: string;
    priority: string;
    status: string;
    assigneeAgentName: string | null;
  }>;
}

// ---------------------------------------------------------------------------
// Fork (flow-waits): work that waits in a room's flow (plan §7.12, decision 27)
// ---------------------------------------------------------------------------

/** Tasks a wait list names (its count covers all of them). */
export const DEPARTMENT_FLOW_WAIT_TOP = 5;
/** At most this many tasks of each list when a room's waits are asked for in full (`?limit=`). */
export const DEPARTMENT_FLOW_WAIT_MAX_LIMIT = 50;
/** A coordinator's build task counts as a wait once it has not moved for this many hours. */
export const DEPARTMENT_COORDINATOR_IDLE_HOURS = 24;
/** A waiting task has not started: backlog or todo (never blocked, in progress, done or cancelled). */
export const DEPARTMENT_FLOW_WAIT_STATUSES = ["backlog", "todo"] as const;

/**
 * Where the start of a wait comes from. The task row keeps no assignment or
 * status time, so the server reads the activity log: `created` when no later
 * change is logged, `assignee_changed` (unassigned list: the last logged
 * assignee change: an update that really changed it, a hand-off, a checkout
 * or a release), `moved` (coordinator list: the last logged assignee or
 * status change, a reopen included). Comments and other edits never count; a
 * change with no activity row of its own is not seen.
 */
export type FlowWaitSinceBasis = "created" | "assignee_changed" | "moved";

export interface FlowWaitTask {
  id: string;
  identifier: string | null;
  title: string;
  status: string;
  priority: string;
  /** When the wait began: the later of the task's creation and its last logged change (`sinceBasis`). */
  since: string;
  sinceBasis: FlowWaitSinceBasis;
  /** The open release (else campaign) the task is linked to, if any. */
  roadmapItem: { id: string; kind: RoadmapItemKind; title: string } | null;
}

export interface FlowWaitList {
  /** Every waiting task the viewer may read (tasks they may not read are neither counted nor listed). */
  count: number;
  /** Start of the longest wait; null when the list is empty. */
  oldestSince: string | null;
  /**
   * The longest waits first: at most DEPARTMENT_FLOW_WAIT_TOP, or the room route's `limit`
   * (up to DEPARTMENT_FLOW_WAIT_MAX_LIMIT).
   */
  top: FlowWaitTask[];
}

/**
 * A room's waits ("Bekleyen işler"). `unassigned` ("Sahipsiz işler"): open
 * tasks of the room's products or of its open releases and campaigns with no
 * assignee at all. `coordinator` ("Koordinatörde bekleyen işler"): open build
 * tasks (linked to an open release or campaign) held by the room's lead agent
 * that have not moved for over DEPARTMENT_COORDINATOR_IDLE_HOURS hours. An
 * open release or campaign is one the room page lists: not archived, and not
 * released, finished, stopped or cancelled.
 */
export interface DepartmentFlowWaits {
  departmentId: string;
  generatedAt: string;
  unassigned: FlowWaitList;
  coordinator: FlowWaitList & {
    /** The room's lead agent; null when the room has none (the list is then empty). */
    agent: { id: string; name: string } | null;
  };
}

export interface FlowWaitRoomCount {
  room: { id: string; key: string; name: string; color: string | null };
  count: number;
  oldestSince: string | null;
}

export interface CompanyFlowWaitList {
  /** Each task once, also when it waits in two rooms. */
  count: number;
  oldestSince: string | null;
  /** The longest-waiting task. */
  oldestTask: { id: string; identifier: string | null; title: string } | null;
  /** Rooms with at least one such task, the longest wait first. */
  rooms: FlowWaitRoomCount[];
}

/** The rooms' waits for the whole company (the agent work page). */
export interface CompanyFlowWaits {
  companyId: string;
  generatedAt: string;
  unassigned: CompanyFlowWaitList;
  coordinator: CompanyFlowWaitList;
}

export interface DepartmentsResponse {
  companyId: string;
  enabled: boolean;
  departments: DepartmentSummary[];
  /** Category → department id, for every routed category. */
  categoryRoutes: Partial<Record<DecisionCategory, string>>;
  /** Company-wide counts, sent once the company has rooms. */
  totals?: DepartmentsTotals;
}

export interface DecisionCenterPerson {
  userId: string;
  name: string | null;
}

export interface DecisionCenterItem {
  routeId: string | null;
  subjectKind: DecisionSubjectKind;
  subjectId: string;
  /** Interaction kind, or the approval type. */
  kind: string;
  status: string;
  issue: { id: string; identifier: string | null; title: string } | null;
  title: string | null;
  summary: string | null;
  category: DecisionCategory | null;
  department: { id: string; key: string; name: string; color: string | null } | null;
  card: DecisionCard | null;
  urgency: DecisionUrgency;
  deadlineAt: string | null;
  escalated: boolean;
  deciders: DecisionCenterPerson[];
  isMine: boolean;
  createdByAgent: { id: string; name: string } | null;
  createdAt: string;
  /** The interaction or approval payload, as the existing answer controls need it. */
  payload: Record<string, unknown>;
}

/**
 * How the routed decisions of one task ended, for the people and agents who
 * may read the task (`GET /issues/:id/decision-outcomes`). An agent tells a
 * plain "no" (`rejected`: stop) from "no, change it and ask again"
 * (`changes_requested`) here; both look the same on the answered question.
 */
export interface IssueDecisionOutcome {
  routeId: string;
  subjectKind: DecisionSubjectKind;
  /** The question (interaction) or approval id. */
  subjectId: string;
  category: DecisionCategory | null;
  department: { id: string; key: string; name: string } | null;
  /** Null while the decision is open. */
  outcome: DecisionRouteOutcome | null;
  createdAt: string;
}

export interface IssueDecisionOutcomesResponse {
  issueId: string;
  /** Newest first. */
  decisions: IssueDecisionOutcome[];
}

export interface DecisionCenterResponse {
  companyId: string;
  view: "mine" | "all";
  items: DecisionCenterItem[];
  counts: {
    mine: number;
    all: number;
    byDepartment: Record<string, number>;
    unrouted: number;
  };
}

export interface RoadmapChecklistItem {
  key: string;
  label: string;
  done: boolean;
  doneAt?: string | null;
  owner?: string | null;
  note?: string | null;
}

export interface RoadmapItem {
  id: string;
  companyId: string;
  kind: RoadmapItemKind;
  projectId: string | null;
  departmentId: string | null;
  title: string;
  label: string | null;
  status: RoadmapItemStatus;
  startDate: string | null;
  targetDate: string | null;
  completedAt: string | null;
  summary: string | null;
  notes: string | null;
  checklist: RoadmapChecklistItem[];
  metadata: Record<string, unknown>;
  dependsOnItemId: string | null;
  sortOrder: number;
  createdByUserId: string | null;
  createdByAgentId: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Fork (release-work): releases, the issue label that mirrors the release
   * ("Securezone iOS 5.0.9"); the task list filters by it (`?labelId=`).
   */
  issueLabelId?: string | null;
}

export interface RoadmapItemSummary extends RoadmapItem {
  /**
   * Fork (release-work): the item's one name on every screen. A release is
   * named like the label its tasks carry ("Securezone iOS 5.0.9"); a campaign
   * by its title (and label). Older payloads may lack it.
   */
  displayLabel?: string;
  project: { id: string; name: string } | null;
  department: { id: string; key: string; name: string; color: string | null } | null;
  issueCounts: { total: number; done: number; open: number };
  pendingDecisions: number;
  /** Campaigns: the latest performance numbers against their targets. */
  performance: PerformanceSummary | null;
}

export interface RoadmapItemIssue {
  id: string;
  identifier: string | null;
  title: string;
  status: string;
  priority: string | null;
  /** What this task does in the release or campaign. */
  summary: string | null;
  assigneeAgentName: string | null;
}

export interface PerformanceMetric {
  id: string;
  subjectKind: PerformanceSubjectKind;
  subjectId: string;
  metricKey: string;
  label: string;
  value: number;
  target: number | null;
  unit: string | null;
  betterWhen: "higher" | "lower";
  periodStart: string | null;
  periodEnd: string | null;
  source: string | null;
  createdAt: string;
}

/** The newest value of each metric, judged against its target. */
export interface PerformanceSummary {
  metrics: Array<PerformanceMetric & { onTarget: boolean | null }>;
  verdict: "no_data" | "on_target" | "below_target" | "mixed";
  updatedAt: string | null;
}

export interface RoadmapItemDetail extends RoadmapItemSummary {
  /** The tasks the caller may read (hidden tasks are left out for everyone). */
  issues: RoadmapItemIssue[];
  /**
   * Tasks of the item the caller may not read (private tasks): left out of
   * `issues` and `decisions`, only counted here.
   */
  hiddenIssueCount?: number;
  /** Open decisions on the tasks in `issues`. */
  decisions: DecisionCenterItem[];
  dependsOn: { id: string; title: string; kind: RoadmapItemKind; status: RoadmapItemStatus } | null;
  dependents: Array<{ id: string; title: string; kind: RoadmapItemKind; status: RoadmapItemStatus }>;
}

export interface RoadmapResponse {
  companyId: string;
  items: RoadmapItemSummary[];
  /** Open tasks with no release, per project. */
  unassignedOpenTasks: Array<{ projectId: string | null; projectName: string | null; count: number }>;
}

export interface CreativeBrief {
  goal?: string | null;
  audience?: string | null;
  message?: string | null;
  successMetric?: string | null;
  [key: string]: unknown;
}

export interface CreativeItem {
  id: string;
  companyId: string;
  issueId: string;
  kind: CreativeItemKind;
  projectId: string | null;
  sourceItemId: string | null;
  requestedByDepartmentId: string | null;
  brief: CreativeBrief;
  stage: CreativeStage;
  format: string | null;
  channel: string | null;
  dueDate: string | null;
  publishedAt: string | null;
  notes: string | null;
  /** Fork (design revisions): the product screen a design proposal changes. */
  designScreenId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Fork (design revisions): the build task an approved design opened for the product's builder. */
export interface DesignBuildIssue {
  id: string;
  identifier: string | null;
  title: string;
  status: string;
  /** Who holds it now: the builder, or the designer and the coordinator at their review and approval stages. */
  assigneeAgentName: string | null;
}

export interface CreativeItemSummary extends CreativeItem {
  /** Fork (design revisions): the build task the approval opened; null before approval or when the reader may not read it. */
  buildIssue: DesignBuildIssue | null;
  /** Fork (design revisions): true when the approval opened a build task the reader may not read (no details). */
  buildIssueHidden?: boolean;
  issue: { id: string; identifier: string | null; title: string; status: string; assigneeAgentName: string | null };
  project: { id: string; name: string } | null;
  /** The release or campaign the piece was made for: the context people need. */
  /** `displayLabel`: the release's or campaign's one name, as `RoadmapItemSummary.displayLabel`. */
  source: { id: string; kind: RoadmapItemKind; title: string; status: RoadmapItemStatus; displayLabel?: string } | null;
  requestedByDepartment: { id: string; key: string; name: string; color: string | null } | null;
  /** Newest image or video attached to the task, for the card thumbnail. */
  preview: { attachmentId: string; contentType: string; url: string } | null;
  latestVersion: number | null;
  /** Open questions of any kind on the task. */
  pendingDecisions: number;
  /** The newest version's decision; null before the first version. */
  latestVersionVerdict: CreativeVersionVerdict | null;
  /** True while the newest version's decision card waits for an answer ("Karar bekliyor"). */
  latestVersionDecisionPending: boolean;
  /** The newest version's decision card, to match it with the viewer's own decisions. */
  latestVersionDecisionInteractionId: string | null;
  /** The newest version's image or video, when it has one. */
  latestVersionPreview: { attachmentId: string; contentType: string; url: string } | null;
  /** The newest numbers against their targets; null while nothing was measured. */
  performanceVerdict: PerformanceSummary["verdict"] | null;
}

/**
 * How the decision on a version ended. `rejected` is a plain no;
 * `changes_requested` asks for a new version; `answered` is a reply to a card
 * with options; `none` means the version asks for no decision.
 */
export type CreativeVersionVerdict =
  | "none"
  | "pending"
  | "approved"
  | "rejected"
  | "changes_requested"
  | "answered"
  | "cancelled";

/** The decision card a version is decided with, as the creative page shows it. */
export interface CreativeVersionDecision {
  interactionId: string;
  /** Interaction kind; only a yes/no `request_confirmation` is answered on the creative page. */
  kind: string;
  /** The card's question, else the question's own prompt or title. */
  question: string | null;
  card: DecisionCard | null;
  acceptLabel: string | null;
  rejectLabel: string | null;
  rejectRequiresReason: boolean;
  urgency: DecisionUrgency;
  deadlineAt: string | null;
  escalated: boolean;
  /** The people the card was routed to (company owners may answer too). */
  deciders: DecisionCenterPerson[];
  /** The viewer is one of `deciders`, or the card is addressed to the viewer. */
  isMine: boolean;
}

export interface CreativeVersion {
  id: string;
  creativeItemId: string;
  versionNumber: number;
  attachment: { id: string; contentType: string | null; url: string } | null;
  stage: CreativeStage;
  note: string | null;
  createdByAgent: { id: string; name: string } | null;
  createdByUserId: string | null;
  createdByUserName: string | null;
  /** The answer to the version's decision card. */
  verdict: CreativeVersionVerdict;
  decisionInteractionId: string | null;
  /** The decision card itself; null when the version asks for no decision. */
  decision: CreativeVersionDecision | null;
  decidedByName: string | null;
  decisionNote: string | null;
  createdAt: string;
}

export interface CreativeComment {
  id: string;
  versionId: string | null;
  author: { kind: "user" | "agent"; id: string; name: string | null };
  body: string;
  mediaTimeSec: number | null;
  pinX: number | null;
  pinY: number | null;
  createdAt: string;
}

export interface CreativeItemDetail extends CreativeItemSummary {
  versions: CreativeVersion[];
  comments: CreativeComment[];
  /** Agent-to-agent messages on the task, shown folded unless asked for. */
  agentMessageCount: number;
  performance: PerformanceSummary | null;
  /** Who decides this piece (design or creative deciders). */
  deciders: DecisionCenterPerson[];
  /** Design proposals: the product screens this proposal changes, with their current picture ("Karşılaştır"). */
  designScreens: DesignScreen[];
  /** What happened to the piece, newest first ("Etkinlik"). */
  activity: CreativeActivityEntry[];
}

/** Steps of a piece's history the item page lists. */
export const CREATIVE_ACTIVITY_KINDS = [
  "created",
  "stage_changed",
  "updated",
  "version_added",
  "commented",
  "decision_asked",
  "decision_answered",
  "decision_escalated",
  "linked",
  // Fork (design revisions): the approval opened the build task for the product's builder.
  "build_task_created",
] as const;
export type CreativeActivityKind = (typeof CREATIVE_ACTIVITY_KINDS)[number];

/**
 * One line of a piece's history, read from the activity log. Only the fields
 * the line shows are sent (never the raw log details).
 */
export interface CreativeActivityEntry {
  id: string;
  kind: CreativeActivityKind;
  actor: { kind: "user" | "agent" | "system"; name: string | null };
  stage: CreativeStage | null;
  previousStage: CreativeStage | null;
  /** The version the step is about, when it is about one. */
  versionNumber: number | null;
  /** `decision_answered`: how the decision ended. */
  outcome: DecisionRouteOutcome | null;
  /** `linked`: the release or campaign the task was put into. */
  roadmapItem: { id: string; kind: RoadmapItemKind; title: string } | null;
  createdAt: string;
}

export interface DesignScreen {
  id: string;
  companyId: string;
  projectId: string;
  area: string;
  name: string;
  platform: string | null;
  /**
   * What the screen shows people (fork, design revisions): `retired` when it
   * was retired; else `changing` while a proposal is open or approved but not
   * built yet; else `live`.
   */
  status: DesignScreenStatus;
  /** The baseline picture the designer registered (the stored current picture). */
  current: { attachmentId: string; url: string; versionLabel: string | null } | null;
  lastProposal: { id: string; issueId: string; title: string; stage: CreativeStage } | null;
  /**
   * Fork (design revisions): the picture in the product now: the approved
   * version of the newest proposal that is live, measured or built, else the
   * baseline.
   */
  live: { attachmentId: string; url: string; versionLabel: string | null; source: "baseline" | "proposal" } | null;
  /** The newest revision of any proposal of the screen the reader may read. */
  latestRevision: { attachmentId: string; url: string; label: string } | null;
  /** The open proposal (brief to revision), when the reader may read its task. */
  openProposal: { id: string; issueId: string; title: string; stage: CreativeStage } | null;
  sourceUrl: string | null;
  notes: string | null;
  sortOrder: number;
  updatedAt: string;
}

export interface DesignScreensResponse {
  projectId: string;
  /** Fork (design revisions): the product's name, for the page header. */
  project: { id: string; name: string };
  screens: DesignScreen[];
  /** Open design proposals of the product. */
  proposals: CreativeItemSummary[];
  /** Fork (design revisions): who designs and builds the product, and who approves the build. */
  roles: ProjectDesignRoles;
  /** Who decides the product's design revisions (by its decision type). */
  deciders: DecisionCenterPerson[];
}

// ---------------------------------------------------------------------------
// Fork (design revisions): a chat under each design, every revision listed,
// approval moves the design to its builder (plan §7.12, §7.14; decisions 27, 29)
// ---------------------------------------------------------------------------

/** How a product's design revisions are decided: by the creative room (`design`) or as technical work. */
export const DESIGN_DECISION_CATEGORIES = ["design", "technical"] as const;
export type DesignDecisionCategory = (typeof DESIGN_DECISION_CATEGORIES)[number];

/** Stages in which a screen's proposal is open: a screen comment reuses it. */
export const DESIGN_OPEN_PROPOSAL_STAGES: readonly CreativeStage[] = ["brief", "script", "draft", "revision"];
/** Stages of an approved design: no new revision may be posted on it. */
export const DESIGN_APPROVED_STAGES: readonly CreativeStage[] = ["final", "live", "measuring"];

/** Stable codes of the design revision routes (the UI shows each in the viewer's language). */
export const DESIGN_ERROR_CODES = [
  "design_roles_missing",
  "design_already_approved",
  "creative_item_closed",
  "design_version_needs_decision",
  "design_proposal_open",
  "design_screen_retired",
  "design_screen_write_denied",
  "attachment_in_design_history",
  "design_build_not_ready",
  "decision_routing_off",
  // Refusals of the inputs and the build retry.
  "design_role_agent_invalid",
  "invalid_design_screen",
  "invalid_design_version",
  "invalid_design_proposal",
  "design_build_forbidden",
] as const;
export type DesignErrorCode = (typeof DESIGN_ERROR_CODES)[number];

export interface DesignRoleAgent {
  id: string;
  name: string;
}

/**
 * Who works on a product's design: the designer a screen comment wakes, the
 * builder an approved design goes to, and the coordinator (the lead of the
 * first room that lists the product) who approves the build before release.
 */
export interface ProjectDesignRoles {
  projectId: string;
  designer: DesignRoleAgent | null;
  builder: DesignRoleAgent | null;
  /** Derived from the rooms; null when no room with a lead lists the product. */
  coordinator: DesignRoleAgent | null;
  decisionCategory: DesignDecisionCategory;
  designSiteUrl: string | null;
  /** Null while the product has no roles saved. */
  updatedAt: string | null;
}

/** One picture in a screen's history: a version of one of its proposals, or the baseline. */
export interface DesignRevision {
  /** Stable list key: the version id, or `baseline`. */
  key: string;
  kind: "version" | "baseline";
  /** The proposal the version belongs to; `ordinal` counts the screen's proposals from 1, oldest first. */
  proposal: {
    id: string;
    issueId: string;
    identifier: string | null;
    title: string;
    stage: CreativeStage;
    ordinal: number;
  } | null;
  versionId: string | null;
  versionNumber: number | null;
  /** Turkish label ("Öneri 1 · v2"; the baseline: its version label or "Uygulamadaki"); the UI builds its own. */
  label: string;
  attachment: { id: string; contentType: string | null; url: string } | null;
  note: string | null;
  createdBy: { kind: "user" | "agent"; id: string; name: string | null } | null;
  verdict: CreativeVersionVerdict;
  /** The picture in the product now. */
  isLive: boolean;
  createdAt: string | null;
}

/** A chat line of a screen: a comment on one of its proposals. */
export interface DesignScreenComment extends CreativeComment {
  proposalId: string;
}

/**
 * A history line of one of a screen's proposals that its chat shows: a
 * decision on a revision (`decision_answered`) or the build task the
 * approval opened (`build_task_created`).
 */
export interface DesignScreenActivityEntry extends CreativeActivityEntry {
  proposalId: string;
}

export interface DesignScreenDetail {
  screen: DesignScreen;
  project: { id: string; name: string };
  roles: ProjectDesignRoles;
  deciders: DecisionCenterPerson[];
  /** Newest first; the baseline last. */
  revisions: DesignRevision[];
  /** Oldest first. */
  comments: DesignScreenComment[];
  /**
   * Decisions and build tasks of every proposal the reader may read (closed
   * and approved ones too), newest first, so the chat keeps them after the
   * proposal is no longer open.
   */
  activity: DesignScreenActivityEntry[];
  /** Every proposal of the screen the reader may read, newest first, each with its build task. */
  proposals: CreativeItemSummary[];
  /** The open proposal in full (for its decision panel), or null. */
  openProposal: CreativeItemDetail | null;
  /** Proposals of the screen whose task the reader may not read (left out above). */
  hiddenProposalCount: number;
}

/** `POST /api/design-screens/:id/comments`: the comment, the proposal it went to and whether this call opened it. */
export interface DesignScreenCommentResult {
  comment: CreativeComment;
  proposal: CreativeItemSummary;
  openedProposal: boolean;
}

/** `GET /api/issues/:id/creative-item`: the piece behind a task, so a woken designer finds its work. */
export interface IssueCreativeItem extends CreativeItemSummary {
  screen: { id: string; projectId: string; area: string; name: string } | null;
}

/** `POST /api/creative-items/:id/build-task`: the build task opened for an approved design. */
export interface DesignBuildTaskResult {
  creativeItemId: string;
  buildIssue: DesignBuildIssue;
}

export const setProjectDesignRolesSchema = z.object({
  designerAgentId: z.string().uuid().nullable(),
  builderAgentId: z.string().uuid().nullable(),
  decisionCategory: z.enum(DESIGN_DECISION_CATEGORIES).optional().default("design"),
  /** A web address only: the build task and the agents' roles quote it (no `javascript:`, `data:` or `ftp:`). */
  designSiteUrl: z
    .string()
    .trim()
    .url()
    .max(500)
    .refine((value) => /^https?:\/\//i.test(value), {
      message: "designSiteUrl must start with http:// or https://",
      params: { code: "design_site_url_invalid" },
    })
    .nullable()
    .optional()
    .default(null),
});
export type SetProjectDesignRoles = z.infer<typeof setProjectDesignRolesSchema>;

export const createDesignScreenCommentSchema = z.object({
  body: z.string().trim().min(1).max(4000),
  /** A version of the screen's open proposal the comment is about; another version is named in the task copy. */
  versionId: z.string().uuid().nullable().optional(),
  pinX: z.number().min(0).max(1).nullable().optional(),
  pinY: z.number().min(0).max(1).nullable().optional(),
  /** The release or campaign a new proposal belongs to. */
  sourceItemId: z.string().uuid().nullable().optional(),
});
export type CreateDesignScreenComment = z.infer<typeof createDesignScreenCommentSchema>;

export interface CreativeItemsResponse {
  companyId: string;
  items: CreativeItemSummary[];
  /**
   * With `closedWithinDays`: how many closed pieces (stopped, finished,
   * cancelled) were left out because their last change is older.
   */
  hiddenClosedCount?: number;
}

/** Closed pieces stay on the creative board this many days after their last change. */
export const CREATIVE_CLOSED_VISIBLE_DAYS = 30;
/** Stages after which a piece is closed. */
export const CREATIVE_CLOSED_STAGES: readonly CreativeStage[] = ["stopped", "finished", "cancelled"];

// ---------------------------------------------------------------------------
// Validators
// ---------------------------------------------------------------------------

export const departmentKeySchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "Use lower-case letters, digits and dashes (max 40)");

const colorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "Use a #rrggbb colour");

export const createDepartmentSchema = z.object({
  /**
   * The room's address (`/rooms/<key>`). Fork (room setup): optional on
   * create; the server then makes one from the name (departmentKeyFromName),
   * adding "-2", "-3"… when the company already uses it.
   */
  key: departmentKeySchema.optional(),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(1000).nullable().optional(),
  color: colorSchema.nullable().optional(),
  leadAgentId: z.string().uuid().nullable().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});
export type CreateDepartment = z.infer<typeof createDepartmentSchema>;

export const updateDepartmentSchema = createDepartmentSchema.partial().extend({
  archived: z.boolean().optional(),
});
export type UpdateDepartment = z.infer<typeof updateDepartmentSchema>;

export const setDepartmentMembersSchema = z.object({
  members: z
    .array(z.object({ userId: z.string().trim().min(1), role: z.enum(DEPARTMENT_MEMBER_ROLES) }))
    .max(50),
});
export type SetDepartmentMembers = z.infer<typeof setDepartmentMembersSchema>;

export const setDepartmentAgentsSchema = z.object({ agentIds: z.array(z.string().uuid()).max(200) });
export type SetDepartmentAgents = z.infer<typeof setDepartmentAgentsSchema>;

export const setDepartmentProjectsSchema = z.object({ projectIds: z.array(z.string().uuid()).max(200) });
export type SetDepartmentProjects = z.infer<typeof setDepartmentProjectsSchema>;

export const setDecisionCategoryRoutesSchema = z.object({
  routes: z
    .array(z.object({ category: z.enum(DECISION_CATEGORIES), departmentId: z.string().uuid() }))
    .max(DECISION_CATEGORIES.length),
});
export type SetDecisionCategoryRoutes = z.infer<typeof setDecisionCategoryRoutesSchema>;

export const createDepartmentStandingRuleSchema = z.object({ body: z.string().trim().min(1).max(2000) });
export const updateDepartmentStandingRuleSchema = z.object({
  body: z.string().trim().min(1).max(2000).optional(),
  archived: z.boolean().optional(),
});

export const decisionCardSchema = z.object({
  question: z.string().trim().min(1).max(DECISION_CARD_LIMITS.question),
  what: z.string().trim().min(1).max(DECISION_CARD_LIMITS.what),
  why: z.string().trim().min(1).max(DECISION_CARD_LIMITS.why),
  ifYes: z.string().trim().min(1).max(DECISION_CARD_LIMITS.ifYes),
  ifNo: z.string().trim().min(1).max(DECISION_CARD_LIMITS.ifNo),
  media: z
    .array(z.object({ attachmentId: z.string().uuid(), caption: z.string().trim().max(200).nullable().optional() }))
    .max(DECISION_CARD_LIMITS.mediaMax)
    .optional(),
  technicalDetails: z.string().max(DECISION_CARD_LIMITS.technicalDetails).nullable().optional(),
});

/**
 * Optional routing fields accepted when a board question is created. The card
 * itself is checked strictly by `lintDecisionCard`, so a long card gets one 422
 * that lists every fix instead of a bare schema error.
 */
export const decisionRoutingInputFields = {
  decisionCategory: z.enum(DECISION_CATEGORIES).optional(),
  decisionDepartmentKey: departmentKeySchema.optional(),
  decisionCard: z.record(z.string(), z.unknown()).optional(),
  decisionUrgency: z.enum(DECISION_URGENCIES).optional(),
} as const;

/**
 * Optional field of a rejected board question: `true` means "no, change it
 * and ask again" ("Değiştir…", "Düzeltme iste") rather than a plain no. The
 * departments hook records it as the routed decision's outcome.
 */
export const decisionRejectInputFields = {
  decisionChangesRequested: z.boolean().optional(),
} as const;

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export const roadmapChecklistItemSchema = z.object({
  key: z.string().trim().min(1).max(60),
  label: z.string().trim().min(1).max(200),
  done: z.boolean(),
  doneAt: z.string().datetime().nullable().optional(),
  owner: z.string().trim().max(80).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

const roadmapItemFields = {
  title: z.string().trim().min(1).max(160),
  projectId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  label: z.string().trim().max(40).nullable().optional(),
  status: z.string().trim().min(1).max(40).optional(),
  startDate: isoDateSchema.nullable().optional(),
  targetDate: isoDateSchema.nullable().optional(),
  summary: z.string().trim().max(2000).nullable().optional(),
  notes: z.string().max(50_000).nullable().optional(),
  checklist: z.array(roadmapChecklistItemSchema).max(40).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  dependsOnItemId: z.string().uuid().nullable().optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
};

export const createRoadmapItemSchema = z
  .object({ kind: z.enum(ROADMAP_ITEM_KINDS), ...roadmapItemFields })
  .superRefine((value, ctx) => {
    if (value.status && !ROADMAP_STATUSES_BY_KIND[value.kind].includes(value.status)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["status"],
        message: `Status for a ${value.kind} must be one of: ${ROADMAP_STATUSES_BY_KIND[value.kind].join(", ")}`,
      });
    }
  });
export type CreateRoadmapItem = z.infer<typeof createRoadmapItemSchema>;

export const updateRoadmapItemSchema = z
  .object({ ...roadmapItemFields, title: roadmapItemFields.title.optional(), archived: z.boolean().optional() })
  .strict();
export type UpdateRoadmapItem = z.infer<typeof updateRoadmapItemSchema>;

export const setIssueRoadmapItemSchema = z.object({
  kind: z.enum(ROADMAP_ITEM_KINDS),
  roadmapItemId: z.string().uuid().nullable(),
  /** One or two sentences: what this task does in the release or campaign. */
  summary: z.string().trim().max(400).nullable().optional(),
});
export type SetIssueRoadmapItem = z.infer<typeof setIssueRoadmapItemSchema>;

const creativeBriefSchema = z
  .object({
    goal: z.string().trim().max(600).nullable().optional(),
    audience: z.string().trim().max(600).nullable().optional(),
    message: z.string().trim().max(600).nullable().optional(),
    successMetric: z.string().trim().max(300).nullable().optional(),
  })
  .passthrough();

export const createCreativeItemSchema = z.object({
  issueId: z.string().uuid(),
  kind: z.enum(CREATIVE_ITEM_KINDS).optional(),
  projectId: z.string().uuid().nullable().optional(),
  sourceItemId: z.string().uuid().nullable().optional(),
  requestedByDepartmentId: z.string().uuid().nullable().optional(),
  brief: creativeBriefSchema.optional(),
  stage: z.enum(CREATIVE_STAGES).optional(),
  format: z.string().trim().max(80).nullable().optional(),
  channel: z.string().trim().max(80).nullable().optional(),
  dueDate: isoDateSchema.nullable().optional(),
  notes: z.string().trim().max(5000).nullable().optional(),
  /** Fork (design revisions): the product screen a design piece changes (a screen of the same product). */
  designScreenId: z.string().uuid().nullable().optional(),
});
export type CreateCreativeItem = z.infer<typeof createCreativeItemSchema>;

export const updateCreativeItemSchema = createCreativeItemSchema
  .omit({ issueId: true, kind: true })
  .partial()
  .extend({ publishedAt: z.string().datetime().nullable().optional() });
export type UpdateCreativeItem = z.infer<typeof updateCreativeItemSchema>;

export const createCreativeVersionSchema = z.object({
  attachmentId: z.string().uuid().nullable().optional(),
  stage: z.enum(CREATIVE_STAGES).optional(),
  note: z.string().trim().max(2000).nullable().optional(),
  /** The decision card (on the same task) that asks about this version. */
  decisionInteractionId: z.string().uuid().nullable().optional(),
  /**
   * Fork (design revisions): the card asking about this version, made in the
   * same call (needs `attachmentId`; the picture is put first in its media).
   * Routing fields as on `POST /issues/:id/interactions`.
   */
  decisionCard: decisionCardSchema.optional(),
  decisionCategory: z.enum(DECISION_CATEGORIES).optional(),
  decisionDepartmentKey: departmentKeySchema.optional(),
  decisionUrgency: z.enum(DECISION_URGENCIES).optional(),
});
export type CreateCreativeVersion = z.infer<typeof createCreativeVersionSchema>;

export const updateCreativeVersionSchema = z.object({
  note: z.string().trim().max(2000).nullable().optional(),
  decisionInteractionId: z.string().uuid().nullable().optional(),
});
export type UpdateCreativeVersion = z.infer<typeof updateCreativeVersionSchema>;

export const createCreativeCommentSchema = z.object({
  body: z.string().trim().min(1).max(4000),
  versionId: z.string().uuid().nullable().optional(),
  mediaTimeSec: z.number().int().min(0).max(36_000).nullable().optional(),
  pinX: z.number().min(0).max(1).nullable().optional(),
  pinY: z.number().min(0).max(1).nullable().optional(),
});
export type CreateCreativeComment = z.infer<typeof createCreativeCommentSchema>;

export const recordPerformanceMetricsSchema = z.object({
  subjectKind: z.enum(PERFORMANCE_SUBJECT_KINDS),
  subjectId: z.string().uuid(),
  metrics: z
    .array(
      z.object({
        metricKey: z.string().trim().regex(/^[a-z0-9_]{1,60}$/, "Use lower-case letters, digits and _"),
        label: z.string().trim().min(1).max(80),
        value: z.number().finite(),
        target: z.number().finite().nullable().optional(),
        unit: z.string().trim().max(20).nullable().optional(),
        betterWhen: z.enum(["higher", "lower"]).optional(),
        periodStart: isoDateSchema.nullable().optional(),
        periodEnd: isoDateSchema.nullable().optional(),
        source: z.string().trim().max(120).nullable().optional(),
      }),
    )
    .min(1)
    .max(40),
});
export type RecordPerformanceMetrics = z.infer<typeof recordPerformanceMetricsSchema>;

export const createDesignScreenSchema = z.object({
  projectId: z.string().uuid(),
  area: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(120),
  platform: z.string().trim().max(40).nullable().optional(),
  status: z.enum(DESIGN_SCREEN_STATUSES).optional(),
  currentAttachmentId: z.string().uuid().nullable().optional(),
  currentVersionLabel: z.string().trim().max(40).nullable().optional(),
  lastProposalItemId: z.string().uuid().nullable().optional(),
  sourceUrl: z.string().trim().url().max(500).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
});
export type CreateDesignScreen = z.infer<typeof createDesignScreenSchema>;

export const updateDesignScreenSchema = createDesignScreenSchema.omit({ projectId: true }).partial().extend({
  archived: z.boolean().optional(),
});
export type UpdateDesignScreen = z.infer<typeof updateDesignScreenSchema>;

export const applyOrganizationPresetSchema = z.object({
  preset: z.string().trim().min(1).max(40),
  people: z
    .array(z.object({ roomKey: departmentKeySchema, userId: z.string().trim().min(1), role: z.enum(DEPARTMENT_MEMBER_ROLES) }))
    .max(100)
    .optional(),
  leads: z.array(z.object({ roomKey: departmentKeySchema, agentId: z.string().uuid() })).max(20).optional(),
});
export type ApplyOrganizationPreset = z.infer<typeof applyOrganizationPresetSchema>;

// ---------------------------------------------------------------------------
// Fork (room setup): Settings › Odalar — setting up and changing the rooms
// from the UI (plan §3, §4, §7.5, §9.2; decisions 1–3, defaults 17–21)
// ---------------------------------------------------------------------------

/** The preset the settings page offers a company that has no rooms yet. */
export const DEFAULT_ORGANIZATION_PRESET = "app_company";

/**
 * Colours a room can take in Settings › Odalar, stored on the room as
 * `#rrggbb`. The first four are the preset rooms' colours. A colour set
 * through the API outside this list stays valid; the page offers it too.
 */
export const DEPARTMENT_COLOR_PALETTE = [
  { key: "slate", value: "#475569" },
  { key: "indigo", value: "#4338ca" },
  { key: "orange", value: "#c2410c" },
  { key: "pink", value: "#be185d" },
  { key: "teal", value: "#0f766e" },
  { key: "green", value: "#15803d" },
  { key: "amber", value: "#a16207" },
  { key: "violet", value: "#7c3aed" },
  { key: "sky", value: "#0369a1" },
  { key: "red", value: "#b91c1c" },
] as const;
export type DepartmentColorKey = (typeof DEPARTMENT_COLOR_PALETTE)[number]["key"];

/** The fixed answer and escalation times of a decision, in hours. */
export interface DecisionTiming {
  /** The answer-by time on the card. */
  answerHours: number;
  /** After this long without an answer the company owners decide too. */
  ownerHours: number;
}

/** The answer and escalation rule every room follows (not stored per room). */
export const DECISION_TIMING: Record<DecisionUrgency, DecisionTiming> = {
  normal: { answerHours: DECISION_DEADLINE_HOURS.normal, ownerHours: DECISION_ESCALATION_HOURS.normal },
  urgent: { answerHours: DECISION_DEADLINE_HOURS.urgent, ownerHours: DECISION_ESCALATION_HOURS.urgent },
};

/**
 * Who decides a decision type now:
 * - `room`: the room that owns the type has deciders, and they decide;
 * - `owners`: the room has no decider, so the company owners decide;
 * - `unrouted`: no room owns the type; a question goes to the asking agent's
 *   room, else to the room of the task's product, else to the owners.
 * A decision nobody answers in time goes to the owners too (DECISION_TIMING).
 */
export type DecisionRoutingDecidedBy = "room" | "owners" | "unrouted";

/** A room in a routing overview; `id` is null for a room a preset would create. */
export interface DecisionRoutingRoom {
  id: string | null;
  key: string;
  name: string;
  color: string | null;
}

/**
 * Why a person a room names does not count (Fork, room setup):
 * - `left`: no longer an active member of the company;
 * - `cannot_decide`: a decider whose company role is `viewer`, which answers
 *   nothing (plan §9.1 "Viewer hiçbir karar veremez").
 * The router skips such deciders, so a room left without one sends its
 * decisions to the company owners.
 */
export const DECIDER_SKIP_REASONS = ["left", "cannot_decide"] as const;
export type DeciderSkipReason = (typeof DECIDER_SKIP_REASONS)[number];

export interface SkippedDecider extends DecisionCenterPerson {
  reason: DeciderSkipReason;
}

/** A company role that may not decide: a viewer reads but never answers (every write is refused). */
export function companyRoleCanDecide(membershipRole: string | null | undefined): boolean {
  return membershipRole !== "viewer";
}

export interface DecisionRoutingRow {
  category: DecisionCategory;
  department: DecisionRoutingRoom | null;
  /** The people who decide: the room's deciders, or the owners when the room has none; empty when unrouted. */
  deciders: DecisionCenterPerson[];
  decidedBy: DecisionRoutingDecidedBy;
  /** Deciders the room names who do not count (they left the company, or are viewers); absent when none. */
  skippedDeciders?: SkippedDecider[];
}

export interface DecisionRoutingRoomInput extends DecisionRoutingRoom {
  /** `skip`: why this person does not count as a decider (absent or null: they count). */
  members: ReadonlyArray<{ userId: string; name: string | null; role: string; skip?: DeciderSkipReason | null }>;
}

/**
 * "Kim neye karar verir": one row per decision type, by the same rule the
 * server routes a question with a category (departments.resolveRoutingTarget):
 * deciders who left the company or cannot decide are skipped, and a room with
 * no decider left sends its decisions to the owners.
 */
export function describeDecisionRouting(input: {
  categoryRooms: Partial<Record<DecisionCategory, DecisionRoutingRoomInput | null>>;
  owners: readonly DecisionCenterPerson[];
}): DecisionRoutingRow[] {
  return DECISION_CATEGORIES.map((category) => {
    const room = input.categoryRooms[category] ?? null;
    if (!room) return { category, department: null, deciders: [], decidedBy: "unrouted" as const };
    const department = { id: room.id, key: room.key, name: room.name, color: room.color ?? null };
    const seen = new Set<string>();
    const deciders: DecisionCenterPerson[] = [];
    const skipped: SkippedDecider[] = [];
    for (const member of room.members) {
      if (member.role !== "decider" || seen.has(member.userId)) continue;
      seen.add(member.userId);
      if (member.skip) skipped.push({ userId: member.userId, name: member.name ?? null, reason: member.skip });
      else deciders.push({ userId: member.userId, name: member.name ?? null });
    }
    const extra = skipped.length > 0 ? { skippedDeciders: skipped } : {};
    return deciders.length > 0
      ? { category, department, deciders, decidedBy: "room" as const, ...extra }
      : { category, department, deciders: input.owners.map((owner) => ({ ...owner })), decidedBy: "owners" as const, ...extra };
  });
}

/** The routing overview of a room list (the rooms it names are the active ones). */
export function decisionRoutingFromRooms(
  rooms: { departments: ReadonlyArray<DecisionRoutingRoomInput & { id: string }>; categoryRoutes: Partial<Record<DecisionCategory, string>> },
  owners: readonly DecisionCenterPerson[],
): DecisionRoutingRow[] {
  const byId = new Map(rooms.departments.map((room) => [room.id, room]));
  const categoryRooms: Partial<Record<DecisionCategory, DecisionRoutingRoomInput | null>> = {};
  for (const category of DECISION_CATEGORIES) {
    const id = rooms.categoryRoutes[category];
    categoryRooms[category] = id ? byId.get(id) ?? null : null;
  }
  return describeDecisionRouting({ categoryRooms, owners });
}

const TURKISH_KEY_LETTERS: Record<string, string> = {
  ç: "c", ğ: "g", ı: "i", İ: "i", ö: "o", ş: "s", ü: "u", Ç: "c", Ğ: "g", Ö: "o", Ş: "s", Ü: "u",
};

/**
 * A room address from its name: "Müşteri hizmetleri" → "musteri-hizmetleri".
 * Lower-case letters, digits and dashes, at most 40 characters; "oda" when
 * nothing usable is left. The server adds "-2", "-3"… when the company
 * already uses it.
 */
export function departmentKeyFromName(name: string): string {
  const ascii = name
    .replace(/[çğıİöşüÇĞÖŞÜ]/g, (letter) => TURKISH_KEY_LETTERS[letter] ?? letter)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
  const slug = ascii
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug || "oda";
}

/** What a room still holds; archiving waits until it is empty (or is forced). */
export interface DepartmentArchiveBlockers {
  /** Decision types the room decides: move them to another room first. */
  categories: DecisionCategory[];
  agents: Array<{ id: string; name: string }>;
  /** Products (projects). */
  projects: Array<{ id: string; name: string }>;
  /** Open releases and campaigns assigned to the room. */
  roadmapItems: Array<{ id: string; kind: RoadmapItemKind; title: string }>;
  /** Open tasks of the room (room-scope.ts) the caller may read. */
  openTasks: number;
  /** Decisions routed to the room that nobody answered yet; they stay with their deciders. */
  pendingDecisions: number;
}

export function hasArchiveBlockers(blockers: DepartmentArchiveBlockers): boolean {
  return (
    blockers.categories.length > 0
    || blockers.agents.length > 0
    || blockers.projects.length > 0
    || blockers.roadmapItems.length > 0
    || blockers.openTasks > 0
    || blockers.pendingDecisions > 0
  );
}

export interface DepartmentArchiveResult {
  department: Department;
  /** Decision types a forced archive took off the room; they have no room now. */
  releasedCategories: DecisionCategory[];
}

export interface ArchivedDepartmentSummary {
  id: string;
  key: string;
  name: string;
  color: string | null;
  archivedAt: string;
}

/** A person an active room names who does not count there (Fork, room setup). */
export interface SkippedRoomPerson extends SkippedDecider {
  departmentId: string;
  /** Their role in the room. A member counts only as `left`; a viewer member is fine (members do not decide). */
  role: DepartmentMemberRole;
}

/** An active person's company role, for the room editor's people list. */
export interface DepartmentSettingsMemberRole {
  userId: string;
  /** `owner`, `admin`, `operator`, `viewer`…; null when the membership carries none. */
  membershipRole: string | null;
}

/** What Settings › Odalar reads besides the room list. */
export interface DepartmentSettingsResponse {
  companyId: string;
  /** The company has active rooms. */
  enabled: boolean;
  /** The viewer may change rooms: a company owner or admin, an instance admin or the local board. */
  canManage: boolean;
  /** Active company owners: they decide for a room without deciders and get every decision left unanswered. */
  owners: DecisionCenterPerson[];
  /** Who decides each decision type now. */
  routing: DecisionRoutingRow[];
  timing: Record<DecisionUrgency, DecisionTiming>;
  /** Archived rooms, the most recently archived first, so one can be opened again. */
  archivedDepartments: ArchivedDepartmentSummary[];
  /**
   * The company roles of the active people, so the editor can say who may decide (a viewer may not).
   * Sent only to people who may change rooms (`canManage`), as upstream shows company roles only to
   * those who manage members; empty for everyone else.
   */
  memberRoles: DepartmentSettingsMemberRole[];
  /** People the active rooms name who do not count: they left the company, or are deciders who cannot decide. */
  skippedRoomPeople: SkippedRoomPerson[];
}

export type OrganizationSetupRoomState = "new" | "active" | "archived";

export interface OrganizationSetupPreviewRoom extends OrganizationPresetRoom {
  /** What applying does to it: create it, keep the room the company has, or open an archived one again. */
  state: OrganizationSetupRoomState;
  departmentId: string | null;
}

/** What applying a preset would do to this company (`GET …/departments/setup-preview`). */
export interface OrganizationSetupPreview {
  companyId: string;
  preset: string;
  name: string;
  rooms: OrganizationSetupPreviewRoom[];
  /** Decision types that would leave a room the company has now. */
  categoryMoves: Array<{ category: DecisionCategory; from: { id: string; key: string; name: string }; toKey: string }>;
  /** Who would decide each type right after applying (people are chosen afterwards). */
  routing: DecisionRoutingRow[];
  owners: DecisionCenterPerson[];
  timing: Record<DecisionUrgency, DecisionTiming>;
}

/** The decision types a room decides; each type belongs to one room, so these leave their previous room. */
export const setDepartmentCategoriesSchema = z.object({
  categories: z.array(z.enum(DECISION_CATEGORIES)).max(DECISION_CATEGORIES.length),
});
export type SetDepartmentCategories = z.infer<typeof setDepartmentCategoriesSchema>;

/** Every active room of the company, each once, in the new order. */
export const reorderDepartmentsSchema = z.object({
  departmentIds: z.array(z.string().uuid()).min(1).max(100),
});
export type ReorderDepartments = z.infer<typeof reorderDepartmentsSchema>;

/** `force`: archive a room that still holds work; its decision types then have no room. */
export const archiveDepartmentSchema = z.object({ force: z.boolean().optional() });
export type ArchiveDepartment = z.infer<typeof archiveDepartmentSchema>;

// ---------------------------------------------------------------------------
// Card lint (pure; the server enforces it for agent-created questions)
// ---------------------------------------------------------------------------

const TASK_IDENTIFIER_PATTERN = /\b[A-Z][A-Z0-9]{1,9}-\d+\b/;

export interface DecisionCardLintInput {
  kind: string;
  payload: unknown;
  category: DecisionCategory | null | undefined;
  card: unknown;
}

function readArrayLength(record: unknown, key: string): number | null {
  if (!record || typeof record !== "object") return null;
  const value = (record as Record<string, unknown>)[key];
  return Array.isArray(value) ? value.length : null;
}

/**
 * Returns every rule a board question breaks, in plain words an agent can act
 * on. An empty list means the card is fine.
 */
export function lintDecisionCard(input: DecisionCardLintInput): string[] {
  const problems: string[] = [];
  if (!input.category) {
    problems.push(
      `Set decisionCategory to one of: ${DECISION_CATEGORIES.join(", ")}. It decides who gets the card.`,
    );
  }
  const parsed = decisionCardSchema.safeParse(input.card);
  if (!input.card) {
    problems.push(
      "Add decisionCard {question, what, why, ifYes, ifNo}: one plain question, then one or two sentences for each field. Put technical detail in decisionCard.technicalDetails.",
    );
  } else if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path.join(".") || "decisionCard";
      problems.push(`decisionCard.${field}: ${issue.message}`);
    }
  } else {
    const card = parsed.data;
    if (TASK_IDENTIFIER_PATTERN.test(card.question)) {
      problems.push("decisionCard.question must not contain a task identifier; ask the question in plain words.");
    }
    const questionMarks = (card.question.match(/\?/g) ?? []).length;
    if (questionMarks > 1) {
      problems.push("decisionCard.question asks more than one question; open one card per question.");
    }
    if (
      input.category
      && DECISION_CATEGORIES_REQUIRING_MEDIA.includes(input.category)
      && (!card.media || card.media.length === 0)
    ) {
      problems.push(
        `A ${DECISION_CATEGORY_LABELS[input.category]} card must show what is decided: attach the image or video to the task and list it in decisionCard.media.`,
      );
    }
  }
  if (input.kind === "ask_user_questions") {
    const count = readArrayLength(input.payload, "questions");
    if (count !== null && count > DECISION_CARD_LIMITS.questionsMax) {
      problems.push("ask_user_questions may hold one question; open one card per question.");
    }
  }
  if (input.kind === "request_item_verdicts") {
    const count = readArrayLength(input.payload, "items");
    if (count !== null && count > DECISION_CARD_LIMITS.itemsMax) {
      problems.push(`request_item_verdicts may hold at most ${DECISION_CARD_LIMITS.itemsMax} items; split the rest into another card.`);
    }
  }
  if (input.kind === "request_checkbox_confirmation") {
    const count = readArrayLength(input.payload, "options");
    if (count !== null && count > DECISION_CARD_LIMITS.optionsMax) {
      problems.push(`request_checkbox_confirmation may hold at most ${DECISION_CARD_LIMITS.optionsMax} options.`);
    }
  }
  return problems;
}

export function isRoadmapStatusForKind(kind: RoadmapItemKind, status: string): status is RoadmapItemStatus {
  return ROADMAP_STATUSES_BY_KIND[kind].includes(status);
}
