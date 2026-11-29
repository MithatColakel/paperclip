/**
 * Fork (Kararlarım): one person's open decisions in every company where they
 * are an active member.
 *
 *   GET /me/decisions/counts        board user: per company, the decisions waiting for them, the urgent ones
 *                                   and when the oldest was asked; the menus read it once a minute
 *   GET /me/decisions?for=<userId>  board user: the whole list, read while the page is open. With `for`, an
 *                                   owner reads another person's list in the companies the owner owns,
 *                                   read-only (403 `my_decisions_owner_only` for a caller who owns none,
 *                                   404 when that person is an active member of none of them)
 *
 * Reads only, across companies (AGENTS.md §5.1, explicit exception). The
 * companies are the caller's active memberships, archived companies left out
 * (the local board: every live company, owning those where its membership is
 * an active owner, as `center` judges it). Each company is read by its own
 * Decision Center rules with the caller's task and approval privacy; another
 * person's list also leaves out what that person may not read. Nothing is
 * answered here: answers go through each company's own answer routes, which
 * check access, write the activity log and record the outcome in that company.
 */
import { Router, type Request } from "express";
import { and, inArray, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { authUsers } from "@paperclipai/db";
import type { MyDecisionCountsResponse, MyDecisionsPerson, MyDecisionsResponse } from "@paperclipai/shared";
import { badRequest, forbidden, notFound } from "../errors.js";
import { approvalReadSqlCondition, issueReadSqlCondition, type AuthorizationActor } from "../services/authorization.js";
import { decisionViewerAccess, type DecisionViewerAccess } from "../services/departments/decision-routing.js";
import { myDecisionsService, type MyDecisionsScope } from "../services/departments/my-decisions.js";
import { assertBoard } from "./authz.js";

/** Another person's list is read-only: no card offers an answer. */
const READ_ONLY: DecisionViewerAccess = { canWrite: false, skipsRouteCheck: false };

/** A user id as the auth tables store it; anything longer or with control characters is the caller's mistake. */
const USER_ID_PATTERN = /^[A-Za-z0-9._:@-]{1,200}$/;

function viewerUserId(req: Request): string | null {
  if (req.actor.type !== "board") return null;
  return req.actor.userId ?? (req.actor.source === "local_implicit" ? "local-board" : null);
}

function joinConditions(...conditions: SQL<boolean>[]): SQL<boolean> {
  return and(...conditions) as SQL<boolean>;
}

export function myDecisionRoutes(db: Db) {
  const router = Router();
  const svc = myDecisionsService(db);

  /** The caller's id; only signed-in board users have decisions. */
  function requireViewer(req: Request): string {
    assertBoard(req);
    const userId = viewerUserId(req);
    if (!userId) throw forbidden("A signed-in board user is required");
    return userId;
  }

  /** The caller's live companies (active memberships), and those they own. */
  async function viewerCompanies(req: Request, userId: string): Promise<{ companyIds: string[]; ownerCompanyIds: string[] }> {
    if (req.actor.source === "local_implicit") {
      // The local board reads every live company. It owns those where its own membership is an active
      // owner, as `center` judges it from the database (local_trusted gives "local-board" an owner row
      // in every company it creates or finds at startup).
      const companyIds = await svc.allLiveCompanyIds();
      const owned = await svc.activeMemberships(userId, companyIds);
      return { companyIds, ownerCompanyIds: owned.filter((membership) => membership.isOwner).map((membership) => membership.companyId) };
    }
    const memberships = Array.isArray(req.actor.memberships)
      ? req.actor.memberships.filter((membership) => membership.status === "active")
      : null;
    const active = memberships ? new Set(memberships.map((membership) => membership.companyId)) : null;
    // `companyIds` are the active memberships (actor middleware); with the membership list at hand, only those.
    const requested = Array.from(new Set(req.actor.companyIds ?? [])).filter((id) => !active || active.has(id));
    const companyIds = await svc.liveCompanyIds(requested);
    const owned = new Set(
      (memberships ?? []).filter((membership) => membership.membershipRole === "owner").map((membership) => membership.companyId),
    );
    return { companyIds, ownerCompanyIds: companyIds.filter((id) => owned.has(id)) };
  }

  /** What another person may read, as their own requests would be judged. */
  async function personReadConditions(userId: string, memberships: Array<{ companyId: string; membershipRole: string | null }>) {
    const actor: AuthorizationActor = {
      type: "board",
      userId,
      source: "session",
      companyIds: memberships.map((membership) => membership.companyId),
      memberships: memberships.map((membership) => ({
        companyId: membership.companyId,
        membershipRole: membership.membershipRole,
        status: "active",
      })),
    };
    return {
      readCondition: await issueReadSqlCondition(db, actor),
      approvalReadCondition: await approvalReadSqlCondition(db, actor),
    };
  }

  async function userNames(userIds: string[]): Promise<Map<string, string | null>> {
    if (userIds.length === 0) return new Map();
    const rows = await db.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, userIds));
    return new Map(rows.map((row) => [row.id, row.name ?? null]));
  }

  /**
   * Owners ("Kimin kararları"): the other people with decisions waiting in the
   * companies the owner owns, each counted with the owner's privacy and their own.
   */
  async function peopleFor(
    viewerId: string,
    ownerCompanyIds: string[],
    viewerConditions: { readCondition: SQL<boolean>; approvalReadCondition: SQL<boolean> },
  ): Promise<MyDecisionsPerson[]> {
    if (ownerCompanyIds.length === 0) return [];
    const candidates = await svc.candidatePeople(ownerCompanyIds, viewerId);
    const people: MyDecisionsPerson[] = [];
    for (const [userId, shared] of candidates) {
      const own = await personReadConditions(userId, shared);
      const counts = await svc.counts({
        userId,
        companyIds: ownerCompanyIds.filter((id) => shared.some((entry) => entry.companyId === id)),
        ownerCompanyIds: shared.filter((entry) => entry.isOwner).map((entry) => entry.companyId),
        readCondition: joinConditions(viewerConditions.readCondition, own.readCondition),
        approvalReadCondition: joinConditions(viewerConditions.approvalReadCondition, own.approvalReadCondition),
      });
      const count = counts.reduce((sum, entry) => sum + entry.mine, 0);
      if (count > 0) people.push({ userId, name: null, count });
    }
    const names = await userNames(people.map((person) => person.userId));
    for (const person of people) person.name = names.get(person.userId) ?? null;
    return people.sort((a, b) => b.count - a.count || (a.name ?? a.userId).localeCompare(b.name ?? b.userId));
  }

  router.get("/me/decisions/counts", async (req, res) => {
    const userId = requireViewer(req);
    const { companyIds, ownerCompanyIds } = await viewerCompanies(req, userId);
    const companies = await svc.counts({
      userId,
      companyIds,
      ownerCompanyIds,
      readCondition: await issueReadSqlCondition(db, req.actor),
      approvalReadCondition: await approvalReadSqlCondition(db, req.actor),
    });
    const body: MyDecisionCountsResponse = { total: companies.reduce((sum, entry) => sum + entry.mine, 0), companies };
    res.json(body);
  });

  router.get("/me/decisions", async (req, res) => {
    const viewerId = requireViewer(req);
    const forParam = req.query.for;
    if (forParam !== undefined && (typeof forParam !== "string" || (forParam !== "" && !USER_ID_PATTERN.test(forParam)))) {
      throw badRequest("for must be a user id", { code: "invalid_query" });
    }
    const forUserId = typeof forParam === "string" && forParam !== "" ? forParam : null;
    const { companyIds, ownerCompanyIds } = await viewerCompanies(req, viewerId);
    const viewerConditions = {
      readCondition: await issueReadSqlCondition(db, req.actor),
      approvalReadCondition: await approvalReadSqlCondition(db, req.actor),
    };

    if (!forUserId || forUserId === viewerId) {
      const scope: MyDecisionsScope = { userId: viewerId, companyIds, ownerCompanyIds, ...viewerConditions };
      const companies = await svc.counts(scope);
      const items = await svc.list(scope, {
        counts: companies,
        viewerAccess: (companyId) => decisionViewerAccess(req.actor, companyId),
      });
      const body: MyDecisionsResponse = {
        person: { userId: viewerId, name: req.actor.userName ?? null, self: true },
        companies,
        items,
        people: await peopleFor(viewerId, ownerCompanyIds, viewerConditions),
      };
      res.json(body);
      return;
    }

    // Another person's list: only in the companies the caller owns where that person is an active member.
    if (ownerCompanyIds.length === 0) {
      throw forbidden("Only a company owner sees another person's decisions", { code: "my_decisions_owner_only" });
    }
    const shared = await svc.activeMemberships(forUserId, ownerCompanyIds);
    if (shared.length === 0) throw notFound("Person not found", { code: "not_found" });
    const own = await personReadConditions(forUserId, shared);
    const scope: MyDecisionsScope = {
      userId: forUserId,
      companyIds: ownerCompanyIds.filter((id) => shared.some((entry) => entry.companyId === id)),
      ownerCompanyIds: shared.filter((entry) => entry.isOwner).map((entry) => entry.companyId),
      readCondition: joinConditions(viewerConditions.readCondition, own.readCondition),
      approvalReadCondition: joinConditions(viewerConditions.approvalReadCondition, own.approvalReadCondition),
    };
    const companies = await svc.counts(scope);
    const items = await svc.list(scope, { counts: companies, viewerAccess: () => READ_ONLY });
    const names = await userNames([forUserId]);
    const body: MyDecisionsResponse = {
      person: { userId: forUserId, name: names.get(forUserId) ?? null, self: false },
      companies,
      items,
      people: await peopleFor(viewerId, ownerCompanyIds, viewerConditions),
    };
    res.json(body);
  });

  return router;
}
