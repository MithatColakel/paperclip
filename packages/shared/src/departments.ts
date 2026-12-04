/**
 * Fork: departments ("rooms"), decision routing by type, short decision cards,
 * releases and campaigns (roadmap) and creative production items.
 * Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md.
 */
import { z } from "zod";
// Fork (roadmap B4): what a release's blocked task waits for (type only; release-work imports types from here too).
import type { IssueWaitSummary } from "./release-work.js";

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

/**
 * Fork (release-work), owner 2026-11-30: platforms whose releases never pass a store. They go from ready straight to
 * released: no `in_review` (App Review) and no store "What's New" text. `other` and an unknown platform keep the
 * store steps, because a product whose platform could not be guessed may still be a store app.
 */
export const RELEASE_NO_STORE_PLATFORMS = ["web", "backend", "server", "panel"] as const satisfies readonly ReleasePlatform[];

/** Whether a release of this platform waits for a store review and carries store texts. */
export function releaseUsesStore(platform: string | null | undefined): boolean {
  return !platform || !(RELEASE_NO_STORE_PLATFORMS as readonly string[]).includes(platform);
}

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
  /**
   * Fork (2026-12-03): who the agent reports to (`agents.reportsTo`), so a room can show its agent tree. Set
   * on a room's agent list; null for an agent that reports to nobody.
   */
  reportsTo?: string | null;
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

