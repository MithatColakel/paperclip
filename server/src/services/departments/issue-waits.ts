/**
 * Fork (release-work): a task waiting for its own release is done, not
 * blocked; `blocked` is for a real wait and says what it waits for (plan
 * §7.10, owner decision 25).
 *
 * Built on upstream's blocked gate (`PATCH /issues/:id` already refuses
 * `blocked` without an unresolved blocker, a pending question or approval, or
 * an unblock descriptor). This module adds:
 *   1. `release_wait_is_not_blocked`: a release task may not be held by a task
 *      of the same release, also when the blockers arrive in the same request;
 *   2. a stated wait (`issue_wait_reasons`: a person, a device, a date or
 *      something else) as one more way to pass the gate, so nobody has to set
 *      an unblock owner (that wakes the owner agent) just to say "waits for
 *      Mithat's device test";
 *   3. the stored wait: written when the task is set blocked with
 *      `waitReason`, deleted when the task leaves blocked through the API
 *      (history stays in the activity log).
 * Only requests through the issue routes are checked; service calls (recovery
 * holds, serialized children, watchdogs) are not.
 *
 * Mock safety: upstream route tests use generic db doubles; every read here
 * keeps only rows whose keys match the query, so the hooks stay inert there.
 */
import { and, desc, eq, inArray, notInArray, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  activityLog,
  approvals,
  authUsers,
  companyMemberships,
  issueApprovals,
  issueRelations,
  issueThreadInteractions,
  issueWaitReasons,
  issues,
  labels,
  projects,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import {
  formatReleaseLabel,
  type IssueReleaseMove,
  type IssueReleaseTag,
  type IssueWaitBlocker,
  type IssueWaitKind,
  type IssueWaitReasonInput,
  type IssueWaitReasonView,
  type ReleaseStatus,
  type ReleaseWorkErrorCode,
} from "@paperclipai/shared";
import { HttpError } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { logActivity } from "../activity-log.js";
import { issueReadSqlCondition, type AuthorizationActor } from "../authorization.js";
import { activeIssueInteractionCondition } from "../issue-question-context.js";
import { departmentService } from "./departments.js";
import { currentReleaseViewer, releaseLabelsService, type ReleaseActivityActor } from "./release-labels.js";
import { releasePlatformFor } from "./roadmap.js";

type WaitRow = typeof issueWaitReasons.$inferSelect;

const CLOSED_STATUSES = ["done", "cancelled"];

/** A task a refusal names (only tasks the caller may read are named; the rest are counted). */
type NamedTask = { identifier: string | null; id: string };

/** A 422 with plain Turkish text, a stable code and its params (the UI shows it in the viewer's language). */
export function releaseWorkError(code: ReleaseWorkErrorCode, message: string, params: Record<string, unknown> = {}, hint?: string) {
  return new HttpError(422, message, { code, params, ...(hint ? { hint } : {}) });
}

function listIdentifiers(rows: NamedTask[], hiddenCount = 0): string {
  const names = rows.map((row) => row.identifier ?? row.id.slice(0, 8));
  const shown = names.length > 3 ? `${names.slice(0, 3).join(", ")} +${names.length - 3}` : names.join(", ");
  if (hiddenCount <= 0) return shown;
  const hidden = `görülemeyen ${hiddenCount} iş`;
  return shown ? `${shown} ve ${hidden}` : hidden;
}

/** What refusal 1 tells a person about work that is not finished yet (a real dependency inside one release). */
const NOT_FINISHED_TR =
  "İş bitmediyse görevi \"bekliyor\" yapma: sırada bırak ve beklediği işi engelleyen olarak ekle.";
const NOT_FINISHED_HINT = "If the work is not finished, keep the task todo with the blocker relation instead of blocked.";

/** Refusal 1: the task waits for a task of its own release. */
export function releaseWaitIsNotBlockedError(release: string, blockers: NamedTask[], hiddenCount = 0) {
  const list = listIdentifiers(blockers, hiddenCount);
  return releaseWorkError(
    "release_wait_is_not_blocked",
    `Bu görev ${release} sürümünde ve beklediği iş (${list}) aynı sürümde. Sürümün çıkmasını beklemek "bekliyor" sayılmaz: iş bittiyse görevi "bitti" yap, sürüm etiketi görevde kalır. ${NOT_FINISHED_TR}`,
    { release, blockers: blockers.map((row) => row.identifier ?? row.id), hiddenCount },
    `A task linked to a release cannot be blocked by a task of the same release; mark it done instead (the release tag stays). ${NOT_FINISHED_HINT}`,
  );
}

/** Refusal 1 on the link path: a blocked task joins the release of a task it waits for. */
export function releaseLinkJoinsBlockerError(release: string, blockers: NamedTask[], hiddenCount = 0) {
  const list = listIdentifiers(blockers, hiddenCount);
  return releaseWorkError(
    "release_wait_is_not_blocked",
    `Bu görev "bekliyor" durumunda ve beklediği iş (${list}) ${release} sürümünde. Sürümün çıkmasını beklemek "bekliyor" sayılmaz: iş bittiyse görevi "bitti" yap, sonra sürüme bağla; sürüm etiketi görevde kalır. ${NOT_FINISHED_TR}`,
    { release, blockers: blockers.map((row) => row.identifier ?? row.id), hiddenCount, link: true },
    `A blocked task cannot join the release of a task it waits for; mark it done first. ${NOT_FINISHED_HINT}`,
  );
}

/** Refusal 1 on the link path: a task joins a release whose blocked tasks wait for it. */
export function releaseLinkJoinsWaitingError(release: string, waiting: NamedTask[], hiddenCount = 0) {
  const list = listIdentifiers(waiting, hiddenCount);
  return releaseWorkError(
    "release_wait_is_not_blocked",
    `${release} sürümünde bu görevi bekleyen görevler var (${list}). Sürümün çıkmasını beklemek "bekliyor" sayılmaz: o görevler bittiyse "bitti" yap, sonra bu görevi sürüme bağla. Bitmediyse onları "bekliyor" yerine sırada bırak; bu görev engelleyen olarak kalır.`,
    { release, waiting: waiting.map((row) => row.identifier ?? row.id), hiddenCount, link: true },
    "A task cannot join a release whose blocked tasks wait for it; mark those tasks done first, or keep unfinished ones todo with this task as their blocker.",
  );
}

const BLOCKED_NEEDS_WAIT_HINT =
  "Entering blocked requires unresolved blockers, a pending interaction/approval, unblockDescriptor or waitReason (API: blockedByIssueIds or waitReason).";
/** Upstream's own text for refusal 2, which companies without rooms keep (they behave as upstream). */
const UPSTREAM_BLOCKED_NEEDS_WAIT =
  "Entering blocked requires unresolved blockers, a pending interaction/approval, or unblockDescriptor";

/** Refusal 2: blocked without saying what it waits for (the plain Turkish text of a company with rooms). */
export function blockedNeedsWaitError() {
  return releaseWorkError(
    "blocked_needs_wait",
    "\"Bekliyor\" yapmak için görevin neyi beklediğini söyle: beklediği görevi engelleyenlere ekle ya da görev sayfasındaki \"Beklet\" ile bekleme nedenini yaz (kişi, cihaz, tarih veya başka bir şey).",
    {},
    BLOCKED_NEEDS_WAIT_HINT,
  );
}

/**
 * Refusal 2 as the company's people read it: plain Turkish once the company
 * has rooms; upstream's English text otherwise, so a company without rooms
 * keeps its old answer (plan §9.3). Both carry the code `blocked_needs_wait`
 * and the same hint, and the fork UI words the code in the viewer's language.
 * A room read that fails (or a generic test double) gives upstream's text.
 */
export async function blockedNeedsWaitErrorFor(db: Db, companyId: string) {
  const roomsEnabled = await departmentService(db)
    .isEnabled(companyId)
    .catch(() => false);
  return roomsEnabled
    ? blockedNeedsWaitError()
    : releaseWorkError("blocked_needs_wait", UPSTREAM_BLOCKED_NEEDS_WAIT, {}, BLOCKED_NEEDS_WAIT_HINT);
}

export function waitReasonRequiresBlockedError() {
  return releaseWorkError(
    "wait_reason_requires_blocked",
    "Bekleme nedeni yalnız \"bekliyor\" durumundaki bir göreve yazılır.",
    {},
    "waitReason requires blocked status.",
  );
}

export function waitReasonNeedsBlockerError() {
  return releaseWorkError(
    "wait_reason_needs_blocker",
    "Görev başka bir görevi bekliyorsa beklediği görevi engelleyenlere ekle.",
    {},
    "A task wait needs blockedByIssueIds.",
  );
}

export function waitReasonStillNeededError() {
  return releaseWorkError(
    "wait_reason_still_needed",
    "Bu görev başka bir şey beklemiyor; bekleme nedenini silmeden önce görevi \"bekliyor\" durumundan çıkar ya da beklediği görevi engelleyenlere ekle.",
    {},
    "The wait reason is the only thing that explains this blocked task.",
  );
}

export function waitPersonNotMemberError() {
  return releaseWorkError(
    "wait_person_not_member",
    "Beklenen kişi bu şirketin bir üyesi değil; kişiyi nota yaz.",
    {},
    "waitingOnUserId must be an active member of the company.",
  );
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function issueWaitService(db: Db) {
  async function audit(
    companyId: string,
    actor: ReleaseActivityActor,
    action: string,
    issueId: string,
    details: Record<string, unknown>,
  ) {
    await logActivity(db, {
      companyId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      agentId: actor.agentId,
      runId: actor.runId,
      action,
      entityType: "issue",
      entityId: issueId,
      details,
    });
  }

  /**
   * The tasks a refusal may name to `viewer` (the caller): tasks it may not
   * read are only counted, so a refusal never shows a private task's key.
   * Without a viewer (a service call) every task is named.
   */
  async function nameable(
    companyId: string,
    rows: NamedTask[],
    viewer: AuthorizationActor | null | undefined,
  ): Promise<{ named: NamedTask[]; hidden: number }> {
    if (!viewer || rows.length === 0) return { named: rows, hidden: 0 };
    const condition = await issueReadSqlCondition(db, viewer);
    const readable = new Set(
      (
        await db
          .select({ id: issues.id })
          .from(issues)
          .where(and(eq(issues.companyId, companyId), inArray(issues.id, rows.map((row) => row.id)), condition))
      ).map((row) => row.id),
    );
    const named = rows.filter((row) => readable.has(row.id));
    return { named, hidden: rows.length - named.length };
  }

  async function waitRow(issueId: string, companyId: string): Promise<WaitRow | null> {
    const rows = await db
      .select()
      .from(issueWaitReasons)
      .where(and(eq(issueWaitReasons.issueId, issueId), eq(issueWaitReasons.companyId, companyId)));
    return rows.find((row) => row?.issueId === issueId && row.companyId === companyId) ?? null;
  }

  /** The release a task is in (same company), or null. */
  async function releaseOf(issueId: string, companyId: string) {
    const links = await db
      .select({ issueId: roadmapItemIssues.issueId, kind: roadmapItemIssues.kind, itemId: roadmapItemIssues.roadmapItemId })
      .from(roadmapItemIssues)
      .where(and(eq(roadmapItemIssues.issueId, issueId), eq(roadmapItemIssues.kind, "release")));
    const link = links.find((row) => row?.issueId === issueId && row.kind === "release" && typeof row.itemId === "string");
    if (!link) return null;
    const item = await db
      .select()
      .from(roadmapItems)
      .where(and(eq(roadmapItems.id, link.itemId), eq(roadmapItems.companyId, companyId)))
      .then((rows) => rows.find((row) => row?.id === link.itemId && row.kind === "release") ?? null);
    return item;
  }

  async function blockerIdsOf(issueId: string, companyId: string): Promise<string[]> {
    const rows = await db
      .select({ blockerId: issueRelations.issueId, blockedId: issueRelations.relatedIssueId, type: issueRelations.type })
      .from(issueRelations)
      .where(
        and(
          eq(issueRelations.companyId, companyId),
          eq(issueRelations.relatedIssueId, issueId),
          eq(issueRelations.type, "blocks"),
        ),
      );
    return rows
      .filter((row) => row?.blockedId === issueId && row.type === "blocks" && typeof row.blockerId === "string")
      .map((row) => row.blockerId);
  }

  async function releaseName(item: typeof roadmapItems.$inferSelect): Promise<string> {
    if (item.issueLabelId) {
      const label = await db
        .select({ name: labels.name })
        .from(labels)
        .where(and(eq(labels.id, item.issueLabelId), eq(labels.companyId, item.companyId)))
        .then((rows) => rows[0] ?? null);
      if (label?.name) return label.name;
    }
    const project = item.projectId
      ? await db
        .select({ name: projects.name })
        .from(projects)
        .where(and(eq(projects.id, item.projectId), eq(projects.companyId, item.companyId)))
        .then((rows) => rows[0] ?? null)
      : null;
    return formatReleaseLabel({
      productName: project?.name ?? null,
      platform: releasePlatformFor((item.metadata ?? {}) as Record<string, unknown>, project?.name ?? null),
      version: item.label,
      title: item.title,
    });
  }

  async function assertMember(companyId: string, userId: string) {
    const member = await db
      .select({ id: companyMemberships.id })
      .from(companyMemberships)
      .where(
        and(
          eq(companyMemberships.companyId, companyId),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.principalId, userId),
          eq(companyMemberships.status, "active"),
        ),
      )
      .then((rows) => rows[0] ?? null);
    if (!member) throw waitPersonNotMemberError();
  }

  async function writeReason(
    issue: { id: string; companyId: string; identifier?: string | null },
    input: IssueWaitReasonInput,
    actor: ReleaseActivityActor,
  ) {
    const now = new Date();
    const values = {
      kind: input.kind,
      note: input.note.trim(),
      untilAt: input.untilAt ? new Date(input.untilAt) : null,
      waitingOnUserId: input.waitingOnUserId ?? null,
    };
    const previous = await waitRow(issue.id, issue.companyId);
    await db
      .insert(issueWaitReasons)
      .values({
        companyId: issue.companyId,
        issueId: issue.id,
        ...values,
        createdByUserId: actor.actorType === "user" ? actor.actorId : null,
        createdByAgentId: actor.agentId,
        updatedByUserId: actor.actorType === "user" ? actor.actorId : null,
        updatedByAgentId: actor.agentId,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: issueWaitReasons.issueId,
        set: {
          ...values,
          updatedByUserId: actor.actorType === "user" ? actor.actorId : null,
          updatedByAgentId: actor.agentId,
          updatedAt: now,
        },
      });
    await audit(issue.companyId, actor, "issue.wait_reason_set", issue.id, {
      identifier: issue.identifier ?? null,
      kind: values.kind,
      note: values.note,
      untilAt: toIso(values.untilAt),
      waitingOnUserId: values.waitingOnUserId,
      ...(previous ? { previous: { kind: previous.kind, note: previous.note, untilAt: toIso(previous.untilAt) } } : {}),
      // The task history shows this receipt: "Wait reason: none → Berna iPhone'unda cihaz testi".
      changes: { waitReason: { from: previous?.note ?? null, to: values.note } },
    });
  }

  async function deleteReason(
    issue: { id: string; companyId: string; identifier?: string | null },
    actor: ReleaseActivityActor,
    reason: "left_blocked" | "cleared" | "stale",
    status?: string,
  ): Promise<boolean> {
    const existing = await waitRow(issue.id, issue.companyId);
    if (!existing) return false;
    await db
      .delete(issueWaitReasons)
      .where(and(eq(issueWaitReasons.id, existing.id), eq(issueWaitReasons.companyId, issue.companyId)));
    await audit(issue.companyId, actor, "issue.wait_reason_cleared", issue.id, {
      identifier: issue.identifier ?? null,
      reason,
      ...(status ? { status } : {}),
      previous: { kind: existing.kind, note: existing.note, untilAt: toIso(existing.untilAt) },
      changes: { waitReason: { from: existing.note, to: null } },
    });
    return true;
  }

  /** A pending question or approval on each task (upstream's gate predicate). */
  async function pendingDecisionIds(companyId: string, issueIds: string[]): Promise<Set<string>> {
    if (issueIds.length === 0) return new Set();
    const [interactionRows, approvalRows] = await Promise.all([
      db
        .select({ issueId: issueThreadInteractions.issueId })
        .from(issueThreadInteractions)
        .where(
          and(
            eq(issueThreadInteractions.companyId, companyId),
            inArray(issueThreadInteractions.issueId, issueIds),
            eq(issueThreadInteractions.status, "pending"),
            activeIssueInteractionCondition(),
          ),
        ),
      db
        .select({ issueId: issueApprovals.issueId })
        .from(issueApprovals)
        .innerJoin(approvals, eq(issueApprovals.approvalId, approvals.id))
        .where(
          and(
            eq(issueApprovals.companyId, companyId),
            inArray(issueApprovals.issueId, issueIds),
            eq(approvals.status, "pending"),
          ),
        ),
    ]);
    return new Set([...interactionRows, ...approvalRows].map((row) => row.issueId).filter(Boolean));
  }

  return {
    waitRow,

    /**
     * Runs inside the issue update route before anything is written. Throws a
     * 422 for refusal 1, for a `waitReason` on a task that will not be
     * blocked, and for a `task` wait without blockers. Returns whether the
     * request states a wait (refusal 2 is upstream's gate plus this answer).
     */
    async checkUpdate(input: {
      issue: { id: string; companyId: string; status: string };
      requestedStatus: unknown;
      requestedBlockerIds: string[] | null;
      nextStatus: string;
      waitReason: IssueWaitReasonInput | null;
      /** The caller: a refusal names only the tasks it may read. */
      viewer?: AuthorizationActor | null;
    }): Promise<{ statesWait: boolean }> {
      const { issue, waitReason } = input;
      if (waitReason && input.nextStatus !== "blocked") throw waitReasonRequiresBlockedError();
      const settingBlocked = input.requestedStatus === "blocked";
      const blockersWhileBlocked = input.nextStatus === "blocked" && input.requestedBlockerIds !== null;
      if (!settingBlocked && !blockersWhileBlocked && !waitReason) return { statesWait: false };

      let blockerIds: string[] | null = input.requestedBlockerIds;
      const loadBlockers = async () => (blockerIds ??= await blockerIdsOf(issue.id, issue.companyId));

      if (settingBlocked || blockersWhileBlocked) {
        const release = await releaseOf(issue.id, issue.companyId);
        if (release) {
          const ids = (await loadBlockers()).filter((id) => id !== issue.id);
          if (ids.length > 0) {
            // Only unfinished tasks of the same release hold anything; a done one does not.
            const sameRelease = await db
              .select({ id: issues.id, identifier: issues.identifier, itemId: roadmapItemIssues.roadmapItemId })
              .from(roadmapItemIssues)
              .innerJoin(issues, eq(issues.id, roadmapItemIssues.issueId))
              .where(
                and(
                  eq(roadmapItemIssues.roadmapItemId, release.id),
                  eq(roadmapItemIssues.kind, "release"),
                  eq(issues.companyId, issue.companyId),
                  inArray(roadmapItemIssues.issueId, ids),
                  notInArray(issues.status, CLOSED_STATUSES),
                ),
              );
            const matches = sameRelease.filter((row) => row?.itemId === release.id && ids.includes(row.id));
            if (matches.length > 0) {
              const { named, hidden } = await nameable(issue.companyId, matches, input.viewer);
              throw releaseWaitIsNotBlockedError(await releaseName(release), named, hidden);
            }
          }
        }
      }
      if (waitReason?.kind === "task" && (await loadBlockers()).length === 0) throw waitReasonNeedsBlockerError();
      if (waitReason?.waitingOnUserId) await assertMember(issue.companyId, waitReason.waitingOnUserId);
      return { statesWait: Boolean(waitReason) };
    },

    /**
     * Runs after the issue update was written: stores the stated wait of a
     * blocked task, and deletes the wait of a task that left blocked (or a
     * leftover one when a task enters blocked without a new wait).
     */
    async afterUpdate(input: {
      before: { id: string; companyId: string; status: string };
      after: { id: string; companyId: string; status: string; identifier?: string | null };
      waitReason: IssueWaitReasonInput | null;
      actor: ReleaseActivityActor;
    }): Promise<void> {
      const { before, after, waitReason, actor } = input;
      if (after.status === "blocked") {
        if (waitReason) {
          await writeReason(after, waitReason, actor);
        } else if (before.status !== "blocked") {
          // A wait row of an earlier blocked spell that ended outside the API.
          await deleteReason(after, actor, "stale");
        }
        return;
      }
      if (before.status === "blocked") await deleteReason(after, actor, "left_blocked", after.status);
    },

    /**
     * Refusal 1 on the link path (`roadmap.setIssueItem`): putting a task into
     * a release must not leave a blocked task of that release held by an
     * unfinished task of the same release, in either direction. A task that
     * is already in the release (a summary edit) is not checked again.
     */
    async checkReleaseLink(input: {
      issueId: string;
      companyId: string;
      roadmapItemId: string;
      /** The caller (default: the release-work route's caller): a refusal names only the tasks it may read. */
      viewer?: AuthorizationActor | null;
    }): Promise<void> {
      const { issueId, companyId, roadmapItemId } = input;
      const viewer = input.viewer === undefined ? currentReleaseViewer() : input.viewer;
      const [task, item, current] = await Promise.all([
        db
          .select({ id: issues.id, status: issues.status })
          .from(issues)
          .where(and(eq(issues.id, issueId), eq(issues.companyId, companyId)))
          .then((rows) => rows.find((row) => row?.id === issueId) ?? null),
        db
          .select()
          .from(roadmapItems)
          .where(and(eq(roadmapItems.id, roadmapItemId), eq(roadmapItems.companyId, companyId)))
          .then((rows) => rows.find((row) => row?.id === roadmapItemId && row.kind === "release") ?? null),
        releaseOf(issueId, companyId),
      ]);
      if (!task || !item || current?.id === item.id) return;

      const inRelease = (rows: Array<{ id: string; identifier: string | null; itemId: string | null }>) =>
        rows.filter((row) => row?.itemId === item.id && row.id !== issueId);

      if (task.status === "blocked") {
        // The blocked task joins the release of an unfinished task it waits for.
        const blockers = await db
          .select({ id: issues.id, identifier: issues.identifier, itemId: roadmapItemIssues.roadmapItemId })
          .from(issueRelations)
          .innerJoin(issues, eq(issues.id, issueRelations.issueId))
          .innerJoin(roadmapItemIssues, eq(roadmapItemIssues.issueId, issues.id))
          .where(
            and(
              eq(issueRelations.companyId, companyId),
              eq(issueRelations.type, "blocks"),
              eq(issueRelations.relatedIssueId, issueId),
              eq(issues.companyId, companyId),
              notInArray(issues.status, CLOSED_STATUSES),
              eq(roadmapItemIssues.roadmapItemId, item.id),
              eq(roadmapItemIssues.kind, "release"),
            ),
          );
        const held = inRelease(blockers);
        if (held.length > 0) {
          const { named, hidden } = await nameable(companyId, held, viewer);
          throw releaseLinkJoinsBlockerError(await releaseName(item), named, hidden);
        }
      }
      if (!CLOSED_STATUSES.includes(task.status)) {
        // The task joins a release whose blocked tasks wait for it.
        const dependents = await db
          .select({ id: issues.id, identifier: issues.identifier, itemId: roadmapItemIssues.roadmapItemId })
          .from(issueRelations)
          .innerJoin(issues, eq(issues.id, issueRelations.relatedIssueId))
          .innerJoin(roadmapItemIssues, eq(roadmapItemIssues.issueId, issues.id))
          .where(
            and(
              eq(issueRelations.companyId, companyId),
              eq(issueRelations.type, "blocks"),
              eq(issueRelations.issueId, issueId),
              eq(issues.companyId, companyId),
              eq(issues.status, "blocked"),
              eq(roadmapItemIssues.roadmapItemId, item.id),
              eq(roadmapItemIssues.kind, "release"),
            ),
          );
        const waiting = inRelease(dependents);
        if (waiting.length > 0) {
          const { named, hidden } = await nameable(companyId, waiting, viewer);
          throw releaseLinkJoinsWaitingError(await releaseName(item), named, hidden);
        }
      }
    },

    /** `PUT /issues/:id/wait-reason`: changes what a blocked task waits for. */
    async set(
      issue: { id: string; companyId: string; status: string; identifier?: string | null },
      input: IssueWaitReasonInput,
      actor: ReleaseActivityActor,
    ): Promise<WaitRow | null> {
      if (issue.status !== "blocked") throw waitReasonRequiresBlockedError();
      if (input.kind === "task" && (await blockerIdsOf(issue.id, issue.companyId)).length === 0) {
        throw waitReasonNeedsBlockerError();
      }
      if (input.waitingOnUserId) await assertMember(issue.companyId, input.waitingOnUserId);
      await writeReason(issue, input, actor);
      return waitRow(issue.id, issue.companyId);
    },

    /**
     * `DELETE /issues/:id/wait-reason`. A blocked task keeps its wait unless
     * something else explains it (an unfinished blocker, a pending question
     * or approval, or an unblock owner).
     */
    async clear(
      issue: {
        id: string;
        companyId: string;
        status: string;
        identifier?: string | null;
        unblockDescriptor?: unknown;
      },
      actor: ReleaseActivityActor,
    ): Promise<boolean> {
      if (issue.status === "blocked") {
        const blockerIds = await blockerIdsOf(issue.id, issue.companyId);
        const openBlockers = blockerIds.length
          ? await db
            .select({ id: issues.id })
            .from(issues)
            .where(
              and(
                eq(issues.companyId, issue.companyId),
                inArray(issues.id, blockerIds),
                notInArray(issues.status, CLOSED_STATUSES),
              ),
            )
          : [];
        const explained =
          openBlockers.length > 0 ||
          Boolean(issue.unblockDescriptor) ||
          (await pendingDecisionIds(issue.companyId, [issue.id])).has(issue.id);
        if (!explained) throw waitReasonStillNeededError();
      }
      return deleteReason(issue, actor, "cleared");
    },

    /**
     * The release tag and, for blocked tasks, what they wait for. Only tasks of
     * `companyId` that `readCondition` lets the viewer read are returned.
     */
    async tags(companyId: string, issueIds: string[], readCondition: SQL<boolean>): Promise<IssueReleaseTag[]> {
      if (issueIds.length === 0) return [];
      const visible = await db
        .select({ id: issues.id, status: issues.status, blockedTransitionAt: issues.blockedTransitionAt })
        .from(issues)
        .where(and(eq(issues.companyId, companyId), inArray(issues.id, issueIds), readCondition));
      if (visible.length === 0) return [];
      const visibleIds = visible.map((row) => row.id);
      const blocked = visible.filter((row) => row.status === "blocked");
      const blockedIds = blocked.map((row) => row.id);

      const [links, reasons, edges, pending] = await Promise.all([
        db
          .select({ issueId: roadmapItemIssues.issueId, item: roadmapItems })
          .from(roadmapItemIssues)
          .innerJoin(roadmapItems, eq(roadmapItems.id, roadmapItemIssues.roadmapItemId))
          .where(
            and(
              inArray(roadmapItemIssues.issueId, visibleIds),
              eq(roadmapItemIssues.kind, "release"),
              eq(roadmapItems.companyId, companyId),
            ),
          ),
        blockedIds.length
          ? db
            .select()
            .from(issueWaitReasons)
            .where(and(eq(issueWaitReasons.companyId, companyId), inArray(issueWaitReasons.issueId, blockedIds)))
          : Promise.resolve([] as WaitRow[]),
        blockedIds.length
          ? db
            .select({
              blockedId: issueRelations.relatedIssueId,
              id: issues.id,
              identifier: issues.identifier,
              title: issues.title,
              status: issues.status,
            })
            .from(issueRelations)
            .innerJoin(issues, eq(issues.id, issueRelations.issueId))
            .where(
              and(
                eq(issueRelations.companyId, companyId),
                eq(issueRelations.type, "blocks"),
                inArray(issueRelations.relatedIssueId, blockedIds),
                eq(issues.companyId, companyId),
                notInArray(issues.status, CLOSED_STATUSES),
              ),
            )
          : Promise.resolve([] as Array<{ blockedId: string; id: string; identifier: string | null; title: string; status: string }>),
        pendingDecisionIds(companyId, blockedIds),
      ]);

      // Blockers the viewer may not read are counted, not named.
      const blockerIds = Array.from(new Set(edges.map((edge) => edge.id)));
      const readableBlockers = blockerIds.length
        ? new Set(
          (
            await db
              .select({ id: issues.id })
              .from(issues)
              .where(and(eq(issues.companyId, companyId), inArray(issues.id, blockerIds), readCondition))
          ).map((row) => row.id),
        )
        : new Set<string>();

      const projectIds = Array.from(
        new Set(links.map((link) => link.item.projectId).filter((id): id is string => Boolean(id))),
      );
      const labelIds = Array.from(
        new Set(links.map((link) => link.item.issueLabelId).filter((id): id is string => Boolean(id))),
      );
      const personIds = Array.from(
        new Set(reasons.map((row) => row.waitingOnUserId).filter((id): id is string => Boolean(id))),
      );
      const linkedIssueIds = Array.from(new Set(links.map((link) => link.issueId)));
      const [projectRows, labelRows, personRows, moveRows] = await Promise.all([
        projectIds.length
          ? db
            .select({ id: projects.id, name: projects.name })
            .from(projects)
            .where(and(eq(projects.companyId, companyId), inArray(projects.id, projectIds)))
          : Promise.resolve([] as Array<{ id: string; name: string }>),
        labelIds.length
          ? db
            .select({ id: labels.id, name: labels.name })
            .from(labels)
            .where(and(eq(labels.companyId, companyId), inArray(labels.id, labelIds)))
          : Promise.resolve([] as Array<{ id: string; name: string }>),
        personIds.length
          ? db.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, personIds))
          : Promise.resolve([] as Array<{ id: string; name: string }>),
        // The release moves of linked tasks, newest first ("5.0.8 → 5.0.9" on the task page).
        linkedIssueIds.length
          ? db
            .select({ entityId: activityLog.entityId, details: activityLog.details, createdAt: activityLog.createdAt })
            .from(activityLog)
            .where(
              and(
                eq(activityLog.companyId, companyId),
                eq(activityLog.entityType, "issue"),
                inArray(activityLog.entityId, linkedIssueIds),
                eq(activityLog.action, "issue.release_changed"),
              ),
            )
            .orderBy(desc(activityLog.createdAt))
          : Promise.resolve([] as Array<{ entityId: string; details: Record<string, unknown> | null; createdAt: Date }>),
      ]);
      /** The newest move that took the task out of a release other than its current one. */
      const movedFrom = (issueId: string, currentItemId: string): IssueReleaseMove | null => {
        for (const row of moveRows) {
          if (row.entityId !== issueId) continue;
          const details = (row.details ?? {}) as Record<string, unknown>;
          const fromId = typeof details.fromRoadmapItemId === "string" ? details.fromRoadmapItemId : null;
          const fromLabel = typeof details.fromRelease === "string" ? details.fromRelease : null;
          if (!fromId || !fromLabel || fromId === currentItemId) continue;
          return { releaseId: fromId, label: fromLabel, at: toIso(row.createdAt)! };
        }
        return null;
      };
      const projectNames = new Map(projectRows.map((row) => [row.id, row.name]));
      const labelNames = new Map(labelRows.map((row) => [row.id, row.name]));
      const personNames = new Map(personRows.map((row) => [row.id, row.name]));
      const linkByIssue = new Map(links.map((link) => [link.issueId, link.item]));
      const blockedById = new Map(blocked.map((row) => [row.id, row]));

      return visible.map((row): IssueReleaseTag => {
        const item = linkByIssue.get(row.id);
        const productName = item?.projectId ? projectNames.get(item.projectId) ?? null : null;
        const release = item
          ? {
            id: item.id,
            label:
              (item.issueLabelId ? labelNames.get(item.issueLabelId) : undefined) ??
              formatReleaseLabel({
                productName,
                platform: releasePlatformFor((item.metadata ?? {}) as Record<string, unknown>, productName),
                version: item.label,
                title: item.title,
              }),
            version: item.label ?? null,
            status: item.status as ReleaseStatus,
            projectId: item.projectId ?? null,
            archived: Boolean(item.archivedAt),
            movedFrom: movedFrom(row.id, item.id),
          }
          : null;
        const blockedRow = blockedById.get(row.id);
        if (!blockedRow) return { issueId: row.id, release, wait: null };
        // A wait row from an earlier blocked spell (ended outside the API) does not describe this one.
        const reasonRow = reasons.find(
          (reason) =>
            reason.issueId === row.id &&
            (!blockedRow.blockedTransitionAt || reason.updatedAt.getTime() >= blockedRow.blockedTransitionAt.getTime()),
        );
        const reason: IssueWaitReasonView | null = reasonRow
          ? {
            kind: reasonRow.kind as IssueWaitKind,
            note: reasonRow.note,
            untilAt: toIso(reasonRow.untilAt),
            waitingOnUserId: reasonRow.waitingOnUserId ?? null,
            waitingOnUserName: reasonRow.waitingOnUserId ? personNames.get(reasonRow.waitingOnUserId) ?? null : null,
            updatedAt: toIso(reasonRow.updatedAt)!,
          }
          : null;
        const rowEdges = edges.filter((edge) => edge.blockedId === row.id);
        const blockers: IssueWaitBlocker[] = rowEdges
          .filter((edge) => readableBlockers.has(edge.id))
          .map((edge) => ({ id: edge.id, identifier: edge.identifier ?? null, title: edge.title, status: edge.status }));
        return {
          issueId: row.id,
          release,
          wait: {
            reason,
            blockers,
            hiddenBlockerCount: rowEdges.length - blockers.length,
            pendingDecision: pending.has(row.id),
          },
        };
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Hooks of the issue update route (`PATCH /issues/:id`, routes/issues.ts)
// ---------------------------------------------------------------------------

/** The fork field the issue update route accepts (`waitReason`). */
export { releaseWorkIssueUpdateFields } from "@paperclipai/shared";

/**
 * Takes the fork-only `waitReason` off a validated update body, so upstream
 * code (field checks, the update itself, the "issue.updated" receipt) never
 * sees it. Returns it for the hooks.
 */
export function takeIssueWaitReason(body: Record<string, unknown> | null | undefined): IssueWaitReasonInput | null {
  if (!body || typeof body !== "object" || !("waitReason" in body)) return null;
  const value = body.waitReason as IssueWaitReasonInput | undefined;
  delete body.waitReason;
  return value ?? null;
}

/**
 * After the issue update was written and its "issue.updated" entry logged:
 * stores or deletes what the task waits for, and puts the release label back
 * when the request replaced the labels. It never throws: the update is already
 * committed, so a failure here is logged and must not turn the answer into a
 * 500 (a lost wait row is written again by `PUT /issues/:id/wait-reason`, a
 * lost label by the next sync).
 */
export async function afterIssueUpdateReleaseWork(
  db: Db,
  input: {
    before: { id: string; companyId: string; status: string };
    after: { id: string; companyId: string; status: string; identifier?: string | null };
    waitReason: IssueWaitReasonInput | null;
    labelsReplaced: boolean;
    actor: ReleaseActivityActor;
  },
): Promise<void> {
  try {
    await issueWaitService(db).afterUpdate(input);
  } catch (err) {
    logger.warn(
      { err, issueId: input.after.id, status: input.after.status, statedWait: Boolean(input.waitReason) },
      "storing the wait reason after an issue update failed",
    );
  }
  if (!input.labelsReplaced) return;
  try {
    // The label mirrors the roadmap link; a failed repair is fixed by the next sync.
    await releaseLabelsService(db).reprojectIssue({
      issueId: input.after.id,
      companyId: input.after.companyId,
      actor: input.actor,
    });
  } catch (err) {
    logger.warn({ err, issueId: input.after.id }, "release label repair after a label edit failed");
  }
}
