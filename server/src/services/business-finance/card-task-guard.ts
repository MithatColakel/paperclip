/**
 * Fork (finance): the issue routes' guards for a finance card's host task (decision A of the phase-1b review,
 * 2026-11-29; doc/business-finance.md §10.1, §10.6).
 *
 * Every finance card lives on its own unassigned host task (origin `business_finance_card`). Deleting that task deletes
 * the card's interaction and, with it, the card's link (both ON DELETE CASCADE), which would leave a requested budget
 * with no card; closing it ends the card without an answer (settle-on-read then cancels it). So, while the card's link
 * is open:
 *   - `assertFinanceCardTaskDeletable` (DELETE /issues/:id): 409 `business_finance_card_open` for every actor; the card
 *     is answered, or its task is closed, instead;
 *   - `assertFinanceCardTaskClosable` (PATCH /issues/:id to `done` or `cancelled`, and a review comment that closes the
 *     task): only the company's owners and the local board end the card that way (`resolveFinanceViewer`'s owner rule;
 *     they are the deciders of every finance card); anyone else, agents included, gets 403
 *     `business_finance_card_owner_required`;
 *   - `assertFinanceCardTreeCancellable` (POST /issues/:id/tree-holds with mode `cancel`; a phase-1b follow-up built in
 *     phase 2): the same owner rule for a subtree cancel whose tree holds an open card's host task.
 * The first two read nothing for any other task (the origin kind is checked first), so upstream route tests with
 * generic database doubles never reach a query; the tree guard reads once, only for a cancel, in the select shape
 * those doubles answer. Once its link is settled, the host task is an ordinary task again. A delete
 * that bypasses the routes is recovered by settle-on-read (`settleStaleBudgetRequests`).
 */
