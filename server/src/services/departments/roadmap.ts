/**
 * Fork: releases and campaigns (the roadmap) and the tasks inside each one.
 * Plan: doc/plans/2026-11-26-departmanlar-ve-karar-merkezi.md.
 */
import { and, asc, desc, eq, inArray, isNull, notInArray, sql, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agents,
  departmentProjects,
  departments,
  issueThreadInteractions,
  issues,
  labels,
  projects,
  roadmapItemIssues,
  roadmapItems,
} from "@paperclipai/db";
import {
  CAMPAIGN_CHECKLIST_TEMPLATE,
  RELEASE_CHECKLIST_TEMPLATES,
  RELEASE_PLATFORMS,
  ROADMAP_DEFAULT_STATUS,
  ROADMAP_TERMINAL_STATUSES,
  formatReleaseLabel,
  isRoadmapStatusForKind,
  normalizeChecklistOwner,
  type CreateRoadmapItem,
  type ReleasePlatform,
  type RoadmapChecklistItem,
  type RoadmapChecklistTemplateItem,
  type RoadmapItem,
  type RoadmapItemDetail,
  type RoadmapItemKind,
  type RoadmapItemStatus,
  type RoadmapItemSummary,
  type RoadmapResponse,
  type UpdateRoadmapItem,
} from "@paperclipai/shared";
import { notFound, unprocessable } from "../../errors.js";
import { performanceService } from "./performance.js";
// Fork (release-work): each release is mirrored into an issue label that follows its tasks.
import { currentReleaseActor, releaseActorFromRefs, releaseLabelsService, type ReleaseActivityActor } from "./release-labels.js";
import { issueWaitService } from "./issue-waits.js";

type RoadmapRow = typeof roadmapItems.$inferSelect;

const CLOSED_ISSUE_STATUSES = ["done", "cancelled"];
const PRIORITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toDateString(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function readChecklist(value: unknown): RoadmapChecklistItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
    .map((entry) => ({
      key: String(entry.key ?? ""),
      label: String(entry.label ?? ""),
      done: entry.done === true,
      doneAt: typeof entry.doneAt === "string" ? entry.doneAt : null,
      // Fork (release-notes): owners are role keys; rows from before map their Turkish names.
      owner: normalizeChecklistOwner(typeof entry.owner === "string" ? entry.owner : null),
      note: typeof entry.note === "string" ? entry.note : null,
    }))
    .filter((entry) => entry.key && entry.label);
}

/** A new plan's checklist; owners are stored as role keys (the UI names them in the viewer's language). */
export function checklistFromTemplate(template: RoadmapChecklistTemplateItem[]): RoadmapChecklistItem[] {
  return template.map((item) => ({
    key: item.key,
    label: item.label,
    done: false,
    owner: item.owner ?? null,
  }));
}

/** The platform named in metadata, else a guess from the product name. */
export function releasePlatformFor(metadata: Record<string, unknown> | undefined, projectName: string | null): ReleasePlatform {
  const named = typeof metadata?.platform === "string" ? metadata.platform : null;
  if (named && (RELEASE_PLATFORMS as readonly string[]).includes(named)) return named as ReleasePlatform;
  const name = (projectName ?? "").toLowerCase();
  if (/mac/.test(name)) return "macos";
  if (/ios|iphone/.test(name)) return "ios";
  if (/android/.test(name)) return "android";
  if (/panel|control center|admin/.test(name)) return "panel";
  if (/server|node|platform|sunucu/.test(name)) return "server";
  if (/backend|api/.test(name)) return "backend";
  return "other";
}

/**
 * Fork (release-work): the one name of a release or campaign on every screen.
 * A release is named by the issue label that mirrors it ("Securezone iOS
 * 5.0.9", "(2)" added when another release holds that name), else by the name
 * that label gets; a campaign by its title, plus its label when the title does
 * not carry it.
 */
export function roadmapDisplayLabel(
  row: Pick<RoadmapRow, "kind" | "title" | "label" | "metadata">,
  productName: string | null,
  mirroredLabelName: string | null,
): string {
  if (row.kind === "release") {
    if (mirroredLabelName?.trim()) return mirroredLabelName;
    return formatReleaseLabel({
      productName,
      platform: releasePlatformFor((row.metadata ?? {}) as Record<string, unknown>, productName),
      version: row.label,
      title: row.title,
    });
  }
  const label = row.label?.trim();
  return !label || row.title.includes(label) ? row.title : `${row.title} ${label}`;
}