// Fork (UI tour B1-B3, cards-and-list): one picture or video of a decision card.
export interface DecisionCenterMedia {
  attachmentId: string;
  /** `/api/attachments/:id/content`: the browser reads it with the viewer's own access. */
  url: string;
  contentType: string | null;
  caption: string | null;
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
  // Fork (UI tour B1-B3, cards-and-list). Optional, so older responses and fixtures still type.
  /**
   * The viewer may answer the card where it is shown, by the rule the answer
   * routes apply: a routed card by its deciders or a company owner; an
   * unrouted one by any member who may write, unless it is addressed to
   * someone else or keeps its creator out. Missing: read `isMine`.
   */
  viewerCanAnswer?: boolean;
  /** True when the viewer may answer only because they own the company (they are not one of its deciders). */
  answeringAsOwner?: boolean;
  /** The card's pictures and videos (`card.media` of its own task, at most 6, in the card's order). */
  media?: DecisionCenterMedia[];
  /** A hire approval's agent name; the rest of the hire payload stays out. */
  hireAgentName?: string | null;
  /**
   * Fork (design fix): set when the card decides a version of a design
   * proposal: `fix` or `change`, or null for a proposal made before intents.
   * Such a card always needs a reason to be rejected
   * (`payload.rejectRequiresReason` is set for it too).
   */
  designIntent?: DesignProposalIntent | null;
  /** Fork (design fix): the card decides a version of a design proposal. */
  designCard?: boolean;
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

// ---------------------------------------------------------------------------
// Fork (Kararlarım): one person's open decisions in every company they belong to.
// A read across companies only; each company is read with its own rules, and an
// answer goes through that company's routes and is recorded there.
// ---------------------------------------------------------------------------

/** One company in the light count (`GET /me/decisions/counts`). */
export interface MyDecisionCompanyCount {
  companyId: string;
  /** Decisions waiting for the person here (the company's Karar merkezi "Bana gelenler" count). */
  mine: number;
  /** Of those, the urgent ones. */
  urgent: number;
  /** When the oldest of them was asked; null when none wait. */
  oldestAt: string | null;
}

/**
 * The light count every menu reads once a minute: every company where the
 * person is an active member (archived companies left out), with zero rows too.
 */
export interface MyDecisionCountsResponse {
  total: number;
  companies: MyDecisionCompanyCount[];
}

/** A waiting decision with the company it belongs to. */
export interface MyDecisionItem extends DecisionCenterItem {
  companyId: string;
  /**
   * Open tasks that wait for this decision, counting only tasks the viewer may
   * read: the question's own task (an approval's linked tasks) and the tasks
   * those block directly.
   */
  waitingTaskCount: number;
}

/** Someone else with decisions waiting in companies the viewer owns (owners only). */
export interface MyDecisionsPerson {
  userId: string;
  name: string | null;
  count: number;
}

/** `GET /me/decisions?for=` */
export interface MyDecisionsResponse {
  /** Whose list this is: the viewer's own, or (owners only) another person's, read-only. */
  person: { userId: string; name: string | null; self: boolean };
  /**
   * The companies the list covers, with their counts: the viewer's active
   * memberships, or for another person the companies the viewer owns where
   * that person is an active member.
   */
  companies: MyDecisionCompanyCount[];
  items: MyDecisionItem[];
  /** Owners: other people with decisions waiting in the companies the viewer owns. Empty otherwise. */
  people: MyDecisionsPerson[];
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
  // Fork (roadmap B2–B4): optional, so older payloads and fixtures still type. Types below `RoadmapResponse`.
  /** B2: where `department` comes from: the plan's own room, or (a release with none) its product's room. */
  departmentSource?: RoadmapRoomSource | null;
  /** B3: the dates the timeline draws; a date the release lacks comes from its tasks or is estimated. */
  schedule?: RoadmapSchedule;
  /** B4: a release's blocked tasks and what they wait for (roadmap list, readers of company-wide task lists only). */
  waiting?: RoadmapWaitingTasks;
  /** B4: the tasks that ship with a release, the first of them named (roadmap list, as `waiting`). */
  taskList?: RoadmapReleaseTasks;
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
  /**
   * Fork (roadmap B5): the same tasks named, per product, so each can be put
   * into a release. Only for readers of company-wide task lists, and only the
   * tasks the viewer may read; missing otherwise.
   */
  unassignedTasks?: RoadmapUnassignedProduct[];
}

// ---------------------------------------------------------------------------
// Fork (roadmap B2–B5, the owner's UX list of 2026-11-27): the roadmap shows
// the real releases. B2: a release with no room of its own shows its product's
// room. B3: a release that lacks a date gets one from its tasks; a guess is
// marked as an estimate. B4: each release names its blocked tasks and what
// they wait for. B5: open tasks with no release are named per product. All
// reads; the roadmap list applies task privacy to every task it reads.
// ---------------------------------------------------------------------------

/** B3: days of finished tasks an estimated target reads its pace from (fewer for a release that started later). */
export const ROADMAP_PACE_WINDOW_DAYS = 14;
/** B3: an estimated target is at most this many days after today. */
export const ROADMAP_ESTIMATE_MAX_DAYS = 365;
/** B4: at most this many blocked tasks are named per release. */
export const ROADMAP_WAITING_TASKS_PER_ITEM = 10;
/** B4: at most this many tasks of a release are named on its roadmap row. */
export const ROADMAP_RELEASE_TASKS_PER_ITEM = 10;
/**
 * B5: open tasks with no release are named this many at a time per product:
 * the first page in the roadmap list, the next ones from
 * `GET /companies/:companyId/roadmap/unassigned?projectId=&offset=`.
 */
export const ROADMAP_UNASSIGNED_TASKS_PER_PRODUCT = 25;
/** B5: the largest `offset` the page of open tasks with no release takes. */
export const ROADMAP_UNASSIGNED_OFFSET_MAX = 9999;

/** B2: `own` when the plan has a room, `product` when a release shows its product's room. */
export type RoadmapRoomSource = "own" | "product";

/**
 * B3: the plan's own start, else the day its first task started, else the day
 * its first task joined the release (never before the release was opened).
 * Cancelled tasks never count.
 */
export type RoadmapStartBasis = "stored" | "first_task_started" | "first_task_linked";

/**
 * B3: the plan's own target, else the day it was released, else an estimate:
 * from how fast this release's tasks were finished (`pace_release`), else its
 * product's tasks (`pace_product`; the product's releases share that pace one
 * after another, in version order), or today when no open task is left
 * (`no_open_tasks`). A blocked task that waits for a later date holds the
 * estimate until that day (`wait_until`).
 */
export type RoadmapTargetBasis = "stored" | "released" | "pace_release" | "pace_product" | "no_open_tasks" | "wait_until";

export interface RoadmapSchedulePace {
  /** Tasks finished per day over `windowDays`, two decimals. */
  tasksPerDay: number;
  windowDays: number;
  /** Open tasks the estimate covers. */
  openTasks: number;
  /** Whose pace it is: the release's own, or its product's. Older payloads lack it. */
  source?: "release" | "product";
  /** Product pace: open tasks of the product's earlier releases, counted before this one. */
  queuedOpenTasks?: number;
}

export interface RoadmapSchedule {
  /** YYYY-MM-DD; null when there is none. */
  startDate: string | null;
  startBasis: RoadmapStartBasis | null;
  /** A guess, shown as "tahmini" (estimated). */
  startEstimated: boolean;
  targetDate: string | null;
  targetBasis: RoadmapTargetBasis | null;
  targetEstimated: boolean;
  /** The pace behind an estimated target; null otherwise. */
  pace: RoadmapSchedulePace | null;
}

/** B4: who holds a task: its assignee. */
export interface RoadmapTaskHolder {
  kind: "agent" | "user";
  id: string;
  name: string | null;
}

/** B4: a blocked task of a release and what it waits for. */
export interface RoadmapWaitingTask {
  id: string;
  identifier: string | null;
  title: string;
  assigneeAgentName: string | null;
  wait: IssueWaitSummary | null;
  /** Who holds each task in `wait.blockers`, by its id; a blocker nobody holds is left out. */
  blockerHolders?: Record<string, RoadmapTaskHolder>;
}

/** B4: a task of a release, as its roadmap row names it. */
export interface RoadmapReleaseTask {
  id: string;
  identifier: string | null;
  title: string;
  status: string;
  priority: string | null;
  assigneeAgentName: string | null;
}

export interface RoadmapReleaseTasks {
  /** Tasks of the release the viewer may read, cancelled ones left out. */
  total: number;
  /** The first `ROADMAP_RELEASE_TASKS_PER_ITEM`: open tasks first (highest priority, then the oldest), then done ones. */
  tasks: RoadmapReleaseTask[];
}

export interface RoadmapWaitingTasks {
  /** Blocked tasks of the release that the viewer may read. */
  total: number;
  /** The first `ROADMAP_WAITING_TASKS_PER_ITEM` of them, the longest waiting first. */
  tasks: RoadmapWaitingTask[];
}

/** B5: an open task with no release. */
export interface RoadmapUnassignedTask {
  id: string;
  identifier: string | null;
  title: string;
  status: string;
  priority: string | null;
  assigneeAgentName: string | null;
  createdAt: string;
}

export interface RoadmapUnassignedProduct {
  projectId: string;
  projectName: string;
  /** The room that owns the product; null when no room does. */
  department: { id: string; key: string; name: string; color: string | null } | null;
  /** Open tasks of the product with no release that the viewer may read. */
  total: number;
  /** The first `ROADMAP_UNASSIGNED_TASKS_PER_PRODUCT` of them: the highest priority first, then the oldest. */
  tasks: RoadmapUnassignedTask[];
}

/** B5: `GET /companies/:companyId/roadmap/unassigned?projectId=&offset=`: the next open tasks of one product with no release. */
export interface RoadmapUnassignedPage {
  companyId: string;
  projectId: string;
  /** Open tasks of the product with no release that the viewer may read. */
  total: number;
  offset: number;
  /** At most `ROADMAP_UNASSIGNED_TASKS_PER_PRODUCT`, in the list's order. */
  tasks: RoadmapUnassignedTask[];
}

export interface CreativeBrief {
  goal?: string | null;
  audience?: string | null;
  message?: string | null;
  successMetric?: string | null;
  /**
   * Fork (design fix, 2026-12-03): what a screen's proposal is for (a fix of
   * the existing design or a design change). Server-owned: set when the
   * screen chat opens the proposal; an update of the brief keeps it.
   */
  intent?: DesignProposalIntent;
  /**
   * Fork (design fix): the screen picture an approved fix replaced, kept so
   * it stays in the screen's history. Server-owned, like `intent`.
   */
  replacedBaseline?: DesignReplacedBaseline;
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
  /**
   * Fork (creative sets): the newest version's set, when it is one: how many pictures, how many the deciders
   * marked `ok` or `fix`, and its first pictures for a thumbnail row.
   */
  latestVersionSet: {
    count: number;
    okCount: number;
    fixCount: number;
    first: Array<{ attachmentId: string; url: string; locale: string | null; label: string | null }>;
  } | null;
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
  /**
   * Fork (creative sets, owner 2026-12-04): the pictures of a set version in their order (an App Store
   * screenshot set: one per slot and language). Empty for a version with one picture (see `attachment`).
   */
  media: CreativeVersionMedia[];
}

/** Fork (creative sets): the deciders' own look at one picture of a set. */
export const CREATIVE_MEDIA_VERDICTS = ["ok", "fix"] as const;
export type CreativeMediaVerdict = (typeof CREATIVE_MEDIA_VERDICTS)[number];

/** Fork (creative sets): the most pictures one set version holds. */
export const CREATIVE_SET_MAX_MEDIA = 40;

/** Fork (creative sets): one picture of a set version. */
export interface CreativeVersionMedia {
  id: string;
  versionId: string;
  position: number;
  attachment: { id: string; contentType: string | null; url: string };
  /** Short name of the slot ("1", "Tek dokunuş"). */
  label: string | null;
  /** Store language (`en-GB`, `he`, `ar-SA`). */
  locale: string | null;
  /** Device size (`iphone-6.9`, `ipad-13`, `mac`). */
  device: string | null;
  /** What the picture shows and where its app screen comes from. */
  caption: string | null;
  /** `ok`, `fix`, or null while no decider looked at it. */
  verdict: CreativeMediaVerdict | null;
  verdictByName: string | null;
  verdictAt: string | null;
  /** True when `ok` came from the same picture of the previous version. */
  verdictCarried: boolean;
  /** Comments on this picture. */
  commentCount: number;
}

export interface CreativeComment {
  id: string;
  versionId: string | null;
  /** Fork (creative sets): the picture of a set the comment is about; its pin is on that picture. */
  mediaId: string | null;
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
  /**
   * The open proposal (brief to revision), when the reader may read its task.
   * Fork (design fix): `intent` is optional so older fixtures still type; null for a proposal made before intents.
   */
  openProposal: { id: string; issueId: string; title: string; stage: CreativeStage; intent?: DesignProposalIntent | null } | null;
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

/**
 * Fork (design fix, owner 2026-12-03): what a screen's proposal is for.
 * `fix` brings the screen back to its intended design (something is broken);
 * `change` is a new design. A message that opens a proposal chooses it
 * (default `fix`); a message that joins an open proposal does not change it.
 * A rejected fix stays open for the next revision; a rejected change may
 * close. Every design card needs a reason to be rejected.
 */
export const DESIGN_PROPOSAL_INTENTS = ["fix", "change"] as const;
export type DesignProposalIntent = (typeof DESIGN_PROPOSAL_INTENTS)[number];
/** The intent a screen chat message opens a proposal with when it names none. */
export const DEFAULT_DESIGN_PROPOSAL_INTENT: DesignProposalIntent = "fix";

/**
 * A proposal's intent read from its brief. Null for a proposal opened before
 * intents existed (or a piece that is no screen proposal): the server keeps
 * the old rules for those, as for a `change`.
 */
export function designProposalIntentOf(brief: unknown): DesignProposalIntent | null {
  if (!brief || typeof brief !== "object") return null;
  const value = (brief as Record<string, unknown>).intent;
  return value === "fix" || value === "change" ? value : null;
}

/** Fork (design fix): the screen picture an approved fix replaced (`CreativeBrief.replacedBaseline`). */
export interface DesignReplacedBaseline {
  attachmentId: string;
  /** The replaced picture's stored label, as it was. */
  versionLabel: string | null;
  replacedAt: string;
}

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
  // Fork (design fix, 2026-12-03): an agent may not close an open fix; a design card needs a reason to be rejected.
  "design_fix_open",
  "design_reject_reason_required",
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
  /**
   * Stable list key: the version id, `baseline` for the stored current
   * picture, or `replaced:<proposal id>` for a picture an approved fix replaced.
   */
  key: string;
  /**
   * `version`: a version of one of the screen's proposals; `baseline`: the
   * screen's stored current picture when it is no listed version (the picture
   * registered from the app); `replaced` (fork, design fix): an earlier current
   * picture that an approved fix replaced, kept in the history.
   */
  kind: "version" | "baseline" | "replaced";
  /** The proposal the version belongs to; `ordinal` counts the screen's proposals from 1, oldest first. */
  proposal: {
    id: string;
    issueId: string;
    identifier: string | null;
    title: string;
    stage: CreativeStage;
    ordinal: number;
    /** Fork (design fix): `fix` or `change`; null for a proposal made before intents. Optional for older fixtures. */
    intent?: DesignProposalIntent | null;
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
  /**
   * Fork (design fix): the screen's current design: the stored current
   * picture, which an approved fix overwrites. Optional for older fixtures.
   */
  isCurrent?: boolean;
  /** Fork (design fix): the reason the decider gave with the card's answer, when there is one. */
  decisionNote?: string | null;
  /** Fork (design fix): who answered the version's card, when a person did. */
  decidedByName?: string | null;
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
  /**
   * Fork (design fix): what a proposal this message opens is for; default
   * `fix`. Ignored when the message joins an open proposal.
   */
  intent: z.enum(DESIGN_PROPOSAL_INTENTS).optional(),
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

/**
 * Fork (owner decision 2026-12-03): who one of the room's agents reports to, changed on the room
 * (`PUT /departments/:id/agents/:agentId/manager`). An agent of a room reports to an agent of the same room;
 * the room's manager agent (`leadAgentId`) reports to another active room's manager agent or to nobody (null).
 */
export const setDepartmentAgentManagerSchema = z.object({ reportsTo: z.string().uuid().nullable() });
export type SetDepartmentAgentManager = z.infer<typeof setDepartmentAgentManagerSchema>;

/** Why a manager is refused for an agent of a room (422 with `code`), see `setDepartmentAgentManagerSchema`. */
export const ROOM_MANAGER_RULE_CODES = [
  "room_agent_manager_outside_room",
  "room_agent_manager_required",
  "room_lead_manager_not_lead",
] as const;
export type RoomManagerRuleCode = (typeof ROOM_MANAGER_RULE_CODES)[number];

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

/**
 * Fork (release-work), owner 2026-11-30: how far a release has rolled out over a fleet ("45/45" nodes), kept in
 * `metadata.rollout` by the agent that rolls it out (NodeOps for VPN-Node). `checkedAt` is the time of that agent's
 * own read of the fleet; `source` names where the count comes from (a task key).
 */
export const releaseRolloutSchema = z
  .object({
    done: z.number().int().min(0).max(100_000),
    total: z.number().int().min(1).max(100_000),
    checkedAt: z.string().datetime({ offset: true }).nullable().optional(),
    source: z.string().trim().max(80).nullable().optional(),
  })
  .strict()
  .refine((value) => value.done <= value.total, { message: "done cannot be more than total", path: ["done"] });
export type ReleaseRollout = z.infer<typeof releaseRolloutSchema>;

/** The rollout stored on a release, or null when it has none (or what is stored does not read as one). */
export function releaseRollout(metadata: Record<string, unknown> | null | undefined): ReleaseRollout | null {
  const parsed = releaseRolloutSchema.safeParse(metadata?.rollout);
  return parsed.success ? parsed.data : null;
}

/**
 * Fork (release-work), 2026-11-30: checks shared by create and update: a stored `metadata.rollout` must read as a
 * rollout (null clears it), and only a release has a release day (`releasedOn`).
 */
function refineRoadmapItemFields(
  value: { metadata?: Record<string, unknown>; releasedOn?: string },
  ctx: z.RefinementCtx,
  kind: RoadmapItemKind | null,
) {
  const rollout = value.metadata?.rollout;
  if (rollout !== undefined && rollout !== null) {
    const parsed = releaseRolloutSchema.safeParse(rollout);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["metadata", "rollout", ...issue.path], message: issue.message });
      }
    }
  }
  if (value.releasedOn !== undefined && kind === "campaign") {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["releasedOn"], message: "Only a release has a release day" });
  }
}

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
  /**
   * Fork (release-work), 2026-11-30: the day a released release went out, for history filled in by hand (a person
   * only; agents mark a release released on the day it ships). Needs status `released`; never a future day.
   */
  releasedOn: isoDateSchema.optional(),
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
    refineRoadmapItemFields(value, ctx, value.kind);
  });