import type { Request } from "express";
import { and, eq, notInArray, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { businessDecisionLinks, issues } from "@paperclipai/db";
import { conflict, forbidden } from "../../errors.js";
import { resolveFinanceViewer } from "./access.js";
import { BUSINESS_FINANCE_CARD_ORIGIN_KIND } from "./decision-hook.js";

/** 409 of a delete while the card is open. */
export const BUSINESS_FINANCE_CARD_OPEN_CODE = "business_finance_card_open";
/** 403 of a close or cancel by someone who is not an owner while the card is open. */
export const BUSINESS_FINANCE_CARD_OWNER_REQUIRED_CODE = "business_finance_card_owner_required";

const CLOSED_STATUSES: ReadonlySet<string> = new Set(["done", "cancelled"]);

interface HostTaskLike {
  id: string;
  companyId: string;
  originKind?: string | null;
}

/** The task's open finance link, or null (always null, with no read, for a task of another origin). */
async function openCardLink(db: Db, issue: HostTaskLike): Promise<{ id: string; kind: string } | null> {
  if (issue.originKind !== BUSINESS_FINANCE_CARD_ORIGIN_KIND) return null;
  const rows = await db
    .select({ id: businessDecisionLinks.id, kind: businessDecisionLinks.kind, issueId: businessDecisionLinks.issueId, companyId: businessDecisionLinks.companyId })
    .from(businessDecisionLinks)
    .where(and(eq(businessDecisionLinks.companyId, issue.companyId), eq(businessDecisionLinks.issueId, issue.id), eq(businessDecisionLinks.state, "open")))
    .limit(1);
  const link = rows[0];
  return link && link.issueId === issue.id && link.companyId === issue.companyId ? { id: link.id, kind: link.kind } : null;
}

/** DELETE /issues/:id: a finance card's host task stays while its card is open (409 `business_finance_card_open`). */
export async function assertFinanceCardTaskDeletable(db: Db, issue: HostTaskLike): Promise<void> {
  const link = await openCardLink(db, issue);
  if (!link) return;
  throw conflict("Bu görev açık bir Finans kartını taşıyor; silinemez. Kartı yanıtlayın ya da görevi kapatın.", {
    code: BUSINESS_FINANCE_CARD_OPEN_CODE,
    params: { linkId: link.id, kind: link.kind },
  });
}

/**
 * A status change to `done` or `cancelled` of a finance card's host task while its card is open: only the company's
 * owners and the local board (403 `business_finance_card_owner_required` for anyone else). Inert for other statuses,
 * for a task that is already closed and for every other task.
 */
export async function assertFinanceCardTaskClosable(
  db: Db,
  req: Request,
  issue: HostTaskLike & { status: string },
  nextStatus: unknown,
): Promise<void> {
  if (typeof nextStatus !== "string" || !CLOSED_STATUSES.has(nextStatus) || CLOSED_STATUSES.has(issue.status)) return;
  const link = await openCardLink(db, issue);
  if (!link) return;
  const viewer = await resolveFinanceViewer(db, req, issue.companyId, null);
  if (viewer.role === "owner") return;
  throw forbidden("Bu görev açık bir Finans kartını taşıyor; kapatmayı ya da iptal etmeyi yalnız şirket sahipleri yapar.", {
    code: BUSINESS_FINANCE_CARD_OWNER_REQUIRED_CODE,
    params: { linkId: link.id, kind: link.kind },
  });
}

/**
 * An open card's host task anywhere in the subtree of `root` (the root included) that a cancel would close: not done or
 * cancelled yet, origin `business_finance_card`, link open. One read; the select ends at `where`, the shape upstream's
 * route tests double.
 */
async function openCardLinkInTree(db: Db, root: { id: string; companyId: string }): Promise<{ id: string; kind: string; issueId: string | null } | null> {
  const tree = sql`with recursive tree(id) as (
    select ${root.id}::uuid
    union
    select child.id from ${issues} child join tree on child.parent_id = tree.id where child.company_id = ${root.companyId}
  ) select id from tree`;
  const rows = await db
    .select({ id: businessDecisionLinks.id, kind: businessDecisionLinks.kind, issueId: businessDecisionLinks.issueId })
    .from(businessDecisionLinks)
    .innerJoin(issues, and(eq(issues.id, businessDecisionLinks.issueId), eq(issues.companyId, businessDecisionLinks.companyId)))
    .where(
      and(
        eq(businessDecisionLinks.companyId, root.companyId),
        eq(businessDecisionLinks.state, "open"),
        eq(issues.originKind, BUSINESS_FINANCE_CARD_ORIGIN_KIND),
        notInArray(issues.status, [...CLOSED_STATUSES]),
        sql`${businessDecisionLinks.issueId} in (${tree})`,
      ),
    );
  return rows[0] ?? null;
}

/**
 * Fork (finance), a phase-1b follow-up folded into phase 2 (2026-11-29; decision A(2), doc §10.1): a subtree cancel
 * (`POST /issues/:id/tree-holds` with mode `cancel`, board only) closes every open task of the tree, so it would end an
 * open finance card without an answer, like a status change. While such a host task is in the tree (the root or any
 * descendant), only the company's owners and the local board apply the cancel; anyone else gets 403
 * `business_finance_card_owner_required` with `details.params` `{ linkId, kind, issueId }`, before the hold is created.
 * Inert for every other mode (pause, resume, restore change no status) and for a tree without an open card.
 */
export async function assertFinanceCardTreeCancellable(
  db: Db,
  req: Request,
  root: { id: string; companyId: string },
  mode: unknown,
): Promise<void> {
  if (mode !== "cancel") return;
  const link = await openCardLinkInTree(db, root);
  if (!link) return;
  const viewer = await resolveFinanceViewer(db, req, root.companyId, null);
  if (viewer.role === "owner") return;
  throw forbidden("Bu görev ağacında açık bir Finans kartını taşıyan görev var; ağacı iptal etmeyi yalnız şirket sahipleri yapar.", {
    code: BUSINESS_FINANCE_CARD_OWNER_REQUIRED_CODE,
    params: { linkId: link.id, kind: link.kind, issueId: link.issueId },
  });
}
