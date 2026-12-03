/**
 * Fork (agent knowledge, owner 2026-12-03): facts and advice saved for one agent, which every run of that agent reads
 * in its run brief ("## Hafızan"). doc/agent-knowledge.md
 *
 *   GET    /agents/me/knowledge          the calling agent's entries (a run-bound agent token)
 *   POST   /agents/me/knowledge          the agent saves an entry { body, subjectKind?, subjectId?, sourceIssueId?,
 *                                        sourceCommentId? } (`source = agent`, never pinned)
 *   PATCH  /agents/me/knowledge/:id      { archived: true }: the agent removes an entry it saved itself
 *   GET    /agents/:agentId/knowledge    board members of the agent's company (?subjectKind=&subjectId=&includeArchived=)
 *   POST   /agents/:agentId/knowledge    a person saves an entry (`source = board`)
 *   PATCH  /agent-knowledge/:id          a person changes the text or the pin, archives the entry or brings it back
 *
 * Who writes (board): company owners and admins (and instance admins, the local board), deciders of a live room that
 * lists the agent or names it as its lead, and, for an entry about a Finance ad campaign, the company's Finance owners
 * and marketing deciders (`resolveFinanceViewer`). Viewers never write. Agents write only their own entries through the
 * `/agents/me` routes, with a run-bound token (no task- or test-scoped key); they cannot change or remove a person's
 * entry. Every write is logged in the agent's company.
 */
import { Router, type Request } from "express";
import type { Db } from "@paperclipai/db";
import {
  agentKnowledgeCreateSchema,
  agentKnowledgeListQuerySchema,
  agentKnowledgeSelfUpdateSchema,
  agentKnowledgeUpdateSchema,
  type AgentKnowledgeListResponse,
  type AgentKnowledgeSubjectKind,
} from "@paperclipai/shared";
import { badRequest, forbidden, notFound } from "../errors.js";
import { validate } from "../middleware/validate.js";
import { logActivity } from "../services/activity-log.js";
import { agentKnowledgeService, type AgentKnowledgeRow } from "../services/agent-knowledge.js";
import { loadFinanceSettings, resolveFinanceViewer } from "../services/business-finance/access.js";
import { departmentService } from "../services/departments/departments.js";
import { assertBoard, assertCompanyAccess, getActorInfo } from "./authz.js";
import { hasScopedAgentKey } from "./departments-read-boundary.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function idParam(req: Request, name: string, message: string): string {
  const value = req.params[name];
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) throw notFound(message);
  return value.toLowerCase();
}

function listQuery(req: Request) {
  const raw: Record<string, unknown> = {};
  for (const key of ["subjectKind", "subjectId", "includeArchived"] as const) {
    const value = req.query[key];
    if (value === undefined || value === "") continue;
    raw[key] = value;
  }
  const parsed = agentKnowledgeListQuerySchema.safeParse(raw);
  if (!parsed.success) throw badRequest("Invalid knowledge query", { issues: parsed.error.issues });
  return parsed.data;
}

/** The calling agent of a run: a run-bound token of a standard key (sandbox, SSH and Mac runs come through the bridge). */
function runAgent(req: Request): { companyId: string; agentId: string; runId: string } {
  if (req.actor.type !== "agent" || !req.actor.agentId || !req.actor.companyId || !req.actor.runId) {
    throw forbidden("Run-bound agent authentication required");
  }
  if (hasScopedAgentKey(req)) throw forbidden("A task- or test-scoped agent key cannot change the agent's knowledge");
  return { companyId: req.actor.companyId, agentId: req.actor.agentId, runId: req.actor.runId };
}

