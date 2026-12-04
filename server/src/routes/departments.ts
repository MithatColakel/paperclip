/**
 * Fork: departments, the Decision Center, the roadmap (releases and campaigns),
 * creative and design items, performance numbers, product design screens and
 * the organization preset. Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md.
 *
 *   GET    /companies/:companyId/departments                 member: rooms with people, agents, projects, stats
 *   POST   /companies/:companyId/departments                 owner/admin (key made from the name when left out)
 *   POST   /companies/:companyId/departments/setup           owner/admin: apply an organization preset
 *   GET    /companies/:companyId/departments/setup-preview?preset=
 *                                                            board user: what applying a preset would do (room setup)
 *   GET    /companies/:companyId/departments/settings        board user: who decides each type, owners, fixed answer
 *                                                            times, archived rooms, `canManage` (room setup)
 *   PUT    /companies/:companyId/departments/order           owner/admin: order of the active rooms (room setup)
 *   GET    /organization-presets                             any signed-in actor
 *   PATCH  /departments/:id                                  owner/admin (`archived: true` only for an empty room)
 *   PUT    /departments/:id/categories                       owner/admin: the decision types a room decides (room setup)
 *   GET    /departments/:id/archive-blockers                 owner/admin: what the room still holds, read-only (room setup)
 *   POST   /departments/:id/archive                          owner/admin: archive an empty room, or `force` (room setup)
 *   GET    /departments/:id/open-work                        member or agent with company-wide read access: open tasks
 *                                                            by priority, the first few
 *   GET    /departments/:id/flow-waits?limit=                member or agent with company-wide read access: the room's
 *                                                            unassigned tasks and the build tasks its coordinator has
 *                                                            held for over a day (flow-waits); `limit` 1–50 names more
 *                                                            of each list than the default five
 *   GET    /companies/:companyId/flow-waits                  member or agent with company-wide read access: the same
 *                                                            for every room, each task once
 *   PUT    /departments/:id/members | agents | projects      owner/admin
 *   PUT    /companies/:companyId/decision-category-routes    owner/admin
 *   POST   /departments/:id/standing-rules                   owner/admin or a decider of the room
 *   PATCH  /department-standing-rules/:id                    owner/admin or a decider of the room
 *   GET    /companies/:companyId/decision-center?view=mine|all   board user (`issueId`: one task's questions only)
 *   GET    /companies/:companyId/decision-center?view=history&days=30
 *                                                            board user: the decisions they gave in the last 1–90 days
 *                                                            and what happened to the work since (read-only)
 *   GET    /companies/:companyId/roadmap?kind=&projectId=&include=tasks&tz=
 *                                                            member or agent; with `include=tasks`, readers of
 *                                                            company-wide task lists also get each release's tasks and
 *                                                            blocked tasks and the open tasks with no release, named
 *                                                            (only tasks they may read; roadmap B4–B5); `tz` (IANA
 *                                                            name) counts the estimated days in the viewer's zone
 *   GET    /companies/:companyId/roadmap/unassigned?projectId=&offset=
 *                                                            readers of company-wide task lists: the next open tasks
 *                                                            of one product with no release (roadmap B5, read-only)
 *   GET    /release-templates                                any signed-in actor
 *   POST   /companies/:companyId/roadmap-items               board or agent
 *   GET    /roadmap-items/:id                                member or agent with company-wide read access: tasks it may
 *                                                            read and their open decisions
 *   PATCH  /roadmap-items/:id                                board or agent
 *   GET    /issues/:id/roadmap-items                         member or agent who may read the task
 *   PUT    /issues/:id/roadmap-item                          board or agent that may read (else 404) and change (else 403)
 *                                                            the task (with the task's summary)
 *   GET    /issues/:id/decision-outcomes                     member or agent who may read the task: how its routed decisions ended
 *   GET    /companies/:companyId/creative-items?kind=&stage=&sourceItemId=&projectId=&closedWithinDays=
 *                                                            member or agent with company-wide read access
 *   POST   /companies/:companyId/creative-items              board or agent that may change the task
 *   GET    /creative-items/:id                               member or agent that may read the task: context, versions, comments
 *   PATCH  /creative-items/:id                               board or agent that may change the task (closing a piece
 *                                                            withdraws its version cards that still wait)
 *   POST   /creative-items/:id/versions                      board or agent that may change the task
 *   PATCH  /creative-versions/:id                            board or agent that may change the task
 *   POST   /creative-items/:id/comments                      anyone who may comment on the task
 *   POST   /companies/:companyId/performance-metrics         board or agent
 *   GET    /companies/:companyId/performance-metrics?subjectKind=&subjectId=
 *   GET    /projects/:id/design-screens                      member or agent who may read the product, with company-wide
 *                                                            read access; with the product's roles and deciders, and what
 *                                                            each screen shows (live picture, newest revision, status)
 *   POST   /companies/:companyId/design-screens              board user, or the product's designer agent (else 403
 *                                                            `design_screen_write_denied`)
 *   PATCH  /design-screens/:id                               board user, or the product's designer agent
 *   Fork (design revisions, plan §7.12, §7.14):
 *   PUT    /projects/:id/design-roles                        owner/admin: designer, builder, decision type, design site
 *   GET    /design-screens/:id                               as the product's screen list: every revision, the chat, the
 *                                                            proposals and the open proposal (404 for an archived screen)
 *   POST   /design-screens/:id/comments                      board user or agent (low-trust 403): finds the screen's open
 *                                                            proposal or opens one for the designer, and wakes the designer;
 *                                                            an open proposal whose task was closed is cancelled and a new
 *                                                            one opens; one the caller may not read answers 403
 *   GET    /issues/:id/creative-item                         member or agent who may read the task: the piece it is
 *   POST   /creative-items/:id/build-task                    owner/admin or a decider of the design: opens the build task
 *                                                            of an approved design once
 *   POST   /creative-items/:id/versions also takes `decisionCard`: the version's routed card is made in the same call.
 *
 * Every `:id` and `:companyId` is checked to be a UUID before the database is
 * asked (task routes also take a task key such as TES-12); a malformed or
 * unknown id answers 404 `{ code: "not_found" }`, a malformed id filter 400.
 *
 * Reads that name tasks across a room, a release or the company (open work,
 * waits, a release's detail, the creative board, design proposals) keep
 * upstream's company-wide boundary (departments-read-boundary.ts): a key
 * scoped to one task or test gets 403 `scoped_key_denied`, and a caller
 * outside `company_scope:read` (a low-trust agent) 403
 * `task_list_access_denied` (`flow_waits_access_denied` on the waits).
 *
 * Creative pieces, design proposals and a room's open work are tasks, so they
 * follow upstream task privacy: a task the caller may not read is left out of
 * lists and answers 404 like a missing piece. Changing a piece needs the task
 * write the issue routes ask for (403 `issue_write_denied`), and from `final`
 * on a piece moves only by its deciders, a company owner or admin, or the
 * agent doing its task (403 `creative_stage_deciders_only`); that agent moves
 * it into `final`, `live` or `measuring` from any other stage only after a
 * person approved its newest version (403 `creative_stage_needs_approval`).
 * Fork (design fix): no agent moves an open design fix (`brief.intent: fix`)
 * that has a version into a closed stage (403 `design_fix_open`); a person
 * cancels it.
 */
import { Router, type Request } from "express";
import { eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { agents, projects } from "@paperclipai/db";
import {
  CAMPAIGN_CHECKLIST_TEMPLATE,
  CREATIVE_CLOSED_STAGES,
  CREATIVE_ITEM_KINDS,
  CREATIVE_STAGES,
  DEFAULT_ORGANIZATION_PRESET,
  DEPARTMENT_FLOW_WAIT_MAX_LIMIT,
  ORGANIZATION_PRESETS,
  PERFORMANCE_SUBJECT_KINDS,
  RELEASE_CHECKLIST_TEMPLATES,
  ROADMAP_ITEM_KINDS,
  ROADMAP_UNASSIGNED_OFFSET_MAX, // Fork (roadmap B5)
  applyOrganizationPresetSchema,
  archiveDepartmentSchema,
  hasArchiveBlockers,
  reorderDepartmentsSchema,
  setDepartmentCategoriesSchema,
  type DepartmentArchiveResult,
  createCreativeCommentSchema,
  setCreativeMediaVerdictSchema,
  createCreativeItemSchema,
  createCreativeVersionSchema,
  createDepartmentSchema,
  createDepartmentStandingRuleSchema,
  createDesignScreenSchema,
  createRoadmapItemSchema,
  recordPerformanceMetricsSchema,
  setDecisionCategoryRoutesSchema,
  setDepartmentAgentManagerSchema,
  setDepartmentAgentsSchema,
  setDepartmentMembersSchema,
  setDepartmentProjectsSchema,
  setIssueRoadmapItemSchema,
  updateCreativeItemSchema,
  updateCreativeVersionSchema,
  updateDepartmentSchema,
  updateDepartmentStandingRuleSchema,
  updateDesignScreenSchema,
  updateRoadmapItemSchema,
  // Fork (design revisions): product roles and the screen chat.
  createDesignScreenCommentSchema,
  setProjectDesignRolesSchema,
  type DecisionCategory,
  type DesignBuildTaskResult,
  type IssueCreativeItem,
  type CreativeItemKind,
  type CreativeStage,
  type UpdateDepartment,
  type IssueDecisionOutcomesResponse,
  type PerformanceSubjectKind,
  type RoadmapItemDetail,
  type RoadmapItemKind,
} from "@paperclipai/shared";
import { badRequest, conflict, forbidden, notFound, unauthorized, unprocessable } from "../errors.js";
import { logger } from "../middleware/logger.js";
import { validate } from "../middleware/validate.js";
import { accessService } from "../services/access.js";
import { authorizationDeniedDetails, issueReadSqlCondition } from "../services/authorization.js";
import { agentService, heartbeatService, issueService, logActivity } from "../services/index.js";
import type { PluginWorkerManager } from "../services/plugin-worker-manager.js";
import {
  creativeService,
  decisionOutcomeService,
  decisionRoutingService,
  departmentService,
  designScreenService,
  performanceService,
  roadmapService,
  toCreativeItem,
  toDepartment,
  toRoadmapItem,
  type CreativeTaskRef,
} from "../services/departments/index.js";
import { releaseActorFromRequest } from "../services/departments/release-labels.js";
// Fork (design revisions): a chat under each design, every revision listed, approval moves it to its builder.
import { isApprovedDesignStage } from "../services/departments/creative-extras.js";
import { postVersionWithCard, withdrawPendingVersionCards, type DecisionCardActor } from "../services/departments/decision-cards.js";
import { openBuildTask, registerDesignApprovalHeartbeat } from "../services/departments/design-approval.js";
// Fork (design fix): an open fix is closed by a person, not by an agent.
import { assertAgentMayCloseDesignPiece } from "../services/departments/design-fix.js";
import { designRolesService } from "../services/departments/design-roles.js";
import { addPieceComment, type PieceCommentAuthor } from "../services/departments/piece-comments.js";
import {
  getMediaRow,
  isNewestVersion,
  setMediaVerdict,
  versionDecisionPending,
} from "../services/departments/creative-sets.js";
// Fork (flow-waits): work that waits in a room's flow (plan §7.12).
import { flowWaitsService } from "../services/departments/flow-waits.js";
// Fork (room setup): Settings › Odalar (plan §3, §4, §7.5, §9.2).
import { roomSetupService } from "../services/departments/room-setup.js";
import { assertAuthenticated, assertBoard, assertCompanyAccess, getActorInfo, hasCompanyAccess } from "./authz.js";
import { assertWideTaskReader } from "./departments-read-boundary.js";

/** Stages from `final` on stand for a decided piece: approved, live, measured or closed. */
const DECIDED_CREATIVE_STAGES: ReadonlySet<string> = new Set(CREATIVE_STAGES.slice(CREATIVE_STAGES.indexOf("final")));
/** Decided stages that say a person approved the piece (the closing ones do not). */
const APPROVED_CREATIVE_STAGES: ReadonlySet<string> = new Set(["final", "live", "measuring"]);

/** Any UUID the database can read (ids here come from gen_random_uuid). */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/** The path's `:id`, or a 404 before any database read when it cannot name a row. */
function idParam(req: Request, notFoundMessage: string): string {
  const id = req.params.id;
  if (!isUuid(id)) throw notFound(notFoundMessage, { code: "not_found" });
  return id;
}

/** The path's `:companyId` after the access check; a malformed id is a company that does not exist. */
function companyParam(req: Request): string {
  const companyId = req.params.companyId;
  if (!isUuid(companyId)) throw notFound("Company not found", { code: "not_found" });
  assertCompanyAccess(req, companyId);
  return companyId;
}

/** An optional whole number of days (1–3650); anything else is the caller's mistake (400). */
function queryDays(req: Request, name: string): number | undefined {
  const value = req.query[name];
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || !/^\d{1,4}$/.test(value) || Number(value) < 1 || Number(value) > 3650) {
    throw badRequest(`${name} must be a whole number of days from 1 to 3650`, { code: "invalid_query" });
  }
  return Number(value);
}