export type CreateRoadmapItem = z.infer<typeof createRoadmapItemSchema>;

export const updateRoadmapItemSchema = z
  .object({ ...roadmapItemFields, title: roadmapItemFields.title.optional(), archived: z.boolean().optional() })
  .strict()
  .superRefine((value, ctx) => refineRoadmapItemFields(value, ctx, null));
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

/** Fork (creative sets): one picture of a set version, in the order of the list. */
export const creativeVersionMediaInputSchema = z.object({
  attachmentId: z.string().uuid(),
  label: z.string().trim().max(80).nullable().optional(),
  locale: z.string().trim().max(20).nullable().optional(),
  device: z.string().trim().max(40).nullable().optional(),
  caption: z.string().trim().max(300).nullable().optional(),
});
export type CreativeVersionMediaInput = z.infer<typeof creativeVersionMediaInputSchema>;

export const createCreativeVersionSchema = z.object({
  attachmentId: z.string().uuid().nullable().optional(),
  /**
   * Fork (creative sets, owner 2026-12-04): a set version's pictures (2 to 40, each an attachment of the task,
   * no picture twice). The first one is the version's picture (`attachmentId`; when sent, it must be the first).
   */
  media: z.array(creativeVersionMediaInputSchema).min(2).max(CREATIVE_SET_MAX_MEDIA).optional(),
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
  /** Fork (creative sets): the picture of a set the comment is about (its version is then `versionId`). */
  mediaId: z.string().uuid().nullable().optional(),
  mediaTimeSec: z.number().int().min(0).max(36_000).nullable().optional(),
  pinX: z.number().min(0).max(1).nullable().optional(),
  pinY: z.number().min(0).max(1).nullable().optional(),
});
export type CreateCreativeComment = z.infer<typeof createCreativeCommentSchema>;

