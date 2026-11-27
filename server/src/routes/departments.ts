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
 *   GET    /companies/:companyId/decision-center?view=mine|all   board user
 *   GET    /companies/:companyId/roadmap?kind=&projectId=    member or agent
 *   GET    /release-templates                                any signed-in actor
 *   POST   /companies/:companyId/roadmap-items               board or agent
 *   GET    /roadmap-items/:id                                member or agent with company-wide read access: tasks it may
 *                                                            read and their open decisions
 *   PATCH  /roadmap-items/:id                                board or agent
 *   GET    /issues/:id/roadmap-items                         member or agent who may read the task
 *   PUT    /issues/:id/roadmap-item                          board or agent (with the task's summary)
 *   GET    /issues/:id/decision-outcomes                     member or agent who may read the task: how its routed decisions ended
 *   GET    /companies/:companyId/creative-items?kind=&stage=&sourceItemId=&projectId=&closedWithinDays=
 *                                                            member or agent with company-wide read access
 *   POST   /companies/:companyId/creative-items              board or agent that may change the task
 *   GET    /creative-items/:id                               member or agent that may read the task: context, versions, comments
 *   PATCH  /creative-items/:id                               board or agent that may change the task
 *   POST   /creative-items/:id/versions                      board or agent that may change the task
 *   PATCH  /creative-versions/:id                            board or agent that may change the task
 *   POST   /creative-items/:id/comments                      anyone who may comment on the task
 *   POST   /companies/:companyId/performance-metrics         board or agent
 *   GET    /companies/:companyId/performance-metrics?subjectKind=&subjectId=
 *   GET    /projects/:id/design-screens                      member or agent who may read the product, with company-wide
 *                                                            read access
 *   POST   /companies/:companyId/design-screens              board or agent
 *   PATCH  /design-screens/:id                               board or agent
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
 */
import { Router, type Request } from "express";
import { eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { projects } from "@paperclipai/db";
import {
  CAMPAIGN_CHECKLIST_TEMPLATE,
  CREATIVE_ITEM_KINDS,
  CREATIVE_STAGES,
  DEFAULT_ORGANIZATION_PRESET,
  DEPARTMENT_FLOW_WAIT_MAX_LIMIT,
  ORGANIZATION_PRESETS,
  PERFORMANCE_SUBJECT_KINDS,
  RELEASE_CHECKLIST_TEMPLATES,
  ROADMAP_ITEM_KINDS,
  applyOrganizationPresetSchema,
  archiveDepartmentSchema,
  hasArchiveBlockers,
  reorderDepartmentsSchema,
  setDepartmentCategoriesSchema,
  type DepartmentArchiveResult,
  createCreativeCommentSchema,
  createCreativeItemSchema,
  createCreativeVersionSchema,
  createDepartmentSchema,
  createDepartmentStandingRuleSchema,
  createDesignScreenSchema,
  createRoadmapItemSchema,
  recordPerformanceMetricsSchema,
  setDecisionCategoryRoutesSchema,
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
  type CreativeItemKind,
  type CreativeStage,
  type UpdateDepartment,
  type IssueDecisionOutcomesResponse,
  type PerformanceSubjectKind,
  type RoadmapItemDetail,
  type RoadmapItemKind,
} from "@paperclipai/shared";
import { badRequest, conflict, forbidden, notFound, unprocessable } from "../errors.js";
import { logger } from "../middleware/logger.js";
import { validate } from "../middleware/validate.js";
import { accessService } from "../services/access.js";
import { issueReadSqlCondition } from "../services/authorization.js";
import { heartbeatService, issueService, logActivity } from "../services/index.js";
import { shouldWakeAssigneeForIssueComment } from "../services/issue-comment-wakeup.js";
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
    piece: { companyId: string; kind: string; id?: string; stage?: string },
    task: CreativeTaskRef,
    stage: string | null | undefined,
    options: { addsVersion?: boolean } = {},
  ) {
    if (!stage || !DECIDED_CREATIVE_STAGES.has(stage)) return;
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

  /**
   * A room list or summary a board user gets back from a change: switched-off
   * rules too, and stats that count only the tasks they may read (as GET departments).
   */
  async function boardListOptions(req: Request) {
    return { includeArchivedRules: true, readCondition: await issueReadSqlCondition(db, req.actor) };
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
    await audit(req, companyId, "department.created", "department", row.id, {
      key: row.key,
      name: row.name,
      color: row.color ?? null,
      sortOrder: row.sortOrder,
      leadAgentId: row.leadAgentId ?? null,
      ...(leadRoomBefore ? { leadMovedFromDepartmentId: leadRoomBefore.id } : {}),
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
    res.json(await roomSetup.settings(companyId, { canManage: isCompanyAdmin(req, companyId) }));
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
    assertCompanyAdmin(req, existing.companyId);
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
    if (leadCleared || leadMoved || departmentPatchChanges(existing, input)) {
      await audit(req, existing.companyId, "department.updated", "department", row.id, {
        ...req.body,
        ...(leadMoved ? { leadMovedFromDepartmentId: leadRoomBefore!.id } : {}),
        ...(leadCleared ? { leadCleared: true, previousLeadAgentId: existing.leadAgentId } : {}),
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
    assertCompanyAdmin(req, existing.companyId);
    const change = await depts.setAgents(existing, req.body.agentIds);
    // The same agents again (the lead already placed by PATCH, say) log nothing.
    if (change.added.length > 0 || change.removed.length > 0) {
      await audit(req, existing.companyId, "department.agents_set", "department", existing.id, {
        agentIds: req.body.agentIds,
        previousAgentIds: change.previous,
        added: change.added,
        removed: change.removed,
        movedFrom: change.movedFrom,
        ...(change.leadKept ? { leadKept: true } : {}),
      });
    }
    res.json(await depts.summary(existing.id, await boardListOptions(req)));
  });

  router.put("/departments/:id/projects", validate(setDepartmentProjectsSchema), async (req, res) => {
    const existing = await accessibleRow(req, depts.getById(idParam(req, "Department not found")), "Department not found");
    assertCompanyAdmin(req, existing.companyId);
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
    const view = req.query.view === "all" ? "all" : "mine";
    res.json(await routing.center(companyId, userId, view));
  });

  // ---------------------------------------------------------------------------
  // Roadmap: releases and campaigns
  // ---------------------------------------------------------------------------

  router.get("/release-templates", async (req, res) => {
    assertAuthenticated(req);
    res.json({ releases: RELEASE_CHECKLIST_TEMPLATES, campaign: CAMPAIGN_CHECKLIST_TEMPLATE });
  });

  router.get("/companies/:companyId/roadmap", async (req, res) => {
    const companyId = companyParam(req);
    res.json(
      await roadmap.list(companyId, {
        kind: queryValue<RoadmapItemKind>(req.query.kind, ROADMAP_ITEM_KINDS),
        projectId: queryId(req, "projectId"),
        includeArchived: req.query.archived === "true",
      }),
    );
  });

  router.post("/companies/:companyId/roadmap-items", validate(createRoadmapItemSchema), async (req, res) => {
    const companyId = companyParam(req);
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
    const decisions = issueIds.length
      ? (await routing.center(row.companyId, viewerUserId(req) ?? "", "all", { issueIds })).items
      : [];
    const body: RoadmapItemDetail = { ...detail, decisions };
    res.json(body);
  });

  router.patch("/roadmap-items/:id", validate(updateRoadmapItemSchema), async (req, res) => {
    const row = await accessibleRow(req, roadmap.getRow(idParam(req, "Roadmap item not found")), "Roadmap item not found");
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
    const detail = await creative.detail(row.id, { userId: viewerUserId(req) });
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
    // A version's stage becomes the piece's stage, so the same stage rule applies.
    if (req.body.stage && req.body.stage !== row.stage) {
      await assertMayMoveToStage(req, row, task, req.body.stage, { addsVersion: true });
    }
    const version = await creative.addVersion(row, req.body, actorRefs(req));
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
    const actor = actorRefs(req);
    const comment = await creative.addComment(row, req.body, actor);
    // People's suggestions also land in the task thread, where the agent doing the work reads them,
    // and wake that agent the way a comment on the task itself does.
    let taskCommentId: string | null = null;
    if (actor.userId) {
      const where = [
        req.body.mediaTimeSec !== undefined && req.body.mediaTimeSec !== null ? `${req.body.mediaTimeSec}. saniye` : null,
        req.body.pinX !== undefined && req.body.pinX !== null && req.body.pinY !== undefined && req.body.pinY !== null
          ? `görselde %${Math.round(req.body.pinX * 100)} / %${Math.round(req.body.pinY * 100)}`
          : null,
      ].filter(Boolean).join(", ");
      const taskComment = await issuesSvc.addComment(
        row.issueId,
        `Düzeltme önerisi${where ? ` (${where})` : ""}: ${req.body.body}`,
        { userId: actor.userId },
      );
      taskCommentId = taskComment.id;
      // The task's own log and live feed show the copy, like a comment written on the task.
      await audit(req, row.companyId, "issue.comment_added", "issue", row.issueId, {
        commentId: taskComment.id,
        bodySnippet: taskComment.body.slice(0, 120),
        identifier: task.identifier,
        issueTitle: task.title,
        source: "creative_item",
        creativeItemId: row.id,
      });
      await wakeAssigneeForTaskComment(req, row.issueId, taskComment);
    }
    await audit(req, row.companyId, "creative_item.commented", "issue", row.issueId, {
      creativeItemId: row.id,
      commentId: comment.id,
      versionId: comment.versionId,
      taskCommentId,
    });
    res.status(201).json(comment);
  });

  /**
   * The assignee wake of the task comment route (routes/issues.ts, POST
   * /issues/:id/comments): reason `issue_commented`, the same payload and
   * context, and the same rule (no wake for a closed task or the agent's own
   * comment). It is read after the comment exists, so a task that was just
   * closed or handed over wakes nobody, or the new assignee.
   */
  async function wakeAssigneeForTaskComment(
    req: Request,
    issueId: string,
    comment: { id: string; createdByRunId?: string | null },
  ) {
    const actor = getActorInfo(req);
    const task = await issuesSvc.getById(issueId).catch((err) => {
      logger.warn({ err, issueId }, "failed to read the task for a creative comment wake");
      return null;
    });
    const assigneeId = task?.assigneeAgentId ?? null;
    if (!task || !assigneeId) return;
    const shouldWake = shouldWakeAssigneeForIssueComment({
      selfComment: actor.actorType === "agent" && actor.actorId === assigneeId,
      resumeRequested: false,
      commentCreatedByRunId: comment.createdByRunId ?? null,
      issueAtCommentStart: task,
      reopened: false,
      currentStatus: task.status,
    });
    if (!shouldWake) return;
    void heartbeat
      .wakeup(assigneeId, {
        source: "automation",
        triggerDetail: "system",
        reason: "issue_commented",
        payload: { issueId, commentId: comment.id, mutation: "comment" },
        requestedByActorType: actor.actorType,
        requestedByActorId: actor.actorId,
        contextSnapshot: {
          issueId,
          taskId: issueId,
          commentId: comment.id,
          wakeCommentId: comment.id,
          source: "issue.comment",
          wakeReason: "issue_commented",
        },
      })
      .catch((err) => logger.warn({ err, issueId, agentId: assigneeId }, "failed to wake agent on issue comment"));
  }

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
    const project = await accessibleRow(
      req,
      db
        .select({ id: projects.id, companyId: projects.companyId })
        .from(projects)
        .where(eq(projects.id, projectId))
        .then((rows) => rows[0] ?? null),
      "Project not found",
    );
    // A private product the caller may not read answers like a missing one (upstream project privacy).
    const projectRead = await access.decide({
      actor: req.actor,
      action: "project:read",
      resource: { type: "project", companyId: project.companyId, projectId: project.id },
    });
    if (!projectRead.allowed) throw notFound("Project not found", { code: "not_found" });
    // Its design proposals are tasks that can sit in other products: then the company-wide read
    // boundary, in the same order as the product's version history (404 first, then 403).
    await assertWideTaskReader(access, req, project.companyId);
    // Proposals whose task the caller may not read are left out.
    res.json(await screens.list(project, { readCondition: await issueReadSqlCondition(db, req.actor) }));
  });

  router.post("/companies/:companyId/design-screens", validate(createDesignScreenSchema), async (req, res) => {
    const companyId = companyParam(req);
    const screen = await screens.create(companyId, req.body);
    await audit(req, companyId, "design_screen.created", "project", screen.projectId, {
      screenId: screen.id,
      area: screen.area,
      name: screen.name,
    });
    res.status(201).json(screen);
  });

  router.patch("/design-screens/:id", validate(updateDesignScreenSchema), async (req, res) => {
    const row = await accessibleRow(req, screens.getRow(idParam(req, "Design screen not found")), "Design screen not found");
    const screen = await screens.update(row, req.body);
    await audit(req, row.companyId, "design_screen.updated", "project", row.projectId, { screenId: row.id, ...req.body });
    res.json(screen);
  });

  return router;
}