/** An optional whole number from `min` to `max`; anything else is the caller's mistake (400). */
function queryWholeNumber(req: Request, name: string, min: number, max: number): number | undefined {
  const value = req.query[name];
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || !/^\d{1,4}$/.test(value) || Number(value) < min || Number(value) > max) {
    throw badRequest(`${name} must be a whole number from ${min} to ${max}`, { code: "invalid_query" });
  }
  return Number(value);
}

/** An optional id filter of a list; a malformed one is the caller's mistake (400), not an empty list. */
function queryId(req: Request, name: string): string | undefined {
  const value = req.query[name];
  if (value === undefined || value === "") return undefined;
  if (!isUuid(value)) throw badRequest(`${name} must be a UUID`, { code: "invalid_id" });
  return value;
}

/**
 * A row of another company looks the same as a missing one (404), so ids of
 * other companies cannot be probed; then the usual access check runs.
 */
async function accessibleRow<T extends { companyId: string }>(
  req: Request,
  row: T | null | undefined | Promise<T | null | undefined>,
  notFoundMessage: string,
): Promise<T> {
  const resolved = await row;
  if (!resolved || !hasCompanyAccess(req, resolved.companyId)) throw notFound(notFoundMessage, { code: "not_found" });
  assertCompanyAccess(req, resolved.companyId);
  return resolved;
}

function viewerUserId(req: Request): string | null {
  if (req.actor.type !== "board") return null;
  return req.actor.userId ?? (req.actor.source === "local_implicit" ? "local-board" : null);
}

/** Owners and admins of the company (and instance admins) manage its rooms. */
function assertCompanyAdmin(req: Request, companyId: string) {
  assertCompanyAccess(req, companyId);
  if (req.actor.type !== "board") throw forbidden("Board access required");
  if (req.actor.source === "local_implicit" || req.actor.isInstanceAdmin) return;
  const membership = req.actor.memberships?.find((item) => item.companyId === companyId && item.status === "active");
  if (!membership || (membership.membershipRole !== "owner" && membership.membershipRole !== "admin")) {
    throw forbidden("Company owner or admin access required");
  }
}

function isCompanyAdmin(req: Request, companyId: string): boolean {
  try {
    assertCompanyAdmin(req, companyId);
    return true;
  } catch {
    return false;
  }
}

function actorRefs(req: Request): { userId: string | null; agentId: string | null } {
  const actor = getActorInfo(req);
  return { userId: actor.actorType === "user" ? actor.actorId : null, agentId: actor.agentId ?? null };
}

function queryValue<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

/** Fork (room setup): whether a PATCH changes a stored field of the room (a request that changes nothing logs nothing). */
function departmentPatchChanges(
  existing: {
    key: string;
    name: string;
    description: string | null;
    color: string | null;
    leadAgentId: string | null;
    sortOrder: number;
    archivedAt: Date | null;
  },
  input: UpdateDepartment,
): boolean {
  const differs = <T>(next: T | undefined, current: T) => next !== undefined && next !== current;
  return (
    differs(input.key, existing.key)
    || differs(input.name, existing.name)
    || differs(input.description, existing.description ?? null)
    || differs(input.color, existing.color ?? null)
    || differs(input.leadAgentId, existing.leadAgentId ?? null)
    || differs(input.sortOrder, existing.sortOrder)
    || differs(input.archived, existing.archivedAt !== null)
  );
}

export interface DepartmentRoutesOptions {
  /** Runs woken from these routes use the app's plugin workers (sandbox environments, connections). */
  pluginWorkerManager?: PluginWorkerManager;
  /** Tests replace the wake call. */
  heartbeat?: Pick<ReturnType<typeof heartbeatService>, "wakeup">;
}

/**
 * Fork (release-work), 2026-11-30: a release day filled in by hand (`releasedOn`) is a person's correction of history;
 * agents mark a release released on the day it ships. 403 `release_day_person_only` for any other actor.
 */
function assertReleaseDayByPerson(req: Request): void {
  if ((req.body as { releasedOn?: unknown } | undefined)?.releasedOn === undefined) return;
  if (req.actor.type !== "board") {
    throw forbidden("Only a person sets a release day", { code: "release_day_person_only" });
  }
}

