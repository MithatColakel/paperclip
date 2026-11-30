/**
 * Fork: release notes (plan §7.11 item 4). Each release has one internal note
 * (locale ''), drafted from its tasks' one-line summaries, and one store
 * "What's New" text per store language. The deciders of the release's room (or
 * a company owner) approve a store text before submission; changing an
 * approved text puts it back to draft. Agents write drafts; they never
 * approve or remove a store text. Private tasks are counted in the internal
 * note, never named.
 * After the release the notes stay as the product's version history
 * (version-history.ts).
 */
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agents,
  authUsers,
  companyMemberships,
  departmentMembers,
  departments,
  issues,
  projects,
  roadmapItemIssues,
  roadmapItems,
  roadmapReleaseNotes,
} from "@paperclipai/db";
import {
  RELEASE_NOTE_INTERNAL_BODY_MAX,
  RELEASE_NOTE_INTERNAL_LOCALE,
  RELEASE_PLATFORMS,
  formatReleaseLabel,
  normalizeStoreLocale,
  releaseNoteLength,
  releaseNoteStoreBodyMax,
  releaseUsesStore,
  type ReleaseNoteErrorCode,
  type ReleaseNoteKind,
  type ReleaseNotePerson,
  type ReleaseNoteStatus,
  type ReleaseNoteView,
  type ReleasePlatform,
  type RoadmapReleaseNote,
  type RoadmapReleaseNotesResponse,
} from "@paperclipai/shared";
import { HttpError } from "../../errors.js";
import { issueReadSqlCondition } from "../authorization.js";

type RoadmapRow = typeof roadmapItems.$inferSelect;
type NoteRow = typeof roadmapReleaseNotes.$inferSelect;

export interface ReleaseNoteActor {
  userId: string | null;
  agentId: string | null;
}

/**
 * An error people read: the message is the stored Turkish text, `code` and
 * `params` let the UI say it in the viewer's language.
 */
export function releaseNoteError(
  status: number,
  code: ReleaseNoteErrorCode,
  message: string,
  params: Record<string, unknown> = {},
): HttpError {
  return new HttpError(status, message, { code, params });
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function toReleaseNote(row: NoteRow): RoadmapReleaseNote {
  return {
    id: row.id,
    companyId: row.companyId,
    roadmapItemId: row.roadmapItemId,
    kind: row.kind as ReleaseNoteKind,
    locale: row.locale,
    body: row.body,
    status: row.status as ReleaseNoteStatus,
    generatedAt: toIso(row.generatedAt),
    approvedByUserId: row.approvedByUserId ?? null,
    approvedAt: toIso(row.approvedAt),
    createdByUserId: row.createdByUserId ?? null,
    createdByAgentId: row.createdByAgentId ?? null,
    updatedByUserId: row.updatedByUserId ?? null,
    updatedByAgentId: row.updatedByAgentId ?? null,
    createdAt: toIso(row.createdAt)!,
    updatedAt: toIso(row.updatedAt)!,
  };
}

/** The platform stored on the release when it was created, or null. */
export function storedReleasePlatform(metadata: unknown): ReleasePlatform | null {
  const value = metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>).platform : null;
  return typeof value === "string" && (RELEASE_PLATFORMS as readonly string[]).includes(value)
    ? (value as ReleasePlatform)
    : null;
}

/**
 * "<product> <platform> <version>", read like the app's own version
 * ("Securezone iOS 5.0.9", "SecureField macOS 7.7", "VPN-Node 3.1.8"): the
 * release-work team's shared formatter, so notes, the version history and the
 * task label name a release the same way.
 */
export function formatReleaseVersionLabel(input: {
  projectName: string | null | undefined;
  platform: string | null | undefined;
  label: string | null | undefined;
  title: string;
}): string {
  return formatReleaseLabel({
    productName: input.projectName,
    platform: input.platform,
    version: input.label,
    title: input.title,
  });
}

// ---------------------------------------------------------------------------
// The internal note's draft
// ---------------------------------------------------------------------------

