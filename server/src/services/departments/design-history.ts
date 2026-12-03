/**
 * Fork (design revisions, plan §7.14; design fix, owner 2026-12-03): a
 * screen's history and what keeps it.
 *
 * `screenRevisions` lists every version of every proposal of the screen the
 * reader may read (newest first, each with its verdict and the decider's
 * note), then the pictures approved fixes replaced (`replaced:<proposal id>`,
 * from `brief.replacedBaseline` of readable proposals), then the screen's
 * stored current picture (`baseline`) when it is no listed version's picture.
 * When it is one (an approved fix overwrote it), that version is marked
 * `isCurrent` instead.
 *
 * The history guards keep those pictures and the tasks that hold them from
 * being deleted (moved here from design-screens.ts, which stays under 1,000
 * lines).
 */
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { assets, creativeItems, creativeVersions, designScreens, issueAttachments } from "@paperclipai/db";
import type { DesignRevision } from "@paperclipai/shared";
import { conflict } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { revisionLabel, type DesignScreenState, type ScreenVersion } from "./creative-extras.js";

type ScreenRow = typeof designScreens.$inferSelect;

/** Actor names by id, as the screen page resolves them. */
export interface HistoryNames {
  agents: Map<string, string>;
  users: Map<string, string | null>;
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function attachmentUrl(attachmentId: string) {
  return `/api/attachments/${attachmentId}/content`;
}

/** The user ids a screen's history names: who made each version and who answered its card. */
export function historyUserIds(state: DesignScreenState): string[] {
  return state.versions.flatMap((version) => [version.createdByUserId, version.decidedByUserId]).filter((id): id is string => Boolean(id));
}

async function contentTypes(db: Db, companyId: string, attachmentIds: string[]): Promise<Map<string, string | null>> {
  if (attachmentIds.length === 0) return new Map();
  const rows = await db
    .select({ id: issueAttachments.id, contentType: assets.contentType })
    .from(issueAttachments)
    .innerJoin(assets, eq(assets.id, issueAttachments.assetId))
    .where(and(inArray(issueAttachments.id, attachmentIds), eq(issueAttachments.companyId, companyId)));
  return new Map(rows.map((row) => [row.id, row.contentType ?? null]));
}

/** The version the stored current picture is: an approved one first, else the newest with that picture. */
function currentVersionOf(versions: ScreenVersion[], attachmentId: string | null): string | null {
  if (!attachmentId) return null;
  const same = versions.filter((version) => version.attachmentId === attachmentId);
  return (same.find((version) => version.verdict === "approved") ?? same[0])?.id ?? null;
}

/** Every picture of the screen's history the reader may see (see the module comment). */
export async function screenRevisions(
  db: Db,
  input: { row: ScreenRow; state: DesignScreenState; names: HistoryNames },
): Promise<DesignRevision[]> {
  const { row, state, names } = input;
  const proposalsById = new Map(state.proposals.map((proposal) => [proposal.id, proposal]));
  const currentVersionId = currentVersionOf(
    state.versions.filter((version) => proposalsById.has(version.creativeItemId)),
    row.currentAttachmentId,
  );
  const replacedOf = state.proposals
    .filter((proposal) => proposal.replacedBaseline)
    .sort((a, b) => Date.parse(b.replacedBaseline!.replacedAt) - Date.parse(a.replacedBaseline!.replacedAt));
  const types = await contentTypes(
    db,
    row.companyId,
    Array.from(new Set([
      ...replacedOf.map((proposal) => proposal.replacedBaseline!.attachmentId),
      ...(row.currentAttachmentId && !currentVersionId ? [row.currentAttachmentId] : []),
    ])),
  );

  const revisions: DesignRevision[] = state.versions.flatMap((version) => {
    const proposal = proposalsById.get(version.creativeItemId);
    if (!proposal) return [];
    return [{
      key: version.id,
      kind: "version" as const,
      proposal: {
        id: proposal.id,
        issueId: proposal.issueId,
        identifier: proposal.identifier,
        title: proposal.title,
        stage: proposal.stage,
        ordinal: proposal.ordinal,
        intent: proposal.intent,
      },
      versionId: version.id,
      versionNumber: version.versionNumber,
      label: revisionLabel(proposal.ordinal, version.versionNumber),
      attachment: version.attachmentId
        ? { id: version.attachmentId, contentType: version.contentType, url: attachmentUrl(version.attachmentId) }
        : null,
      note: version.note,
      createdBy: version.createdByAgentId
        ? { kind: "agent" as const, id: version.createdByAgentId, name: names.agents.get(version.createdByAgentId) ?? null }
        : version.createdByUserId
          ? { kind: "user" as const, id: version.createdByUserId, name: names.users.get(version.createdByUserId) ?? null }
          : null,
      verdict: version.verdict,
      isLive: state.liveVersionId === version.id,
      isCurrent: currentVersionId === version.id,
      decisionNote: version.decisionNote,
      decidedByName: version.decidedByUserId ? names.users.get(version.decidedByUserId) ?? null : null,
      createdAt: toIso(version.createdAt),
    }];
  });
  for (const proposal of replacedOf) {
    const replaced = proposal.replacedBaseline!;
    revisions.push({
      key: `replaced:${proposal.id}`,
      kind: "replaced",
      proposal: null,
      versionId: null,
      versionNumber: null,
      label: replaced.versionLabel ?? "Uygulamadaki",
      attachment: { id: replaced.attachmentId, contentType: types.get(replaced.attachmentId) ?? null, url: attachmentUrl(replaced.attachmentId) },
      note: null,
      createdBy: null,
      verdict: "none",
      isLive: false,
      isCurrent: false,
      decisionNote: null,
      decidedByName: null,
      createdAt: toIso(replaced.replacedAt),
    });
  }
  if (row.currentAttachmentId && !currentVersionId) {
    revisions.push({
      key: "baseline",
      kind: "baseline",
      proposal: null,
      versionId: null,
      versionNumber: null,
      label: row.currentVersionLabel ?? "Uygulamadaki",
      attachment: { id: row.currentAttachmentId, contentType: types.get(row.currentAttachmentId) ?? null, url: attachmentUrl(row.currentAttachmentId) },
      note: null,
      createdBy: null,
      verdict: "none",
      isLive: state.liveVersionId === null && state.live?.source === "baseline",
      isCurrent: true,
      decisionNote: null,
      decidedByName: null,
      createdAt: toIso(row.createdAt),
    });
  }
  return revisions;
}

/** Design pieces of the company whose brief keeps this picture as the one an approved fix replaced. */
function replacedBaselineCondition(attachmentId: string | SQL) {
  return sql`${creativeItems.brief} -> 'replacedBaseline' ->> 'attachmentId' = ${attachmentId}`;
}

/**
 * Fork (design revisions, plan §7.14): every revision stays listed, so a
 * picture a version of a piece, a screen's baseline or a picture an approved
 * fix replaced (design fix) shows is not deleted: the attachment delete route
 * (routes/issues.ts) answers 409 `attachment_in_design_history`. Inert when
 * the rows it reads do not look real (upstream route tests use generic db
 * doubles) or cannot be read.
 */
export async function assertAttachmentNotInDesignHistory(
  db: Db,
  attachment: { id: string; companyId: string },
): Promise<void> {
  let inHistory = false;
  try {
    const [versionRows, screenRows, replacedRows] = await Promise.all([
      db
        .select({ attachmentId: creativeVersions.attachmentId, companyId: creativeVersions.companyId })
        .from(creativeVersions)
        .where(and(eq(creativeVersions.attachmentId, attachment.id), eq(creativeVersions.companyId, attachment.companyId)))
        .limit(1),
      db
        .select({ attachmentId: designScreens.currentAttachmentId, companyId: designScreens.companyId })
        .from(designScreens)
        .where(and(eq(designScreens.currentAttachmentId, attachment.id), eq(designScreens.companyId, attachment.companyId)))
        .limit(1),
      // Fork (design fix): the picture an approved fix replaced stays in the screen's history.
      db
        .select({
          attachmentId: sql<string | null>`${creativeItems.brief} -> 'replacedBaseline' ->> 'attachmentId'`,
          companyId: creativeItems.companyId,
        })
        .from(creativeItems)
        .where(and(
          eq(creativeItems.companyId, attachment.companyId),
          eq(creativeItems.kind, "design"),
          replacedBaselineCondition(attachment.id),
        ))
        .limit(1),
    ]);
    inHistory = [...versionRows, ...screenRows, ...replacedRows].some(
      (row) => row?.attachmentId === attachment.id && row.companyId === attachment.companyId,
    );
  } catch (err) {
    logger.warn({ err, attachmentId: attachment.id }, "failed to check an attachment against the design history");
    return;
  }
  if (inHistory) {
    throw conflict("Bu görsel bir tasarımın revizyon geçmişinde; silinemez.", {
      code: "attachment_in_design_history",
      params: { attachmentId: attachment.id },
    });
  }
}

/**
 * Fork (design revisions, plan §7.14): the task delete route (routes/issues.ts)
 * hard-deletes a task with its pieces, their revisions and its files. A task
 * that holds part of a design's history (a piece with revisions, a revision's
 * picture, a screen's baseline or a picture an approved fix replaced) answers
 * 409 `attachment_in_design_history` instead: close it (done or cancelled)
 * rather than delete it. Inert when the rows it reads do not look real
 * (upstream route tests use generic db doubles) or cannot be read.
 */
export async function assertIssueNotInDesignHistory(
  db: Db,
  issue: { id: string; companyId: string },
): Promise<void> {
  let inHistory = false;
  try {
    const [pieceRows, pictureRows, baselineRows, replacedRows] = await Promise.all([
      // A piece of this task with revisions: deleting the task deletes them.
      db
        .select({ issueId: creativeItems.issueId, companyId: creativeItems.companyId })
        .from(creativeItems)
        .innerJoin(creativeVersions, eq(creativeVersions.creativeItemId, creativeItems.id))
        .where(and(eq(creativeItems.issueId, issue.id), eq(creativeItems.companyId, issue.companyId)))
        .limit(1),
      // A revision's picture is a file of this task.
      db
        .select({ issueId: issueAttachments.issueId, companyId: issueAttachments.companyId })
        .from(issueAttachments)
        .innerJoin(creativeVersions, eq(creativeVersions.attachmentId, issueAttachments.id))
        .where(and(eq(issueAttachments.issueId, issue.id), eq(issueAttachments.companyId, issue.companyId)))
        .limit(1),
      // A screen's baseline is a file of this task.
      db
        .select({ issueId: issueAttachments.issueId, companyId: issueAttachments.companyId })
        .from(issueAttachments)
        .innerJoin(designScreens, eq(designScreens.currentAttachmentId, issueAttachments.id))
        .where(and(eq(issueAttachments.issueId, issue.id), eq(issueAttachments.companyId, issue.companyId)))
        .limit(1),
      // Fork (design fix): a picture an approved fix replaced is a file of this task.
      db
        .select({ issueId: issueAttachments.issueId, companyId: issueAttachments.companyId })
        .from(issueAttachments)
        .innerJoin(
          creativeItems,
          and(
            eq(creativeItems.companyId, issueAttachments.companyId),
            eq(creativeItems.kind, "design"),
            replacedBaselineCondition(sql`${issueAttachments.id}::text`),
          ),
        )
        .where(and(eq(issueAttachments.issueId, issue.id), eq(issueAttachments.companyId, issue.companyId)))
        .limit(1),
    ]);
    inHistory = [...pieceRows, ...pictureRows, ...baselineRows, ...replacedRows].some(
      (row) => row?.issueId === issue.id && row.companyId === issue.companyId,
    );
  } catch (err) {
    logger.warn({ err, issueId: issue.id }, "failed to check a task against the design history");
    return;
  }
  if (inHistory) {
    throw conflict("Bu görev bir tasarımın revizyon geçmişini tutuyor; silinemez. Görevi kapatın.", {
      code: "attachment_in_design_history",
      params: { issueId: issue.id },
    });
  }
}