/** Names of the issue labels that mirror releases, by label id. */
export async function mirroredLabelNames(db: Db, labelIds: Array<string | null | undefined>): Promise<Map<string, string>> {
  const ids = Array.from(new Set(labelIds.filter((id): id is string => Boolean(id))));
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: labels.id, name: labels.name }).from(labels).where(inArray(labels.id, ids));
  return new Map(rows.map((row) => [row.id, row.name]));
}

export function toRoadmapItem(row: RoadmapRow): RoadmapItem {
  return {
    id: row.id,
    companyId: row.companyId,
    kind: row.kind as RoadmapItemKind,
    projectId: row.projectId ?? null,
    departmentId: row.departmentId ?? null,
    title: row.title,
    label: row.label ?? null,
    status: row.status as RoadmapItemStatus,
    startDate: toDateString(row.startDate),
    targetDate: toDateString(row.targetDate),
    completedAt: toIso(row.completedAt),
    summary: row.summary ?? null,
    notes: row.notes ?? null,
    checklist: readChecklist(row.checklist),
    metadata: (row.metadata as Record<string, unknown>) ?? {},
    dependsOnItemId: row.dependsOnItemId ?? null,
    sortOrder: row.sortOrder,
    createdByUserId: row.createdByUserId ?? null,
    createdByAgentId: row.createdByAgentId ?? null,
    archivedAt: toIso(row.archivedAt),
    createdAt: toIso(row.createdAt)!,
    updatedAt: toIso(row.updatedAt)!,
    issueLabelId: row.issueLabelId ?? null, // Fork (release-work)
  };
}

/** Pending board questions per task. */
export async function pendingQuestionsByIssue(db: Db, companyId: string, issueIds: string[]): Promise<Map<string, number>> {
  if (issueIds.length === 0) return new Map();
  const rows = await db
    .select({ issueId: issueThreadInteractions.issueId, count: sql<number>`count(*)::int` })
    .from(issueThreadInteractions)
    .where(
      and(
        eq(issueThreadInteractions.companyId, companyId),
        eq(issueThreadInteractions.status, "pending"),
        inArray(issueThreadInteractions.issueId, issueIds),
      ),
    )
    .groupBy(issueThreadInteractions.issueId);
  return new Map(rows.map((row) => [row.issueId, Number(row.count)]));
}

