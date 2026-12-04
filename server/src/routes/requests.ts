/**
 * Fork (Talepler, 2026-12-04): the request board API. People enter requests on
 * a Trello-like board; the intake agent asks them what it needs, the planner
 * opens the real tasks under the request. Every route is company-scoped; a
 * request of another company reads as missing (404). Mutations are logged.
 * Plan: doc/plans/2026-12-04-talepler.md.
 */
import { Router, type Request } from "express";
import type { Db } from "@paperclipai/db";
import {
  cancelRequestSchema,
  createRequestSchema,
  isUuidLike,
  reopenRequestSchema,
  updateRequestBoardSchema,
  updateRequestSchema,
} from "@paperclipai/shared";
import { forbidden, notFound } from "../errors.js";
import { validate } from "../middleware/validate.js";
import { issueReadSqlCondition, type AuthorizationActor } from "../services/authorization.js";
import { heartbeatService } from "../services/heartbeat.js";
import type { IssueAssignmentWakeupDeps } from "../services/issue-assignment-wakeup.js";
import type { PluginWorkerManager } from "../services/plugin-worker-manager.js";
import { requestService, type RequestActorRef, type RequestViewer } from "../services/requests/index.js";
import { assertCompanyAccess, getActorInfo, hasCompanyAccess } from "./authz.js";

export interface RequestRoutesOptions {
  pluginWorkerManager?: PluginWorkerManager;
  /** Tests pass a wake double. */
  heartbeat?: IssueAssignmentWakeupDeps;
}

function viewerUserId(req: Request): string | null {
  if (req.actor.type !== "board") return null;
  return req.actor.userId ?? (req.actor.source === "local_implicit" ? "local-board" : null);
}

/** Owners and admins of the company, instance admins and the local board. */
function isCompanyAdmin(req: Request, companyId: string): boolean {
  if (req.actor.type !== "board") return false;
  if (req.actor.source === "local_implicit" || req.actor.isInstanceAdmin) return true;
  const membership = req.actor.memberships?.find((item) => item.companyId === companyId && item.status === "active");
  return membership?.membershipRole === "owner" || membership?.membershipRole === "admin";
}

/** May write in the company, as `assertCompanyAccess` judges a POST: an active member who is not a viewer. */
function canWriteIn(req: Request, companyId: string): boolean {
  if (req.actor.type !== "board") return false;
  if (req.actor.source === "local_implicit" || req.actor.isInstanceAdmin) return true;
  if (!Array.isArray(req.actor.memberships)) return (req.actor.companyIds ?? []).includes(companyId);
  const membership = req.actor.memberships.find((item) => item.companyId === companyId);
  return Boolean(membership && membership.status === "active" && membership.membershipRole !== "viewer");
}

function actorRef(req: Request): RequestActorRef {
  const actor = getActorInfo(req);
  return {
    actorType: actor.actorType,
    actorId: actor.actorId,
    agentId: actor.agentId ?? null,
    runId: actor.runId ?? null,
  };
}

export function requestRoutes(db: Db, options: RequestRoutesOptions = {}) {
  const router = Router();
  let heartbeat: IssueAssignmentWakeupDeps | null = options.heartbeat ?? null;
  const service = () => {
    heartbeat ??= heartbeatService(db, { pluginWorkerManager: options.pluginWorkerManager });
    return requestService(db, { heartbeat });
  };

  async function viewerFor(req: Request, companyId: string): Promise<RequestViewer> {
    return {
      userId: viewerUserId(req),
      isAdmin: isCompanyAdmin(req, companyId),
      canWrite: canWriteIn(req, companyId),
      readCondition: await issueReadSqlCondition(db, req.actor as unknown as AuthorizationActor),
    };
  }

  /** The path's company after the access check; a malformed id is a company that does not exist. */
  function companyParam(req: Request): string {
    const companyId = String(req.params.companyId ?? "");
    if (!isUuidLike(companyId)) throw notFound("Company not found", { code: "not_found" });
    assertCompanyAccess(req, companyId);
    return companyId;
  }

  /** The request's company after the access check; another company's request reads as missing. */
  async function requestCompany(req: Request): Promise<{ issueId: string; companyId: string }> {
    const issueId = String(req.params.id ?? "");
    if (!isUuidLike(issueId)) throw notFound("Request not found", { code: "not_found" });
    const companyId = await service().companyOf(issueId);
    if (!companyId || !hasCompanyAccess(req, companyId)) throw notFound("Request not found", { code: "not_found" });
    assertCompanyAccess(req, companyId);
    return { issueId, companyId };
  }

  function requireBoardUser(req: Request) {
    if (req.actor.type !== "board" || !viewerUserId(req)) throw forbidden("A signed-in board user is required");
  }

  router.get("/companies/:companyId/request-board", async (req, res) => {
    const companyId = companyParam(req);
    res.json(await service().getSettings(companyId, await viewerFor(req, companyId)));
  });

  router.put("/companies/:companyId/request-board", validate(updateRequestBoardSchema), async (req, res) => {
    const companyId = companyParam(req);
    requireBoardUser(req);
    res.json(await service().updateSettings(companyId, req.body, await viewerFor(req, companyId), actorRef(req)));
  });

  router.get("/companies/:companyId/requests", async (req, res) => {
    const companyId = companyParam(req);
    const includeCancelled = req.query.include === "cancelled";
    res.json(await service().board(companyId, await viewerFor(req, companyId), { includeCancelled }));
  });

  router.get("/companies/:companyId/requests/archive", async (req, res) => {
    const companyId = companyParam(req);
    res.json({ items: await service().archive(companyId, await viewerFor(req, companyId)) });
  });

  router.get("/companies/:companyId/requests/counts", async (req, res) => {
    const companyId = companyParam(req);
    res.json(await service().counts(companyId, await viewerFor(req, companyId)));
  });

  router.post("/companies/:companyId/requests", validate(createRequestSchema), async (req, res) => {
    const companyId = companyParam(req);
    requireBoardUser(req);
    res.status(201).json(await service().create(companyId, req.body, await viewerFor(req, companyId), actorRef(req)));
  });

  router.get("/requests/:id", async (req, res) => {
    const { issueId, companyId } = await requestCompany(req);
    res.json(await service().detail(issueId, await viewerFor(req, companyId)));
  });

  router.patch("/requests/:id", validate(updateRequestSchema), async (req, res) => {
    const { issueId, companyId } = await requestCompany(req);
    requireBoardUser(req);
    res.json(await service().update(issueId, req.body, await viewerFor(req, companyId), actorRef(req)));
  });

  router.post("/requests/:id/accept", async (req, res) => {
    const { issueId, companyId } = await requestCompany(req);
    requireBoardUser(req);
    res.json(await service().accept(issueId, await viewerFor(req, companyId), actorRef(req)));
  });

  router.post("/requests/:id/reopen", validate(reopenRequestSchema), async (req, res) => {
    const { issueId, companyId } = await requestCompany(req);
    requireBoardUser(req);
    res.json(await service().reopen(issueId, req.body.note, await viewerFor(req, companyId), actorRef(req)));
  });

  router.post("/requests/:id/cancel", validate(cancelRequestSchema), async (req, res) => {
    const { issueId, companyId } = await requestCompany(req);
    requireBoardUser(req);
    res.json(await service().cancel(issueId, req.body.note ?? null, await viewerFor(req, companyId), actorRef(req)));
  });

  return router;
}
