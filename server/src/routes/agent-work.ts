/**
 * Fork: "Ajanların işleri" (agent work), read-only.
 * Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md.
 *
 *   GET /companies/:companyId/agent-work?dayStart=<ISO time>
 *       member, or an agent of the company with company-wide read access.
 *       `dayStart` is the viewer's local midnight for "done today"; without
 *       it (or when it is not within the last day) the last 24 hours count.
 *
 * Access mirrors the company run list (`/companies/:companyId/live-runs`):
 * the company boundary, then the `company_scope:read` decision that keeps
 * low-trust agents out of company-wide run data. Task titles follow the
 * viewer's task read predicate (doc/ISSUE-PRIVACY.md).
 */
import { Router } from "express";
import type { Db } from "@paperclipai/db";
import { forbidden } from "../errors.js";
import { accessService } from "../services/access.js";
import { agentWorkService } from "../services/agent-work.js";
import { issueReadSqlCondition } from "../services/authorization.js";
import { assertCompanyAccess } from "./authz.js";

function readDayStart(value: unknown): Date | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function agentWorkRoutes(db: Db) {
  const router = Router();
  const svc = agentWorkService(db);
  const access = accessService(db);

  router.get("/companies/:companyId/agent-work", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const decision = await access.decide({
      actor: req.actor,
      action: "company_scope:read",
      resource: { type: "company", companyId },
    });
    if (!decision.allowed) throw forbidden("Agent work is outside this actor's authorization boundary");
    res.json(
      await svc.overview(companyId, {
        dayStart: readDayStart(req.query.dayStart),
        readCondition: await issueReadSqlCondition(db, req.actor),
      }),
    );
  });

  return router;
}
