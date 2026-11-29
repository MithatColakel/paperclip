/**
 * Fork (Kararlarım): one person's open decisions in every company where they
 * are an active member, on one page, and the light count the menus read.
 *
 * A read across companies only. Each company is read by its own Decision
 * Center rules (`decisionRoutingService.center`, view "mine") with the
 * caller's task and approval privacy filters; nothing is written here. An
 * answer goes through the company's own answer routes, which check access,
 * write the activity log and record the outcome in that company.
 *
 * The light count repeats the rule `center` uses for "Bana gelenler" in SQL,
 * so the menus can count every company in two queries once a minute instead of
 * reading every company's whole list: a routed decision is the person's when
 * they are one of its deciders; an unrouted question when it is addressed to
 * them, or to nobody (no person, no agent) and they own the company; an
 * unrouted approval when they own the company. `center` reads at most 500
 * questions and 200 approvals per company, so it can only count fewer, never
 * more: a company whose light count is zero has nothing to list.
 */
import { and, eq, inArray, isNotNull, isNull, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  approvals,
  companies,
  companyMemberships,
  decisionRoutes,
  issueApprovals,
  issueRelations,
  issueThreadInteractions,
  issues,
} from "@paperclipai/db";
import type { MyDecisionCompanyCount, MyDecisionItem } from "@paperclipai/shared";
import { decisionRoutingService, type DecisionViewerAccess } from "./decision-routing.js";

const CLOSED_TASK_STATUSES = ["done", "cancelled"];

