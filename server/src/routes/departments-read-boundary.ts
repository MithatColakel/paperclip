/**
 * Fork: who may read room-, release- and company-wide task lists.
 *
 * A fork read that names tasks across a room, a release or the company (a
 * room's open work and waits, the company's waits, a release's detail, the
 * creative board, a product's design proposals, the release tags of a batch of
 * tasks) keeps upstream's boundary for company-wide task data:
 *
 * 1. A key scoped to one task or one test (task bridge, skill test) gets no
 *    such list: 403 `scoped_key_denied`, as task-bridge keys get on the
 *    company issue list.
 * 2. Then upstream's company-wide read decision (`company_scope:read`), which
 *    keeps low-trust agents out, as for agent work, the company run list and
 *    release notes: 403 with the route's code (`task_list_access_denied`
 *    unless the route names its own).
 *
 * Board users and standard agents of the company pass. Task privacy
 * (issueReadSqlCondition) still decides which tasks a list holds. Reads of one
 * task (a piece, a task's plans or decision outcomes) use upstream's per-task
 * `issue:read` decision instead, which applies the low-trust boundary itself.
 */
import type { Request } from "express";
import { forbidden } from "../errors.js";
import type { accessService } from "../services/access.js";

/** The 403 code of a wide task list outside the caller's company-wide read boundary. */
export const TASK_LIST_ACCESS_DENIED = "task_list_access_denied";

type AccessService = ReturnType<typeof accessService>;

/** True for an agent key scoped to one task or test (task bridge, skill test). */
export function hasScopedAgentKey(req: Request): boolean {
  return req.actor.type === "agent" && Boolean(req.actor.keyScope) && req.actor.keyScope?.kind !== "standard";
}

/** 403 unless the caller may read room-, release- or company-wide task lists of this company. */
export async function assertWideTaskReader(
  access: AccessService,
  req: Request,
  companyId: string,
  code: string = TASK_LIST_ACCESS_DENIED,
): Promise<void> {
  if (hasScopedAgentKey(req)) {
    throw forbidden("A scoped agent key cannot read room-, release- or company-wide task lists", {
      code: "scoped_key_denied",
    });
  }
  const decision = await access.decide({
    actor: req.actor,
    action: "company_scope:read",
    resource: { type: "company", companyId },
  });
  if (!decision.allowed) {
    throw forbidden("Room-, release- and company-wide task lists are outside this actor's authorization boundary", {
      code,
    });
  }
}
