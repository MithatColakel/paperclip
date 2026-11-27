/**
 * Fork: the live design of each product (its screens and their current
 * approved picture) and the open design proposals, so people can follow a
 * product's design and suggest corrections from Paperclip.
 */
import { and, asc, eq, inArray, isNull, notInArray, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { creativeItems, designScreens, issueAttachments, issues, projects } from "@paperclipai/db";
import type {
  CreateDesignScreen,
  CreativeStage,
  DesignScreen,
  DesignScreenStatus,
  DesignScreensResponse,
  UpdateDesignScreen,
} from "@paperclipai/shared";
import { unprocessable } from "../../errors.js";
import { creativeService } from "./creative.js";

type ScreenRow = typeof designScreens.$inferSelect;

const CLOSED_STAGES = ["finished", "cancelled", "stopped"];

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function designScreenService(db: Db) {
  const creative = creativeService(db);

  async function getRow(id: string): Promise<ScreenRow | null> {
    return db.select().from(designScreens).where(eq(designScreens.id, id)).then((rows) => rows[0] ?? null);
  }

  async function assertRefs(
    companyId: string,
    input: { projectId?: string; currentAttachmentId?: string | null; lastProposalItemId?: string | null },
  ) {
    if (input.projectId) {
      const row = await db
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.id, input.projectId), eq(projects.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!row) throw unprocessable("projectId must name a project of this company");
    }
    if (input.currentAttachmentId) {
      const row = await db
        .select({ id: issueAttachments.id })
        .from(issueAttachments)
        .where(and(eq(issueAttachments.id, input.currentAttachmentId), eq(issueAttachments.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!row) throw unprocessable("currentAttachmentId must be an attachment in this company");
    }
    if (input.lastProposalItemId) {
      const row = await db
        .select({ id: creativeItems.id, kind: creativeItems.kind })
        .from(creativeItems)
        .where(and(eq(creativeItems.id, input.lastProposalItemId), eq(creativeItems.companyId, companyId)))
        .then((rows) => rows[0] ?? null);
      if (!row || row.kind !== "design") throw unprocessable("lastProposalItemId must name a design proposal of this company");
    }
  }

  /**
   * `readCondition` is the reader's task privacy filter: a screen whose last
   * proposal is a task they may not read shows no proposal.
   */
  async function toScreens(rows: ScreenRow[], readCondition?: SQL<boolean>): Promise<DesignScreen[]> {
    const proposalIds = rows.map((row) => row.lastProposalItemId).filter((id): id is string => Boolean(id));
    const proposals = proposalIds.length
      ? await db
        .select({ id: creativeItems.id, issueId: creativeItems.issueId, stage: creativeItems.stage, title: issues.title })
        .from(creativeItems)
        .innerJoin(issues, eq(issues.id, creativeItems.issueId))
        .where(and(eq(creativeItems.kind, "design"), inArray(creativeItems.id, proposalIds), readCondition))
      : [];
    const proposalMap = new Map(proposals.map((row) => [row.id, row]));
    return rows.map((row) => {
      const proposal = row.lastProposalItemId ? proposalMap.get(row.lastProposalItemId) : undefined;
      return {
        id: row.id,
        companyId: row.companyId,
        projectId: row.projectId,
        area: row.area,
        name: row.name,
        platform: row.platform ?? null,
        status: row.status as DesignScreenStatus,
        current: row.currentAttachmentId
          ? {
            attachmentId: row.currentAttachmentId,
            url: `/api/attachments/${row.currentAttachmentId}/content`,
            versionLabel: row.currentVersionLabel ?? null,
          }
          : null,
        lastProposal: proposal
          ? { id: proposal.id, issueId: proposal.issueId, title: proposal.title, stage: proposal.stage as CreativeStage }
          : null,
        sourceUrl: row.sourceUrl ?? null,
        notes: row.notes ?? null,
        sortOrder: row.sortOrder,
        updatedAt: toIso(row.updatedAt)!,
      };
    });
  }

  return {
    getRow,

    /** A product's screens and open design proposals; tasks `readCondition` hides are left out. */
    async list(
      project: { id: string; companyId: string },
      options: { readCondition?: SQL<boolean> } = {},
    ): Promise<DesignScreensResponse> {
      const rows = await db
        .select()
        .from(designScreens)
        .where(and(eq(designScreens.projectId, project.id), isNull(designScreens.archivedAt)))
        .orderBy(asc(designScreens.area), asc(designScreens.sortOrder), asc(designScreens.name));
      const proposalRows = await db
        .select()
        .from(creativeItems)
        .where(
          and(
            eq(creativeItems.companyId, project.companyId),
            eq(creativeItems.projectId, project.id),
            eq(creativeItems.kind, "design"),
            notInArray(creativeItems.stage, CLOSED_STAGES),
          ),
        );
      return {
        projectId: project.id,
        screens: await toScreens(rows, options.readCondition),
        proposals: await creative.summarize(project.companyId, proposalRows, { readCondition: options.readCondition }),
      };
    },

    async create(companyId: string, input: CreateDesignScreen): Promise<DesignScreen> {
      await assertRefs(companyId, input);
      const [row] = await db
        .insert(designScreens)
        .values({
          companyId,
          projectId: input.projectId,
          area: input.area,
          name: input.name,
          platform: input.platform ?? null,
          status: input.status ?? "live",
          currentAttachmentId: input.currentAttachmentId ?? null,
          currentVersionLabel: input.currentVersionLabel ?? null,
          lastProposalItemId: input.lastProposalItemId ?? null,
          sourceUrl: input.sourceUrl ?? null,
          notes: input.notes ?? null,
          sortOrder: input.sortOrder ?? 0,
        })
        .onConflictDoNothing()
        .returning();
      if (!row) throw unprocessable("A screen with this area and name already exists in this product");
      const [screen] = await toScreens([row]);
      return screen!;
    },

    async update(row: ScreenRow, input: UpdateDesignScreen): Promise<DesignScreen> {
      await assertRefs(row.companyId, input);
      const patch: Partial<typeof designScreens.$inferInsert> = { updatedAt: new Date() };
      if (input.area !== undefined) patch.area = input.area;
      if (input.name !== undefined) patch.name = input.name;
      if (input.platform !== undefined) patch.platform = input.platform;
      if (input.status !== undefined) patch.status = input.status;
      if (input.currentAttachmentId !== undefined) patch.currentAttachmentId = input.currentAttachmentId;
      if (input.currentVersionLabel !== undefined) patch.currentVersionLabel = input.currentVersionLabel;
      if (input.lastProposalItemId !== undefined) patch.lastProposalItemId = input.lastProposalItemId;
      if (input.sourceUrl !== undefined) patch.sourceUrl = input.sourceUrl;
      if (input.notes !== undefined) patch.notes = input.notes;
      if (input.sortOrder !== undefined) patch.sortOrder = input.sortOrder;
      if (input.archived !== undefined) patch.archivedAt = input.archived ? new Date() : null;
      const [updated] = await db.update(designScreens).set(patch).where(eq(designScreens.id, row.id)).returning();
      const [screen] = await toScreens([updated!]);
      return screen!;
    },
  };
}
