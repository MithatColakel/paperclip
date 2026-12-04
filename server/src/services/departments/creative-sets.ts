/**
 * Fork (creative sets, owner 2026-12-04): a version that is a set of pictures
 * (an App Store screenshot set: one picture per slot and language). The
 * version keeps its first picture as `attachmentId`; the set's pictures are
 * rows of `creative_version_media`, each with the deciders' own look at it
 * (`ok` or `fix`) and its comments, so people point at the picture to change
 * instead of writing one note for the whole set. A picture that was `ok` and
 * comes back unchanged (same attachment) in the next version stays `ok`, so
 * the deciders look only at the pictures that changed.
 * Plan: doc/plans/2026-12-04-tasarim-akisi-magaza-gorselleri.md.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  assets,
  authUsers,
  creativeComments,
  creativeVersionMedia,
  creativeVersions,
  issueAttachments,
  issueThreadInteractions,
} from "@paperclipai/db";
import type {
  CreativeItemSummary,
  CreativeMediaVerdict,
  CreativeVersionMedia,
  CreativeVersionMediaInput,
} from "@paperclipai/shared";
import { unprocessable } from "../../errors.js";

type MediaRow = typeof creativeVersionMedia.$inferSelect;
type Tx = Pick<Db, "select" | "insert" | "update">;

function attachmentUrl(attachmentId: string) {
  return `/api/attachments/${attachmentId}/content`;
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/**
 * Checks a set before it is stored: no picture twice, every picture an image
 * attached to the piece's task, and `attachmentId` (when sent) is the first.
 * Returns the version's picture (the set's first).
 */
export async function assertSetMedia(
  db: Db,
  input: { issueId: string; attachmentId?: string | null; media: CreativeVersionMediaInput[] },
): Promise<string> {
  const ids = input.media.map((entry) => entry.attachmentId);
  if (new Set(ids).size !== ids.length) {
    throw unprocessable("A set holds each picture once.", { code: "creative_set_duplicate" });
  }
  const first = ids[0]!;
  if (input.attachmentId && input.attachmentId !== first) {
    throw unprocessable("attachmentId must be the set's first picture (or leave it out).", {
      code: "creative_set_cover_mismatch",
    });
  }
  const rows = await db
    .select({ id: issueAttachments.id, contentType: assets.contentType })
    .from(issueAttachments)
    .innerJoin(assets, eq(assets.id, issueAttachments.assetId))
    .where(and(inArray(issueAttachments.id, ids), eq(issueAttachments.issueId, input.issueId)));
  const found = new Map(rows.map((row) => [row.id, row.contentType]));
  const missing = ids.filter((id) => !found.has(id));
  if (missing.length) {
    throw unprocessable("Every picture of a set must be an attachment of this task.", {
      code: "creative_set_attachment_invalid",
      attachmentIds: missing,
    });
  }
  const notImages = ids.filter((id) => !String(found.get(id) ?? "").startsWith("image/"));
  if (notImages.length) {
    throw unprocessable("A set holds pictures only (image/*).", {
      code: "creative_set_not_image",
      attachmentIds: notImages,
    });
  }
  return first;
}

/**
 * Stores a new version's pictures. A picture the deciders marked `ok` in the
 * previous version that comes back with the same attachment keeps its `ok`
 * (marked as carried), so nobody looks at it again.
 */