export function departmentRoutes(db: Db, options: DepartmentRoutesOptions = {}) {
  const router = Router();
  const depts = departmentService(db);
  const routing = decisionRoutingService(db);
  const roadmap = roadmapService(db);
  const creative = creativeService(db);
  const performance = performanceService(db);
  const screens = designScreenService(db);
  const issuesSvc = issueService(db);
  const access = accessService(db);
  const outcomes = decisionOutcomeService(db);
  const flowWaits = flowWaitsService(db);
  const roomSetup = roomSetupService(db);
  const heartbeat = options.heartbeat ?? heartbeatService(db, { pluginWorkerManager: options.pluginWorkerManager });
  // Fork (design revisions): the approval hook on the issue answer routes wakes an approved design's builder
  // through this heartbeat (with the plugin workers), not one of its own.
  registerDesignApprovalHeartbeat(db, heartbeat);

  /** The access decision the issue routes make for this task (read, write or comment). */
  function taskDecision(req: Request, task: CreativeTaskRef, action: "issue:read" | "issue:mutate" | "issue:comment") {
    return access.decide({
      actor: req.actor,
      action,
      resource: {
        type: "issue",
        companyId: task.companyId,
        issueId: task.id,
        projectId: task.projectId,
        parentIssueId: task.parentId,
        assigneeAgentId: task.assigneeAgentId,
        assigneeUserId: task.assigneeUserId,
        status: task.status,
      },
      scope: {
        issueId: task.id,
        projectId: task.projectId,
        parentIssueId: task.parentId,
        assigneeAgentId: task.assigneeAgentId,
        assigneeUserId: task.assigneeUserId,
      },
    });
  }

  /**
   * The task behind a piece when the caller may read it (upstream task
   * privacy). A task they may not read answers like a missing piece, so
   * private tasks cannot be probed.
   */
  async function readableTask(req: Request, issueId: string, notFoundMessage: string): Promise<CreativeTaskRef> {
    const task = await creative.getTask(issueId);
    if (!task || !hasCompanyAccess(req, task.companyId)) throw notFound(notFoundMessage, { code: "not_found" });
    if (!(await taskDecision(req, task, "issue:read")).allowed) throw notFound(notFoundMessage, { code: "not_found" });
    return task;
  }

  /** Changing or commenting on a piece changes its task: the same check as the issue routes. */
  async function assertTaskWrite(req: Request, task: CreativeTaskRef, action: "issue:mutate" | "issue:comment") {
    if ((await taskDecision(req, task, action)).allowed) return;
    throw forbidden(action === "issue:comment" ? "You may not comment on this task" : "You may not change this task", {
      code: "issue_write_denied",
    });
  }

  /**
   * From `final` on (approved, live, measured, closed) a piece moves only by
   * its deciders, a company owner or admin, or the agent doing its task: the
   * decision is theirs, not any member's or agent's (plan §7.3). The agent
   * carries an approved piece on but never decides it: it moves a piece into
   * `final`, `live` or `measuring` from any other stage only after a person
   * approved its newest version (403 `creative_stage_needs_approval`).
   * `addsVersion`: the move comes with a new version, which nobody has
   * approved yet.
   */
  async function assertMayMoveToStage(
    req: Request,
    piece: { companyId: string; kind: string; id?: string; stage?: string; brief?: unknown },
    task: CreativeTaskRef,
    stage: string | null | undefined,
    options: { addsVersion?: boolean } = {},
  ) {
    if (!stage || !DECIDED_CREATIVE_STAGES.has(stage)) return;
    // Fork (design fix): no agent closes an open fix that has a version (403 design_fix_open).
    await assertAgentMayCloseDesignPiece(db, req.actor.type, piece, stage, options);
    if (req.actor.type === "agent") {
      if (req.actor.agentId && req.actor.agentId === task.assigneeAgentId) {
        // A piece already in an approved stage was approved (or moved there by its deciders);
        // a closed one (stopped, finished, cancelled) was not, so it is checked again.
        const alreadyApproved = Boolean(piece.stage && APPROVED_CREATIVE_STAGES.has(piece.stage));
        if (!APPROVED_CREATIVE_STAGES.has(stage) || alreadyApproved) return;
        const verdict = piece.id && !options.addsVersion ? await creative.latestVersionVerdict(piece.id) : null;
        if (verdict === "approved" || verdict === "answered") return;
        throw forbidden("A person must approve the piece's newest version before the agent doing its task moves it to this stage", {
          code: "creative_stage_needs_approval",
          stage,
        });
      }
    } else if (req.actor.type === "board") {
      if (isCompanyAdmin(req, piece.companyId)) return;
      const userId = viewerUserId(req);
      if (userId) {
        const target = await depts.resolveRoutingTarget(piece.companyId, {
          category: piece.kind === "design" ? "design" : "creative",
        });
        if (target.deciderUserIds.includes(userId)) return;
      }
    }
    throw forbidden("Only the piece's deciders or the agent doing its task can move it to this stage", {
      code: "creative_stage_deciders_only",
      stage,
    });
  }

  async function audit(
    req: Request,
    companyId: string,
    action: string,
    entityType: string,
    entityId: string,
    details?: Record<string, unknown>,
  ) {
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      action,
      entityType,
      entityId,
      details: details ?? null,
    });
  }

  // ---------------------------------------------------------------------------
  // Fork (design revisions): helpers of the screen chat, revisions and roles
  // ---------------------------------------------------------------------------

  const designRoles = designRolesService(db);

  /** The author of a piece or screen comment: a person, or an agent with its run. */
  function commentAuthor(req: Request): PieceCommentAuthor {
    const actor = getActorInfo(req);
    return actor.actorType === "agent"
      ? { actorType: "agent", actorId: actor.actorId, userId: null, agentId: actor.agentId, runId: actor.runId }
      : { actorType: "user", actorId: actor.actorId, userId: actor.actorId, agentId: null, runId: actor.runId };
  }

  /** The piece comment path's activity rows, written as the caller. */
  function auditAs(req: Request) {
    return (companyId: string, action: string, entityType: string, entityId: string, details: Record<string, unknown>) =>
      audit(req, companyId, action, entityType, entityId, details);
  }

  /**
   * A product the caller may read; one of another company, or a private one
   * the caller may not read, answers 404 like a missing one.
   */
  async function readableProject(req: Request, projectId: string, notFoundMessage: string) {
    const project = await accessibleRow(
      req,
      db
        .select({ id: projects.id, companyId: projects.companyId, name: projects.name })
        .from(projects)
        .where(eq(projects.id, projectId))
        .then((rows) => rows[0] ?? null),
      notFoundMessage,
    );
    const projectRead = await access.decide({
      actor: req.actor,
      action: "project:read",
      resource: { type: "project", companyId: project.companyId, projectId: project.id },
    });
    if (!projectRead.allowed) throw notFound(notFoundMessage, { code: "not_found" });
    return project;
  }

  /**
   * A screen the caller may read: not archived, of a product they may read
   * (404 otherwise), then the company-wide read boundary of the product's
   * design proposals (403, as on the product's screen list).
   */
  async function readableScreen(req: Request) {
    const row = await accessibleRow(req, screens.getRow(idParam(req, "Design screen not found")), "Design screen not found");
    if (row.archivedAt) throw notFound("Design screen not found", { code: "not_found" });
    const project = await readableProject(req, row.projectId, "Design screen not found");
    await assertWideTaskReader(access, req, project.companyId);
    return { row, project };
  }

  /**
   * Screens are written by board users of the company and by the product's
   * designer agent; every other agent gets 403 `design_screen_write_denied`.
   */
  async function assertScreenWrite(req: Request, companyId: string, projectId: string) {
    if (req.actor.type === "board") return;
    if (req.actor.type === "agent" && req.actor.agentId && !(req.actor.keyScope && req.actor.keyScope.kind !== "standard")) {
      const row = await designRoles.getRow(projectId);
      if (row && row.companyId === companyId && row.designerAgentId === req.actor.agentId) return;
    }
    throw forbidden("Ekranları yalnız ürünün tasarımcısı ya da şirketteki kişiler değiştirir.", {
      code: "design_screen_write_denied",
      params: { projectId },
    });
  }

  /** A new proposal task goes to the designer: the caller needs `tasks:assign` for it (as on the issue create route). */
  async function assertCanAssignDesigner(req: Request, project: { id: string; companyId: string }, assigneeAgentId: string) {
    const scope = { issueId: null, projectId: project.id, parentIssueId: null, assigneeAgentId, assigneeUserId: null };
    const decision = await access.decide({
      actor: req.actor,
      action: "tasks:assign",
      resource: { type: "issue", companyId: project.companyId, ...scope },
      scope,
    });
    if (!decision.allowed) throw forbidden(decision.explanation, authorizationDeniedDetails(decision));
  }

  /** The decision type of a piece's version cards: the product's for a design, else creative. */
  async function pieceDecisionCategory(piece: { kind: string; projectId: string | null }): Promise<DecisionCategory> {
    if (piece.kind !== "design") return "creative";
    const row = piece.projectId ? await designRoles.getRow(piece.projectId) : null;
    return row?.decisionCategory === "technical" ? "technical" : "design";
  }

  /** Opening a build task by hand: a company owner or admin, or a decider of the piece's decision type. */
  async function assertBuildTaskAllowed(req: Request, piece: { companyId: string; kind: string; projectId: string | null }) {
    if (req.actor.type === "board") {
      if (isCompanyAdmin(req, piece.companyId)) return;
      const userId = viewerUserId(req);
      if (userId) {
        const target = await depts.resolveRoutingTarget(piece.companyId, { category: await pieceDecisionCategory(piece) });
        if (target.deciderUserIds.includes(userId)) return;
      }
    }
    throw forbidden("Yapım görevini şirket sahibi, yönetici ya da bu tasarımın karar vereni açar.", {
      code: "design_build_forbidden",
    });
  }

  /**
   * A room list or summary a board user gets back from a change: switched-off
   * rules too, and stats that count only the tasks they may read (as GET departments).
   */
  async function boardListOptions(req: Request) {
    return { includeArchivedRules: true, readCondition: await issueReadSqlCondition(db, req.actor) };
  }

  /**
   * Fork (owner decision 2026-12-03): who may change one room. Company owners and admins (and instance admins,
   * the local board) change every room; a room's Sorumlu (an active decider who is not a viewer) changes that
   * active room. Returns which of the two the caller is.
   */
  async function assertCanManageRoom(req: Request, department: { id: string; companyId: string; archivedAt: Date | null }) {
    assertCompanyAccess(req, department.companyId);
    if (isCompanyAdmin(req, department.companyId)) return "admin" as const;
    if (req.actor.type !== "board") throw forbidden("Board access required");
    const userId = viewerUserId(req);
    if (!department.archivedAt && userId && (await depts.deciderUserIds(department.id)).includes(userId)) {
      return "sorumlu" as const;
    }
    throw forbidden("Bu odayı yalnız odanın sorumlusu, şirketin sahibi ya da yöneticisi değiştirebilir.", {
      code: "room_manage_forbidden",
    });
  }

  /** A Sorumlu adds only agents and products that are in no other room; moving one between rooms is for admins. */
  function assertNothingFromOtherRoom(departmentId: string, rooms: Map<string, string>, ids: readonly string[], what: "agent" | "project") {
    const elsewhere = ids.filter((id) => {
      const room = rooms.get(id);
      return Boolean(room && room !== departmentId);
    });
    if (elsewhere.length === 0) return;
    throw forbidden(
      what === "agent"
        ? "Başka bir odadaki ajanı yalnız şirketin sahibi ya da yöneticisi bu odaya taşıyabilir."
        : "Başka bir odadaki ürünü yalnız şirketin sahibi ya da yöneticisi bu odaya taşıyabilir.",
      { code: what === "agent" ? "room_agent_in_other_room" : "room_project_in_other_room", params: { ids: elsewhere } },
    );
  }

  const agentsSvc = agentService(db);

  /**
   * Fork (2026-12-03): applies manager changes through the agent service (its company and cycle checks run), in
   * order; a change the service refuses is skipped and logged, so the room change itself still stands.
   */
  async function applyManagerChanges(changes: ReadonlyArray<{ agentId: string; from: string | null; to: string | null }>) {
    const applied: Array<{ agentId: string; from: string | null; to: string | null }> = [];
    for (const change of changes) {
      if (change.from === change.to) continue;
      try {
        await agentsSvc.update(change.agentId, { reportsTo: change.to });
        applied.push(change);
      } catch (error) {
        logger.warn({ err: error, agentId: change.agentId, reportsTo: change.to }, "room manager change skipped");
      }
    }
    return applied;
  }

  // ---------------------------------------------------------------------------
  // Departments
  // ---------------------------------------------------------------------------

  router.get("/companies/:companyId/departments", async (req, res) => {
    const companyId = companyParam(req);
    // People see switched-off rules too (to switch one back on); agents get the rules they follow.
    // Tasks the caller may not read are not counted in the stats and totals, as in a room's open work.
    res.json(
      await depts.list(companyId, {
        includeArchivedRules: req.actor.type === "board",
        readCondition: await issueReadSqlCondition(db, req.actor),
      }),
    );
  });

  router.get("/organization-presets", async (req, res) => {
    assertAuthenticated(req);
    res.json(ORGANIZATION_PRESETS);
  });

  router.post("/companies/:companyId/departments", validate(createDepartmentSchema), async (req, res) => {
    const companyId = companyParam(req);
    assertCompanyAdmin(req, companyId);
    // Fork (room setup): the lead also works in the new room; say which room it left.
    const leadRoomBefore = req.body.leadAgentId ? await depts.departmentOfAgent(req.body.leadAgentId) : null;
    const row = await depts.create(companyId, req.body);
    // Fork (2026-12-03): the manager agent of a room reports to another room's manager agent or to nobody.
    const managerChanges = row.leadAgentId
      ? await applyManagerChanges(
        await depts.leadChangeRepairs({
          companyId,
          departmentId: row.id,
          previousLeadId: null,
          newLeadId: row.leadAgentId,
          leftDepartmentId: leadRoomBefore?.id ?? null,
        }),
      )
      : [];
    await audit(req, companyId, "department.created", "department", row.id, {
      key: row.key,
      name: row.name,
      color: row.color ?? null,
      sortOrder: row.sortOrder,
      leadAgentId: row.leadAgentId ?? null,
      ...(leadRoomBefore ? { leadMovedFromDepartmentId: leadRoomBefore.id } : {}),
      ...(managerChanges.length > 0 ? { managerChanges } : {}),
    });
    res.status(201).json(toDepartment(row));
  });

  // ---------------------------------------------------------------------------
  // Fork (room setup): Settings › Odalar
  // ---------------------------------------------------------------------------

  // What applying a preset would do here, read-only: the page shows it before the owner applies it.
  router.get("/companies/:companyId/departments/setup-preview", async (req, res) => {
    const companyId = companyParam(req);
    assertBoard(req);
    const preset = typeof req.query.preset === "string" && req.query.preset ? req.query.preset : DEFAULT_ORGANIZATION_PRESET;
    res.json(await roomSetup.setupPreview(companyId, preset));
  });

  // Who decides each decision type, the owners, the fixed answer times and the archived rooms; any board user of
  // the company reads it, `canManage` says whether they may change the rooms.
  router.get("/companies/:companyId/departments/settings", async (req, res) => {
    const companyId = companyParam(req);
    assertBoard(req);
    const canManage = isCompanyAdmin(req, companyId);
    const manageableRoomIds = await depts.manageableRoomIds(companyId, { isAdmin: canManage, userId: viewerUserId(req) });
    res.json(await roomSetup.settings(companyId, { canManage, manageableRoomIds }));
  });

  router.put("/companies/:companyId/departments/order", validate(reorderDepartmentsSchema), async (req, res) => {
    const companyId = companyParam(req);
    assertCompanyAdmin(req, companyId);
    const result = await roomSetup.reorder(companyId, req.body.departmentIds);
    if (result.changed) {
      await audit(req, companyId, "department.reordered", "company", companyId, {
        departmentIds: req.body.departmentIds,
        previousDepartmentIds: result.previous,
      });
    }
    res.json(await depts.list(companyId, await boardListOptions(req)));
  });

  router.put("/departments/:id/categories", validate(setDepartmentCategoriesSchema), async (req, res) => {
    const existing = await accessibleRow(req, depts.getById(idParam(req, "Department not found")), "Department not found");
    assertCompanyAdmin(req, existing.companyId);
    const change = await roomSetup.setCategories(existing, req.body.categories);
    if (change.added.length > 0 || change.removed.length > 0) {
      await audit(req, existing.companyId, "department.categories_set", "department", existing.id, {
        categories: change.categories,
        added: change.added,
        removed: change.removed,
        moved: change.moved,
      });
    }
    // Other rooms may have lost a type: the whole list, as after PUT decision-category-routes.
    res.json(await depts.list(existing.companyId, await boardListOptions(req)));
  });

  // What the room still holds, read-only: the archive dialog shows the server's list (open releases and
  // campaigns, the real counts) before it offers "archive anyway".
  router.get("/departments/:id/archive-blockers", async (req, res) => {
    const existing = await accessibleRow(req, depts.getById(idParam(req, "Department not found")), "Department not found");
    assertCompanyAdmin(req, existing.companyId);
    res.json(await roomSetup.archiveBlockers(existing, { readCondition: await issueReadSqlCondition(db, req.actor) }));
  });

  router.post("/departments/:id/archive", async (req, res) => {
    const existing = await accessibleRow(req, depts.getById(idParam(req, "Department not found")), "Department not found");
    assertCompanyAdmin(req, existing.companyId);
    const body = archiveDepartmentSchema.parse(req.body && typeof req.body === "object" ? req.body : {});
    const outcome = await roomSetup.archive(existing, {
      force: body.force === true,
      readCondition: await issueReadSqlCondition(db, req.actor),
    });
    if (outcome.changed) {
      await audit(req, existing.companyId, "department.archived", "department", existing.id, {
        forced: outcome.forced,
        releasedCategories: outcome.releasedCategories,
        blockers: outcome.blockers,
      });
    }
    const result: DepartmentArchiveResult = {
      department: toDepartment(outcome.department),
      releasedCategories: outcome.releasedCategories,
    };
    res.json(result);
  });

  router.post(
    "/companies/:companyId/departments/setup",
    validate(applyOrganizationPresetSchema),
    async (req, res) => {
      const companyId = companyParam(req);
      assertCompanyAdmin(req, companyId);
      // The board sees switched-off rules too, and the stats count what it may read, as on GET departments.
      const result = await depts.applyPreset(companyId, req.body, await boardListOptions(req));
      await audit(req, companyId, "department.preset_applied", "company", companyId, {
        preset: req.body.preset,
        people: req.body.people ?? [],
        leads: req.body.leads ?? [],
      });
      res.json(result);
    },
  );

  router.patch("/departments/:id", validate(updateDepartmentSchema), async (req, res) => {
    const existing = await accessibleRow(req, depts.getById(idParam(req, "Department not found")), "Department not found");
    // Fork (2026-12-03): the room's key, place and archive stay with owners and admins; its Sorumlu may change its
    // name, description, colour and manager agent (an agent of this room or of no room).
    const body = req.body as UpdateDepartment;
    if (body.key !== undefined || body.sortOrder !== undefined || body.archived !== undefined) {
      assertCompanyAdmin(req, existing.companyId);
    } else if ((await assertCanManageRoom(req, existing)) === "sorumlu" && body.leadAgentId) {
      const room = (await depts.agentRooms(existing.companyId)).get(body.leadAgentId)?.departmentId;
      assertNothingFromOtherRoom(existing.id, new Map(room ? [[body.leadAgentId, room]] : []), [body.leadAgentId], "agent");
    }
    // Fork (room setup): archiving here takes the checks of POST /departments/:id/archive (which can force it).
    if (req.body.archived === true && !existing.archivedAt) {
      const blockers = await roomSetup.archiveBlockers(existing, { readCondition: await issueReadSqlCondition(db, req.actor) });
      if (hasArchiveBlockers(blockers)) {
        throw conflict(
          "Bu odada hâlâ karar türleri, ajanlar, ürünler ya da açık işler var; önce onları başka bir odaya taşı.",
          { code: "department_not_empty", blockers },
        );
      }
    }
    // Fork (room setup): a room opened again does not take back a lead that now leads or works in another room
    // (an agent works in one room); a lead still listed in this room stays.
    let leadCleared = false;
    if (req.body.archived === false && existing.archivedAt && existing.leadAgentId && req.body.leadAgentId === undefined) {
      const leadsElsewhere = await depts.leadsOtherActiveRoom(existing.companyId, existing.id, existing.leadAgentId);
      const worksElsewhere = await depts.departmentOfAgent(existing.leadAgentId);
      if (leadsElsewhere || (worksElsewhere && worksElsewhere.id !== existing.id)) leadCleared = true;
    }
    const input = leadCleared ? { ...req.body, leadAgentId: null } : req.body;
    const newLead = input.leadAgentId && input.leadAgentId !== existing.leadAgentId ? input.leadAgentId : null;
    const leadRoomBefore = newLead ? await depts.departmentOfAgent(newLead) : null;
    const row = await depts.update(existing.id, input);
    // Fork (room setup): a request that changes no field (or only places the lead it already had) logs nothing.
    const leadMoved = Boolean(leadRoomBefore && leadRoomBefore.id !== row.id);
    // Fork (2026-12-03): a new manager agent brings its manager changes (see leadChangeRepairs).
    const managerChanges = newLead && !row.archivedAt
      ? await applyManagerChanges(
        await depts.leadChangeRepairs({
          companyId: existing.companyId,
          departmentId: row.id,
          previousLeadId: existing.leadAgentId,
          newLeadId: newLead,
          leftDepartmentId: leadMoved ? leadRoomBefore!.id : null,
        }),
      )
      : [];
    if (leadCleared || leadMoved || departmentPatchChanges(existing, input)) {
      await audit(req, existing.companyId, "department.updated", "department", row.id, {
        ...req.body,
        ...(leadMoved ? { leadMovedFromDepartmentId: leadRoomBefore!.id } : {}),
        ...(leadCleared ? { leadCleared: true, previousLeadAgentId: existing.leadAgentId } : {}),
        ...(managerChanges.length > 0 ? { managerChanges } : {}),
      });
    }
    res.json(toDepartment(row));
  });

  // A room's open work names tasks across the room: only callers inside upstream's company-wide read
  // boundary get it (departments-read-boundary.ts: 403 `scoped_key_denied` or `task_list_access_denied`),
  // and tasks they may not read (private tasks) are neither listed nor counted.
  router.get("/departments/:id/open-work", async (req, res) => {
    const existing = await accessibleRow(req, depts.getById(idParam(req, "Department not found")), "Department not found");
    await assertWideTaskReader(access, req, existing.companyId);
    res.json(await depts.openWork(existing, { readCondition: await issueReadSqlCondition(db, req.actor) }));
  });

  // Fork (flow-waits): unassigned tasks and build work parked with a room's coordinator (plan §7.12).
  // Read-only task lists: tasks the caller may not read are neither listed nor counted. A key scoped to
  // one task or test (task bridge, skill test) gets no room- or company-wide list, like the issue list
  // (403 `scoped_key_denied`). Then upstream's company-wide read decision, as for agent work (which
  // carries the same lists) and release notes: it keeps low-trust agents out (403 `flow_waits_access_denied`).
  router.get("/departments/:id/flow-waits", async (req, res) => {
    const existing = await accessibleRow(req, depts.getById(idParam(req, "Department not found")), "Department not found");
    await assertWideTaskReader(access, req, existing.companyId, "flow_waits_access_denied");
    // `limit`: how many tasks of each list to name (the card's "show all"); the counts cover them all.
    const limit = queryWholeNumber(req, "limit", 1, DEPARTMENT_FLOW_WAIT_MAX_LIMIT);
    res.json(await flowWaits.room(existing, { readCondition: await issueReadSqlCondition(db, req.actor), limit }));
  });

  router.get("/companies/:companyId/flow-waits", async (req, res) => {
    const companyId = companyParam(req);
    await assertWideTaskReader(access, req, companyId, "flow_waits_access_denied");
    res.json(await flowWaits.company(companyId, { readCondition: await issueReadSqlCondition(db, req.actor) }));
  });

  router.put("/departments/:id/members", validate(setDepartmentMembersSchema), async (req, res) => {
    const existing = await accessibleRow(req, depts.getById(idParam(req, "Department not found")), "Department not found");
    assertCompanyAdmin(req, existing.companyId);
    const change = await depts.setMembers(existing, req.body);
    // Fork (room setup): the same people with the same roles again logs nothing.
    if (change.changed) {
      await audit(req, existing.companyId, "department.members_set", "department", existing.id, {
        members: req.body.members,
        previousMembers: change.previous,
      });
    }
    res.json(await depts.summary(existing.id, await boardListOptions(req)));
  });

  // Fork (room setup): the room's lead stays among its agents (`leadKept` when it was left out), and an agent
  // that leads another room is refused (409 `agent_leads_other_room`).
  router.put("/departments/:id/agents", validate(setDepartmentAgentsSchema), async (req, res) => {
    const existing = await accessibleRow(req, depts.getById(idParam(req, "Department not found")), "Department not found");
    // Fork (2026-12-03): the room's Sorumlu adds agents of no room and takes agents out; owners and admins also
    // move agents between rooms.
    if ((await assertCanManageRoom(req, existing)) === "sorumlu") {
      const rooms = await depts.agentRooms(existing.companyId);
      assertNothingFromOtherRoom(
        existing.id,
        new Map([...rooms].map(([agentId, room]) => [agentId, room.departmentId])),
        req.body.agentIds,
        "agent",
      );
    }
    const change = await depts.setAgents(existing, req.body.agentIds);
    // Fork (2026-12-03): an added agent whose manager is outside the room reports to the room's manager agent, and
    // agents left with a manager in another room (this one's removed agents, or agents that came from another
    // room) report to their own room's manager agent.
    const movedIds = change.movedFrom.map((moved) => moved.id);
    const managerChanges = change.added.length > 0 || change.removed.length > 0
      ? await applyManagerChanges(
        await depts.managerRepairs(existing.companyId, [
          ...change.added,
          ...(await depts.reportsOf(existing.companyId, [...change.removed, ...movedIds])),
        ]),
      )
      : [];
    // The same agents again (the lead already placed by PATCH, say) log nothing.
    if (change.added.length > 0 || change.removed.length > 0) {
      await audit(req, existing.companyId, "department.agents_set", "department", existing.id, {
        agentIds: req.body.agentIds,
        previousAgentIds: change.previous,
        added: change.added,
        removed: change.removed,
        movedFrom: change.movedFrom,
        ...(change.leadKept ? { leadKept: true } : {}),
        ...(managerChanges.length > 0 ? { managerChanges } : {}),
      });
    }
    res.json(await depts.summary(existing.id, await boardListOptions(req)));
  });

  router.put("/departments/:id/projects", validate(setDepartmentProjectsSchema), async (req, res) => {
    const existing = await accessibleRow(req, depts.getById(idParam(req, "Department not found")), "Department not found");
    // Fork (2026-12-03): the room's Sorumlu adds products of no room and takes products out.
    if ((await assertCanManageRoom(req, existing)) === "sorumlu") {
      assertNothingFromOtherRoom(
        existing.id,
        await depts.projectRooms(existing.companyId, req.body.projectIds),
        req.body.projectIds,
        "project",
      );
    }
    const change = await depts.setProjects(existing, req.body.projectIds);
    if (change.added.length > 0 || change.removed.length > 0) {
      await audit(req, existing.companyId, "department.projects_set", "department", existing.id, {
        projectIds: req.body.projectIds,
        previousProjectIds: change.previous,
        added: change.added,
        removed: change.removed,
        movedFrom: change.movedFrom,
      });
    }
    res.json(await depts.summary(existing.id, await boardListOptions(req)));
  });

  // Fork (owner decision 2026-12-03, one place for the agent tree): who one of the room's agents reports to.
  // 422 when the rule refuses it (`ROOM_MANAGER_RULE_CODES`); the agent service then checks the company and cycles.
  router.put(
    "/departments/:id/agents/:agentId/manager",
    validate(setDepartmentAgentManagerSchema),
    async (req, res) => {
      const existing = await accessibleRow(req, depts.getById(idParam(req, "Department not found")), "Department not found");
      await assertCanManageRoom(req, existing);
      const agentId = req.params.agentId;
      if (!isUuid(agentId) || (await depts.agentRooms(existing.companyId)).get(agentId)?.departmentId !== existing.id) {
        throw notFound("Agent not found in this room", { code: "agent_not_in_room" });
      }
      const reportsTo = req.body.reportsTo as string | null;
      const problem = await depts.managerRuleProblem(existing.companyId, agentId, reportsTo);
      if (problem) throw unprocessable(problem.message, { code: problem.code, params: problem.params });
      const [current] = await db.select({ reportsTo: agents.reportsTo }).from(agents).where(eq(agents.id, agentId));
      const previous = current?.reportsTo ?? null;
      if (previous !== reportsTo) {
        await agentsSvc.update(agentId, { reportsTo });
        await audit(req, existing.companyId, "department.agent_manager_set", "department", existing.id, {
          agentId,
          reportsTo,
          previousReportsTo: previous,
        });
      }
      res.json(await depts.summary(existing.id, await boardListOptions(req)));
    },
  );

  router.put(
    "/companies/:companyId/decision-category-routes",
    validate(setDecisionCategoryRoutesSchema),
    async (req, res) => {
      const companyId = companyParam(req);
      assertCompanyAdmin(req, companyId);
      await depts.setCategoryRoutes(companyId, req.body);
      await audit(req, companyId, "department.category_routes_set", "company", companyId, { routes: req.body.routes });
      res.json(await depts.list(companyId, await boardListOptions(req)));
    },
  );

  router.post("/departments/:id/standing-rules", validate(createDepartmentStandingRuleSchema), async (req, res) => {
    const existing = await accessibleRow(req, depts.getById(idParam(req, "Department not found")), "Department not found");
    assertBoard(req);
    const userId = viewerUserId(req);
    if (!isCompanyAdmin(req, existing.companyId) && !(userId && (await depts.isDecider(existing.id, userId)))) {
      throw forbidden("Only a decider of this department or a company owner or admin can add its standing rules");
    }
    const rule = await depts.createStandingRule(existing, req.body.body, userId);
    await audit(req, existing.companyId, "department.standing_rule_created", "department", existing.id, {
      ruleId: rule.id,
      body: rule.body,
    });
    res.status(201).json(rule);
  });

  router.patch(
    "/department-standing-rules/:id",
    validate(updateDepartmentStandingRuleSchema),
    async (req, res) => {
      const rule = await accessibleRow(req, depts.getStandingRule(idParam(req, "Rule not found")), "Rule not found");
      assertBoard(req);
      const userId = viewerUserId(req);
      if (!isCompanyAdmin(req, rule.companyId) && !(userId && (await depts.isDecider(rule.departmentId, userId)))) {
        throw forbidden("Only a decider of this department or a company owner or admin can change its standing rules");
      }
      const updated = await depts.updateStandingRule(rule, req.body);
      await audit(req, rule.companyId, "department.standing_rule_updated", "department", rule.departmentId, {
        ruleId: rule.id,
        ...req.body,
        // "Switched off" / "switched back on" for the activity feed; agents follow active rules only.
        ...(req.body.archived !== undefined ? { switchedOn: req.body.archived === false } : {}),
      });
      res.json(updated);
    },
  );

  // ---------------------------------------------------------------------------
  // Decision Center
  // ---------------------------------------------------------------------------

  router.get("/companies/:companyId/decision-center", async (req, res) => {
    const companyId = companyParam(req);
    assertBoard(req);
    const userId = viewerUserId(req);
    if (!userId) throw forbidden("A signed-in board user is required");
    // Fork (UI tour B5, history-and-integration): `view=history&days=` lists the decisions the viewer
    // gave in the window (1–90 days, default 30) and what happened to their work since; read-only.
    if (req.query.view === "history") {
      const [{ decisionHistoryService, DECISION_HISTORY_DAYS }, { approvalReadSqlCondition }] = await Promise.all([
        import("../services/departments/decision-history.js"),
        import("../services/authorization.js"),
      ]);
      const days = queryWholeNumber(req, "days", 1, DECISION_HISTORY_DAYS.max) ?? DECISION_HISTORY_DAYS.default;
      res.json(
        await decisionHistoryService(db).history(companyId, userId, {
          days,
          readCondition: await issueReadSqlCondition(db, req.actor),
          approvalReadCondition: await approvalReadSqlCondition(db, req.actor),
        }),
      );
      return;
    }
    const view = req.query.view === "all" ? "all" : "mine";
    // Fork (final review): `issueId` reads one task's open questions only (the task page's notice),
    // not the company's whole list; it lists no approvals then, and the counts cover that task.
    const issueId = queryId(req, "issueId");
    // Fork (UI tour B, cards-and-list): questions on tasks the viewer may not read stay out
    // (and uncounted), and each card says whether the answer routes would let the viewer answer it.
    // Fork (history-and-integration): approvals the viewer may not read stay out too (and uncounted),
    // as the approval routes answer 404 for them.
    const [{ decisionViewerAccess }, { approvalReadSqlCondition }] = await Promise.all([
      import("../services/departments/decision-routing.js"),
      import("../services/authorization.js"),
    ]);
    res.json(
      await routing.center(companyId, userId, view, {
        ...(issueId ? { issueIds: [issueId] } : {}),
        readCondition: await issueReadSqlCondition(db, req.actor),
        approvalReadCondition: await approvalReadSqlCondition(db, req.actor),
        viewer: decisionViewerAccess(req.actor, companyId),
      }),
    );
  });

  // Fork (decision detail, UI tour B4 and B7):
  //   GET /companies/:companyId/decision-center/items/:subjectKind/:subjectId   (interaction | approval)
  // One decision, open or answered: its card or outcome, where it came from, how it got here, similar
  // decisions, the room's standing rules and the task's newest human comments. Read-only. The same
  // company-wide read boundary as a release's detail (low-trust agents and scoped keys get 403); a
  // question on a task the caller may not read, an approval they may not read, or a subject of another
  // company answers 404 like a missing one. services/departments/decision-detail.ts.
  router.get("/companies/:companyId/decision-center/items/:subjectKind/:subjectId", async (req, res) => {
    const companyId = companyParam(req);
    const subjectKind = req.params.subjectKind;
    const subjectId = req.params.subjectId;
    if ((subjectKind !== "interaction" && subjectKind !== "approval") || !isUuid(subjectId)) {
      throw notFound("Decision not found", { code: "not_found" });
    }
    await assertWideTaskReader(access, req, companyId);
    const [{ decisionDetailService }, { approvalReadSqlCondition }, { decisionViewerAccess }] = await Promise.all([
      import("../services/departments/decision-detail.js"),
      import("../services/authorization.js"),
      import("../services/departments/decision-routing.js"),
    ]);
    const userId = viewerUserId(req);
    const detail = await decisionDetailService(db).detail(companyId, subjectKind, subjectId, {
      userId,
      readCondition: await issueReadSqlCondition(db, req.actor),
      approvalReadCondition: await approvalReadSqlCondition(db, req.actor),
      // B7: the room's rules are written by its deciders and the company's owners and admins.
      canWriteRules: async (departmentId) =>
        isCompanyAdmin(req, companyId) || Boolean(userId && (await depts.isDecider(departmentId, userId))),
      answerAccess: decisionViewerAccess(req.actor, companyId),
    });
    if (!detail) throw notFound("Decision not found", { code: "not_found" });
    res.json(detail);
  });

  // ---------------------------------------------------------------------------
  // Roadmap: releases and campaigns
  // ---------------------------------------------------------------------------

  router.get("/release-templates", async (req, res) => {
    assertAuthenticated(req);
    res.json({ releases: RELEASE_CHECKLIST_TEMPLATES, campaign: CAMPAIGN_CHECKLIST_TEMPLATE });
  });

  // Fork (roadmap B2–B5, 2026-11-27): the list gives each release its product's room when it has none and
  // dates from its tasks (estimates marked). With `include=tasks` (the roadmap page) it also names each
  // release's tasks and blocked tasks and the open tasks with no release, for readers of company-wide task
  // lists only. Every task it reads or counts passes the caller's task privacy filter; a caller outside the
  // wide-list boundary gets the counts only, as before.
  router.get("/companies/:companyId/roadmap", async (req, res) => {
    const companyId = companyParam(req);
    // Fork (roadmap B3, review fixes): estimated days are counted in the viewer's time zone.
    const { knownTimeZone } = await import("../services/departments/roadmap.js");
    const timeZone = req.query.tz === undefined || req.query.tz === "" ? null : knownTimeZone(req.query.tz);
    if (req.query.tz !== undefined && req.query.tz !== "" && !timeZone) {
      throw badRequest("tz must be an IANA time zone name", { code: "invalid_query" });
    }
    let nameTasks = req.query.include === "tasks";
    if (nameTasks) {
      try {
        await assertWideTaskReader(access, req, companyId);
      } catch (error) {
        if ((error as { status?: unknown } | null)?.status !== 403) throw error;
        nameTasks = false;
      }
    }
    res.json(
      await roadmap.list(
        companyId,
        {
          kind: queryValue<RoadmapItemKind>(req.query.kind, ROADMAP_ITEM_KINDS),
          projectId: queryId(req, "projectId"),
          includeArchived: req.query.archived === "true",
        },
        { readCondition: await issueReadSqlCondition(db, req.actor), nameTasks, timeZone },
      ),
    );
  });

  // Fork (roadmap B5, review fixes): "Daha fazla göster" under a product's open tasks with no release.
  // Read-only; the same company-wide read boundary as the named lists above (low-trust agents and scoped
  // keys get 403), only tasks the caller may read, never hidden ones. A project that is not one of the
  // company's products answers 404.
  router.get("/companies/:companyId/roadmap/unassigned", async (req, res) => {
    const companyId = companyParam(req);
    const projectId = queryId(req, "projectId");
    if (!projectId) throw badRequest("projectId is required", { code: "invalid_query" });
    const offset = queryWholeNumber(req, "offset", 0, ROADMAP_UNASSIGNED_OFFSET_MAX) ?? 0;
    await assertWideTaskReader(access, req, companyId);
    const page = await roadmap.unassignedPage(companyId, projectId, {
      offset,
      readCondition: await issueReadSqlCondition(db, req.actor),
    });
    if (!page) throw notFound("Product not found", { code: "not_found" });
    res.json(page);
  });
  // Fork (roadmap B2–B5): end.

  router.post("/companies/:companyId/roadmap-items", validate(createRoadmapItemSchema), async (req, res) => {
    const companyId = companyParam(req);
    assertReleaseDayByPerson(req);
    const row = await roadmap.create(companyId, req.body, actorRefs(req));
    await audit(req, companyId, "roadmap_item.created", "roadmap_item", row.id, {
      kind: row.kind,
      title: row.title,
      status: row.status,
    });
    res.status(201).json(toRoadmapItem(row));
  });

  router.get("/roadmap-items/:id", async (req, res) => {
    const row = await accessibleRow(req, roadmap.getRow(idParam(req, "Roadmap item not found")), "Roadmap item not found");
    // The detail names the release's tasks and their decision cards: the same company-wide read
    // boundary as its release notes (low-trust agents and scoped keys get 403).
    await assertWideTaskReader(access, req, row.companyId);
    // Tasks the caller may not read (private tasks) are left out and only counted,
    // and so are their decision cards: `decisions` reads only the listed tasks.
    const detail = await roadmap.detail(row.id, { readCondition: await issueReadSqlCondition(db, req.actor) });
    if (!detail) throw notFound("Roadmap item not found");
    const issueIds = detail.issues.map((issue) => issue.id);
    // Fork (history-and-integration): who may answer each card is judged from the request's actor, as the
    // Decision Center judges it (an instance admin without a membership row may answer too).
    const { decisionViewerAccess } = await import("../services/departments/decision-routing.js");
    const decisions = issueIds.length
      ? (
        await routing.center(row.companyId, viewerUserId(req) ?? "", "all", {
          issueIds,
          viewer: decisionViewerAccess(req.actor, row.companyId),
        })
      ).items
      : [];
    const body: RoadmapItemDetail = { ...detail, decisions };
    res.json(body);
  });

  router.patch("/roadmap-items/:id", validate(updateRoadmapItemSchema), async (req, res) => {
    const row = await accessibleRow(req, roadmap.getRow(idParam(req, "Roadmap item not found")), "Roadmap item not found");
    assertReleaseDayByPerson(req);
    const updated = await roadmap.update(row, req.body);
    await audit(req, row.companyId, "roadmap_item.updated", "roadmap_item", row.id, {
      ...req.body,
      previousStatus: row.status,
    });
    res.json(toRoadmapItem(updated));
  });

  // A task is named by its id or its key (TES-12); issueService.getById reads only those two forms.
  router.get("/issues/:id/roadmap-items", async (req, res) => {
    const issue = await accessibleRow(req, issuesSvc.getById(req.params.id as string), "Issue not found");
    // The task's line in each plan is the task's own text: a task the caller may not read answers 404.
    await readableTask(req, issue.id, "Issue not found");
    res.json(await roadmap.itemsOfIssue(issue.id));
  });

  router.put("/issues/:id/roadmap-item", validate(setIssueRoadmapItemSchema), async (req, res) => {
    const issue = await accessibleRow(req, issuesSvc.getById(req.params.id as string), "Issue not found");
    // Linking, moving or unlinking rewrites the task's release label, so the caller must read the task
    // (else 404, so a private task cannot be probed) and may change it (403 `issue_write_denied`), as on
    // the other task-changing routes here; these two hold whatever the mount order. The agent run lock
    // (another agent's in-progress task, 403 `issue_write_assignee_run_lock`) is checked only by the
    // release-work router, which app.ts must keep mounted before this one (release-work.test.ts covers the
    // lock; departments-roadmap-item-access.test.ts checks the mount order).
    const task = await readableTask(req, issue.id, "Issue not found");
    await assertTaskWrite(req, task, "issue:mutate");
    await roadmap.setIssueItem(issue, req.body.kind, req.body.roadmapItemId, req.body.summary);
    await audit(req, issue.companyId, "issue.roadmap_item_set", "issue", issue.id, {
      kind: req.body.kind,
      roadmapItemId: req.body.roadmapItemId,
      summary: req.body.summary ?? null,
    });
    res.json(await roadmap.itemsOfIssue(issue.id));
  });

  /**
   * How the task's routed decisions ended, for the people and agents who may
   * read it: an agent tells a plain "no" (stop) from "change it and ask
   * again" here, since both look the same on the answered question.
   */
  router.get("/issues/:id/decision-outcomes", async (req, res) => {
    const issue = await accessibleRow(req, issuesSvc.getById(req.params.id as string), "Issue not found");
    const task = await readableTask(req, issue.id, "Issue not found");
    const body: IssueDecisionOutcomesResponse = {
      issueId: task.id,
      decisions: await outcomes.listForIssue(task.companyId, task.id),
    };
    res.json(body);
  });

  // ---------------------------------------------------------------------------
  // Creative pieces and design proposals
  // ---------------------------------------------------------------------------

  router.get("/companies/:companyId/creative-items", async (req, res) => {
    const companyId = companyParam(req);
    // The board lists pieces (tasks) across the company: company-wide read boundary first.
    await assertWideTaskReader(access, req, companyId);
    res.json(
      await creative.list(companyId, {
        kind: queryValue<CreativeItemKind>(req.query.kind, CREATIVE_ITEM_KINDS),
        stage: queryValue<CreativeStage>(req.query.stage, CREATIVE_STAGES),
        sourceItemId: queryId(req, "sourceItemId"),
        projectId: queryId(req, "projectId"),
        // Leaves out pieces closed longer ago and counts them (hiddenClosedCount).
        closedWithinDays: queryDays(req, "closedWithinDays"),
      }, {
        // Pieces whose task the caller may not read (private tasks) are left out.
        readCondition: await issueReadSqlCondition(db, req.actor),
      }),
    );
  });

  router.post("/companies/:companyId/creative-items", validate(createCreativeItemSchema), async (req, res) => {
    const companyId = companyParam(req);
    // The piece is its task: a task the caller may not read is not one of this company for them.
    const task = await creative.getTask(req.body.issueId);
    if (!task || task.companyId !== companyId || !(await taskDecision(req, task, "issue:read")).allowed) {
      throw unprocessable("issueId must name a task of this company");
    }
    await assertTaskWrite(req, task, "issue:mutate");
    await assertMayMoveToStage(req, { companyId, kind: req.body.kind ?? "creative" }, task, req.body.stage);
    const row = await creative.create(companyId, req.body, { actor: releaseActorFromRequest(req) });
    await audit(req, companyId, "creative_item.created", "issue", row.issueId, {
      creativeItemId: row.id,
      kind: row.kind,
      stage: row.stage,
      sourceItemId: row.sourceItemId,
    });
    if (row.sourceItemId) {
      // The task now also sits in its release or campaign (creative.create put it there).
      await audit(req, companyId, "issue.roadmap_item_set", "issue", row.issueId, {
        roadmapItemId: row.sourceItemId,
        source: "creative_item",
        creativeItemId: row.id,
      });
    }
    res.status(201).json(toCreativeItem(row));
  });

  router.get("/creative-items/:id", async (req, res) => {
    const row = await accessibleRow(req, creative.getRow(idParam(req, "Creative item not found")), "Creative item not found");
    await readableTask(req, row.issueId, "Creative item not found");
    // The reader's task filter also hides a build task and other proposals of the screen (design revisions).
    const detail = await creative.detail(row.id, {
      userId: viewerUserId(req),
      readCondition: await issueReadSqlCondition(db, req.actor),
    });
    if (!detail) throw notFound("Creative item not found", { code: "not_found" });
    res.json(detail);
  });

  router.patch("/creative-items/:id", validate(updateCreativeItemSchema), async (req, res) => {
    const row = await accessibleRow(req, creative.getRow(idParam(req, "Creative item not found")), "Creative item not found");
    const task = await readableTask(req, row.issueId, "Creative item not found");
    await assertTaskWrite(req, task, "issue:mutate");
    if (req.body.stage !== undefined && req.body.stage !== row.stage) {
      await assertMayMoveToStage(req, row, task, req.body.stage);
    }
    const sourceMoved = req.body.sourceItemId !== undefined && (req.body.sourceItemId ?? null) !== row.sourceItemId;
    const updated = await creative.update(row, req.body, { actor: releaseActorFromRequest(req) });
    await audit(req, row.companyId, "creative_item.updated", "issue", row.issueId, {
      creativeItemId: row.id,
      ...req.body,
      previousStage: row.stage,
      ...(sourceMoved ? { previousSourceItemId: row.sourceItemId } : {}),
    });
    // Fork (design revisions): a piece that closes takes its waiting version cards with it, so no decider
    // approves (and sends to the builder) a design nobody works on any more.
    const closedStages = CREATIVE_CLOSED_STAGES as readonly string[];
    if (closedStages.includes(updated.stage) && !closedStages.includes(row.stage)) {
      await withdrawPendingVersionCards(db, {
        piece: row,
        task,
        actor: commentAuthor(req),
        reason: "İş kapandı.",
        source: "creative_item_closed",
      });
    }
    if (sourceMoved) {
      // The task moved with the piece: its own log says so, as when the piece was made.
      await audit(req, row.companyId, "issue.roadmap_item_set", "issue", row.issueId, {
        roadmapItemId: updated.sourceItemId ?? null,
        previousRoadmapItemId: row.sourceItemId ?? null,
        source: "creative_item",
        creativeItemId: row.id,
      });
    }
    res.json(toCreativeItem(updated));
  });

  router.post("/creative-items/:id/versions", validate(createCreativeVersionSchema), async (req, res) => {
    const row = await accessibleRow(req, creative.getRow(idParam(req, "Creative item not found")), "Creative item not found");
    const task = await readableTask(req, row.issueId, "Creative item not found");
    await assertTaskWrite(req, task, "issue:mutate");
    // Fork (design revisions): an approved design takes no new revision, a closed piece no new version.
    if (row.kind === "design" && isApprovedDesignStage(row.stage)) {
      throw conflict("Bu tasarım onaylandı; yeni revizyon eklenemez.", {
        code: "design_already_approved",
        params: { stage: row.stage },
      });
    }
    if ((CREATIVE_CLOSED_STAGES as readonly string[]).includes(row.stage)) {
      throw conflict("Bu iş kapandı; yeni sürüm eklenemez.", { code: "creative_item_closed", params: { stage: row.stage } });
    }
    const { decisionCard, decisionCategory, decisionDepartmentKey, decisionUrgency, ...versionBody } = req.body;
    // Fork (creative sets): a set's first picture is the version's picture (the card shows it first).
    if (versionBody.media?.length && !versionBody.attachmentId) versionBody.attachmentId = versionBody.media[0]!.attachmentId;
    const roomsOn = decisionCard || row.kind === "design" ? await depts.isEnabled(row.companyId) : false;
    if (decisionCard && !roomsOn) {
      throw unprocessable("Bu şirkette odalar kurulu değil; karar kartı yönlendirilemez.", { code: "decision_routing_off" });
    }
    if (decisionCard && versionBody.decisionInteractionId) {
      throw unprocessable("Send decisionCard or decisionInteractionId, not both.", {
        code: "decision_card_invalid",
        problems: ["decisionInteractionId: leave it out when decisionCard makes the card in this call."],
      });
    }
    if (decisionCard && !versionBody.attachmentId) {
      throw unprocessable("A version's card shows its picture: send attachmentId with decisionCard.", {
        code: "decision_card_invalid",
        problems: ["attachmentId: upload the picture to the task and send its attachment id with decisionCard."],
      });
    }
    if (row.kind === "design" && roomsOn && versionBody.attachmentId && !versionBody.decisionInteractionId && !decisionCard) {
      throw unprocessable("Tasarım revizyonu karar kartıyla gönderilir.", {
        code: "design_version_needs_decision",
        hint: "Send decisionCard {question, what, why, ifYes, ifNo} in the same call; the server makes the routed card with the picture.",
      });
    }
    // A version's stage becomes the piece's stage, so the same stage rule applies.
    if (versionBody.stage && versionBody.stage !== row.stage) {
      await assertMayMoveToStage(req, row, task, versionBody.stage, { addsVersion: true });
    }
    let version;
    if (decisionCard && versionBody.attachmentId) {
      // An agent's card names the run that asked it, as on POST /issues/:id/interactions.
      if (req.actor.type === "agent" && !req.actor.runId?.trim()) throw unauthorized("Agent run id required");
      const actor = getActorInfo(req);
      const cardActor: DecisionCardActor = {
        actorType: actor.actorType,
        actorId: actor.actorId,
        userId: actor.actorType === "user" ? actor.actorId : null,
        agentId: actor.agentId,
        runId: actor.runId,
        identityContextId: req.actor.identityContextId ?? null,
        agentApiKeyId: actor.agentApiKeyId,
      };
      ({ version } = await postVersionWithCard(db, {
        piece: row,
        task,
        body: { ...versionBody, attachmentId: versionBody.attachmentId, decisionCard, decisionDepartmentKey, decisionUrgency },
        category: decisionCategory ?? (await pieceDecisionCategory(row)),
        actor: cardActor,
      }));
    } else {
      version = await creative.addVersion(row, versionBody, actorRefs(req));
    }
    await audit(req, row.companyId, "creative_item.version_added", "issue", row.issueId, {
      creativeItemId: row.id,
      versionId: version.id,
      versionNumber: version.versionNumber,
      decisionInteractionId: version.decisionInteractionId,
    });
    res.status(201).json(version);
  });

  router.patch("/creative-versions/:id", validate(updateCreativeVersionSchema), async (req, res) => {
    const version = await creative.getVersion(idParam(req, "Creative version not found"));
    const row = version ? await creative.getRow(version.creativeItemId) : null;
    const accessible = await accessibleRow(req, row, "Creative version not found");
    if (!version) throw notFound("Creative version not found", { code: "not_found" });
    await assertTaskWrite(req, await readableTask(req, accessible.issueId, "Creative version not found"), "issue:mutate");
    const updated = await creative.updateVersion(version, accessible.issueId, req.body);
    await audit(req, accessible.companyId, "creative_item.version_updated", "issue", accessible.issueId, {
      creativeItemId: accessible.id,
      versionId: version.id,
      ...req.body,
    });
    res.json(updated);
  });

  router.post("/creative-items/:id/comments", validate(createCreativeCommentSchema), async (req, res) => {
    const row = await accessibleRow(req, creative.getRow(idParam(req, "Creative item not found")), "Creative item not found");
    const task = await readableTask(req, row.issueId, "Creative item not found");
    await assertTaskWrite(req, task, "issue:comment");
    const author = commentAuthor(req);
    // People's messages also land in the task thread, where the agent doing the work reads them, and wake that
    // agent the way a comment on the task itself does; an agent's note is stored only (piece-comments.ts).
    // Fork (creative sets): a note on one picture of a set whose card still waits stays on the piece: the
    // deciders mark the pictures first and their answer wakes the designer once, with the list.
    const reviewNote = Boolean(req.body.mediaId) && (await mediaReviewOpen(req.body.mediaId));
    const { comment } = await addPieceComment(
      db,
      { heartbeat, audit: auditAs(req) },
      {
        piece: row,
        task,
        comment: req.body,
        author,
        copyToTask: author.actorType === "user" && !reviewNote,
        source: "creative_item",
      },
    );
    res.status(201).json(comment);
  });

  /** Fork (creative sets): whether the picture's version still waits for its decision. */
  async function mediaReviewOpen(mediaId: string): Promise<boolean> {
    const media = await getMediaRow(db, mediaId);
    return media ? versionDecisionPending(db, media.versionId) : false;
  }

  /**
   * Fork (creative sets, owner 2026-12-04): a decider's look at one picture of a set: `ok`, `fix` or
   * cleared. People only: the piece's deciders, or a company owner or admin. Only the newest version's
   * pictures are looked at, and not after the piece closed. A `note` is stored as a comment on the picture
   * (with its pin); while the version's card waits it stays on the piece, the answer carries it.
   */
  router.put("/creative-version-media/:id/verdict", validate(setCreativeMediaVerdictSchema), async (req, res) => {
    const media = await getMediaRow(db, idParam(req, "Picture not found"));
    const version = media ? await creative.getVersion(media.versionId) : null;
    const row = await accessibleRow(req, version ? creative.getRow(version.creativeItemId) : null, "Picture not found");
    if (!media || !version) throw notFound("Picture not found", { code: "not_found" });
    const task = await readableTask(req, row.issueId, "Picture not found");
    if (req.actor.type !== "board") {
      throw forbidden("Görsellere karar verenler bakar.", { code: "creative_media_people_only" });
    }
    const userId = viewerUserId(req);
    if (!isCompanyAdmin(req, row.companyId)) {
      const target = userId
        ? await depts.resolveRoutingTarget(row.companyId, { category: await pieceDecisionCategory(row) })
        : null;
      if (!userId || !target?.deciderUserIds.includes(userId)) {
        throw forbidden("Görsele karar veren, şirket sahibi ya da yönetici bakar.", { code: "creative_media_deciders_only" });
      }
    }
    if ((CREATIVE_CLOSED_STAGES as readonly string[]).includes(row.stage)) {
      throw conflict("Bu iş kapandı.", { code: "creative_item_closed", params: { stage: row.stage } });
    }
    if (!(await isNewestVersion(db, row.id, version.id))) {
      throw conflict("Bu görsel eski bir sürümün; yeni sürüme bakın.", { code: "creative_media_old_version" });
    }
    const updated = await setMediaVerdict(db, media, req.body.verdict, userId);
    let commentId: string | null = null;
    if (req.body.note) {
      const reviewOpen = await versionDecisionPending(db, version.id);
      const { comment } = await addPieceComment(
        db,
        { heartbeat, audit: auditAs(req) },
        {
          piece: row,
          task,
          comment: {
            body: req.body.note,
            versionId: version.id,
            mediaId: media.id,
            pinX: req.body.pinX ?? null,
            pinY: req.body.pinY ?? null,
          },
          author: commentAuthor(req),
          copyToTask: !reviewOpen,
          source: "creative_item",
        },
      );
      commentId = comment.id;
    }
    await audit(req, row.companyId, "creative_item.media_verdict_set", "issue", row.issueId, {
      creativeItemId: row.id,
      versionId: version.id,
      versionNumber: version.versionNumber,
      mediaId: media.id,
      position: media.position,
      verdict: req.body.verdict,
      commentId,
    });
    res.json({
      id: updated.id,
      verdict: updated.verdict,
      verdictAt: updated.verdictAt?.toISOString() ?? null,
      commentId,
    });
  });

  // ---------------------------------------------------------------------------
  // Fork (design revisions): the piece behind a task, and an approved design's build task
  // ---------------------------------------------------------------------------

  /** The piece of a task (a woken designer finds its work), with its screen and build task. */
  router.get("/issues/:id/creative-item", async (req, res) => {
    const issue = await accessibleRow(req, issuesSvc.getById(req.params.id as string), "Issue not found");
    const task = await readableTask(req, issue.id, "Issue not found");
    const piece = await creative.getByIssue(task.id);
    if (!piece) throw notFound("Bu görev bir tasarım ya da kreatif iş değil.", { code: "not_found" });
    const [summary] = await creative.summarize(task.companyId, [piece], {
      readCondition: await issueReadSqlCondition(db, req.actor),
    });
    if (!summary) throw notFound("Issue not found", { code: "not_found" });
    const screen = piece.designScreenId ? await screens.getRow(piece.designScreenId) : null;
    const body: IssueCreativeItem = {
      ...summary,
      screen: screen && !screen.archivedAt
        ? { id: screen.id, projectId: screen.projectId, area: screen.area, name: screen.name }
        : null,
    };
    res.json(body);
  });

  /** Opens the build task of an approved design when the approval could not (no builder then, or a failure). */
  router.post("/creative-items/:id/build-task", async (req, res) => {
    const row = await accessibleRow(req, creative.getRow(idParam(req, "Creative item not found")), "Creative item not found");
    await readableTask(req, row.issueId, "Creative item not found");
    await assertBuildTaskAllowed(req, row);
    const notReady = () =>
      conflict("Yapım görevi yalnız onaylanmış ve yapımı açılmamış bir tasarım için açılır.", {
        code: "design_build_not_ready",
        params: { stage: row.stage },
      });
    if (row.kind !== "design" || !["final", "live"].includes(row.stage) || row.buildIssueId) throw notReady();
    const actor = getActorInfo(req);
    const outcome = await openBuildTask(db, {
      pieceId: row.id,
      actor: { actorType: actor.actorType, actorId: actor.actorId, agentId: actor.agentId, runId: actor.runId },
      heartbeat,
      source: "build_task_retry",
    });
    if (outcome.kind === "builder_missing") {
      throw unprocessable("Bu ürünün yapımcısı seçilmedi.", {
        code: "design_roles_missing",
        params: { projectId: row.projectId, role: "builder" },
      });
    }
    if (outcome.kind !== "created") throw notReady();
    const assignee = outcome.issue.assigneeAgentId
      ? await db
        .select({ name: agents.name })
        .from(agents)
        .where(eq(agents.id, outcome.issue.assigneeAgentId))
        .then((rows) => rows[0]?.name ?? null)
      : null;
    const body: DesignBuildTaskResult = {
      creativeItemId: row.id,
      buildIssue: {
        id: outcome.issue.id,
        identifier: outcome.issue.identifier ?? null,
        title: outcome.issue.title,
        status: outcome.issue.status,
        assigneeAgentName: assignee,
      },
    };
    res.status(201).json(body);
  });

  // ---------------------------------------------------------------------------
  // Performance numbers
  // ---------------------------------------------------------------------------

  router.post(
    "/companies/:companyId/performance-metrics",
    validate(recordPerformanceMetricsSchema),
    async (req, res) => {
      const companyId = companyParam(req);
      const metrics = await performance.record(companyId, req.body, actorRefs(req));
      await audit(req, companyId, "performance.recorded", req.body.subjectKind, req.body.subjectId, {
        metricKeys: metrics.map((metric) => metric.metricKey),
      });
      res.status(201).json(metrics);
    },
  );

  router.get("/companies/:companyId/performance-metrics", async (req, res) => {
    const companyId = companyParam(req);
    const subjectKind = queryValue<PerformanceSubjectKind>(req.query.subjectKind, PERFORMANCE_SUBJECT_KINDS);
    const subjectId = queryId(req, "subjectId");
    if (!subjectKind || !subjectId) {
      res.status(400).json({ error: "subjectKind and subjectId are required" });
      return;
    }
    res.json(await performance.series(companyId, subjectKind, subjectId));
  });

  // ---------------------------------------------------------------------------
  // Product design screens
  // ---------------------------------------------------------------------------

  router.get("/projects/:id/design-screens", async (req, res) => {
    const projectId = idParam(req, "Project not found");
    // A private product the caller may not read answers like a missing one (upstream project privacy).
    const project = await readableProject(req, projectId, "Project not found");
    // Its design proposals are tasks that can sit in other products: then the company-wide read
    // boundary, in the same order as the product's version history (404 first, then 403).
    await assertWideTaskReader(access, req, project.companyId);
    // Proposals whose task the caller may not read are left out (and do not count in what a screen shows).
    res.json(await screens.list(project, { readCondition: await issueReadSqlCondition(db, req.actor) }));
  });

  router.post("/companies/:companyId/design-screens", validate(createDesignScreenSchema), async (req, res) => {
    const companyId = companyParam(req);
    // Fork (design revisions): board users, or the agent that is the product's designer.
    await assertScreenWrite(req, companyId, req.body.projectId);
    // What the screen shows leaves out proposals whose task the caller may not read.
    const screen = await screens.create(companyId, req.body, { readCondition: await issueReadSqlCondition(db, req.actor) });
    await audit(req, companyId, "design_screen.created", "project", screen.projectId, {
      screenId: screen.id,
      area: screen.area,
      name: screen.name,
    });
    res.status(201).json(screen);
  });

  router.patch("/design-screens/:id", validate(updateDesignScreenSchema), async (req, res) => {
    const row = await accessibleRow(req, screens.getRow(idParam(req, "Design screen not found")), "Design screen not found");
    await assertScreenWrite(req, row.companyId, row.projectId);
    const screen = await screens.update(row, req.body, { readCondition: await issueReadSqlCondition(db, req.actor) });
    await audit(req, row.companyId, "design_screen.updated", "project", row.projectId, { screenId: row.id, ...req.body });
    res.json(screen);
  });

  // ---------------------------------------------------------------------------
  // Fork (design revisions): product roles, a screen's revisions and its chat
  // ---------------------------------------------------------------------------

  /** Who designs and builds a product and how its designs are decided; owners and admins only. */
  router.put("/projects/:id/design-roles", validate(setProjectDesignRolesSchema), async (req, res) => {
    const project = await readableProject(req, idParam(req, "Project not found"), "Project not found");
    assertCompanyAdmin(req, project.companyId);
    const { roles, previous, next } = await designRoles.set(project, req.body, viewerUserId(req));
    await audit(req, project.companyId, "project.design_roles_set", "project", project.id, {
      projectId: project.id,
      designerAgentId: next.designerAgentId,
      builderAgentId: next.builderAgentId,
      decisionCategory: next.decisionCategory,
      designSiteUrl: next.designSiteUrl,
      previous,
    });
    res.json(roles);
  });

  /** One screen: every revision of every proposal the caller may read, its chat and the open proposal. */
  router.get("/design-screens/:id", async (req, res) => {
    const { row, project } = await readableScreen(req);
    res.json(
      await screens.detail(row, project, {
        userId: viewerUserId(req),
        readCondition: await issueReadSqlCondition(db, req.actor),
      }),
    );
  });

  /**
   * A message in a screen's chat (contract C2): finds the open proposal or opens one for the product's
   * designer, and the message wakes the designer directly. Board users and agents (the PM from a chat).
   */
  router.post("/design-screens/:id/comments", validate(createDesignScreenCommentSchema), async (req, res) => {
    const { row, project } = await readableScreen(req);
    if (row.status === "retired") {
      throw conflict("Bu ekran artık kullanılmıyor.", { code: "design_screen_retired", params: { screenId: row.id } });
    }
    const result = await screens.comment({
      screen: row,
      project,
      body: req.body,
      author: { ...commentAuthor(req), identityContextId: req.actor.identityContextId ?? null },
      readCondition: await issueReadSqlCondition(db, req.actor),
      heartbeat,
      audit: auditAs(req),
      assertCanAssign: (assigneeAgentId) => assertCanAssignDesigner(req, project, assigneeAgentId),
      assertCanComment: (task) => assertTaskWrite(req, task, "issue:comment"),
    });
    res.status(201).json(result);
  });

  return router;
}