export function roadmapService(db: Db) {
  const performance = performanceService(db);

  async function getRow(id: string): Promise<RoadmapRow | null> {
    return db.select().from(roadmapItems).where(eq(roadmapItems.id, id)).then((rows) => rows[0] ?? null);
  }

  async function projectName(projectId: string | null | undefined): Promise<string | null> {
    if (!projectId) return null;
    return db
      .select({ name: projects.name })
      .from(projects)
      .where(eq(projects.id, projectId))
      .then((rows) => rows[0]?.name ?? null);
  }

  async function assertCompanyRefs(
    companyId: string,
    input: { projectId?: string | null; departmentId?: string | null; dependsOnItemId?: string | null },
    selfId?: string,
  ) {
    if (input.projectId) {
      const row = await db
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.id, input.projectId), eq(projects.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!row) throw unprocessable("The project must belong to this company");
    }
    if (input.departmentId) {
      const row = await db
        .select({ id: departments.id })
        .from(departments)
        .where(and(eq(departments.id, input.departmentId), eq(departments.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!row) throw unprocessable("The department must belong to this company");
    }
    if (input.dependsOnItemId) {
      if (input.dependsOnItemId === selfId) throw unprocessable("An item cannot depend on itself");
      const row = await getRow(input.dependsOnItemId);
      if (!row || row.companyId !== companyId) throw unprocessable("The item it depends on must belong to this company");
    }
  }

  async function summarize(companyId: string, rows: RoadmapRow[]): Promise<RoadmapItemSummary[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const projectIds = Array.from(new Set(rows.map((row) => row.projectId).filter((id): id is string => Boolean(id))));
    const departmentIds = Array.from(new Set(rows.map((row) => row.departmentId).filter((id): id is string => Boolean(id))));
    const [projectRows, departmentRows, linkRows] = await Promise.all([
      projectIds.length
        ? db.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, projectIds))
        : Promise.resolve([] as Array<{ id: string; name: string }>),
      departmentIds.length
        ? db
          .select({ id: departments.id, key: departments.key, name: departments.name, color: departments.color })
          .from(departments)
          .where(inArray(departments.id, departmentIds))
        : Promise.resolve([] as Array<{ id: string; key: string; name: string; color: string | null }>),
      db
        .select({ itemId: roadmapItemIssues.roadmapItemId, issueId: issues.id, status: issues.status })
        .from(roadmapItemIssues)
        .innerJoin(issues, eq(issues.id, roadmapItemIssues.issueId))
        .where(inArray(roadmapItemIssues.roadmapItemId, ids)),
    ]);
    const projectMap = new Map(projectRows.map((row) => [row.id, row]));
    const departmentMap = new Map(departmentRows.map((row) => [row.id, row]));
    const labelNames = await mirroredLabelNames(db, rows.map((row) => row.issueLabelId));
    const pending = await pendingQuestionsByIssue(db, companyId, linkRows.map((row) => row.issueId));
    const campaignIds = rows.filter((row) => row.kind === "campaign").map((row) => row.id);
    const performanceByItem = await performance.summaries("roadmap_item", campaignIds);
    return rows.map((row) => {
      const links = linkRows.filter((link) => link.itemId === row.id);
      const done = links.filter((link) => link.status === "done").length;
      const open = links.filter((link) => !CLOSED_ISSUE_STATUSES.includes(link.status)).length;
      const project = row.projectId ? projectMap.get(row.projectId) : undefined;
      const department = row.departmentId ? departmentMap.get(row.departmentId) : undefined;
      return {
        ...toRoadmapItem(row),
        displayLabel: roadmapDisplayLabel(row, project?.name ?? null, row.issueLabelId ? labelNames.get(row.issueLabelId) ?? null : null),
        project: project ? { id: project.id, name: project.name } : null,
        department: department
          ? { id: department.id, key: department.key, name: department.name, color: department.color ?? null }
          : null,
        issueCounts: { total: links.length, done, open },
        pendingDecisions: links.reduce((sum, link) => sum + (pending.get(link.issueId) ?? 0), 0),
        performance: row.kind === "campaign" ? performanceByItem.get(row.id) ?? null : null,
      };
    });
  }

  /**
   * Fork (release-notes): the company's products for "tasks not in a release":
   * live, shared (not personal) projects that ship releases or that a live
   * room owns.
   */
  async function productProjectIds(companyId: string, releaseProjectIds: string[], onlyProjectId?: string): Promise<string[]> {
    const roomProducts = await db
      .selectDistinct({ id: departmentProjects.projectId })
      .from(departmentProjects)
      .innerJoin(departments, eq(departments.id, departmentProjects.departmentId))
      .where(and(eq(departmentProjects.companyId, companyId), isNull(departments.archivedAt)));
    const candidates = Array.from(new Set([...releaseProjectIds, ...roomProducts.map((row) => row.id)])).filter(
      (id) => !onlyProjectId || id === onlyProjectId,
    );
    if (candidates.length === 0) return [];
    const live = await db
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.companyId, companyId),
          inArray(projects.id, candidates),
          isNull(projects.archivedAt),
          isNull(projects.personalOwnerUserId),
        ),
      );
    return live.map((row) => row.id);
  }

  return {
    getRow,

    async list(
      companyId: string,
      filter: { kind?: RoadmapItemKind; projectId?: string; includeArchived?: boolean } = {},
    ): Promise<RoadmapResponse> {
      const conditions = [eq(roadmapItems.companyId, companyId)];
      if (filter.kind) conditions.push(eq(roadmapItems.kind, filter.kind));
      if (filter.projectId) conditions.push(eq(roadmapItems.projectId, filter.projectId));
      if (!filter.includeArchived) conditions.push(isNull(roadmapItems.archivedAt));
      const rows = await db
        .select()
        .from(roadmapItems)
        .where(and(...conditions))
        .orderBy(asc(roadmapItems.targetDate), asc(roadmapItems.sortOrder), asc(roadmapItems.createdAt));
      const items = await summarize(companyId, rows);

      // Fork (release-notes): open tasks with no release, per product. Products
      // are the projects that ship releases and the projects the company's
      // rooms own, so a product with no release yet is counted too.
      const releaseProjectIds = Array.from(
        new Set(rows.filter((row) => row.kind === "release" && row.projectId).map((row) => row.projectId as string)),
      );
      const productIds = filter.kind === "campaign" ? [] : await productProjectIds(companyId, releaseProjectIds, filter.projectId);
      let unassignedOpenTasks: RoadmapResponse["unassignedOpenTasks"] = [];
      if (productIds.length > 0) {
        const counts = await db
          .select({ projectId: issues.projectId, projectName: projects.name, count: sql<number>`count(*)::int` })
          .from(issues)
          .leftJoin(projects, eq(projects.id, issues.projectId))
          .leftJoin(roadmapItemIssues, and(eq(roadmapItemIssues.issueId, issues.id), eq(roadmapItemIssues.kind, "release")))
          .where(
            and(
              eq(issues.companyId, companyId),
              inArray(issues.projectId, productIds),
              notInArray(issues.status, CLOSED_ISSUE_STATUSES),
              isNull(issues.hiddenAt),
              isNull(roadmapItemIssues.id),
            ),
          )
          .groupBy(issues.projectId, projects.name)
          .orderBy(asc(projects.name));
        unassignedOpenTasks = counts.map((row) => ({
          projectId: row.projectId ?? null,
          projectName: row.projectName ?? null,
          count: Number(row.count),
        }));
      }
      return { companyId, items, unassignedOpenTasks };
    },

    /**
     * A release or campaign with its tasks. `readCondition` is the caller's
     * task privacy filter (`issueReadSqlCondition`): tasks they may not read
     * are left out and only counted (`hiddenIssueCount`), so the route can keep
     * their decision cards out too. Hidden tasks are left out for everyone.
     */
    async detail(
      id: string,
      options: { readCondition?: SQL<boolean> } = {},
    ): Promise<Omit<RoadmapItemDetail, "decisions"> | null> {
      const row = await getRow(id);
      if (!row) return null;
      const [summary] = await summarize(row.companyId, [row]);
      const linkedVisible = and(eq(roadmapItemIssues.roadmapItemId, id), isNull(issues.hiddenAt));
      const issueRows = await db
        .select({
          id: issues.id,
          identifier: issues.identifier,
          title: issues.title,
          status: issues.status,
          priority: issues.priority,
          summary: roadmapItemIssues.summary,
          assigneeAgentName: agents.name,
          updatedAt: issues.updatedAt,
        })
        .from(roadmapItemIssues)
        .innerJoin(issues, eq(issues.id, roadmapItemIssues.issueId))
        .leftJoin(agents, eq(agents.id, issues.assigneeAgentId))
        .where(and(linkedVisible, options.readCondition))
        .orderBy(desc(issues.updatedAt));
      const linkedCount = options.readCondition
        ? await db
          .select({ count: sql<number>`count(*)::int` })
          .from(roadmapItemIssues)
          .innerJoin(issues, eq(issues.id, roadmapItemIssues.issueId))
          .where(linkedVisible)
          .then((rows) => Number(rows[0]?.count ?? 0))
        : issueRows.length;
      // Highest priority first, then open before closed.
      issueRows.sort((a, b) => {
        const ap = PRIORITY_RANK[a.priority] ?? 9;
        const bp = PRIORITY_RANK[b.priority] ?? 9;
        if (ap !== bp) return ap - bp;
        const ac = CLOSED_ISSUE_STATUSES.includes(a.status) ? 1 : 0;
        const bc = CLOSED_ISSUE_STATUSES.includes(b.status) ? 1 : 0;
        return ac - bc;
      });
      const dependsOnRow = row.dependsOnItemId ? await getRow(row.dependsOnItemId) : null;
      const dependentRows = await db
        .select({ id: roadmapItems.id, title: roadmapItems.title, kind: roadmapItems.kind, status: roadmapItems.status })
        .from(roadmapItems)
        .where(and(eq(roadmapItems.dependsOnItemId, id), isNull(roadmapItems.archivedAt)));
      return {
        ...summary!,
        hiddenIssueCount: Math.max(0, linkedCount - issueRows.length),
        issues: issueRows.map((issue) => ({
          id: issue.id,
          identifier: issue.identifier ?? null,
          title: issue.title,
          status: issue.status,
          priority: issue.priority ?? null,
          summary: issue.summary ?? null,
          assigneeAgentName: issue.assigneeAgentName ?? null,
        })),
        dependsOn: dependsOnRow
          ? {
            id: dependsOnRow.id,
            title: dependsOnRow.title,
            kind: dependsOnRow.kind as RoadmapItemKind,
            status: dependsOnRow.status as RoadmapItemStatus,
          }
          : null,
        dependents: dependentRows.map((dependent) => ({
          id: dependent.id,
          title: dependent.title,
          kind: dependent.kind as RoadmapItemKind,
          status: dependent.status as RoadmapItemStatus,
        })),
      };
    },

    async create(
      companyId: string,
      input: CreateRoadmapItem,
      actor: { userId: string | null; agentId: string | null },
    ): Promise<RoadmapRow> {
      await assertCompanyRefs(companyId, input);
      const status = (input.status ?? ROADMAP_DEFAULT_STATUS[input.kind]) as RoadmapItemStatus;
      if (!isRoadmapStatusForKind(input.kind, status)) throw unprocessable(`Unknown status "${status}" for a ${input.kind}`);
      let departmentId = input.departmentId ?? null;
      if (!departmentId && input.projectId) {
        // A release of a product belongs to that product's department.
        const owner = await db
          .select({ departmentId: departments.id })
          .from(departmentProjects)
          .innerJoin(departments, eq(departments.id, departmentProjects.departmentId))
          .where(and(eq(departmentProjects.projectId, input.projectId), isNull(departments.archivedAt)))
          .then((rows) => rows[0] ?? null);
        departmentId = owner?.departmentId ?? null;
      }
      const metadata = { ...(input.metadata ?? {}) };
      let checklist = input.checklist;
      if (!checklist) {
        if (input.kind === "release") {
          const platform = releasePlatformFor(metadata, await projectName(input.projectId));
          metadata.platform = platform;
          checklist = checklistFromTemplate(RELEASE_CHECKLIST_TEMPLATES[platform]);
        } else {
          checklist = checklistFromTemplate(CAMPAIGN_CHECKLIST_TEMPLATE);
        }
      }
      const [row] = await db
        .insert(roadmapItems)
        .values({
          companyId,
          kind: input.kind,
          projectId: input.projectId ?? null,
          departmentId,
          title: input.title,
          label: input.label ?? null,
          status,
          startDate: input.startDate ?? null,
          targetDate: input.targetDate ?? null,
          completedAt: ROADMAP_TERMINAL_STATUSES.includes(status) ? new Date() : null,
          summary: input.summary ?? null,
          notes: input.notes ?? null,
          checklist: checklist as Array<Record<string, unknown>>,
          metadata,
          dependsOnItemId: input.dependsOnItemId ?? null,
          sortOrder: input.sortOrder ?? 0,
          createdByUserId: actor.userId,
          createdByAgentId: actor.agentId,
        })
        .returning();
      // Fork (release-work): a new release gets its label ("Securezone iOS 5.0.9").
      const issueLabelId = await releaseLabelsService(db).afterReleaseSaved(row!, {
        syncTasks: false,
        actor: currentReleaseActor() ?? releaseActorFromRefs(actor),
      });
      return { ...row!, issueLabelId };
    },

    async update(row: RoadmapRow, input: UpdateRoadmapItem): Promise<RoadmapRow> {
      await assertCompanyRefs(row.companyId, input, row.id);
      const kind = row.kind as RoadmapItemKind;
      const patch: Partial<typeof roadmapItems.$inferInsert> = { updatedAt: new Date() };
      if (input.status !== undefined) {
        if (!isRoadmapStatusForKind(kind, input.status)) throw unprocessable(`Unknown status "${input.status}" for a ${kind}`);
        patch.status = input.status;
        const terminal = ROADMAP_TERMINAL_STATUSES.includes(input.status);
        if (terminal && !row.completedAt) patch.completedAt = new Date();
        if (!terminal) patch.completedAt = null;
      }
      if (input.title !== undefined) patch.title = input.title;
      if (input.projectId !== undefined) patch.projectId = input.projectId;
      if (input.departmentId !== undefined) patch.departmentId = input.departmentId;
      if (input.label !== undefined) patch.label = input.label;
      if (input.startDate !== undefined) patch.startDate = input.startDate;
      if (input.targetDate !== undefined) patch.targetDate = input.targetDate;
      if (input.summary !== undefined) patch.summary = input.summary;
      if (input.notes !== undefined) patch.notes = input.notes;
      if (input.checklist !== undefined) patch.checklist = input.checklist as Array<Record<string, unknown>>;
      // Fork (release-work): metadata is merged, so a patch never drops the platform the
      // release label ("Securezone iOS 5.0.9") and the store note limits read.
      if (input.metadata !== undefined) {
        patch.metadata = { ...((row.metadata as Record<string, unknown> | null) ?? {}), ...input.metadata };
      }
      if (input.dependsOnItemId !== undefined) patch.dependsOnItemId = input.dependsOnItemId;
      if (input.sortOrder !== undefined) patch.sortOrder = input.sortOrder;
      if (input.archived !== undefined) patch.archivedAt = input.archived ? new Date() : null;
      const [updated] = await db.update(roadmapItems).set(patch).where(eq(roadmapItems.id, row.id)).returning();
      // Fork (release-work): the release label follows a renamed release and relabels its tasks.
      const issueLabelId = await releaseLabelsService(db).afterReleaseSaved(updated!, { syncTasks: true });
      return { ...updated!, issueLabelId };
    },

    /**
     * Puts a task into a release or a campaign (one of each) with a short
     * summary of what it does there, or takes it out.
     */
    async setIssueItem(
      issue: { id: string; companyId: string },
      kind: RoadmapItemKind,
      itemId: string | null,
      summary?: string | null,
      // Fork (release-work): who links the task (else the request's actor, else the system).
      actor?: ReleaseActivityActor | null,
    ) {
      if (itemId) {
        const item = await getRow(itemId);
        if (!item || item.companyId !== issue.companyId) throw notFound("Roadmap item not found");
        if (item.kind !== kind) throw unprocessable(`That item is a ${item.kind}, not a ${kind}`);
        if (item.archivedAt) throw unprocessable("That item is archived");
      }
      // Fork (release-work): a blocked task and an unfinished task it waits for never
      // meet in one release (422 release_wait_is_not_blocked), from either side.
      if (kind === "release" && itemId) {
        await issueWaitService(db).checkReleaseLink({ issueId: issue.id, companyId: issue.companyId, roadmapItemId: itemId });
      }
      let previousItemId: string | null = null; // Fork (release-work)
      await db.transaction(async (tx) => {
        const existing = await tx
          .select()
          .from(roadmapItemIssues)
          .where(and(eq(roadmapItemIssues.issueId, issue.id), eq(roadmapItemIssues.kind, kind)))
          .then((rows) => rows[0] ?? null);
        previousItemId = existing?.roadmapItemId ?? null;
        if (existing && itemId && existing.roadmapItemId === itemId) {
          if (summary !== undefined) {
            await tx.update(roadmapItemIssues).set({ summary }).where(eq(roadmapItemIssues.id, existing.id));
          }
          return;
        }
        if (existing) await tx.delete(roadmapItemIssues).where(eq(roadmapItemIssues.id, existing.id));
        if (itemId) {
          await tx.insert(roadmapItemIssues).values({
            companyId: issue.companyId,
            roadmapItemId: itemId,
            issueId: issue.id,
            kind,
            summary: summary ?? existing?.summary ?? null,
          });
        }
      });
      // Fork (release-work): link adds the release label, a move swaps it (and is
      // recorded "5.0.8 → 5.0.9"), unlink removes it; a re-link repairs a lost label.
      if (kind === "release") {
        await releaseLabelsService(db).afterIssueRelinked({
          issueId: issue.id,
          companyId: issue.companyId,
          fromItemId: previousItemId,
          toItemId: itemId,
          actor,
        });
      }
    },

    async itemsOfIssue(issueId: string) {
      return db
        .select({
          kind: roadmapItemIssues.kind,
          id: roadmapItems.id,
          title: roadmapItems.title,
          label: roadmapItems.label,
          status: roadmapItems.status,
          summary: roadmapItemIssues.summary,
        })
        .from(roadmapItemIssues)
        .innerJoin(roadmapItems, eq(roadmapItems.id, roadmapItemIssues.roadmapItemId))
        .where(eq(roadmapItemIssues.issueId, issueId));
    },
  };
}
