/**
 * Fork: agent permissions ("ajan izinleri"): each agent's own key for an outside
 * system. Board members of the company read; only company owners and admins (or
 * instance admins, or the local board) change anything. Agents get 403.
 *
 *   GET    /integrations/catalog                          the built-in systems, with key-creation steps
 *   GET    /companies/:companyId/integrations/catalog     built-in systems and the company's own systems
 *   GET    /agents/:agentId/integrations                  every system with this agent's status
 *   GET    /agents/:agentId/integrations/brief            the run brief every run of the agent gets: its permission
 *                                                         summary and its rooms' active standing rules (`text`)
 *   GET    /agents/:agentId/integrations/events           the agent's permission changes (activity log)
 *   GET    /companies/:companyId/agent-integrations       agents × systems
 *   POST   /agents/:agentId/integrations/:key             give the permission  { credentials, limits?, expiresAt? }
 *   POST   /agent-integrations/:id/test                   try the key (provider, or variable check for company systems)
 *   POST   /agent-integrations/:id/rotate                 new key values       { credentials, expiresAt? }
 *   DELETE /agent-integrations/:id                        take the permission back
 *
 *   GET    /companies/:companyId/integration-definitions  the company's own systems (?includeArchived=true)
 *   POST   /companies/:companyId/integration-definitions  define a system ("Başka bir sistem tanımla")
 *   PATCH  /integration-definitions/:id                   change a system (its key never changes)
 *   POST   /integration-definitions/:id/archive           archive a system nobody holds (409 names the holders)
 *
 * Key values travel under `credentials`, which the HTTP failure log redacts as
 * a whole; no response carries a value.
 */
