/**
 * Fork (finance, phase-2 review decision B, 2026-11-29): a finance card's deciders always see their own card
 * (doc/business-finance.md §10.1, §10.4, §10.6).
 *
 * A finance card's host task sits in its product's project (the area's, the requested source's, the ad campaign's or the
 * Paperclip campaign's), so the card's product and numbers stay out of every other member's view. When that project is
 * private, upstream makes the task private too: only its creator, its access grants and the project's access members read
 * it. The Decision Center would then hide the card from its own deciders (`issueReadSqlCondition`), and an open card that
 * nobody who decides it can see would block the next card for the same work (`stop_card_exists`, `budget_request_open`).
 *
 * - `grantFinanceCardAudience`: inside the card's transaction (`openFinanceDecisionCard`), every person of the card's
 *   audience gets an explicit read grant on the private host task (`issue_access_grants`, subject `user`, source
 *   `explicit`, the opener as granter, and the activity row `issue_access_grant.created` as upstream's grant route writes
 *   it). The audience is the route's deciders and the company's active owners (owners may answer every routed card, and an
 *   unanswered card escalates to them). The deciders are the card's audience, so they see the card with its product; the
 *   task stays in its private project, so nobody else sees the product's name through it.
 * - `repairFinanceCardAudiences`: settle-on-read (`settleBusinessDecisionLinks`) gives the same grants on every open card
 *   whose private host task a person of its audience cannot read yet: someone who became an owner after the card opened,
 *   a project made private later, a revoked grant. Every finance read and every card opener that settles first runs it,
 *   so the people who decide an open card can see it whenever that card blocks the next card for the same work.
 *
 * Only active members of the company who may answer are granted (a viewer may not), and never an agent (an agent opener
 * holds upstream's own grant; agents get no product name they may not read, decision A). Each
 * grant is written under upstream's per-subject advisory lock (`issue-access-grant:<issue>:user:<user>`, the lock of
 * `ensureActiveIssueAccessGrant`), so two writers never add the same grant twice. Every query filters by company (H5).
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { issueAccessGrants } from "@paperclipai/db";
import { logger } from "../../middleware/logger.js";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { BUSINESS_DECISIONS_SYSTEM_ACTOR_ID } from "./decision-hook.js";
import type { FinanceDbExecutor, FinanceTx } from "./sources.js";

/** Who writes the grants: the card's opener at creation, the system actor `business-finance-decisions` on a repair. */
export interface FinanceCardGrantActor {
  actorType: "user" | "agent" | "system";
  actorId: string;
  userId: string | null;
  agentId: string | null;
  runId: string | null;
  agentApiKeyId: string | null;
}

/** At most this many (task, person) pairs are granted per read; the next read takes the rest. */
const REPAIR_PAIR_LIMIT = 200;

const SYSTEM_GRANTER: FinanceCardGrantActor = {
  actorType: "system",
  actorId: BUSINESS_DECISIONS_SYSTEM_ACTOR_ID,
  userId: null,
  agentId: null,
  runId: null,
  agentApiKeyId: null,
};

/**
 * Gives each of `userIds` that holds no active grant on the host task an explicit read grant, in the caller's
 * transaction; the activity rows go to `publications` (published after the commit). Returns how many were added.
 */