export async function insertSetMedia(
  tx: Tx,
  input: {
    companyId: string;
    creativeItemId: string;
    versionId: string;
    versionNumber: number;
    media: CreativeVersionMediaInput[];
  },
): Promise<void> {
  const previous = input.versionNumber > 1
    ? await tx
      .select({
        attachmentId: creativeVersionMedia.attachmentId,
        verdict: creativeVersionMedia.verdict,
        verdictByUserId: creativeVersionMedia.verdictByUserId,
        verdictAt: creativeVersionMedia.verdictAt,
      })
      .from(creativeVersionMedia)
      .innerJoin(creativeVersions, eq(creativeVersions.id, creativeVersionMedia.versionId))
      .where(
        and(
          eq(creativeVersions.creativeItemId, input.creativeItemId),
          eq(creativeVersions.versionNumber, input.versionNumber - 1),
        ),
      )
    : [];
  const okBefore = new Map(
    previous.filter((row) => row.verdict === "ok").map((row) => [row.attachmentId, row]),
  );
  await tx.insert(creativeVersionMedia).values(
    input.media.map((entry, position) => {
      const carried = okBefore.get(entry.attachmentId);
      return {
        companyId: input.companyId,
        versionId: input.versionId,
        attachmentId: entry.attachmentId,
        position,
        label: entry.label ?? null,
        locale: entry.locale ?? null,
        device: entry.device ?? null,
        caption: entry.caption ?? null,
        verdict: carried ? "ok" : null,
        verdictByUserId: carried?.verdictByUserId ?? null,
        verdictAt: carried?.verdictAt ?? null,
        verdictCarried: Boolean(carried),
      };
    }),
  );
}

/** The pictures of the given versions, in their order, with their comment counts. */
export async function loadVersionMedia(db: Db, versionIds: string[]): Promise<Map<string, CreativeVersionMedia[]>> {
  const byVersion = new Map<string, CreativeVersionMedia[]>();
  if (versionIds.length === 0) return byVersion;
  const rows = await db
    .select({
      media: creativeVersionMedia,
      contentType: assets.contentType,
      verdictByName: authUsers.name,
    })
    .from(creativeVersionMedia)
    .leftJoin(issueAttachments, eq(issueAttachments.id, creativeVersionMedia.attachmentId))
    .leftJoin(assets, eq(assets.id, issueAttachments.assetId))
    .leftJoin(authUsers, eq(authUsers.id, creativeVersionMedia.verdictByUserId))
    .where(inArray(creativeVersionMedia.versionId, versionIds))
    .orderBy(asc(creativeVersionMedia.versionId), asc(creativeVersionMedia.position));
  const mediaIds = rows.map((row) => row.media.id);
  const counts = new Map<string, number>();
  if (mediaIds.length) {
    const countRows = await db
      .select({ mediaId: creativeComments.mediaId, count: sql<number>`count(*)::int` })
      .from(creativeComments)
      .where(inArray(creativeComments.mediaId, mediaIds))
      .groupBy(creativeComments.mediaId);
    for (const row of countRows) if (row.mediaId) counts.set(row.mediaId, Number(row.count));
  }
  for (const { media, contentType, verdictByName } of rows) {
    const list = byVersion.get(media.versionId) ?? [];
    list.push({
      id: media.id,
      versionId: media.versionId,
      position: media.position,
      attachment: { id: media.attachmentId, contentType: contentType ?? null, url: attachmentUrl(media.attachmentId) },
      label: media.label ?? null,
      locale: media.locale ?? null,
      device: media.device ?? null,
      caption: media.caption ?? null,
      verdict: (media.verdict as CreativeMediaVerdict | null) ?? null,
      verdictByName: media.verdictByUserId ? verdictByName ?? null : null,
      verdictAt: toIso(media.verdictAt),
      verdictCarried: media.verdictCarried,
      commentCount: counts.get(media.id) ?? 0,
    });
    byVersion.set(media.versionId, list);
  }
  return byVersion;
}

/** How many first pictures a piece's summary shows of its newest set. */
const SET_SUMMARY_FIRST = 3;