/** Whose decisions are read, where, and through which privacy filters. */
export interface MyDecisionsScope {
  /** The person the decisions wait for. */
  userId: string;
  /** The companies read; the caller narrows them to live companies the reader may see. */
  companyIds: string[];
  /** Of those, the companies `userId` owns (unrouted decisions go to the owners). */
  ownerCompanyIds: string[];
  /** Tasks the reader may read (`issueReadSqlCondition`, or several of them joined with AND). */
  readCondition: SQL<boolean>;
  /** Approvals the reader may read (`approvalReadSqlCondition`, likewise). */
  approvalReadCondition: SQL<boolean>;
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Never an empty `IN ()`: an empty list matches nothing. */
function inIds(column: Parameters<typeof inArray>[0], ids: readonly string[]): SQL {
  return ids.length > 0 ? inArray(column, [...ids]) : sql`false`;
}

export function myDecisionsService(db: Db) {
  const routing = decisionRoutingService(db);

  /** The routed decision lists `userId` among its deciders. */
  const isDecider = (userId: string) => sql<boolean>`${decisionRoutes.deciderUserIds} @> ${JSON.stringify([userId])}::jsonb`;

  /**
   * Per company: the decisions waiting for the person, the urgent ones among
   * them and when the oldest was asked. Every company of the scope is listed,
   * in its order, with zero rows too.
   */
  async function counts(scope: MyDecisionsScope): Promise<MyDecisionCompanyCount[]> {
    if (scope.companyIds.length === 0) return [];

    const questionRows = await db
      .select({
        companyId: issueThreadInteractions.companyId,
        mine: sql<number>`count(*)::int`,
        urgent: sql<number>`count(*) filter (where ${decisionRoutes.urgency} = 'urgent')::int`,
        oldestAt: sql<Date | string | null>`min(${issueThreadInteractions.createdAt})`,
      })
      .from(issueThreadInteractions)
      .innerJoin(issues, eq(issues.id, issueThreadInteractions.issueId))
      .leftJoin(
        decisionRoutes,
        and(
          eq(decisionRoutes.subjectKind, "interaction"),
          eq(decisionRoutes.subjectId, issueThreadInteractions.id),
          eq(decisionRoutes.companyId, issueThreadInteractions.companyId),
        ),
      )
      .where(
        and(
          inIds(issueThreadInteractions.companyId, scope.companyIds),
          eq(issueThreadInteractions.status, "pending"),
          scope.readCondition,
          or(
            and(isNotNull(decisionRoutes.id), isDecider(scope.userId)),
            and(
              isNull(decisionRoutes.id),
              isNull(issueThreadInteractions.addresseeAgentId),
              or(
                eq(issueThreadInteractions.addresseeUserId, scope.userId),
                and(isNull(issueThreadInteractions.addresseeUserId), inIds(issueThreadInteractions.companyId, scope.ownerCompanyIds)),
              ),
            ),
          ),
        ),
      )
      .groupBy(issueThreadInteractions.companyId);

    const approvalRows = await db
      .select({
        companyId: approvals.companyId,
        mine: sql<number>`count(*)::int`,
        urgent: sql<number>`count(*) filter (where ${decisionRoutes.urgency} = 'urgent')::int`,
        oldestAt: sql<Date | string | null>`min(${approvals.createdAt})`,
      })
      .from(approvals)
      .leftJoin(
        decisionRoutes,
        and(
          eq(decisionRoutes.subjectKind, "approval"),
          eq(decisionRoutes.subjectId, approvals.id),
          eq(decisionRoutes.companyId, approvals.companyId),
        ),
      )
      .where(
        and(
          inIds(approvals.companyId, scope.companyIds),
          eq(approvals.status, "pending"),
          scope.approvalReadCondition,
          or(
            and(isNotNull(decisionRoutes.id), isDecider(scope.userId)),
            and(isNull(decisionRoutes.id), inIds(approvals.companyId, scope.ownerCompanyIds)),
          ),
        ),
      )
      .groupBy(approvals.companyId);

    const byCompany = new Map<string, { mine: number; urgent: number; oldest: number | null }>();
    for (const row of [...questionRows, ...approvalRows]) {
      const current = byCompany.get(row.companyId) ?? { mine: 0, urgent: 0, oldest: null };
      const oldestIso = toIso(row.oldestAt);
      const oldest = oldestIso ? Date.parse(oldestIso) : null;
      byCompany.set(row.companyId, {
        mine: current.mine + Number(row.mine ?? 0),
        urgent: current.urgent + Number(row.urgent ?? 0),
        oldest: oldest === null ? current.oldest : current.oldest === null ? oldest : Math.min(current.oldest, oldest),
      });
    }
    return scope.companyIds.map((companyId) => {
      const entry = byCompany.get(companyId);
      return {
        companyId,
        mine: entry?.mine ?? 0,
        urgent: entry?.urgent ?? 0,
        oldestAt: entry?.oldest != null ? new Date(entry.oldest).toISOString() : null,
      };
    });
  }

  /**
   * How many open tasks wait for each decision, counting only tasks the reader
   * may read: the question's own task (an approval's linked tasks and its
   * route's task) and the tasks those block directly. Read in four queries for
   * the whole list.
   */
  async function fillWaitingTaskCounts(items: MyDecisionItem[], readCondition: SQL<boolean>): Promise<void> {
    if (items.length === 0) return;
    const seeds = new Map<string, Set<string>>();
    const key = (item: Pick<MyDecisionItem, "subjectKind" | "subjectId">) => `${item.subjectKind}:${item.subjectId}`;
    const addSeed = (subjectKey: string, issueId: string | null | undefined) => {
      if (!issueId) return;
      const set = seeds.get(subjectKey) ?? new Set<string>();
      set.add(issueId);
      seeds.set(subjectKey, set);
    };
    const companyOf = new Map(items.map((item) => [key(item), item.companyId]));
    for (const item of items) {
      if (item.subjectKind === "interaction") addSeed(key(item), item.issue?.id);
    }
    const approvalIds = items.filter((item) => item.subjectKind === "approval").map((item) => item.subjectId);
    if (approvalIds.length > 0) {
      const [linked, routed] = await Promise.all([
        db
          .select({ approvalId: issueApprovals.approvalId, issueId: issueApprovals.issueId, companyId: issueApprovals.companyId })
          .from(issueApprovals)
          .where(inArray(issueApprovals.approvalId, approvalIds)),
        db
          .select({ approvalId: decisionRoutes.subjectId, issueId: decisionRoutes.issueId, companyId: decisionRoutes.companyId })
          .from(decisionRoutes)
          .where(and(eq(decisionRoutes.subjectKind, "approval"), inArray(decisionRoutes.subjectId, approvalIds))),
      ]);
      for (const row of [...linked, ...routed]) {
        const subjectKey = `approval:${row.approvalId}`;
        // Only links inside the approval's own company count.
        if (companyOf.get(subjectKey) === row.companyId) addSeed(subjectKey, row.issueId);
      }
    }
    const seedIds = Array.from(new Set([...seeds.values()].flatMap((set) => [...set])));
    if (seedIds.length === 0) return;
    const blockedRows = await db
      .select({ blockerId: issueRelations.issueId, blockedId: issueRelations.relatedIssueId, companyId: issueRelations.companyId })
      .from(issueRelations)
      .where(and(eq(issueRelations.type, "blocks"), inArray(issueRelations.issueId, seedIds)));
    const blockedBy = new Map<string, Array<{ id: string; companyId: string }>>();
    for (const row of blockedRows) {
      const list = blockedBy.get(row.blockerId) ?? [];
      list.push({ id: row.blockedId, companyId: row.companyId });
      blockedBy.set(row.blockerId, list);
    }
    const candidateIds = Array.from(new Set([...seedIds, ...blockedRows.map((row) => row.blockedId)]));
    const openRows = await db
      .select({ id: issues.id, companyId: issues.companyId })
      .from(issues)
      .where(and(inArray(issues.id, candidateIds), notInArray(issues.status, CLOSED_TASK_STATUSES), readCondition));
    const openCompany = new Map(openRows.map((row) => [row.id, row.companyId]));
    for (const item of items) {
      const own = seeds.get(key(item));
      if (!own) continue;
      const waiting = new Set<string>();
      for (const seedId of own) {
        if (openCompany.get(seedId) === item.companyId) waiting.add(seedId);
        for (const blocked of blockedBy.get(seedId) ?? []) {
          if (blocked.companyId === item.companyId && openCompany.get(blocked.id) === item.companyId) waiting.add(blocked.id);
        }
      }
      item.waitingTaskCount = waiting.size;
    }
  }

  /**
   * Every decision waiting for the person, company by company. Companies whose
   * light count is zero are not read. `viewerAccess` says, per company, what
   * the answer routes let the reader do (a read-only reader passes "no write").
   */
  async function list(
    scope: MyDecisionsScope,
    options: { viewerAccess: (companyId: string) => DecisionViewerAccess; counts?: MyDecisionCompanyCount[] },
  ): Promise<MyDecisionItem[]> {
    const counted = options.counts ?? (await counts(scope));
    const items: MyDecisionItem[] = [];
    // One company after another: the page reads only companies with work, and
    // the server's database pool stays calm.
    for (const { companyId } of counted.filter((entry) => entry.mine > 0)) {
      const response = await routing.center(companyId, scope.userId, "mine", {
        readCondition: scope.readCondition,
        approvalReadCondition: scope.approvalReadCondition,
        viewer: options.viewerAccess(companyId),
      });
      for (const item of response.items) items.push({ ...item, companyId, waitingTaskCount: 0 });
    }
    await fillWaitingTaskCounts(items, scope.readCondition);
    return items;
  }

  /**
   * Owners ("Kimin kararları"): the other active members of the companies the
   * owner owns who may have decisions waiting there: a decider of an open
   * routed decision, the person an open unrouted question is addressed to, or
   * a co-owner while unrouted decisions wait. Returns each person with the
   * companies they share with the owner and their role there; the caller
   * counts their decisions with their own privacy filter.
   */
  async function candidatePeople(
    ownerCompanyIds: string[],
    ownerUserId: string,
  ): Promise<Map<string, Array<{ companyId: string; isOwner: boolean; membershipRole: string | null }>>> {
    const result = new Map<string, Array<{ companyId: string; isOwner: boolean; membershipRole: string | null }>>();
    if (ownerCompanyIds.length === 0) return result;
    const member = companyMemberships;
    const openRouteForMember = sql<boolean>`exists (
      select 1 from ${decisionRoutes} r
      left join ${issueThreadInteractions} i on r.subject_kind = 'interaction' and i.id = r.subject_id and i.company_id = r.company_id
      left join ${approvals} a on r.subject_kind = 'approval' and a.id = r.subject_id and a.company_id = r.company_id
      where r.company_id = ${member.companyId}
        and r.decider_user_ids @> jsonb_build_array(${member.principalId})
        and (i.status = 'pending' or a.status = 'pending')
    )`;
    const unroutedQuestion = (addressedTo: SQL) => sql<boolean>`exists (
      select 1 from ${issueThreadInteractions} i
      where i.company_id = ${member.companyId} and i.status = 'pending' and i.addressee_agent_id is null and ${addressedTo}
        and not exists (
          select 1 from ${decisionRoutes} r
          where r.subject_kind = 'interaction' and r.subject_id = i.id and r.company_id = i.company_id
        )
    )`;
    const unroutedApproval = sql<boolean>`exists (
      select 1 from ${approvals} a
      where a.company_id = ${member.companyId} and a.status = 'pending'
        and not exists (
          select 1 from ${decisionRoutes} r
          where r.subject_kind = 'approval' and r.subject_id = a.id and r.company_id = a.company_id
        )
    )`;
    const rows = await db
      .select({ userId: member.principalId, companyId: member.companyId, role: member.membershipRole })
      .from(member)
      .where(
        and(
          inArray(member.companyId, ownerCompanyIds),
          eq(member.principalType, "user"),
          eq(member.status, "active"),
          ne(member.principalId, ownerUserId),
          or(
            openRouteForMember,
            unroutedQuestion(sql`i.addressee_user_id = ${member.principalId}`),
            and(
              eq(member.membershipRole, "owner"),
              or(unroutedQuestion(sql`i.addressee_user_id is null`), unroutedApproval),
            ),
          ),
        ),
      );
    for (const row of rows) {
      const list = result.get(row.userId) ?? [];
      list.push({ companyId: row.companyId, isOwner: row.role === "owner", membershipRole: row.role });
      result.set(row.userId, list);
    }
    return result;
  }

  /** Live companies among `companyIds` (archived ones left out), in the given order. */
  async function liveCompanyIds(companyIds: string[]): Promise<string[]> {
    if (companyIds.length === 0) return [];
    const rows = await db
      .select({ id: companies.id })
      .from(companies)
      .where(and(inArray(companies.id, companyIds), ne(companies.status, "archived")));
    const live = new Set(rows.map((row) => row.id));
    return companyIds.filter((id) => live.has(id));
  }

  /** Every live company (the local board, which belongs to every company). */
  async function allLiveCompanyIds(): Promise<string[]> {
    const rows = await db
      .select({ id: companies.id })
      .from(companies)
      .where(ne(companies.status, "archived"))
      .orderBy(companies.createdAt);
    return rows.map((row) => row.id);
  }

  /** A person's active memberships among `companyIds`, with whether they own the company. */
  async function activeMemberships(userId: string, companyIds: string[]): Promise<Array<{ companyId: string; isOwner: boolean; membershipRole: string | null }>> {
    if (companyIds.length === 0) return [];
    const rows = await db
      .select({ companyId: companyMemberships.companyId, membershipRole: companyMemberships.membershipRole })
      .from(companyMemberships)
      .where(
        and(
          inArray(companyMemberships.companyId, companyIds),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.principalId, userId),
          eq(companyMemberships.status, "active"),
        ),
      );
    return rows.map((row) => ({ companyId: row.companyId, membershipRole: row.membershipRole, isOwner: row.membershipRole === "owner" }));
  }

  return { counts, list, fillWaitingTaskCounts, candidatePeople, liveCompanyIds, allLiveCompanyIds, activeMemberships };
}

export type MyDecisionsService = ReturnType<typeof myDecisionsService>;
