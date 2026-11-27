/**
 * Fork: a product's version history (plan §7.11 item 5). Every released
 * version of the product, newest first, with its release date and notes, and
 * the next open releases. Notes stay after the release, so this page is the
 * product's "what shipped when".
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  departmentProjects,
  departments,
  issues,
  projects,
  roadmapItemIssues,
  roadmapItems,
  roadmapReleaseNotes,
} from "@paperclipai/db";
import {
  ROADMAP_TERMINAL_STATUSES,
  VERSION_HISTORY_LIMITS,
  type ProductVersionHistoryResponse,
  type ReleaseNoteStatus,
  type RoadmapItemStatus,
  type VersionHistoryRelease,
  type VersionHistoryUpcoming,
} from "@paperclipai/shared";
import { formatReleaseVersionLabel, storedReleasePlatform } from "./release-notes.js";

type RoadmapRow = typeof roadmapItems.$inferSelect;

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toDateString(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function time(value: Date | string | null | undefined): number {
  if (!value) return Number.NEGATIVE_INFINITY;
  const parsed = value instanceof Date ? value.getTime() : Date.parse(String(value));
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

/** Released versions newest first: by release time, then target date, then creation. */
export function sortReleased<T extends { completedAt: Date | string | null; targetDate: string | Date | null; createdAt: Date | string }>(
  rows: readonly T[],
): T[] {
  return [...rows].sort(
    (a, b) =>
      time(b.completedAt) - time(a.completedAt) ||
      time(b.targetDate) - time(a.targetDate) ||
      time(b.createdAt) - time(a.createdAt),
  );
}

/** Open releases soonest first; releases without a target date come last. */
export function sortUpcoming<T extends { targetDate: string | Date | null; sortOrder: number; createdAt: Date | string }>(
  rows: readonly T[],
): T[] {
  return [...rows].sort((a, b) => {
    const at = time(a.targetDate);
    const bt = time(b.targetDate);
    if (at !== bt) {
      if (at === Number.NEGATIVE_INFINITY) return 1;
      if (bt === Number.NEGATIVE_INFINITY) return -1;
      return at - bt;
    }
    return a.sortOrder - b.sortOrder || time(a.createdAt) - time(b.createdAt);
  });
}

export function versionHistoryService(db: Db) {
  return {
    async getProject(projectId: string) {
      return db
        .select({ id: projects.id, companyId: projects.companyId, name: projects.name })
        .from(projects)
        .where(eq(projects.id, projectId))
        .then((rows) => rows[0] ?? null);
    },

    async history(project: { id: string; companyId: string; name: string }): Promise<ProductVersionHistoryResponse> {
      const [releases, department] = await Promise.all([
        db
          .select()
          .from(roadmapItems)
          .where(
            and(
              eq(roadmapItems.companyId, project.companyId),
              eq(roadmapItems.projectId, project.id),
              eq(roadmapItems.kind, "release"),
              isNull(roadmapItems.archivedAt),
            ),
          )
          .orderBy(desc(roadmapItems.completedAt), asc(roadmapItems.createdAt)),
        db
          .select({ id: departments.id, key: departments.key, name: departments.name, color: departments.color })
          .from(departmentProjects)
          .innerJoin(departments, eq(departments.id, departmentProjects.departmentId))
          .where(
            and(
              eq(departmentProjects.projectId, project.id),
              eq(departmentProjects.companyId, project.companyId),
              isNull(departments.archivedAt),
            ),
          )
          .orderBy(asc(departments.sortOrder))
          .then((rows) => rows[0] ?? null),
      ]);

      const releasedAll = sortReleased(releases.filter((row) => row.status === "released"));
      const upcomingAll = sortUpcoming(releases.filter((row) => !ROADMAP_TERMINAL_STATUSES.includes(row.status)));
      const released = releasedAll.slice(0, VERSION_HISTORY_LIMITS.released);
      const upcoming = upcomingAll.slice(0, VERSION_HISTORY_LIMITS.upcoming);
      const shownIds = [...released, ...upcoming].map((row) => row.id);

      const [notes, counts] = await Promise.all([
        released.length
          ? db
            .select()
            .from(roadmapReleaseNotes)
            .where(
              and(
                eq(roadmapReleaseNotes.companyId, project.companyId),
                inArray(
                  roadmapReleaseNotes.roadmapItemId,
                  released.map((row) => row.id),
                ),
              ),
            )
            .orderBy(asc(roadmapReleaseNotes.locale))
          : Promise.resolve([] as Array<typeof roadmapReleaseNotes.$inferSelect>),
        shownIds.length
          ? db
            .select({
              itemId: roadmapItemIssues.roadmapItemId,
              total: sql<number>`count(*)::int`,
              done: sql<number>`count(*) filter (where ${issues.status} = 'done')::int`,
              open: sql<number>`count(*) filter (where ${issues.status} not in ('done', 'cancelled'))::int`,
            })
            .from(roadmapItemIssues)
            .innerJoin(issues, eq(issues.id, roadmapItemIssues.issueId))
            .where(inArray(roadmapItemIssues.roadmapItemId, shownIds))
            .groupBy(roadmapItemIssues.roadmapItemId)
          : Promise.resolve([] as Array<{ itemId: string; total: number; done: number; open: number }>),
      ]);
      const countsById = new Map(counts.map((row) => [row.itemId, row]));
      const label = (row: RoadmapRow) =>
        formatReleaseVersionLabel({
          projectName: project.name,
          platform: storedReleasePlatform(row.metadata),
          label: row.label,
          title: row.title,
        });

      return {
        companyId: project.companyId,
        project: { id: project.id, name: project.name, department },
        released: released.map((row): VersionHistoryRelease => {
          const own = notes.filter((note) => note.roadmapItemId === row.id);
          const internal = own.find((note) => note.kind === "internal");
          return {
            id: row.id,
            title: row.title,
            label: row.label ?? null,
            versionLabel: label(row),
            platform: storedReleasePlatform(row.metadata),
            status: row.status as RoadmapItemStatus,
            releasedAt: toIso(row.completedAt),
            targetDate: toDateString(row.targetDate),
            summary: row.summary ?? null,
            issueCount: Number(countsById.get(row.id)?.total ?? 0),
            internalNote: internal && internal.body.trim() ? { body: internal.body, updatedAt: toIso(internal.updatedAt)! } : null,
            storeNotes: own
              .filter((note) => note.kind === "store" && note.body.trim())
              .map((note) => ({
                locale: note.locale,
                body: note.body,
                status: note.status as ReleaseNoteStatus,
                approvedAt: toIso(note.approvedAt),
              })),
          };
        }),
        releasedTotal: releasedAll.length,
        upcoming: upcoming.map((row): VersionHistoryUpcoming => {
          const count = countsById.get(row.id);
          return {
            id: row.id,
            title: row.title,
            label: row.label ?? null,
            versionLabel: label(row),
            platform: storedReleasePlatform(row.metadata),
            status: row.status as RoadmapItemStatus,
            targetDate: toDateString(row.targetDate),
            issueCounts: { total: Number(count?.total ?? 0), done: Number(count?.done ?? 0), open: Number(count?.open ?? 0) },
          };
        }),
        upcomingTotal: upcomingAll.length,
      };
    },
  };
}
