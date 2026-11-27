/**
 * Fork (release-work): the release tag on tasks, what a blocked task waits
 * for, and the release label sync. Plan:
 * doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md §7.10 and §7.11.
 *
 *   GET    /companies/:companyId/issue-release-tags?issueIds=a,b   member or agent with company-wide read access: release (id, label, status, the release it moved from) and, for blocked tasks, what they wait for
 *   PUT    /issues/:id/wait-reason                                 board or agent that may change the task: { kind, note, untilAt?, waitingOnUserId? }
 *   DELETE /issues/:id/wait-reason                                 board or agent that may change the task
 *   POST   /companies/:companyId/release-labels/sync               board: (re)labels the tasks of every release
 *
 * Setting `blocked` with a wait in one request is `PATCH /issues/:id` with
 * `waitReason` (fork hook in routes/issues.ts).
 *
 * Mounted before `departmentRoutes`: the departments roadmap handlers call the
 * roadmap service without an actor, so this router runs those requests with
 * the caller as the actor of the release label changes they cause. For
 * `PUT /issues/:id/roadmap-item` it also checks first that the caller may read
 * (404) and change (403) the task, because linking, moving and unlinking a
 * release rewrites the task's labels.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import { ISSUE_RELEASE_TAGS_MAX_IDS, issueWaitReasonInputSchema, type IssueReleaseTagsResponse } from "@paperclipai/shared";
import { badRequest, forbidden, notFound } from "../errors.js";
import { validate } from "../middleware/validate.js";
import { accessService } from "../services/access.js";
import { issueReadSqlCondition } from "../services/authorization.js";
import { issueService } from "../services/issues.js";
import { issueWaitService } from "../services/departments/issue-waits.js";
import {
  RELEASE_SYSTEM_ACTOR,
  releaseActorFromRequest,
  releaseLabelsService,
  runWithReleaseActor,
} from "../services/departments/release-labels.js";
import { assertBoard, assertCompanyAccess, getAccessibleResource, hasCompanyAccess } from "./authz.js";
import { assertWideTaskReader } from "./departments-read-boundary.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Runs the rest of the request with its caller as the actor of release label changes. */
function withRequestReleaseActor(req: Request, _res: Response, next: NextFunction) {
  const actor = releaseActorFromRequest(req);
  if (!actor) {
    next();
    return;
  }
  runWithReleaseActor(actor, () => next(), req.actor);
}

/** The path's `:companyId` after the access check; a malformed id is a company that does not exist (404). */
function companyParam(req: Request): string {
  const companyId = req.params.companyId;
  if (typeof companyId !== "string" || !UUID_RE.test(companyId)) throw notFound("Company not found", { code: "not_found" });
  assertCompanyAccess(req, companyId);
  return companyId;
}

function parseIssueIds(raw: unknown): string[] {
  const values = (Array.isArray(raw) ? raw : [raw])
    .flatMap((value) => (typeof value === "string" ? value.split(",") : []))
    .map((value) => value.trim())
    .filter(Boolean);
  const ids = Array.from(new Set(values));
  if (ids.length > ISSUE_RELEASE_TAGS_MAX_IDS) {
    throw badRequest(`At most ${ISSUE_RELEASE_TAGS_MAX_IDS} issueIds per request`);
  }
  if (ids.some((id) => !UUID_RE.test(id))) throw badRequest("issueIds must be task ids (UUIDs)");
  return ids;
}