/** The newest versions' sets for the list and the product page: counts and the first pictures. */
export async function setOverviews(
  db: Db,
  versionIds: string[],
): Promise<Map<string, NonNullable<CreativeItemSummary["latestVersionSet"]>>> {
  const out = new Map<string, NonNullable<CreativeItemSummary["latestVersionSet"]>>();
  if (versionIds.length === 0) return out;
  const rows = await db
    .select({
      versionId: creativeVersionMedia.versionId,
      attachmentId: creativeVersionMedia.attachmentId,
      position: creativeVersionMedia.position,
      locale: creativeVersionMedia.locale,
      label: creativeVersionMedia.label,
      verdict: creativeVersionMedia.verdict,
    })
    .from(creativeVersionMedia)
    .where(inArray(creativeVersionMedia.versionId, versionIds))
    .orderBy(asc(creativeVersionMedia.versionId), asc(creativeVersionMedia.position));
  for (const row of rows) {
    const entry = out.get(row.versionId) ?? { count: 0, okCount: 0, fixCount: 0, first: [] };
    entry.count += 1;
    if (row.verdict === "ok") entry.okCount += 1;
    if (row.verdict === "fix") entry.fixCount += 1;
    if (entry.first.length < SET_SUMMARY_FIRST) {
      entry.first.push({
        attachmentId: row.attachmentId,
        url: attachmentUrl(row.attachmentId),
        locale: row.locale ?? null,
        label: row.label ?? null,
      });
    }
    out.set(row.versionId, entry);
  }
  return out;
}

export async function getMediaRow(db: Db, id: string): Promise<MediaRow | null> {
  return db.select().from(creativeVersionMedia).where(eq(creativeVersionMedia.id, id)).then((rows) => rows[0] ?? null);
}

/** Whether the picture belongs to the piece's newest version (only that one is looked at). */
export async function isNewestVersion(db: Db, creativeItemId: string, versionId: string): Promise<boolean> {
  const [latest] = await db
    .select({ id: creativeVersions.id })
    .from(creativeVersions)
    .where(eq(creativeVersions.creativeItemId, creativeItemId))
    .orderBy(desc(creativeVersions.versionNumber))
    .limit(1);
  return latest?.id === versionId;
}

/** Sets or clears a decider's look at one picture. */
export async function setMediaVerdict(
  db: Db,
  media: MediaRow,
  verdict: CreativeMediaVerdict | null,
  userId: string | null,
): Promise<MediaRow> {
  const [updated] = await db
    .update(creativeVersionMedia)
    .set({
      verdict,
      verdictByUserId: verdict ? userId : null,
      verdictAt: verdict ? new Date() : null,
      verdictCarried: false,
    })
    .where(eq(creativeVersionMedia.id, media.id))
    .returning();
  return updated!;
}

/** The comments' picture must be a picture of the comment's version (or of the piece, when no version is named). */
export async function assertCommentMedia(
  db: Db,
  input: { creativeItemId: string; versionId: string | null | undefined; mediaId: string },
): Promise<{ versionId: string }> {
  const [row] = await db
    .select({ versionId: creativeVersionMedia.versionId, creativeItemId: creativeVersions.creativeItemId })
    .from(creativeVersionMedia)
    .innerJoin(creativeVersions, eq(creativeVersions.id, creativeVersionMedia.versionId))
    .where(eq(creativeVersionMedia.id, input.mediaId));
  if (!row || row.creativeItemId !== input.creativeItemId || (input.versionId && input.versionId !== row.versionId)) {
    throw unprocessable("mediaId must be a picture of this item's version", { code: "creative_media_invalid" });
  }
  return { versionId: row.versionId };
}

/** Whether the version's decision card still waits for an answer. */
export async function versionDecisionPending(db: Db, versionId: string): Promise<boolean> {
  const [row] = await db
    .select({ status: issueThreadInteractions.status })
    .from(creativeVersions)
    .innerJoin(issueThreadInteractions, eq(issueThreadInteractions.id, creativeVersions.decisionInteractionId))
    .where(eq(creativeVersions.id, versionId));
  return row?.status === "pending";
}

/** How a task copy names one picture of a set: "görsel 3 · he". */
export function mediaCopyLabel(media: { position: number; locale: string | null; label: string | null }): string {
  const name = media.label ? `görsel ${media.label}` : `görsel ${media.position + 1}`;
  return media.locale ? `${name} · ${media.locale}` : name;
}