/**
 * Fork (creative sets): a decider's look at one picture of a set (`PUT /creative-version-media/:id/verdict`).
 * `null` clears it. A `note` is stored as a comment on that picture (with its pin when sent).
 */
export const setCreativeMediaVerdictSchema = z.object({
  verdict: z.enum(CREATIVE_MEDIA_VERDICTS).nullable(),
  note: z.string().trim().min(1).max(4000).optional(),
  pinX: z.number().min(0).max(1).nullable().optional(),
  pinY: z.number().min(0).max(1).nullable().optional(),
});
export type SetCreativeMediaVerdict = z.infer<typeof setCreativeMediaVerdictSchema>;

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
  /**
   * The people who decide: the room's deciders, or the owners when the room has none. Fork (2026-12-03, one
   * rule): a type no room holds (`unrouted`) is decided by the owners too.
   */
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
 * "Kim neye karar verir": one row per decision type, by the one rule the
 * server routes a question with (departments.resolveRoutingTarget): the
 * Sorumlu people of the room that holds the type decide; deciders who left
 * the company or cannot decide are skipped; a room with no decider left, and
 * a type no room holds, send their decisions to the owners.
 */
export function describeDecisionRouting(input: {
  categoryRooms: Partial<Record<DecisionCategory, DecisionRoutingRoomInput | null>>;
  owners: readonly DecisionCenterPerson[];
}): DecisionRoutingRow[] {
  return DECISION_CATEGORIES.map((category) => {
    const room = input.categoryRooms[category] ?? null;
    if (!room) {
      return { category, department: null, deciders: input.owners.map((owner) => ({ ...owner })), decidedBy: "unrouted" as const };
    }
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
  /**
   * Fork (owner decision 2026-12-03): the active rooms the viewer may change. Owners and admins: every room. A
   * room's Sorumlu (an active decider who is not a viewer): that room, for its name, description and colour, its
   * manager agent, its agents and products that are in no other room, who its agents report to, and its rules.
   * Opening, archiving and ordering rooms, its people, its decision types and taking an agent or a product from
   * another room stay with owners and admins (`canManage`).
   */
  manageableRoomIds: string[];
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

// ---------------------------------------------------------------------------
// Fork (decision detail, UI tour B4 and B7): one decision with where it came
// from, how it got here, similar decisions and the room's standing rules
// (GET /companies/:companyId/decision-center/items/:subjectKind/:subjectId).
// ---------------------------------------------------------------------------

/** Similar decisions: the same room and type, asked in this many days. */
export const DECISION_DETAIL_SIMILAR_DAYS = 60;
/** At most this many similar decisions. */
export const DECISION_DETAIL_SIMILAR_LIMIT = 3;
/** The newest human comments of the task the detail shows. */
export const DECISION_DETAIL_COMMENT_LIMIT = 5;
/** B7: this many approvals in a row (the viewer's newest answers of a room and type) suggest leaving the type to the room. */
export const DECISION_DELEGATION_STREAK = 5;

/**
 * B7: decision types never offered to a room, whatever the viewer answered
 * before: money (budget, pricing), privacy and access stay with the people
 * who decide them.
 */
export const DECISION_DELEGATION_EXCLUDED_CATEGORIES: readonly DecisionCategory[] = [
  "budget",
  "pricing",
  "legal_privacy",
  "access_security",
];

/**
 * B7: words (lower case, Turkish and English) that mark a question or task
 * about a store submission, a release or a device test; those decisions stay
 * with the owner too. A word too many only hides a suggestion, never shows one.
 */
export const DECISION_DELEGATION_EXCLUDED_TOPIC_WORDS: readonly string[] = [
  // Store submission
  "mağaza",
  "app store",
  "app review",
  "play store",
  "google play",
  "testflight",
  "store submission",
  "submit for review",
  // Release
  "yayın",
  "sürüm",
  "canlıya",
  "release",
  "publish",
  "go live",
  "go-live",
  // Deploys to production count as a release.
  "deploy",
  "production",
  "prod'a",
  "prod’a",
  // Device tests
  "cihaz",
  "device test",
  "on device",
  "on-device",
  "real device",
];

/**
 * B7: the texts a decision's topic is read from: its question, its task's
 * title and its card's proposal and both outcomes. A vague question whose card
 * says "App Store'a gönderilir" is still a store submission.
 */
export function decisionDelegationTexts(input: {
  question?: string | null;
  taskTitle?: string | null;
  card?: Pick<DecisionCard, "question" | "what" | "ifYes" | "ifNo"> | null;
}): Array<string | null> {
  return [
    input.question ?? null,
    input.card?.question ?? null,
    input.taskTitle ?? null,
    input.card?.what ?? null,
    input.card?.ifYes ?? null,
    input.card?.ifNo ?? null,
  ];
}

/** Endings with no answer from anyone: the card was withdrawn, replaced or ran out of time. */
export function decisionClosedWithoutAnswer(outcome: DecisionRouteOutcome | null | undefined): boolean {
  return outcome === "cancelled" || outcome === "expired";
}

/** B7: true when a decision of this type, or with this question or task, is never offered to a room. */
export function decisionDelegationExcluded(input: {
  category: string | null | undefined;
  texts: ReadonlyArray<string | null | undefined>;
}): boolean {
  if (!input.category || (DECISION_DELEGATION_EXCLUDED_CATEGORIES as readonly string[]).includes(input.category)) {
    return true;
  }
  return input.texts.some((text) => {
    if (!text) return false;
    // Both case foldings: Turkish ("İ" → "i") and English ("I" → "i").
    const folded = [text.toLocaleLowerCase("tr-TR"), text.toLowerCase()];
    return DECISION_DELEGATION_EXCLUDED_TOPIC_WORDS.some((word) => folded.some((value) => value.includes(word)));
  });
}

/** B7: the viewer's newest answers of a room and type (newest first) are all approvals, and there are enough of them. */
export function isDecisionDelegationStreak(outcomes: ReadonlyArray<DecisionRouteOutcome | null>): boolean {
  return (
    outcomes.length >= DECISION_DELEGATION_STREAK
    && outcomes.slice(0, DECISION_DELEGATION_STREAK).every((outcome) => outcome === "approved")
  );
}

/** A person or an agent named on the detail. */
export interface DecisionDetailPerson {
  kind: "user" | "agent";
  id: string;
  name: string | null;
}

export interface DecisionDetailTaskRef {
  id: string;
  identifier: string | null;
  title: string;
  status: string;
}

export interface DecisionDetailRoom {
  id: string;
  key: string;
  name: string;
  color: string | null;
}

/**
 * What was chosen on a card whose answer is more than yes or no. Labels are
 * the card's own text; the UI words the rest in the viewer's language.
 */
export interface DecisionDetailAnswer {
  /** `ask_user_questions`: per question, the chosen options' labels and any typed answer. */
  choices?: Array<{ question: string | null; labels: string[]; otherText: string | null }>;
  /** `request_item_verdicts`: per item, its label, the verdict and the reason given. */
  verdicts?: Array<{ label: string; verdict: "approve" | "reject" | "defer"; reason: string | null }>;
}

/** How an answered (or closed) decision ended. */
export interface DecisionDetailOutcome {
  /** `decision_routes.outcome`, read from the question or approval when the row has none. */
  outcome: DecisionRouteOutcome;
  /** Who answered; for `cancelled` and `expired` (decisionClosedWithoutAnswer), who closed it, if anyone. */
  answeredBy: DecisionDetailPerson | null;
  answeredAt: string | null;
  /** The note given with the answer (a reason, a request for changes, why it closed). */
  note: string | null;
  /** What was chosen, for question and item-list cards. */
  answer: DecisionDetailAnswer | null;
}

/** "Bu karar nereden geldi": ids and titles only. */
export interface DecisionDetailOrigin {
  task: (DecisionDetailTaskRef & { project: { id: string; name: string } | null }) | null;
  /** The task's parent, when the viewer may read it. */
  parentTask: DecisionDetailTaskRef | null;
  /** The release and the campaign the task is in (at most one of each). */
  roadmapItems: Array<{ id: string; kind: RoadmapItemKind; title: string; label: string | null; status: string }>;
  /** The creative piece or design proposal the task is, with its product screen. */
  creative: {
    id: string;
    kind: CreativeItemKind;
    stage: CreativeStage;
    designScreen: { id: string; name: string; projectId: string } | null;
    /** The version this decision asks or asked about (its card), so the page shows that one. */
    decidedVersion: { id: string; versionNumber: number } | null;
  } | null;
  /** The agent that asked. */
  preparedBy: { id: string; name: string } | null;
  /** That agent's room and the room's lead agent. */
  preparedByRoom: DecisionDetailRoom | null;
  roomLead: { id: string; name: string } | null;
}

export const DECISION_TIMELINE_KINDS = [
  "task_created",
  "task_assigned",
  "card_opened",
  "earlier_decision",
  /** The time to answer (`decision_routes.deadlineAt`) ran out before an answer came. */
  "deadline_passed",
  "escalated",
  "answered",
  /** The card closed without an answer (withdrawn, replaced or expired). */
  "closed",
] as const;
export type DecisionTimelineKind = (typeof DECISION_TIMELINE_KINDS)[number];

/** "Nasıl buraya geldi": one step, oldest first. */
export interface DecisionTimelineEntry {
  kind: DecisionTimelineKind;
  at: string;
  /** Who did it: the task's creator, who assigned it, the agent that asked, who answered. */
  actor: DecisionDetailPerson | null;
  /** `task_assigned`: the new assignee (null: nobody). */
  assignee?: DecisionDetailPerson | null;
  /** `earlier_decision`: an earlier decision on the same task and how it ended (null while open). */
  decision?: {
    subjectKind: DecisionSubjectKind;
    subjectId: string;
    question: string | null;
    outcome: DecisionRouteOutcome | null;
    note: string | null;
    answer: DecisionDetailAnswer | null;
  };
  /** `answered` and `closed`: how this decision ended. */
  outcome?: DecisionRouteOutcome;
}

/** "Benzer kararlar": an answered decision of the same room and type. */
export interface DecisionDetailSimilar {
  subjectKind: DecisionSubjectKind;
  subjectId: string;
  question: string | null;
  outcome: DecisionRouteOutcome;
  answeredByName: string | null;
  answeredAt: string | null;
  note: string | null;
  answer: DecisionDetailAnswer | null;
  createdAt: string;
  issue: { id: string; identifier: string | null; title: string } | null;
}

/** A person's comment on the task (agent messages and run output are never listed). */
export interface DecisionDetailComment {
  id: string;
  authorName: string | null;
  createdAt: string;
  body: string;
}

export interface DecisionDetailTechnical {
  routeId: string | null;
  subjectKind: DecisionSubjectKind;
  subjectId: string;
  /** Interaction kind, or the approval type. */
  type: string;
  status: string;
  urgency: DecisionUrgency;
  createdAt: string;
  deadlineAt: string | null;
  escalationLevel: number;
  escalatedAt: string | null;
  deciders: DecisionCenterPerson[];
  /** The card's technical part, as the agent wrote it. */
  cardDetails: string | null;
}

/**
 * B7: the viewer approved their newest DECISION_DELEGATION_STREAK decisions
 * of this room and type (asked in the last 90 days, leaving out those that
 * could never be left to a room), may write the room's standing rules, and
 * wrote none since; never for DECISION_DELEGATION_EXCLUDED_CATEGORIES or a
 * question, task or card about a store submission, a release or a device test.
 */
export interface DecisionDelegationHint {
  room: DecisionDetailRoom;
  category: DecisionCategory;
  approvedInARow: number;
  /** When the oldest and the newest of those approvals were given: "Şimdi değil" holds until a new run starts after `streakEndsAt`. */
  streakStartsAt: string;
  streakEndsAt: string;
}

export interface DecisionDetail {
  companyId: string;
  subject: { kind: DecisionSubjectKind; id: string; type: string; status: string };
  /** The card's question, else the question's title or the approval's title. */
  question: string | null;
  /** The question's or approval's own summary, for decisions without a card. */
  summary: string | null;
  category: DecisionCategory | null;
  room: DecisionDetailRoom | null;
  urgency: DecisionUrgency;
  /** The person or agent an unrouted question is addressed to (routed ones wait for `technicalDetails.deciders`). */
  addressee: DecisionDetailPerson | null;
  /** The Decision Center item while the decision is open (null once answered). */
  item: DecisionCenterItem | null;
  /** The routed card, also for answered decisions. */
  card: DecisionCard | null;
  /** Null while open. */
  outcome: DecisionDetailOutcome | null;
  origin: DecisionDetailOrigin;
  timeline: DecisionTimelineEntry[];
  similar: DecisionDetailSimilar[];
  /** The room's active standing rules (text only), oldest first. */
  standingRules: Array<{ id: string; body: string }>;
  /** The task's newest human comments, newest first. */
  comments: DecisionDetailComment[];
  technicalDetails: DecisionDetailTechnical;
  delegationHint: DecisionDelegationHint | null;
}

// ---------------------------------------------------------------------------
// Fork (UI tour B5, history-and-integration): "Verdiğim kararlar" (the
// decisions a person gave) and "Takipte" (what happened to the work since),
// GET /companies/:companyId/decision-center?view=history&days=30.
// ---------------------------------------------------------------------------

/** The window the history reads when none is asked for, and the longest one (days). */
export const DECISION_HISTORY_DEFAULT_DAYS = 30;
export const DECISION_HISTORY_MAX_DAYS = 90;
/** An open task that has not moved for more than this many hours since the decision is idle ("Hareket yok"). */
export const DECISION_FOLLOW_UP_IDLE_HOURS = 24;
/**
 * At most this many rows of each source are read, newest first: the questions
 * the person resolved, the approvals they decided, and the approvals open
 * again or decided again since their decision.
 */
export const DECISION_HISTORY_LIMIT = 300;

/**
 * How a decision the person gave ended. A question they cancelled ("Cancel
 * question") is `cancelled`; answers a card closed without anyone's choice
 * (replaced, expired) are not the person's decisions and are not listed.
 */
export const DECISION_HISTORY_OUTCOMES = ["approved", "rejected", "changes_requested", "answered", "cancelled"] as const;
export type DecisionHistoryOutcome = (typeof DECISION_HISTORY_OUTCOMES)[number];

/**
 * "Sonra ne oldu": what happened to the decision's task since, judged in this
 * order: `done` and `cancelled` (the task closed); `asked_again` (a card asked
 * after the answer waits on the same task, or the approval itself is open
 * again after a request for changes); `waiting_decision` (an older open card,
 * or one asked in parallel, waits on the task: the next move is a person's);
 * `waiting` (the task is blocked; `waitReason` says on what); `idle` (open, no
 * movement for more than DECISION_FOLLOW_UP_IDLE_HOURS); `started` (in
 * progress or in review, or a run started after the answer); `not_started`
 * (open, moved lately, not started); `no_task` (no task the viewer may read).
 */
export const DECISION_FOLLOW_UP_STATES = [
  "done",
  "cancelled",
  "asked_again",
  "waiting_decision",
  "waiting",
  "idle",
  "started",
  "not_started",
  "no_task",
] as const;
export type DecisionFollowUpState = (typeof DECISION_FOLLOW_UP_STATES)[number];

/** The decision's task as the history names it. */
export interface DecisionHistoryTask {
  id: string;
  identifier: string | null;
  title: string;
  status: string;
  assignee: { kind: "agent" | "user"; id: string; name: string | null } | null;
}

/** A decision the person gave in the window, with what happened to its work since. */
export interface DecisionHistoryItem {
  subjectKind: DecisionSubjectKind;
  subjectId: string;
  /** Interaction kind, or the approval type (a card without a question is titled by it). */
  kind: string;
  /** The card's question, else the question's title, else a board approval's title. */
  question: string | null;
  outcome: DecisionHistoryOutcome;
  answeredAt: string;
  /**
   * The note given with the answer (a reason, a request for changes); null when
   * the approval was resubmitted or decided again since (the note went with it).
   */
  note: string | null;
  /** The room the decision was routed to; null when it was not routed. */
  room: DecisionDetailRoom | null;
  category: DecisionCategory | null;
  task: DecisionHistoryTask | null;
  /**
   * "Oda yöneticisine sor": the lead agent of the room that does the work (the
   * room the task's assignee works in), else of the decision's room.
   */
  roomLead: { id: string; name: string; roomName: string } | null;
  /**
   * The newest of the task's last update, its newest comment and its newest run
   * start (comments and runs since the window began; older movement never moves
   * the clock, which starts at the answer).
   */
  lastActivityAt: string | null;
  /** Whole hours since the task last moved, counted from the answer when it has not moved since; null without a task. */
  idleHours: number | null;
  /**
   * The task is open, no open card waits on it, it does not wait for a date still
   * to come, and it has not moved for more than DECISION_FOLLOW_UP_IDLE_HOURS.
   */
  idle: boolean;
  /** What a blocked task waits for, in its own plain sentence. */
  waitReason: { kind: string; note: string } | null;
  /**
   * The open card the work waits on: the newest on the same task asked after this
   * answer (`asked_again`), else the newest older one (`waiting_decision`); for an
   * approval open again after a request for changes, the approval itself.
   */
  nextDecision: { subjectKind: DecisionSubjectKind; subjectId: string; question: string | null } | null;
  followUp: DecisionFollowUpState;
}

export interface DecisionHistoryResponse {
  companyId: string;
  view: "history";
  days: number;
  /** The window's start. */
  since: string;
  /** Newest answer first. */
  items: DecisionHistoryItem[];
  summary: {
    /**
     * Tasks of the person's approvals in the window that are not finished yet, each task once,
     * while their newest decision on the task is the approval (`decisionFollowUps`).
     */
    openApproved: number;
    /** Those of them that are idle (no movement for more than DECISION_FOLLOW_UP_IDLE_HOURS). */
    idleOver24h: number;
  };
  /**
   * A source held more than DECISION_HISTORY_LIMIT rows: the list keeps only the
   * answers after the latest cut-off, so it is whole from there on and the oldest
   * were left out.
   */
  truncated: boolean;
}

/** The terminal task statuses: the work is finished or dropped. */
const DECISION_FOLLOW_UP_CLOSED_STATUSES: readonly string[] = ["done", "cancelled"];

/**
 * "Takipte": the person's approvals whose task is not finished yet, each task
 * once: the idle ones first, then by hours without movement, the longest first
 * (work waiting on an open card is not idle). A task counts only when the
 * person's newest decision on it is an approval: after a later "no" or "change
 * it" on the same task (a new version rejected), the older approval is not
 * work to follow. `items` are newest answer first, as the history sends them.
 */
export function decisionFollowUps<
  T extends Pick<DecisionHistoryItem, "outcome" | "task" | "idle" | "idleHours" | "answeredAt">,
>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  const open: T[] = [];
  for (const item of items) {
    if (!item.task || seen.has(item.task.id)) continue;
    // The newest decision on the task decides, whatever its outcome.
    seen.add(item.task.id);
    if (item.outcome !== "approved" || DECISION_FOLLOW_UP_CLOSED_STATUSES.includes(item.task.status)) continue;
    open.push(item);
  }
  return open.sort(
    (a, b) =>
      Number(b.idle) - Number(a.idle)
      || (b.idleHours ?? -1) - (a.idleHours ?? -1)
      || Date.parse(a.answeredAt) - Date.parse(b.answeredAt),
  );
}