export function releaseWorkRoutes(db: Db) {
  const router = Router();
  const issuesSvc = issueService(db);
  const waits = issueWaitService(db);
  const releaseLabels = releaseLabelsService(db);
  const access = accessService(db);

  type ChangeableIssue = {
    id: string;
    companyId: string;
    projectId: string | null;
    parentId: string | null;
    assigneeAgentId: string | null;
    assigneeUserId: string | null;
    status: string;
  };

  function decideIssueAccess(req: Request, issue: ChangeableIssue, action: "issue:read" | "issue:mutate") {
    return access.decide({
      actor: req.actor,
      action,
      resource: {
        type: "issue",
        companyId: issue.companyId,
        issueId: issue.id,
        projectId: issue.projectId,
        parentIssueId: issue.parentId,
        assigneeAgentId: issue.assigneeAgentId,
        assigneeUserId: issue.assigneeUserId,
        status: issue.status,
      },
      scope: {
        issueId: issue.id,
        projectId: issue.projectId,
        parentIssueId: issue.parentId,
        assigneeAgentId: issue.assigneeAgentId,
        assigneeUserId: issue.assigneeUserId,
      },
    });
  }

  /**
   * The caller may read (else 404, so a private task stays unseen) and change
   * (else 403) this task: the same decisions the issue update route makes,
   * including an agent's run lock on another agent's task that is in progress.
   */
  async function assertMayChangeIssue(req: Request, issue: ChangeableIssue) {
    if (!(await decideIssueAccess(req, issue, "issue:read")).allowed) {
      throw notFound("Issue not found", { code: "not_found" });
    }
    if (!(await decideIssueAccess(req, issue, "issue:mutate")).allowed) {
      throw forbidden("You may not change this task", { code: "issue_write_denied" });
    }
    if (
      req.actor.type === "agent" &&
      issue.status === "in_progress" &&
      issue.assigneeAgentId &&
      issue.assigneeAgentId !== req.actor.agentId
    ) {
      const override = req.actor.agentId
        ? await access.decide({
          actor: { type: "agent", agentId: req.actor.agentId, companyId: issue.companyId },
          action: "tasks:manage_active_checkouts",
          resource: { type: "issue", companyId: issue.companyId, assigneeAgentId: issue.assigneeAgentId },
        })
        : null;
      if (!override?.allowed) {
        throw forbidden("Another agent is working on this task; change it after its run ends.", {
          code: "issue_write_assignee_run_lock",
        });
      }
    }
  }

  // The departments roadmap handlers: release label changes are made by the caller.
  router.post("/companies/:companyId/roadmap-items", withRequestReleaseActor);
  router.patch("/roadmap-items/:id", withRequestReleaseActor);
  // Linking, moving or unlinking rewrites the task's labels: only a caller who may change the
  // task does it. A task that is missing or in another company is left to the departments
  // route (its usual 404).
  router.put("/issues/:id/roadmap-item", async (req, res, next) => {
    const issue = await issuesSvc.getById(req.params.id as string);
    if (issue && hasCompanyAccess(req, issue.companyId)) {
      assertCompanyAccess(req, issue.companyId);
      await assertMayChangeIssue(req, issue);
    }
    withRequestReleaseActor(req, res, next);
  });

  router.get("/companies/:companyId/issue-release-tags", async (req, res) => {
    const companyId = companyParam(req);
    // The tags of any batch of tasks, with wait notes and blocker titles: the company-wide read
    // boundary of the other release reads (403 `scoped_key_denied` / `task_list_access_denied`).
    await assertWideTaskReader(access, req, companyId);
    const issueIds = parseIssueIds(req.query.issueIds);
    const readCondition = await issueReadSqlCondition(db, req.actor);
    const body: IssueReleaseTagsResponse = {
      companyId,
      tags: await waits.tags(companyId, issueIds, readCondition),
    };
    res.json(body);
  });

  router.put("/issues/:id/wait-reason", validate(issueWaitReasonInputSchema), async (req, res) => {
    const issue = await getAccessibleResource(req, res, issuesSvc.getById(req.params.id as string), "Issue not found");
    if (!issue) return;
    await assertMayChangeIssue(req, issue);
    const row = await waits.set(issue, req.body, releaseActorFromRequest(req) ?? RELEASE_SYSTEM_ACTOR);
    res.json({
      issueId: issue.id,
      kind: row?.kind ?? req.body.kind,
      note: row?.note ?? req.body.note,
      untilAt: row?.untilAt ? row.untilAt.toISOString() : null,
      waitingOnUserId: row?.waitingOnUserId ?? null,
      updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null,
    });
  });

  router.delete("/issues/:id/wait-reason", async (req, res) => {
    const issue = await getAccessibleResource(req, res, issuesSvc.getById(req.params.id as string), "Issue not found");
    if (!issue) return;
    await assertMayChangeIssue(req, issue);
    const removed = await waits.clear(issue, releaseActorFromRequest(req) ?? RELEASE_SYSTEM_ACTOR);
    res.json({ issueId: issue.id, removed });
  });

  // Board only: it may change the labels of any task of the company, and its answer names them.
  router.post("/companies/:companyId/release-labels/sync", async (req, res) => {
    const companyId = companyParam(req);
    assertBoard(req);
    res.json(await releaseLabels.syncCompany(companyId, releaseActorFromRequest(req) ?? RELEASE_SYSTEM_ACTOR));
  });

  return router;
}