/** One picture's line in the review comment. */
export interface SetReviewPicture {
  name: string;
  verdict: CreativeMediaVerdict | null;
  notes: string[];
}

/** How many notes one picture's line quotes at most, and the longest note. */
const REVIEW_NOTES_MAX = 5;
const REVIEW_NOTE_MAX = 300;

function clipNote(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= REVIEW_NOTE_MAX ? flat : `${flat.slice(0, REVIEW_NOTE_MAX - 1).trimEnd()}…`;
}

/**
 * The task comment that carries the deciders' look at each picture to the
 * designer when a set version is sent back (fixed Turkish, like the design
 * fix's comment): the pictures to fix with their notes first, then the ones
 * with notes only, the ones that are fine and the ones nobody looked at.
 */
export function setReviewComment(input: {
  versionNumber: number;
  outcome: string;
  reason: string | null;
  pictures: SetReviewPicture[];
}): string {
  const what = input.outcome === "changes_requested" ? "değişiklik istendi" : "reddedildi";
  const line = (picture: SetReviewPicture) =>
    picture.notes.length
      ? `${picture.name}: ${picture.notes.slice(0, REVIEW_NOTES_MAX).map((note) => `"${clipNote(note)}"`).join("; ")}`
      : picture.name;
  const fix = input.pictures.filter((picture) => picture.verdict === "fix");
  const notedOnly = input.pictures.filter((picture) => picture.verdict !== "fix" && picture.verdict !== "ok" && picture.notes.length);
  const ok = input.pictures.filter((picture) => picture.verdict === "ok");
  const unseen = input.pictures.filter((picture) => picture.verdict === null && picture.notes.length === 0);
  const lines = [`Set v${input.versionNumber} ${what}.${input.reason ? ` Gerekçe: ${input.reason}` : ""}`, ""];
  if (fix.length) lines.push("Düzeltilecek görseller:", ...fix.map((picture) => `- ${line(picture)}`), "");
  if (notedOnly.length) lines.push("Notlu görseller:", ...notedOnly.map((picture) => `- ${line(picture)}`), "");
  if (ok.length) lines.push(`Tamam: ${ok.map((picture) => picture.name).join(", ")}`);
  if (unseen.length) lines.push(`Bakılmadı: ${unseen.map((picture) => picture.name).join(", ")}`);
  lines.push(
    "",
    "Bir sonraki sürümde yalnızca düzeltilecek ve notlu görselleri yeniden yap; Tamam görsellerini aynı ekle (aynı " +
      "attachmentId) koy, onayları korunur. Görsellerin notları ve işaretli noktaları parçanın sayfasında " +
      "(GET /api/creative-items/{id}, version.media ve mediaId'li yorumlar).",
  );
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** The pictures of a version with their verdicts and people's notes, for the review comment. */
export async function setReviewPictures(db: Db, versionId: string): Promise<SetReviewPicture[]> {
  const media = await db
    .select()
    .from(creativeVersionMedia)
    .where(eq(creativeVersionMedia.versionId, versionId))
    .orderBy(asc(creativeVersionMedia.position));
  if (media.length === 0) return [];
  const notes = await db
    .select({ mediaId: creativeComments.mediaId, body: creativeComments.body, authorUserId: creativeComments.authorUserId })
    .from(creativeComments)
    .where(inArray(creativeComments.mediaId, media.map((row) => row.id)))
    .orderBy(asc(creativeComments.createdAt));
  return media.map((row) => ({
    name: mediaCopyLabel(row),
    verdict: (row.verdict as CreativeMediaVerdict | null) ?? null,
    // People's notes only: an agent's own note is not a request.
    notes: notes.filter((note) => note.mediaId === row.id && note.authorUserId).map((note) => note.body),
  }));
}