import { Router, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import {
  createCompanyIntegrationDefinitionSchema,
  grantAgentIntegrationSchema,
  isAgentIntegrationKey,
  rotateAgentIntegrationSchema,
  updateCompanyIntegrationDefinitionSchema,
} from "@paperclipai/shared";
import { forbidden } from "../errors.js";
import { companyIntegrationDefinitionService } from "../services/agent-integration-definitions.js";
import { agentRunBriefFor } from "../services/agent-integration-run-brief.js";
import { agentIntegrationService, type AgentIntegrationActor } from "../services/agent-integrations.js";
import {
  assertAuthenticated,
  assertBoard,
  assertBoardOrgAccess,
  assertCompanyAccess,
  getActorInfo,
  hasCompanyAccess,
} from "./authz.js";

/** 401 for no session, 403 for agents and other non-board actors. */
function assertBoardActor(req: Request) {
  assertAuthenticated(req);
  assertBoard(req);
}

/** Company owners and admins (and instance admins, the local board) manage agent permissions. */
function canManageCompany(req: Request, companyId: string): boolean {
  if (req.actor.type !== "board") return false;
  if (req.actor.source === "local_implicit" || req.actor.isInstanceAdmin) return true;
  const membership = req.actor.memberships?.find((item) => item.companyId === companyId && item.status === "active");
  return membership?.membershipRole === "owner" || membership?.membershipRole === "admin";
}

/** Board members of the company read permissions. */
function assertCompanyReader(req: Request, companyId: string) {
  assertCompanyAccess(req, companyId);
  if (req.actor.type !== "board") throw forbidden("Board access required");
}

function assertCompanyAdmin(req: Request, companyId: string) {
  assertCompanyReader(req, companyId);
  if (!canManageCompany(req, companyId)) throw forbidden("Company owner or admin access required");
}

function actorOf(req: Request): AgentIntegrationActor {
  const info = getActorInfo(req);
  return info.actorType === "user" ? { userId: info.actorId, source: info.actorSource } : { userId: info.actorId };
}

function expiryOf(value: string | null | undefined): Date | null | undefined {
  if (value === undefined) return undefined;
  return value === null ? null : new Date(value);
}

export function agentIntegrationRoutes(db: Db, opts: { fetch?: typeof fetch } = {}) {
  const router = Router();
  const svc = agentIntegrationService(db, { fetch: opts.fetch });
  const definitions = companyIntegrationDefinitionService(db);

  /** The agent when this board actor may see it; `manage` also requires owner or admin. */
  async function accessibleAgent(req: Request, res: Response, manage: boolean) {
    assertBoardActor(req);
    const agent = await svc.findAgent(req.params.agentId as string);
    if (!agent || !hasCompanyAccess(req, agent.companyId)) {
      res.status(404).json({ error: "Agent not found" });
      return null;
    }
    if (manage) assertCompanyAdmin(req, agent.companyId);
    else assertCompanyReader(req, agent.companyId);
    return agent;
  }

  async function accessibleGrant(req: Request, res: Response) {
    assertBoardActor(req);
    const grant = await svc.findGrant(req.params.id as string);
    if (!grant || !hasCompanyAccess(req, grant.companyId)) {
      res.status(404).json({ error: "Agent permission not found" });
      return null;
    }
    assertCompanyAdmin(req, grant.companyId);
    return grant;
  }

  async function accessibleDefinition(req: Request, res: Response) {
    assertBoardActor(req);
    const definition = await definitions.findById(req.params.id as string);
    if (!definition || !hasCompanyAccess(req, definition.companyId)) {
      res.status(404).json({ error: "System not found" });
      return null;
    }
    assertCompanyAdmin(req, definition.companyId);
    return definition;
  }

  router.get("/integrations/catalog", (req, res) => {
    assertBoardActor(req);
    assertBoardOrgAccess(req);
    res.json(svc.catalog());
  });

  router.get("/companies/:companyId/integrations/catalog", async (req, res) => {
    assertBoardActor(req);
    const companyId = req.params.companyId as string;
    assertCompanyReader(req, companyId);
    res.json(await svc.catalogFor(companyId));
  });

  router.get("/agents/:agentId/integrations", async (req, res) => {
    const agent = await accessibleAgent(req, res, false);
    if (!agent) return;
    res.json(await svc.listForAgent(agent.companyId, agent.id, { canManage: canManageCompany(req, agent.companyId) }));
  });

  router.get("/agents/:agentId/integrations/brief", async (req, res) => {
    const agent = await accessibleAgent(req, res, false);
    if (!agent) return;
    // Exactly the text the agent's runs get: the permission summary and the room rules.
    res.json(await agentRunBriefFor(db, agent.companyId, agent.id));
  });

  router.get("/agents/:agentId/integrations/events", async (req, res) => {
    const agent = await accessibleAgent(req, res, false);
    if (!agent) return;
    const requested = Number.parseInt(String(req.query.limit ?? ""), 10);
    res.json(await svc.eventsFor(agent.companyId, agent.id, Number.isFinite(requested) ? requested : 20));
  });

  router.get("/companies/:companyId/agent-integrations", async (req, res) => {
    assertBoardActor(req);
    const companyId = req.params.companyId as string;
    assertCompanyReader(req, companyId);
    res.json(await svc.listForCompany(companyId, { canManage: canManageCompany(req, companyId) }));
  });

  router.post("/agents/:agentId/integrations/:key", async (req, res) => {
    const agent = await accessibleAgent(req, res, true);
    if (!agent) return;
    const key = req.params.key as string;
    if (!isAgentIntegrationKey(key)) {
      res.status(404).json({ error: "Unknown integration", code: "agent_integration_unknown" });
      return;
    }
    // Parsed after the access checks, so an agent or a non-admin always gets 403 first.
    const body = grantAgentIntegrationSchema.parse(req.body ?? {});
    const state = await svc.grant({
      companyId: agent.companyId,
      agentId: agent.id,
      key,
      values: body.credentials,
      limits: body.limits ?? null,
      expiresAt: expiryOf(body.expiresAt),
      actorUserId: actorOf(req).userId,
    });
    res.status(201).json(state);
  });

  router.post("/agent-integrations/:id/test", async (req, res) => {
    const grant = await accessibleGrant(req, res);
    if (!grant) return;
    res.json(await svc.test(grant.id, actorOf(req)));
  });

  router.post("/agent-integrations/:id/rotate", async (req, res) => {
    const grant = await accessibleGrant(req, res);
    if (!grant) return;
    const body = rotateAgentIntegrationSchema.parse(req.body ?? {});
    res.json(await svc.rotate({
      grantId: grant.id,
      values: body.credentials,
      expiresAt: expiryOf(body.expiresAt),
      actorUserId: actorOf(req).userId,
    }));
  });

  router.delete("/agent-integrations/:id", async (req, res) => {
    const grant = await accessibleGrant(req, res);
    if (!grant) return;
    res.json(await svc.revoke(grant.id, actorOf(req)));
  });

  router.get("/companies/:companyId/integration-definitions", async (req, res) => {
    assertBoardActor(req);
    const companyId = req.params.companyId as string;
    assertCompanyReader(req, companyId);
    res.json({
      companyId,
      canManage: canManageCompany(req, companyId),
      definitions: await definitions.list(companyId, { includeArchived: req.query.includeArchived === "true" }),
    });
  });

  router.post("/companies/:companyId/integration-definitions", async (req, res) => {
    assertBoardActor(req);
    const companyId = req.params.companyId as string;
    assertCompanyAdmin(req, companyId);
    const body = createCompanyIntegrationDefinitionSchema.parse(req.body ?? {});
    res.status(201).json(await definitions.create(companyId, body, actorOf(req).userId));
  });

  router.patch("/integration-definitions/:id", async (req, res) => {
    const definition = await accessibleDefinition(req, res);
    if (!definition) return;
    const body = updateCompanyIntegrationDefinitionSchema.parse(req.body ?? {});
    res.json(await definitions.update(definition.id, body, actorOf(req).userId));
  });

  router.post("/integration-definitions/:id/archive", async (req, res) => {
    const definition = await accessibleDefinition(req, res);
    if (!definition) return;
    res.json(await definitions.archive(definition.id, actorOf(req).userId));
  });

  return router;
}
