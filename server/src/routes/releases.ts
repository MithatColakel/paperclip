/**
 * Fork: release notes, single checklist steps and a product's version history
 * (plan §7.11 items 4–5). Release labels and the blocked-wait rule live in
 * release-work.ts. Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md.
 *
 *   GET    /roadmap-items/:id/release-notes                         member or agent: internal + store notes
 *   POST   /roadmap-items/:id/release-notes/internal/generate       board or agent { overwrite?, expectedUpdatedAt? } (body optional): draft from the tasks
 *   PUT    /roadmap-items/:id/release-notes/internal                board or agent { body, expectedUpdatedAt? }
 *   PUT    /roadmap-items/:id/release-notes/store/:locale           board or agent { body, expectedUpdatedAt? }
 *   DELETE /roadmap-items/:id/release-notes/store/:locale           board only (a person removes a store text)
 *   POST   /roadmap-items/:id/release-notes/store/:locale/approve   a decider of the release's room or a company owner { expectedUpdatedAt? } (body optional)
 *   PATCH  /roadmap-items/:id/checklist/:stepKey                    board or agent { done, note? }
 *   GET    /projects/:id/version-history                            member or agent
 *
 * Access: the company boundary (404 with code `not_found` for a malformed,
 * unknown or other company's id), then upstream's `company_scope:read`
 * decision, which keeps low-trust agents and task-bridge or skill-test keys
 * out; writes also refuse those restricted keys outright. The version history
 * also needs `project:read` on the product (404 like GET /projects/:id).
 *
 * Errors people read carry the Turkish message plus `code` and `details.params`.
 */
import { Router, type Request, type Response } from "express";
import type { Db } from "@paperclipai/db";
import {
  approveReleaseNoteSchema,
  generateInternalReleaseNoteSchema,
  setRoadmapChecklistStepSchema,
  updateInternalReleaseNoteSchema,
  upsertStoreReleaseNoteSchema,
  type ReleaseNoteMutationResponse,
} from "@paperclipai/shared";
import { validate } from "../middleware/validate.js";
import { accessService } from "../services/access.js";
import { logActivity } from "../services/index.js";
import { releaseChecklistService } from "../services/departments/release-checklist.js";
import {
  releaseNoteError,
  releaseNotesService,
  storeRemoveRequiresPerson,
} from "../services/departments/release-notes.js";
import { toRoadmapItem } from "../services/departments/roadmap.js";
import { versionHistoryService } from "../services/departments/version-history.js";
import { assertCompanyAccess, getActorInfo, hasCompanyAccess } from "./authz.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function viewerUserId(req: Request): string | null {
  if (req.actor.type !== "board") return null;
  return req.actor.userId ?? (req.actor.source === "local_implicit" ? "local-board" : null);
}

function actorRefs(req: Request): { userId: string | null; agentId: string | null } {
  const actor = getActorInfo(req);
  return { userId: actor.actorType === "user" ? actor.actorId : null, agentId: actor.agentId ?? null };
}

/** One 404 body for every "not found" path, so the UI can say it in the viewer's language. */
function sendNotFound(res: Response, message: string) {
  res.status(404).json({ error: message, code: "not_found" });
}

function accessDenied() {
  return releaseNoteError(403, "release_note_access_denied", "Bu erişimle sürüm notlarına ulaşılamaz.");
}

/** Task-bridge and skill-test keys only work on their own tasks; they never write release notes or checklists. */
function hasRestrictedAgentKey(req: Request): boolean {
  return req.actor.type === "agent" && Boolean(req.actor.keyScope) && req.actor.keyScope?.kind !== "standard";
}