export async function grantFinanceCardAudience(
  tx: FinanceTx,
  input: { companyId: string; issueId: string; userIds: readonly string[]; actor: FinanceCardGrantActor; publications: ActivityPublication[] },
): Promise<number> {
  let granted = 0;
  for (const userId of [...new Set(input.userIds)].sort()) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`issue-access-grant:${input.issueId}:user:${userId}`}, 0))`);
    const [active] = await tx
      .select({ id: issueAccessGrants.id })
      .from(issueAccessGrants)
      .where(
        and(
          eq(issueAccessGrants.issueId, input.issueId),
          eq(issueAccessGrants.subjectType, "user"),
          eq(issueAccessGrants.subjectId, userId),
          isNull(issueAccessGrants.revokedAt),
        ),
      )
      .limit(1);
    if (active) continue;
    const [grant] = await tx
      .insert(issueAccessGrants)
      .values({
        issueId: input.issueId,
        subjectType: "user",
        subjectId: userId,
        source: "explicit",
        grantedByUserId: input.actor.userId,
        grantedByAgentId: input.actor.agentId,
      })
      .returning({ id: issueAccessGrants.id });
    if (!grant) throw new Error("Issue access grant insert returned no row");
    await logActivity(
      tx as unknown as Db,
      {
        companyId: input.companyId,
        actorType: input.actor.actorType,
        actorId: input.actor.actorId,
        agentId: input.actor.agentId,
        runId: input.actor.runId,
        agentApiKeyId: input.actor.agentApiKeyId,
        action: "issue_access_grant.created",
        entityType: "issue_access_grant",
        entityId: grant.id,
        details: { issueId: input.issueId, subjectType: "user", subjectId: userId, source: "explicit" },
      },
      input.publications,
    );
    granted += 1;
  }
  return granted;
}

/**
 * The open cards of the company whose private host task a person of the audience (the route's deciders and the active
 * owners; active members who are not viewers) cannot read through a grant yet, as (task, person) pairs, oldest card first.
 */
async function missingAudienceGrants(executor: FinanceDbExecutor, companyId: string): Promise<Array<{ issueId: string; userId: string }>> {
  const rows = await executor.execute<{ issue_id: string; user_id: string }>(sql`
    select l.issue_id, audience.user_id
    from business_decision_links l
    join issues i on i.id = l.issue_id and i.company_id = l.company_id
    left join decision_routes r on r.subject_kind = 'interaction' and r.subject_id = l.interaction_id and r.company_id = l.company_id
    cross join lateral (
      select jsonb_array_elements_text(coalesce(r.decider_user_ids, '[]'::jsonb)) as user_id
      union
      select o.principal_id from company_memberships o
      where o.company_id = l.company_id and o.principal_type = 'user' and o.status = 'active' and o.membership_role = 'owner'
    ) audience
    where l.company_id = ${companyId}
      and l.state = 'open'
      and i.visibility = 'private'
      and exists (
        select 1 from company_memberships m
        where m.company_id = l.company_id and m.principal_type = 'user' and m.principal_id = audience.user_id and m.status = 'active'
          and m.membership_role is distinct from 'viewer'
      )
      and not exists (
        select 1 from issue_access_grants g
        where g.issue_id = l.issue_id and g.subject_type = 'user' and g.subject_id = audience.user_id and g.revoked_at is null
      )
    order by l.created_at, l.id, audience.user_id
    limit ${REPAIR_PAIR_LIMIT}
  `);
  return [...rows].map((row) => ({ issueId: row.issue_id, userId: row.user_id }));
}

/**
 * Settle-on-read's repair (see the file comment): grants the audience of every open card whose private host task they
 * cannot read yet, one transaction per task (a savepoint inside a caller's transaction), as the system actor. A failure
 * is logged and left for the next read, so the read never fails because of it. Returns how many grants were added.
 */
export async function repairFinanceCardAudiences(executor: FinanceDbExecutor, companyId: string): Promise<number> {
  let pairs: Array<{ issueId: string; userId: string }>;
  try {
    pairs = await missingAudienceGrants(executor, companyId);
  } catch (err) {
    logger.warn({ err, companyId }, "failed to read finance cards hidden from their deciders");
    return 0;
  }
  const byIssue = new Map<string, string[]>();
  for (const pair of pairs) byIssue.set(pair.issueId, [...(byIssue.get(pair.issueId) ?? []), pair.userId]);
  let granted = 0;
  for (const [issueId, userIds] of byIssue) {
    const publications: ActivityPublication[] = [];
    try {
      granted += await (executor as Db).transaction((tx) =>
        grantFinanceCardAudience(tx, { companyId, issueId, userIds, actor: SYSTEM_GRANTER, publications }),
      );
      for (const publication of publications) publishActivity(publication);
    } catch (err) {
      logger.warn({ err, companyId, issueId }, "failed to let the deciders of a finance card read its host task");
    }
  }
  return granted;
}
