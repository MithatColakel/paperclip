/**
 * Fork (release-work): every release is mirrored into one upstream issue label
 * ("Securezone iOS 5.0.9", plan §7.11). The roadmap link (`roadmap_item_issues`)
 * stays the source: linking a task to a release adds the label, moving it to
 * another release swaps the label, unlinking removes it, and the sync makes
 * each release label carry exactly the release's tasks again.
 *
 * Writes go through the upstream services so the normal activity entries are
 * written: labels are created with `issueService.createLabel` ("label.created"),
 * and a task's labels change through `issueService.update({ labelIds })` under
 * the task's row lock ("issue.updated" with the labelIds receipt), which keeps
 * the person's own labels. A move also writes "issue.release_changed" whose
 * receipt reads "Securezone iOS 5.0.8 → Securezone iOS 5.0.9".
 *
 * Name rules: a label mirrors at most one release. A plain label that already
 * has the release's name is adopted (and then follows the release like a
 * created one); when another release already uses the name, the label gets a
 * number ("Securezone iOS 5.0.9 (2)"). Archived releases are left as they are.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { Request } from "express";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { departments, issueLabels, issues, labels, projects, roadmapItemIssues, roadmapItems } from "@paperclipai/db";
import {
  formatReleaseLabel,
  releaseLabelColor,
  withReleaseLabelSuffix,
  type ReleaseLabelSyncItemResult,
  type ReleaseLabelSyncResult,
} from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import type { AuthorizationActor } from "../authorization.js";
import { executeIssuePostCommitActions, issueService, type IssuePostCommitAction } from "../issues.js";
import { releasePlatformFor } from "./roadmap.js";

type RoadmapRow = typeof roadmapItems.$inferSelect;
type LabelRow = typeof labels.$inferSelect;

/** Who an activity entry names. */
export interface ReleaseActivityActor {
  actorType: "user" | "agent" | "system";
  actorId: string;
  agentId: string | null;
  runId: string | null;
}

export const RELEASE_SYSTEM_ACTOR: ReleaseActivityActor = {
  actorType: "system",
  actorId: "release_labels",
  agentId: null,
  runId: null,
};

interface ReleaseRequestContext {
  actor: ReleaseActivityActor;
  /** The request's caller, so refusals name only the tasks it may read. */
  viewer: AuthorizationActor | null;
}

const releaseActorStorage = new AsyncLocalStorage<ReleaseRequestContext>();

/**
 * Runs `fn` with `actor` as the one who changes release labels (and `viewer`
 * as the caller whose read rights limit what refusals name). The departments
 * roadmap handlers call the roadmap service without an actor, so
 * `routes/release-work.ts` wraps those requests with this.
 */
export function runWithReleaseActor<T>(actor: ReleaseActivityActor, fn: () => T, viewer: AuthorizationActor | null = null): T {
  return releaseActorStorage.run({ actor, viewer }, fn);
}

export function currentReleaseActor(): ReleaseActivityActor | null {
  return releaseActorStorage.getStore()?.actor ?? null;
}

/** The caller of the request being handled, when a release-work route set it. */
export function currentReleaseViewer(): AuthorizationActor | null {
  return releaseActorStorage.getStore()?.viewer ?? null;
}

/** The person or agent of a request, as an activity actor. */
export function releaseActorFromRequest(req: Request): ReleaseActivityActor | null {
  const actor = req.actor;
  if (!actor || actor.type === "none") return null;
  if (actor.type === "agent") {
    return {
      actorType: "agent",
      actorId: actor.agentId ?? "unknown-agent",
      agentId: actor.agentId ?? null,
      runId: actor.runId ?? null,
    };
  }
  return { actorType: "user", actorId: actor.userId ?? "board", agentId: null, runId: actor.runId ?? null };
}