export interface InternalNoteDraftTask {
  identifier: string | null;
  title: string;
  status: string;
  priority: string | null;
  summary: string | null;
  /**
   * A private task (doc/ISSUE-PRIVACY.md): every company member and agent
   * reads the note, so it is only counted, never named.
   */
  restricted?: boolean;
}

export interface InternalNoteDraftInput {
  versionLabel: string;
  productName: string | null;
  releaseSummary: string | null;
  tasks: InternalNoteDraftTask[];
}

const PRIORITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
// The words of the task status chips (roadmap.item.taskStatus, tr): "bekliyor" is
// `blocked` everywhere (plan §7.10), so backlog gets a word not built on "bekle-".
const TASK_STATUS_WORDS: Record<string, string> = {
  backlog: "birikmiş",
  todo: "sırada",
  in_progress: "yapılıyor",
  in_review: "incelemede",
  blocked: "bekliyor",
};

function byPriority(a: InternalNoteDraftTask, b: InternalNoteDraftTask): number {
  return (PRIORITY_RANK[a.priority ?? ""] ?? 9) - (PRIORITY_RANK[b.priority ?? ""] ?? 9);
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function withPeriod(text: string): string {
  return /[.!?…:]$/.test(text) ? text : `${text}.`;
}

/** "- 2 gizli iş (adları bu notta yazılmaz)." for private tasks, which the shared note only counts. */
function privateTasksLine(count: number, open: boolean): string {
  const names = count === 1 ? "adı" : "adları";
  return open
    ? `- ${count} gizli iş henüz bitmedi (${names} bu notta yazılmaz).`
    : `- ${count} gizli iş (${names} bu notta yazılmaz).`;
}

/**
 * The internal note drafted from the release's tasks (plan §7.11 item 4): what
 * changed (each done task's one-line summary, or its title), for whom, the
 * task identifiers as references, and "Bilinen riskler": the tasks that are
 * not done yet, blocked ones first. Cancelled tasks are left out. Private
 * tasks are counted without title, summary or identifier, because the note is
 * shared with the whole company. Turkish, like every stored note text.
 */
export function buildInternalReleaseNoteDraft(input: InternalNoteDraftInput): {
  body: string;
  changeCount: number;
  riskCount: number;
} {
  const tasks = input.tasks.filter((task) => task.status !== "cancelled");
  const done = tasks.filter((task) => task.status === "done").sort(byPriority);
  const risks = tasks
    .filter((task) => task.status !== "done")
    .sort((a, b) => (a.status === "blocked" ? 0 : 1) - (b.status === "blocked" ? 0 : 1) || byPriority(a, b));
  const shownDone = done.filter((task) => !task.restricted);
  const shownRisks = risks.filter((task) => !task.restricted);
  const privateDone = done.length - shownDone.length;
  const privateRisks = risks.length - shownRisks.length;
  const reference = (task: InternalNoteDraftTask) => (task.identifier ? ` (${task.identifier})` : "");

  const lines: string[] = [`${input.versionLabel} · iç sürüm notu`, ""];
  lines.push("Kimin için");
  lines.push(input.productName?.trim() ? `- ${input.productName.trim()} kullanıcıları.` : "- Bu sürümün kullanıcıları.");
  if (input.releaseSummary?.trim()) lines.push(`- ${withPeriod(oneLine(input.releaseSummary))}`);
  lines.push("");

  lines.push("Ne değişti");
  if (done.length === 0) lines.push("- Henüz biten iş yok.");
  for (const task of shownDone) {
    lines.push(`- ${withPeriod(oneLine(task.summary?.trim() ? task.summary : task.title))}${reference(task)}`);
  }
  if (privateDone > 0) lines.push(privateTasksLine(privateDone, false));
  lines.push("");

  lines.push("Bilinen riskler");
  if (risks.length === 0) lines.push("- Bilinen risk yok: bağlı işlerin hepsi bitti.");
  for (const task of shownRisks) {
    const state = TASK_STATUS_WORDS[task.status] ?? task.status.replace(/_/g, " ");
    const name = task.identifier ? `${task.identifier} ${oneLine(task.title)}` : oneLine(task.title);
    lines.push(`- ${name}: henüz bitmedi (${state}).`);
  }
  if (privateRisks > 0) lines.push(privateTasksLine(privateRisks, true));

  let body = lines.join("\n");
  if (body.length > RELEASE_NOTE_INTERNAL_BODY_MAX) {
    body = `${body.slice(0, RELEASE_NOTE_INTERNAL_BODY_MAX - 40).replace(/\n[^\n]*$/, "")}\n- … (liste kısaltıldı)`;
  }
  return { body, changeCount: done.length, riskCount: risks.length };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

/** Store texts are removed by a person only (agents change a text, which takes its approval back). */
export function storeRemoveRequiresPerson(): HttpError {
  return releaseNoteError(
    403,
    "release_note_remove_requires_person",
    "Mağaza metnini bir kişi kaldırır. Ajanlar metni yalnız değiştirebilir.",
  );
}

function assertExpected(existing: NoteRow | null | undefined, expected: string | null | undefined) {
  if (expected === undefined) return;
  const current = existing ? toIso(existing.updatedAt) : null;
  const wanted = expected === null ? null : new Date(expected).toISOString();
  if (current !== wanted) {
    throw releaseNoteError(
      409,
      "release_note_changed",
      "Bu not sen açtıktan sonra değişti. Sayfayı yenileyip son hâlini gör.",
    );
  }
}

export function releaseNotesService(db: Db) {
  async function getRow(id: string): Promise<RoadmapRow | null> {
    return db.select().from(roadmapItems).where(eq(roadmapItems.id, id)).then((rows) => rows[0] ?? null);
  }

  /** Release notes belong to releases; a campaign has none. */
  function assertRelease(item: RoadmapRow) {
    if (item.kind !== "release") {
      throw releaseNoteError(422, "release_note_not_release", "Sürüm notu yalnız sürümlerde olur; bu bir kampanya.");
    }
  }

  async function versionLabelOf(item: RoadmapRow): Promise<{ versionLabel: string; productName: string | null }> {
    const productName = item.projectId
      ? await db
        .select({ name: projects.name })
        .from(projects)
        .where(eq(projects.id, item.projectId))
        .then((rows) => rows[0]?.name ?? null)
      : null;
    return {
      productName,
      versionLabel: formatReleaseVersionLabel({
        projectName: productName,
        platform: storedReleasePlatform(item.metadata),
        label: item.label,
        title: item.title,
      }),
    };
  }

  async function activeOwnerUserIds(companyId: string): Promise<string[]> {
    const rows = await db
      .select({ userId: companyMemberships.principalId })
      .from(companyMemberships)
      .where(
        and(
          eq(companyMemberships.companyId, companyId),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.status, "active"),
          eq(companyMemberships.membershipRole, "owner"),
        ),
      );
    return rows.map((row) => row.userId);
  }

  /**
   * Deciders of the release's room who are still active members of the
   * company. An archived room has no deciders any more; its releases fall back
   * to the company owners.
   */
  async function roomDeciderUserIds(item: RoadmapRow): Promise<string[]> {
    if (!item.departmentId) return [];
    const rows = await db
      .select({ userId: departmentMembers.userId })
      .from(departmentMembers)
      .innerJoin(
        departments,
        and(
          eq(departments.id, departmentMembers.departmentId),
          eq(departments.companyId, departmentMembers.companyId),
          isNull(departments.archivedAt),
        ),
      )
      .innerJoin(
        companyMemberships,
        and(
          eq(companyMemberships.companyId, departmentMembers.companyId),
          eq(companyMemberships.principalType, "user"),
          eq(companyMemberships.principalId, departmentMembers.userId),
          eq(companyMemberships.status, "active"),
        ),
      )
      .where(
        and(
          eq(departmentMembers.departmentId, item.departmentId),
          eq(departmentMembers.companyId, item.companyId),
          eq(departmentMembers.role, "decider"),
        ),
      );
    return Array.from(new Set(rows.map((row) => row.userId)));
  }

  /** The same rule as decisions: the room's deciders or a company owner; never an agent. */
  async function canApprove(item: RoadmapRow, userId: string | null): Promise<boolean> {
    if (!userId) return false;
    const [owners, deciders] = await Promise.all([activeOwnerUserIds(item.companyId), roomDeciderUserIds(item)]);
    return owners.includes(userId) || deciders.includes(userId);
  }

  /** The release's room while it is in use; an archived room approves nothing. */
  async function activeRoom(item: RoadmapRow): Promise<{ id: string; name: string } | null> {
    if (!item.departmentId) return null;
    return db
      .select({ id: departments.id, name: departments.name })
      .from(departments)
      .where(
        and(
          eq(departments.id, item.departmentId),
          eq(departments.companyId, item.companyId),
          isNull(departments.archivedAt),
        ),
      )
      .then((found) => found[0] ?? null);
  }

  async function userNames(userIds: string[]): Promise<Map<string, string>> {
    const ids = Array.from(new Set(userIds.filter(Boolean)));
    if (ids.length === 0) return new Map();
    const rows = await db.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, ids));
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  async function agentNames(agentIds: string[]): Promise<Map<string, string>> {
    const ids = Array.from(new Set(agentIds.filter(Boolean)));
    if (ids.length === 0) return new Map();
    const rows = await db.select({ id: agents.id, name: agents.name }).from(agents).where(inArray(agents.id, ids));
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  async function view(item: RoadmapRow, viewerUserId: string | null): Promise<RoadmapReleaseNotesResponse> {
    assertRelease(item);
    const platform = storedReleasePlatform(item.metadata);
    const storeBodyMax = releaseNoteStoreBodyMax(platform);
    const [rows, label, owners, deciders, room, viewerCanApprove] = await Promise.all([
      db
        .select()
        .from(roadmapReleaseNotes)
        .where(and(eq(roadmapReleaseNotes.roadmapItemId, item.id), eq(roadmapReleaseNotes.companyId, item.companyId)))
        .orderBy(asc(roadmapReleaseNotes.kind), asc(roadmapReleaseNotes.locale)),
      versionLabelOf(item),
      activeOwnerUserIds(item.companyId),
      roomDeciderUserIds(item),
      activeRoom(item),
      canApprove(item, viewerUserId),
    ]);
    const [users, agentsById] = await Promise.all([
      userNames([
        ...owners,
        ...deciders,
        ...rows.flatMap((row) => [row.updatedByUserId, row.createdByUserId, row.approvedByUserId]).filter((id): id is string => Boolean(id)),
      ]),
      agentNames(rows.flatMap((row) => [row.updatedByAgentId, row.createdByAgentId]).filter((id): id is string => Boolean(id))),
    ]);
    const toView = (row: NoteRow): ReleaseNoteView => {
      const editorUser = row.updatedByUserId ?? (row.updatedByAgentId ? null : row.createdByUserId);
      const editorAgent = row.updatedByAgentId ?? (row.updatedByUserId ? null : row.createdByAgentId);
      return {
        ...toReleaseNote(row),
        updatedByName: editorUser
          ? users.get(editorUser) ?? null
          : editorAgent
            ? agentsById.get(editorAgent) ?? null
            : null,
        approvedByName: row.approvedByUserId ? users.get(row.approvedByUserId) ?? null : null,
        length: releaseNoteLength(row.body),
        maxLength: row.kind === "store" ? storeBodyMax : RELEASE_NOTE_INTERNAL_BODY_MAX,
      };
    };
    const internalRow = rows.find((row) => row.kind === "internal") ?? null;
    const store = rows.filter((row) => row.kind === "store").map(toView);
    const person = (userId: string): ReleaseNotePerson => ({ userId, name: users.get(userId) ?? null });
    return {
      roadmapItemId: item.id,
      companyId: item.companyId,
      versionLabel: label.versionLabel,
      platform,
      internal: internalRow ? toView(internalRow) : null,
      store,
      storeApproval: { approved: store.filter((note) => note.status === "approved").length, total: store.length },
      storeBodyMax,
      canApprove: viewerCanApprove,
      approvers: { room, deciders: deciders.map(person), owners: owners.map(person) },
    };
  }

  /**
   * The release's tasks for the draft. `restricted` marks private work: the
   * read predicate of a viewer with no grants (upstream's company-open test),
   * so the shared note never carries a private task's title.
   */
  async function linkedTasks(item: RoadmapRow): Promise<InternalNoteDraftTask[]> {
    const companyOpen = await issueReadSqlCondition(db, { type: "none" });
    return db
      .select({
        identifier: issues.identifier,
        title: issues.title,
        status: issues.status,
        priority: issues.priority,
        summary: roadmapItemIssues.summary,
        restricted: sql<boolean>`not (${companyOpen})`,
      })
      .from(roadmapItemIssues)
      .innerJoin(issues, eq(issues.id, roadmapItemIssues.issueId))
      .where(
        and(
          eq(roadmapItemIssues.roadmapItemId, item.id),
          eq(issues.companyId, item.companyId),
          isNull(issues.hiddenAt),
        ),
      )
      .orderBy(asc(issues.identifier));
  }

  function storeLocaleOrThrow(value: string): string {
    const locale = normalizeStoreLocale(value);
    if (!locale) {
      throw releaseNoteError(
        422,
        "release_note_locale_invalid",
        `"${value.slice(0, 40)}" bir mağaza dili kodu değil. Örnek: tr, en-US, ar-SA.`,
        { locale: value.slice(0, 40) },
      );
    }
    return locale;
  }

  async function lockedNote(
    tx: Parameters<Parameters<Db["transaction"]>[0]>[0],
    item: RoadmapRow,
    kind: ReleaseNoteKind,
    locale: string,
  ): Promise<NoteRow | null> {
    const [row] = await tx
      .select()
      .from(roadmapReleaseNotes)
      .where(
        and(
          eq(roadmapReleaseNotes.roadmapItemId, item.id),
          eq(roadmapReleaseNotes.companyId, item.companyId),
          eq(roadmapReleaseNotes.kind, kind),
          eq(roadmapReleaseNotes.locale, locale),
        ),
      )
      .for("update");
    return row ?? null;
  }

  return {
    getRow,
    view,
    canApprove,
    storeLocaleOrThrow,

    /**
     * Drafts the internal note from the tasks' summaries. A note someone
     * already wrote is replaced only with `overwrite`, so a click never wipes
     * an edited note by surprise; with `expectedUpdatedAt` only the version
     * the person saw is replaced.
     */
    async generateInternal(
      item: RoadmapRow,
      actor: ReleaseNoteActor,
      options: { overwrite?: boolean; expectedUpdatedAt?: string | null } = {},
    ) {
      assertRelease(item);
      const [label, tasks] = await Promise.all([versionLabelOf(item), linkedTasks(item)]);
      const draft = buildInternalReleaseNoteDraft({
        versionLabel: label.versionLabel,
        productName: label.productName,
        releaseSummary: item.summary,
        tasks,
      });
      const now = new Date();
      const result = await db.transaction(async (tx) => {
        const existing = await lockedNote(tx, item, "internal", RELEASE_NOTE_INTERNAL_LOCALE);
        assertExpected(existing, options.expectedUpdatedAt);
        if (existing && existing.body.trim() && existing.body !== draft.body && options.overwrite !== true) {
          throw releaseNoteError(
            409,
            "release_note_overwrite_required",
            "Bu sürümün iç notu zaten yazılmış. Görevlerden yeni taslak, onu silip yerine geçer; emin olduğunu belirt.",
          );
        }
        if (existing) {
          const [row] = await tx
            .update(roadmapReleaseNotes)
            .set({
              body: draft.body,
              status: "draft",
              generatedAt: now,
              approvedAt: null,
              approvedByUserId: null,
              updatedByUserId: actor.userId,
              updatedByAgentId: actor.agentId,
              updatedAt: now,
            })
            .where(eq(roadmapReleaseNotes.id, existing.id))
            .returning();
          return { row: row!, created: false, overwritten: Boolean(existing.body.trim()) && existing.body !== draft.body };
        }
        const [row] = await tx
          .insert(roadmapReleaseNotes)
          .values({
            companyId: item.companyId,
            roadmapItemId: item.id,
            kind: "internal",
            locale: RELEASE_NOTE_INTERNAL_LOCALE,
            body: draft.body,
            status: "draft",
            generatedAt: now,
            createdByUserId: actor.userId,
            createdByAgentId: actor.agentId,
            updatedByUserId: actor.userId,
            updatedByAgentId: actor.agentId,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .returning();
        if (!row) throw releaseNoteError(409, "release_note_changed", "Bu not az önce oluşturuldu. Sayfayı yenileyip son hâlini gör.");
        return { row, created: true, overwritten: false };
      });
      return { ...result, changeCount: draft.changeCount, riskCount: draft.riskCount };
    },

    /** Writes the internal note as someone edited it (an empty text clears it). */
    async saveInternal(item: RoadmapRow, body: string, actor: ReleaseNoteActor, expectedUpdatedAt?: string | null) {
      assertRelease(item);
      if (releaseNoteLength(body) > RELEASE_NOTE_INTERNAL_BODY_MAX) {
        throw releaseNoteError(422, "release_note_too_long", `İç not en çok ${RELEASE_NOTE_INTERNAL_BODY_MAX} karakter olabilir.`, {
          max: RELEASE_NOTE_INTERNAL_BODY_MAX,
          length: releaseNoteLength(body),
        });
      }
      const now = new Date();
      return db.transaction(async (tx) => {
        const existing = await lockedNote(tx, item, "internal", RELEASE_NOTE_INTERNAL_LOCALE);
        assertExpected(existing, expectedUpdatedAt);
        if (existing && existing.body === body) return { row: existing, created: false, changed: false };
        if (existing) {
          const [row] = await tx
            .update(roadmapReleaseNotes)
            .set({ body, updatedByUserId: actor.userId, updatedByAgentId: actor.agentId, updatedAt: now })
            .where(eq(roadmapReleaseNotes.id, existing.id))
            .returning();
          return { row: row!, created: false, changed: true };
        }
        const [row] = await tx
          .insert(roadmapReleaseNotes)
          .values({
            companyId: item.companyId,
            roadmapItemId: item.id,
            kind: "internal",
            locale: RELEASE_NOTE_INTERNAL_LOCALE,
            body,
            status: "draft",
            createdByUserId: actor.userId,
            createdByAgentId: actor.agentId,
            updatedByUserId: actor.userId,
            updatedByAgentId: actor.agentId,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .returning();
        if (!row) throw releaseNoteError(409, "release_note_changed", "Bu not az önce oluşturuldu. Sayfayı yenileyip son hâlini gör.");
        return { row, created: true, changed: true };
      });
    },

    /**
     * Creates or edits the store text of one language. A changed text goes
     * back to draft and loses its approval; the same text again changes nothing.
     */
    async saveStore(item: RoadmapRow, rawLocale: string, rawBody: string, actor: ReleaseNoteActor, expectedUpdatedAt?: string | null) {
      assertRelease(item);
      // Fork (release-work), owner 2026-11-30: a release that never passes a store has no store text.
      const platform = storedReleasePlatform(item.metadata);
      if (!releaseUsesStore(platform)) {
        throw releaseNoteError(422, "release_note_no_store", "Bu sürüm mağazaya gitmiyor; mağaza metni yazılmaz.", { platform });
      }
      const locale = storeLocaleOrThrow(rawLocale);
      const body = rawBody.trim();
      if (!body) {
        throw releaseNoteError(422, "release_note_empty", "Mağaza metni boş olamaz.", { locale });
      }
      const max = releaseNoteStoreBodyMax(storedReleasePlatform(item.metadata));
      const length = releaseNoteLength(body);
      if (length > max) {
        throw releaseNoteError(422, "release_note_too_long", `Bu mağaza en çok ${max} karakter kabul eder; metin ${length} karakter.`, {
          locale,
          max,
          length,
        });
      }
      const now = new Date();
      return db.transaction(async (tx) => {
        const existing = await lockedNote(tx, item, "store", locale);
        assertExpected(existing, expectedUpdatedAt);
        if (existing && existing.body === body) {
          return { row: existing, locale, created: false, changed: false, previousStatus: existing.status as ReleaseNoteStatus };
        }
        if (existing) {
          const [row] = await tx
            .update(roadmapReleaseNotes)
            .set({
              body,
              status: "draft",
              approvedAt: null,
              approvedByUserId: null,
              updatedByUserId: actor.userId,
              updatedByAgentId: actor.agentId,
              updatedAt: now,
            })
            .where(eq(roadmapReleaseNotes.id, existing.id))
            .returning();
          return { row: row!, locale, created: false, changed: true, previousStatus: existing.status as ReleaseNoteStatus };
        }
        const [row] = await tx
          .insert(roadmapReleaseNotes)
          .values({
            companyId: item.companyId,
            roadmapItemId: item.id,
            kind: "store",
            locale,
            body,
            status: "draft",
            createdByUserId: actor.userId,
            createdByAgentId: actor.agentId,
            updatedByUserId: actor.userId,
            updatedByAgentId: actor.agentId,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .returning();
        if (!row) throw releaseNoteError(409, "release_note_changed", "Bu dilin metni az önce oluşturuldu. Sayfayı yenileyip son hâlini gör.", { locale });
        return { row, locale, created: true, changed: true, previousStatus: null };
      });
    },

    /**
     * Removes one language's store text. Only a person removes a text: an
     * agent could otherwise turn an approved text into a draft by changing it
     * and then remove the approved language.
     */
    async deleteStore(item: RoadmapRow, rawLocale: string, actor: ReleaseNoteActor) {
      assertRelease(item);
      if (!actor.userId) throw storeRemoveRequiresPerson();
      const locale = storeLocaleOrThrow(rawLocale);
      return db.transaction(async (tx) => {
        const existing = await lockedNote(tx, item, "store", locale);
        if (!existing) {
          throw releaseNoteError(404, "release_note_not_found", "Bu dilde mağaza metni yok.", { locale });
        }
        await tx.delete(roadmapReleaseNotes).where(eq(roadmapReleaseNotes.id, existing.id));
        return { row: existing, locale };
      });
    },

    /** Approves one language's store text exactly as the approver saw it. */
    async approveStore(item: RoadmapRow, rawLocale: string, userId: string, expectedUpdatedAt?: string) {
      assertRelease(item);
      const locale = storeLocaleOrThrow(rawLocale);
      const now = new Date();
      return db.transaction(async (tx) => {
        const existing = await lockedNote(tx, item, "store", locale);
        if (!existing) {
          throw releaseNoteError(404, "release_note_not_found", "Bu dilde mağaza metni yok.", { locale });
        }
        assertExpected(existing, expectedUpdatedAt);
        if (!existing.body.trim()) {
          throw releaseNoteError(422, "release_note_empty", "Boş metin onaylanamaz.", { locale });
        }
        if (existing.status === "approved") return { row: existing, locale, alreadyApproved: true };
        const [row] = await tx
          .update(roadmapReleaseNotes)
          .set({ status: "approved", approvedByUserId: userId, approvedAt: now, updatedAt: now })
          .where(eq(roadmapReleaseNotes.id, existing.id))
          .returning();
        return { row: row!, locale, alreadyApproved: false };
      });
    },

    /** The room's name for "only X's deciders approve" messages (none for an archived room). */
    async roomName(item: RoadmapRow): Promise<string | null> {
      return (await activeRoom(item))?.name ?? null;
    },
  };
}

export type ReleaseNotesService = ReturnType<typeof releaseNotesService>;