export function releaseRoutes(db: Db) {
  const router = Router();
  const notes = releaseNotesService(db);
  const checklist = releaseChecklistService(db);
  const history = versionHistoryService(db);
  const access = accessService(db);

  /** Upstream's company-wide read decision (as for agent work and the company run list). */
  async function assertCompanyScopeRead(req: Request, companyId: string) {
    const decision = await access.decide({
      actor: req.actor,
      action: "company_scope:read",
      resource: { type: "company", companyId },
    });
    if (!decision.allowed) throw accessDenied();
  }

  async function audit(req: Request, companyId: string, action: string, entityId: string, details: Record<string, unknown>) {
    const actor = getActorInfo(req);
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      action,
      entityType: "roadmap_item",
      entityId,
      details,
    });
  }

  /**
   * The release or campaign: 404 for a malformed, unknown or other company's
   * id (one body for all three), 403 outside the actor's company-wide read
   * boundary. Viewers are refused on every non-GET request
   * (assertCompanyAccess); `write` also refuses restricted agent keys.
   */
  async function itemOr404(req: Request, res: Response, mode: "read" | "write" = "read") {
    const id = req.params.id;
    const row = isUuid(id) ? await notes.getRow(id) : null;
    if (!row || !hasCompanyAccess(req, row.companyId)) {
      sendNotFound(res, "Plan bulunamadı");
      return null;
    }
    assertCompanyAccess(req, row.companyId);
    await assertCompanyScopeRead(req, row.companyId);
    if (mode === "write" && hasRestrictedAgentKey(req)) throw accessDenied();
    return row;
  }

  async function mutationResponse(item: NonNullable<Awaited<ReturnType<typeof notes.getRow>>>, req: Request, noteId: string | null): Promise<ReleaseNoteMutationResponse> {
    const all = await notes.view(item, viewerUserId(req));
    const note = noteId
      ? (all.internal?.id === noteId ? all.internal : all.store.find((entry) => entry.id === noteId)) ?? null
      : null;
    return { note, notes: all };
  }

  // ---------------------------------------------------------------------------
  // Release notes
  // ---------------------------------------------------------------------------

  router.get("/roadmap-items/:id/release-notes", async (req, res) => {
    const item = await itemOr404(req, res);
    if (!item) return;
    res.json(await notes.view(item, viewerUserId(req)));
  });

  router.post(
    "/roadmap-items/:id/release-notes/internal/generate",
    validate(generateInternalReleaseNoteSchema),
    async (req, res) => {
      const item = await itemOr404(req, res, "write");
      if (!item) return;
      const result = await notes.generateInternal(item, actorRefs(req), {
        overwrite: req.body.overwrite === true,
        expectedUpdatedAt: req.body.expectedUpdatedAt,
      });
      await audit(req, item.companyId, "roadmap_item.release_note_generated", item.id, {
        noteId: result.row.id,
        kind: "internal",
        created: result.created,
        overwritten: result.overwritten,
        changeCount: result.changeCount,
        riskCount: result.riskCount,
        length: result.row.body.length,
      });
      res.status(result.created ? 201 : 200).json(await mutationResponse(item, req, result.row.id));
    },
  );

  router.put("/roadmap-items/:id/release-notes/internal", validate(updateInternalReleaseNoteSchema), async (req, res) => {
    const item = await itemOr404(req, res, "write");
    if (!item) return;
    const result = await notes.saveInternal(item, req.body.body, actorRefs(req), req.body.expectedUpdatedAt);
    if (result.changed) {
      await audit(req, item.companyId, "roadmap_item.release_note_updated", item.id, {
        noteId: result.row.id,
        kind: "internal",
        created: result.created,
        length: result.row.body.length,
      });
    }
    res.status(result.created ? 201 : 200).json(await mutationResponse(item, req, result.row.id));
  });

  router.put(
    "/roadmap-items/:id/release-notes/store/:locale",
    validate(upsertStoreReleaseNoteSchema),
    async (req, res) => {
      const item = await itemOr404(req, res, "write");
      if (!item) return;
      const result = await notes.saveStore(
        item,
        String(req.params.locale ?? ""),
        req.body.body,
        actorRefs(req),
        req.body.expectedUpdatedAt,
      );
      if (result.changed) {
        await audit(
          req,
          item.companyId,
          result.created ? "roadmap_item.release_note_created" : "roadmap_item.release_note_updated",
          item.id,
          {
            noteId: result.row.id,
            kind: "store",
            locale: result.locale,
            length: result.row.body.length,
            previousStatus: result.previousStatus,
            status: result.row.status,
            approvalCleared: result.previousStatus === "approved",
          },
        );
      }
      res.status(result.created ? 201 : 200).json(await mutationResponse(item, req, result.row.id));
    },
  );

  router.delete("/roadmap-items/:id/release-notes/store/:locale", async (req, res) => {
    const item = await itemOr404(req, res, "write");
    if (!item) return;
    if (req.actor.type !== "board") throw storeRemoveRequiresPerson();
    const result = await notes.deleteStore(item, String(req.params.locale ?? ""), actorRefs(req));
    await audit(req, item.companyId, "roadmap_item.release_note_deleted", item.id, {
      noteId: result.row.id,
      kind: "store",
      locale: result.locale,
      previousStatus: result.row.status,
    });
    res.json(await mutationResponse(item, req, null));
  });

  router.post(
    "/roadmap-items/:id/release-notes/store/:locale/approve",
    validate(approveReleaseNoteSchema),
    async (req, res) => {
      const item = await itemOr404(req, res, "write");
      if (!item) return;
      if (req.actor.type !== "board") {
        throw releaseNoteError(
          403,
          "release_note_approve_requires_person",
          "Mağaza metnini bir kişi onaylar: sürümün odasının karar vereni ya da şirket sahibi. Ajanlar taslak yazar.",
        );
      }
      const userId = viewerUserId(req);
      if (!userId || !(await notes.canApprove(item, userId))) {
        const room = await notes.roomName(item);
        throw releaseNoteError(
          403,
          "release_note_approve_forbidden",
          room
            ? `Bu metni ${room} odasının karar verenleri ya da şirket sahipleri onaylar.`
            : "Bu metni şirket sahipleri onaylar.",
          { room },
        );
      }
      const result = await notes.approveStore(item, String(req.params.locale ?? ""), userId, req.body.expectedUpdatedAt);
      if (!result.alreadyApproved) {
        await audit(req, item.companyId, "roadmap_item.release_note_approved", item.id, {
          noteId: result.row.id,
          kind: "store",
          locale: result.locale,
          length: result.row.body.length,
        });
      }
      res.json(await mutationResponse(item, req, result.row.id));
    },
  );

  // ---------------------------------------------------------------------------
  // One checklist step
  // ---------------------------------------------------------------------------

  router.patch(
    "/roadmap-items/:id/checklist/:stepKey",
    validate(setRoadmapChecklistStepSchema),
    async (req, res) => {
      const item = await itemOr404(req, res, "write");
      if (!item) return;
      const key = String(req.params.stepKey ?? "");
      const result = await checklist.setStep(item, key, req.body);
      if (result.previousDone !== req.body.done || req.body.note !== undefined) {
        await audit(req, item.companyId, "roadmap_item.checklist_step_set", item.id, {
          key,
          done: req.body.done,
          previousDone: result.previousDone,
          ...(req.body.note !== undefined ? { note: result.step.note ?? null } : {}),
        });
      }
      res.json(toRoadmapItem(result.row));
    },
  );

  // ---------------------------------------------------------------------------
  // Version history
  // ---------------------------------------------------------------------------

  router.get("/projects/:id/version-history", async (req, res) => {
    const id = req.params.id;
    const project = isUuid(id) ? await history.getProject(id) : null;
    if (!project || !hasCompanyAccess(req, project.companyId)) {
      sendNotFound(res, "Ürün bulunamadı");
      return;
    }
    assertCompanyAccess(req, project.companyId);
    // Like GET /projects/:id: a product outside the actor's project boundary is "not found".
    const projectRead = await access.decide({
      actor: req.actor,
      action: "project:read",
      resource: { type: "project", companyId: project.companyId, projectId: project.id },
    });
    if (!projectRead.allowed) {
      sendNotFound(res, "Ürün bulunamadı");
      return;
    }
    await assertCompanyScopeRead(req, project.companyId);
    res.json(await history.history(project));
  });

  return router;
}