/** The actor of `roadmap.create(..., { userId, agentId })`. */
export function releaseActorFromRefs(refs: { userId: string | null; agentId: string | null }): ReleaseActivityActor | null {
  if (refs.agentId) return { actorType: "agent", actorId: refs.agentId, agentId: refs.agentId, runId: null };
  if (refs.userId) return { actorType: "user", actorId: refs.userId, agentId: null, runId: null };
  return null;
}

function resolveActor(actor?: ReleaseActivityActor | null): ReleaseActivityActor {
  return actor ?? currentReleaseActor() ?? RELEASE_SYSTEM_ACTOR;
}

function isUniqueViolation(err: unknown): boolean {
  const failure = err as { code?: string; cause?: { code?: string } } | null;
  return (failure?.code ?? failure?.cause?.code) === "23505";
}

function sameSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((value) => set.has(value));
}

export interface EnsuredReleaseLabel {
  labelId: string;
  name: string;
  created: boolean;
  renamed: boolean;
}

export function releaseLabelsService(db: Db) {
  let issuesSvc: ReturnType<typeof issueService> | null = null;
  const issueSvc = () => (issuesSvc ??= issueService(db));

  async function audit(
    companyId: string,
    actor: ReleaseActivityActor,
    action: string,
    entityType: string,
    entityId: string,
    details: Record<string, unknown>,
    publications?: ActivityPublication[],
    dbOrTx: Db = db,
  ) {
    await logActivity(
      dbOrTx,
      {
        companyId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        agentId: actor.agentId,
        runId: actor.runId,
        action,
        entityType,
        entityId,
        details,
      },
      publications,
    );
  }

  async function getItem(id: string): Promise<RoadmapRow | null> {
    return db.select().from(roadmapItems).where(eq(roadmapItems.id, id)).then((rows) => rows[0] ?? null);
  }

  async function labelInCompany(labelId: string, companyId: string): Promise<LabelRow | null> {
    return db
      .select()
      .from(labels)
      .where(and(eq(labels.id, labelId), eq(labels.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
  }

  /** The label name and colour a release should have. */
  async function describe(row: RoadmapRow): Promise<{ name: string; color: string }> {
    const [project, room] = await Promise.all([
      row.projectId
        ? db
          .select({ name: projects.name })
          .from(projects)
          .where(and(eq(projects.id, row.projectId), eq(projects.companyId, row.companyId)))
          .then((rows) => rows[0] ?? null)
        : Promise.resolve(null),
      row.departmentId
        ? db
          .select({ color: departments.color })
          .from(departments)
          .where(and(eq(departments.id, row.departmentId), eq(departments.companyId, row.companyId)))
          .then((rows) => rows[0] ?? null)
        : Promise.resolve(null),
    ]);
    const metadata = (row.metadata ?? {}) as Record<string, unknown>;
    return {
      name: formatReleaseLabel({
        productName: project?.name ?? null,
        platform: releasePlatformFor(metadata, project?.name ?? null),
        version: row.label,
        title: row.title,
      }),
      color: releaseLabelColor(room?.color ?? null),
    };
  }

  async function ensureLabelOnce(row: RoadmapRow, actor: ReleaseActivityActor): Promise<EnsuredReleaseLabel> {
    const { name: desiredName, color } = await describe(row);
    const current = row.issueLabelId ? await labelInCompany(row.issueLabelId, row.companyId) : null;
    let name = desiredName;
    for (let n = 2; ; n += 1) {
      const holder = await db
        .select()
        .from(labels)
        .where(and(eq(labels.companyId, row.companyId), eq(labels.name, name)))
        .then((rows) => rows[0] ?? null);
      if (!holder || holder.id === current?.id) break;
      const mirroredBy = await db
        .select({ id: roadmapItems.id })
        .from(roadmapItems)
        .where(and(eq(roadmapItems.issueLabelId, holder.id), ne(roadmapItems.id, row.id)))
        .then((rows) => rows[0] ?? null);
      if (!mirroredBy && !current) {
        // A plain label with the release's name: the release adopts it.
        await db.update(roadmapItems).set({ issueLabelId: holder.id }).where(eq(roadmapItems.id, row.id));
        if (holder.color !== color) {
          await db.update(labels).set({ color, updatedAt: new Date() }).where(eq(labels.id, holder.id));
        }
        await audit(row.companyId, actor, "label.updated", "label", holder.id, {
          name: holder.name,
          color,
          ...(holder.color !== color ? { previousColor: holder.color } : {}),
          roadmapItemId: row.id,
          adoptedForRelease: true,
          source: "release_label",
        });
        return { labelId: holder.id, name: holder.name, created: false, renamed: false };
      }
      if (n > 99) throw new Error(`No free label name for release ${row.id}`);
      name = withReleaseLabelSuffix(desiredName, n);
    }

    if (current) {
      if (current.name === name && current.color === color) {
        return { labelId: current.id, name, created: false, renamed: false };
      }
      await db
        .update(labels)
        .set({ name, color, updatedAt: new Date() })
        .where(and(eq(labels.id, current.id), eq(labels.companyId, row.companyId)));
      await audit(row.companyId, actor, "label.updated", "label", current.id, {
        name,
        color,
        ...(current.name !== name ? { previousName: current.name } : {}),
        ...(current.color !== color ? { previousColor: current.color } : {}),
        roadmapItemId: row.id,
        source: "release_label",
      });
      return { labelId: current.id, name, created: false, renamed: current.name !== name };
    }

    const created = await issueSvc().createLabel(row.companyId, { name, color });
    await db.update(roadmapItems).set({ issueLabelId: created!.id }).where(eq(roadmapItems.id, row.id));
    await audit(row.companyId, actor, "label.created", "label", created!.id, {
      name: created!.name,
      color: created!.color,
      roadmapItemId: row.id,
      source: "release_label",
    });
    return { labelId: created!.id, name: created!.name, created: true, renamed: false };
  }

  /** Creates, adopts, renames or recolours the label of a release. Null for campaigns and archived releases. */
  async function ensureLabel(row: RoadmapRow, actor?: ReleaseActivityActor | null): Promise<EnsuredReleaseLabel | null> {
    if (row.kind !== "release" || row.archivedAt) return null;
    let current = row;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await ensureLabelOnce(current, resolveActor(actor));
      } catch (err) {
        // Another request made or took the same label at the same moment: read again and retry.
        if (!isUniqueViolation(err) || attempt >= 2) throw err;
        current = (await getItem(row.id)) ?? current;
      }
    }
  }

  /**
   * Replaces a task's release labels through the upstream issue update, under
   * the task's row lock so the person's own labels are kept. No-op when
   * nothing changes. Returns the label sets when it wrote.
   */
  async function changeIssueLabels(input: {
    issueId: string;
    companyId: string;
    add: string | null;
    remove: string[];
    actor: ReleaseActivityActor;
    details: Record<string, unknown>;
  }): Promise<{ identifier: string | null; from: string[]; to: string[] } | null> {
    const publications: ActivityPublication[] = [];
    const actions: IssuePostCommitAction[] = [];
    const result = await db.transaction(async (tx) => {
      const locked = await tx
        .select({ id: issues.id, identifier: issues.identifier })
        .from(issues)
        .where(and(eq(issues.id, input.issueId), eq(issues.companyId, input.companyId)))
        .for("update")
        .then((rows) => rows[0] ?? null);
      if (!locked) return null;
      const current = await tx
        .select({ labelId: issueLabels.labelId })
        .from(issueLabels)
        .where(eq(issueLabels.issueId, input.issueId))
        .then((rows) => rows.map((row) => row.labelId));
      const removing = new Set(input.remove.filter((id) => id !== input.add));
      const next = current.filter((id) => !removing.has(id));
      if (input.add && !next.includes(input.add)) next.push(input.add);
      if (sameSet(current, next)) return null;
      const updated = await issueSvc().update(
        input.issueId,
        { labelIds: next, companyGuard: input.companyId },
        tx,
        publications,
        actions,
      );
      if (!updated) return null;
      await audit(
        input.companyId,
        input.actor,
        "issue.updated",
        "issue",
        input.issueId,
        {
          labelIds: next,
          identifier: locked.identifier ?? null,
          changes: updated.changes ?? { labelIds: { from: current, to: next } },
          _previous: { labelIds: current },
          source: "release_label",
          ...input.details,
        },
        publications,
        tx as unknown as Db,
      );
      return { identifier: locked.identifier ?? null, from: current, to: next };
    });
    for (const publication of publications) publishActivity(publication);
    if (actions.length > 0) await executeIssuePostCommitActions(db, actions);
    return result;
  }

  /** The label of a release that may be taken off a task (same company only). */
  async function mirroredLabelId(row: RoadmapRow | null, companyId: string): Promise<string | null> {
    if (!row?.issueLabelId || row.companyId !== companyId) return null;
    return (await labelInCompany(row.issueLabelId, companyId))?.id ?? null;
  }

  async function releaseName(row: RoadmapRow): Promise<string> {
    if (row.issueLabelId) {
      const label = await labelInCompany(row.issueLabelId, row.companyId);
      if (label) return label.name;
    }
    return (await describe(row)).name;
  }

  /** All release rows of a company, or one. */
  async function releaseRows(companyId: string, itemId?: string): Promise<RoadmapRow[]> {
    const conditions = [eq(roadmapItems.companyId, companyId), eq(roadmapItems.kind, "release"), isNull(roadmapItems.archivedAt)];
    if (itemId) conditions.push(eq(roadmapItems.id, itemId));
    return db.select().from(roadmapItems).where(and(...conditions));
  }

  async function syncRow(row: RoadmapRow, actor: ReleaseActivityActor): Promise<ReleaseLabelSyncItemResult | null> {
    const ensured = await ensureLabel(row, actor);
    if (!ensured) return null;
    const [linked, labelled] = await Promise.all([
      db
        .select({ issueId: roadmapItemIssues.issueId, identifier: issues.identifier })
        .from(roadmapItemIssues)
        .innerJoin(issues, and(eq(issues.id, roadmapItemIssues.issueId), eq(issues.companyId, row.companyId)))
        .where(and(eq(roadmapItemIssues.roadmapItemId, row.id), eq(roadmapItemIssues.kind, "release"))),
      db
        .select({ issueId: issueLabels.issueId })
        .from(issueLabels)
        .where(and(eq(issueLabels.labelId, ensured.labelId), eq(issueLabels.companyId, row.companyId))),
    ]);
    const linkedIds = new Set(linked.map((link) => link.issueId));
    const labelledIds = new Set(labelled.map((entry) => entry.issueId));
    const added: string[] = [];
    const removed: string[] = [];
    for (const link of linked) {
      if (labelledIds.has(link.issueId)) continue;
      const changed = await changeIssueLabels({
        issueId: link.issueId,
        companyId: row.companyId,
        add: ensured.labelId,
        remove: [],
        actor,
        details: { roadmapItemId: row.id, releaseLabel: ensured.name },
      });
      if (changed) added.push(changed.identifier ?? link.issueId);
    }
    for (const issueId of labelledIds) {
      if (linkedIds.has(issueId)) continue;
      const changed = await changeIssueLabels({
        issueId,
        companyId: row.companyId,
        add: null,
        remove: [ensured.labelId],
        actor,
        details: { roadmapItemId: row.id, releaseLabel: ensured.name, notInRelease: true },
      });
      if (changed) removed.push(changed.identifier ?? issueId);
    }
    return {
      roadmapItemId: row.id,
      label: ensured.name,
      labelId: ensured.labelId,
      labelCreated: ensured.created,
      labelRenamed: ensured.renamed,
      added,
      removed,
    };
  }

  /**
   * A task moved between releases (or into or out of one): swaps the label
   * and records the move. `fromItemId`/`toItemId` may be campaigns or null;
   * only releases count.
   */
  async function onIssueReleaseChanged(input: {
    issueId: string;
    companyId: string;
    fromItemId: string | null;
    toItemId: string | null;
    actor?: ReleaseActivityActor | null;
  }): Promise<void> {
    const actor = resolveActor(input.actor);
    const [fromRaw, toRaw] = await Promise.all([
      input.fromItemId ? getItem(input.fromItemId) : Promise.resolve(null),
      input.toItemId ? getItem(input.toItemId) : Promise.resolve(null),
    ]);
    const from = fromRaw?.kind === "release" && fromRaw.companyId === input.companyId ? fromRaw : null;
    const to = toRaw?.kind === "release" && toRaw.companyId === input.companyId ? toRaw : null;
    if (!from && !to) return;
    const ensured = to ? await ensureLabel(to, actor) : null;
    const removeId = from && from.id !== to?.id ? await mirroredLabelId(from, input.companyId) : null;
    const changed = await changeIssueLabels({
      issueId: input.issueId,
      companyId: input.companyId,
      add: ensured?.labelId ?? null,
      remove: removeId ? [removeId] : [],
      actor,
      details: { roadmapItemId: to?.id ?? null, releaseLabel: ensured?.name ?? null },
    });
    if ((from?.id ?? null) === (to?.id ?? null)) return;
    const [fromName, toName, identifier] = await Promise.all([
      from ? releaseName(from) : Promise.resolve(null),
      to ? (ensured ? Promise.resolve(ensured.name) : releaseName(to)) : Promise.resolve(null),
      changed
        ? Promise.resolve(changed.identifier)
        : db
          .select({ identifier: issues.identifier })
          .from(issues)
          .where(and(eq(issues.id, input.issueId), eq(issues.companyId, input.companyId)))
          .then((rows) => rows[0]?.identifier ?? null),
    ]);
    await audit(input.companyId, actor, "issue.release_changed", "issue", input.issueId, {
      identifier,
      fromRoadmapItemId: from?.id ?? null,
      toRoadmapItemId: to?.id ?? null,
      fromRelease: fromName,
      toRelease: toName,
      // The task history shows this receipt: "Release: 5.0.8 → 5.0.9".
      changes: { release: { from: fromName, to: toName } },
    });
  }

  return {
    ensureLabel,
    onIssueReleaseChanged,

    /** The version label of a release (its label's name, else the formatted name). */
    releaseName,

    /**
     * After a release was created or changed (roadmap service): its label is
     * created, adopted or renamed, and on a change its tasks are relabelled.
     * A failure is logged and left to the next sync, so saving the release
     * never fails because of its label. Returns the release's label id.
     */
    async afterReleaseSaved(
      row: RoadmapRow,
      options: { syncTasks: boolean; actor?: ReleaseActivityActor | null },
    ): Promise<string | null> {
      if (row.kind !== "release" || row.archivedAt) return row.issueLabelId ?? null;
      const actor = resolveActor(options.actor);
      try {
        if (options.syncTasks) return (await syncRow(row, actor))?.labelId ?? null;
        return (await ensureLabel(row, actor))?.labelId ?? null;
      } catch (err) {
        logger.warn({ err, roadmapItemId: row.id }, "release label update failed");
        return row.issueLabelId ?? null;
      }
    },

    /** `onIssueReleaseChanged` for the roadmap service: a failure is logged, the link stays. */
    async afterIssueRelinked(input: {
      issueId: string;
      companyId: string;
      fromItemId: string | null;
      toItemId: string | null;
      actor?: ReleaseActivityActor | null;
    }): Promise<void> {
      try {
        await onIssueReleaseChanged(input);
      } catch (err) {
        logger.warn({ err, issueId: input.issueId }, "release label change failed");
      }
    },

    /**
     * After a person or agent edited a task's labels: puts back the label of
     * its release and takes off release labels of releases it is not in.
     */
    async reprojectIssue(input: { issueId: string; companyId: string; actor?: ReleaseActivityActor | null }): Promise<void> {
      const actor = resolveActor(input.actor);
      const link = await db
        .select({ issueId: roadmapItemIssues.issueId, itemId: roadmapItemIssues.roadmapItemId, kind: roadmapItemIssues.kind })
        .from(roadmapItemIssues)
        .where(and(eq(roadmapItemIssues.issueId, input.issueId), eq(roadmapItemIssues.kind, "release")))
        .then((rows) => rows.find((row) => row?.issueId === input.issueId && row.kind === "release") ?? null);
      const item = link ? await getItem(link.itemId) : null;
      const release = item?.kind === "release" && item.companyId === input.companyId ? item : null;
      const ensured = release ? await ensureLabel(release, actor) : null;
      const carried = await db
        .select({ issueId: issueLabels.issueId, labelId: issueLabels.labelId })
        .from(issueLabels)
        .innerJoin(roadmapItems, eq(roadmapItems.issueLabelId, issueLabels.labelId))
        .where(
          and(
            eq(issueLabels.issueId, input.issueId),
            eq(issueLabels.companyId, input.companyId),
            eq(roadmapItems.companyId, input.companyId),
            eq(roadmapItems.kind, "release"),
            isNull(roadmapItems.archivedAt),
          ),
        )
        .then((rows) => rows.filter((row) => row?.issueId === input.issueId).map((row) => row.labelId));
      const remove = carried.filter((labelId) => labelId !== ensured?.labelId);
      if (!ensured && remove.length === 0) return;
      await changeIssueLabels({
        issueId: input.issueId,
        companyId: input.companyId,
        add: ensured?.labelId ?? null,
        remove,
        actor,
        details: { roadmapItemId: release?.id ?? null, releaseLabel: ensured?.name ?? null, restoredFromRoadmap: true },
      });
    },

    /** Brings one release's label and its tasks' labels in line with the roadmap. */
    async syncRelease(itemId: string, actor?: ReleaseActivityActor | null): Promise<ReleaseLabelSyncItemResult | null> {
      const row = await getItem(itemId);
      if (!row || row.kind !== "release" || row.archivedAt) return null;
      return syncRow(row, resolveActor(actor));
    },

    /** (Re)labels the tasks of every release of a company (the deploy script and release updates use it). */
    async syncCompany(companyId: string, actor?: ReleaseActivityActor | null): Promise<ReleaseLabelSyncResult> {
      const resolved = resolveActor(actor);
      const rows = await releaseRows(companyId);
      const releases: ReleaseLabelSyncItemResult[] = [];
      for (const row of rows) {
        try {
          const result = await syncRow(row, resolved);
          if (result) releases.push(result);
        } catch (err) {
          logger.warn({ err, roadmapItemId: row.id, companyId }, "release label sync failed");
          releases.push({
            roadmapItemId: row.id,
            label: row.label ?? row.title,
            labelId: row.issueLabelId ?? null,
            labelCreated: false,
            labelRenamed: false,
            added: [],
            removed: [],
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      return {
        companyId,
        releases,
        added: releases.reduce((sum, item) => sum + item.added.length, 0),
        removed: releases.reduce((sum, item) => sum + item.removed.length, 0),
      };
    },

    /** Label ids of the company's releases (for read paths). */
    async releaseLabelIds(companyId: string, labelIds: string[]): Promise<Set<string>> {
      if (labelIds.length === 0) return new Set();
      const rows = await db
        .select({ labelId: roadmapItems.issueLabelId })
        .from(roadmapItems)
        .where(and(eq(roadmapItems.companyId, companyId), inArray(roadmapItems.issueLabelId, labelIds)));
      return new Set(rows.map((row) => row.labelId).filter((id): id is string => Boolean(id)));
    },
  };
}