export function agentKnowledgeRoutes(db: Db) {
  const router = Router();
  const svc = agentKnowledgeService(db);
  const depts = departmentService(db);

  async function audit(req: Request, companyId: string, action: string, entry: AgentKnowledgeRow, details: Record<string, unknown>) {
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      action,
      entityType: "agent",
      entityId: entry.agentId,
      issueId: entry.sourceIssueId,
      details: { entryId: entry.id, subjectKind: entry.subjectKind, subjectId: entry.subjectId, ...details },
    });
  }

  /** Whether the board caller may write this agent's entries (see the file comment). */
  async function canWrite(
    req: Request,
    companyId: string,
    agentId: string,
    subjectKind: AgentKnowledgeSubjectKind | null,
  ): Promise<boolean> {
    if (req.actor.type !== "board") return false;
    if (req.actor.source === "local_implicit" || req.actor.isInstanceAdmin) return true;
    const membership = req.actor.memberships?.find((item) => item.companyId === companyId && item.status === "active");
    if (!membership || membership.membershipRole === "viewer") return false;
    if (membership.membershipRole === "owner" || membership.membershipRole === "admin") return true;
    const userId = req.actor.userId ?? null;
    if (!userId) return false;
    for (const roomId of await svc.roomIdsOfAgent(companyId, agentId)) {
      if (await depts.isDecider(roomId, userId)) return true;
    }
    if (subjectKind === "business_campaign") {
      const viewer = await resolveFinanceViewer(db, req, companyId, await loadFinanceSettings(db, companyId));
      return viewer.role === "owner" || viewer.role === "marketing_decider";
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // The agent's own routes (before /agents/:agentId so "me" is never an id)
  // ---------------------------------------------------------------------------

  router.get("/agents/me/knowledge", async (req, res) => {
    const me = runAgent(req);
    const query = listQuery(req);
    const list = await svc.list(me.companyId, me.agentId, {
      subjectKind: query.subjectKind,
      subjectId: query.subjectId,
      includeArchived: query.includeArchived === "true",
    });
    const body: AgentKnowledgeListResponse = { ...list, canWrite: false };
    res.json(body);
  });

  router.post("/agents/me/knowledge", validate(agentKnowledgeCreateSchema), async (req, res) => {
    const me = runAgent(req);
    const row = await svc.create(me.companyId, me.agentId, { ...req.body, pinned: false }, { kind: "agent", agentId: me.agentId, runId: me.runId });
    await audit(req, me.companyId, "agent.knowledge_created", row, { source: "agent", body: row.body });
    res.status(201).json(await svc.view(row));
  });

  router.patch("/agents/me/knowledge/:id", validate(agentKnowledgeSelfUpdateSchema), async (req, res) => {
    const me = runAgent(req);
    const row = await svc.getById(idParam(req, "id", "Knowledge entry not found"));
    if (!row || row.companyId !== me.companyId || row.agentId !== me.agentId) throw notFound("Knowledge entry not found");
    const updated = await svc.archiveByAgent(row, me.agentId);
    if (updated.archivedAt && !row.archivedAt) await audit(req, me.companyId, "agent.knowledge_archived", updated, { source: "agent" });
    res.json(await svc.view(updated));
  });

  // ---------------------------------------------------------------------------
  // Board routes
  // ---------------------------------------------------------------------------

  router.get("/agents/:agentId/knowledge", async (req, res) => {
    assertBoard(req);
    const agentId = idParam(req, "agentId", "Agent not found");
    const agent = await svc.agentOf(null, agentId);
    assertCompanyAccess(req, agent.companyId);
    const query = listQuery(req);
    const list = await svc.list(agent.companyId, agent.id, {
      subjectKind: query.subjectKind,
      subjectId: query.subjectId,
      includeArchived: query.includeArchived === "true",
    });
    const body: AgentKnowledgeListResponse = {
      ...list,
      canWrite: await canWrite(req, agent.companyId, agent.id, query.subjectKind ?? null),
    };
    res.json(body);
  });

  router.post("/agents/:agentId/knowledge", validate(agentKnowledgeCreateSchema), async (req, res) => {
    assertBoard(req);
    const agentId = idParam(req, "agentId", "Agent not found");
    const agent = await svc.agentOf(null, agentId);
    assertCompanyAccess(req, agent.companyId);
    if (!(await canWrite(req, agent.companyId, agent.id, req.body.subjectKind ?? null))) {
      throw forbidden("Only a company owner or admin, a decider of the agent's room or, for a campaign, a Finance decider can save this agent's knowledge");
    }
    const actor = getActorInfo(req);
    const row = await svc.create(agent.companyId, agent.id, req.body, { kind: "board", userId: actor.actorId });
    await audit(req, agent.companyId, "agent.knowledge_created", row, { source: "board", body: row.body, pinned: row.pinned });
    res.status(201).json(await svc.view(row));
  });

  router.patch("/agent-knowledge/:id", validate(agentKnowledgeUpdateSchema), async (req, res) => {
    assertBoard(req);
    const row = await svc.getById(idParam(req, "id", "Knowledge entry not found"));
    if (!row) throw notFound("Knowledge entry not found");
    assertCompanyAccess(req, row.companyId);
    if (!(await canWrite(req, row.companyId, row.agentId, (row.subjectKind as AgentKnowledgeSubjectKind | null) ?? null))) {
      throw forbidden("Only a company owner or admin, a decider of the agent's room or, for a campaign, a Finance decider can change this agent's knowledge");
    }
    const actor = getActorInfo(req);
    const updated = await svc.update(row, req.body, actor.actorId);
    const action =
      req.body.archived === true && !row.archivedAt
        ? "agent.knowledge_archived"
        : req.body.archived === false && row.archivedAt
          ? "agent.knowledge_restored"
          : "agent.knowledge_updated";
    await audit(req, row.companyId, action, updated, {
      ...(req.body.body !== undefined ? { body: updated.body } : {}),
      ...(req.body.pinned !== undefined ? { pinned: updated.pinned } : {}),
    });
    res.json(await svc.view(updated));
  });

  return router;
}
