/**
 * Fork (Talepler, 2026-12-04): who entered a request. Kept apart from the
 * request service (schema reads only) so decision routing and the run lanes can
 * use it without importing the issue services.
 */
import { and, eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { issues, requestCards } from "@paperclipai/db";
import { REQUEST_ORIGIN_KIND } from "@paperclipai/shared";

const TERMINAL = ["done", "cancelled"];

/** The person who entered an open request, when `issueId` is one; else null. */
export async function requestRequesterUserId(db: Db, companyId: string, issueId: string): Promise<string | null> {
  const rows = await db
    .select({ requesterUserId: requestCards.requesterUserId, originKind: issues.originKind, status: issues.status, companyId: issues.companyId })
    .from(issues)
    .innerJoin(requestCards, and(eq(requestCards.issueId, issues.id), eq(requestCards.companyId, issues.companyId)))
    .where(and(eq(issues.id, issueId), eq(issues.companyId, companyId)));
  // Only a real row counts (a generic test double row has no origin kind).
  const row = rows.find((item) => item?.originKind === REQUEST_ORIGIN_KIND && item.companyId === companyId);
  if (!row || TERMINAL.includes(row.status) || typeof row.requesterUserId !== "string") return null;
  return row.requesterUserId;
}
