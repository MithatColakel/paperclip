import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  jsonb,
  date,
  doublePrecision,
  boolean,
  index,
  uniqueIndex,
  unique,
  check,
  foreignKey,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { companies } from "./companies.js";
import { agents } from "./agents.js";
import { projects } from "./projects.js";
import { issues } from "./issues.js";
import { labels } from "./labels.js";
import { departments } from "./departments.js";

/**
 * Fork: roadmap items. A `release` is a product version (Securezone iOS 5.0.8);
 * a `campaign` is a marketing initiative (Black Friday 2026). Both group tasks,
 * move through their own status list and carry a checklist.
 */
export const roadmapItems = pgTable(
  "roadmap_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    departmentId: uuid("department_id").references(() => departments.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    label: text("label"),
    status: text("status").notNull(),
    startDate: date("start_date"),
    targetDate: date("target_date"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    summary: text("summary"),
    notes: text("notes"),
    checklist: jsonb("checklist").$type<Array<Record<string, unknown>>>().notNull().default(sql`'[]'::jsonb`),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    dependsOnItemId: uuid("depends_on_item_id").references((): AnyPgColumn => roadmapItems.id, {
      onDelete: "set null",
    }),
    sortOrder: integer("sort_order").notNull().default(0),
    /**
     * Releases: the issue label that mirrors this release ("Securezone iOS
     * 5.0.9") so the task list, task page and label filter show it. The
     * roadmap link (roadmap_item_issues) stays the source; the label and its
     * issue_labels rows are updated from it. The label must be in the same
     * company (checked by the service). One label mirrors at most one item.
     */
    issueLabelId: uuid("issue_label_id").references(() => labels.id, { onDelete: "set null" }),
    createdByUserId: text("created_by_user_id"),
    createdByAgentId: uuid("created_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyKindIdx: index("roadmap_items_company_kind_idx").on(table.companyId, table.kind, table.targetDate),
    companyProjectIdx: index("roadmap_items_company_project_idx").on(table.companyId, table.projectId),
    issueLabelUniqueIdx: uniqueIndex("roadmap_items_issue_label_unique_idx")
      .on(table.issueLabelId)
      .where(sql`${table.issueLabelId} is not null`),
    // Target of company-checked foreign keys (roadmap_release_notes).
    companyIdUq: unique("roadmap_items_company_id_uq").on(table.companyId, table.id),
  }),
);

/** A task belongs to at most one release and at most one campaign. */
export const roadmapItemIssues = pgTable(
  "roadmap_item_issues",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    roadmapItemId: uuid("roadmap_item_id").notNull().references(() => roadmapItems.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id").notNull().references(() => issues.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    /** What this task does in the release or campaign, in one or two plain sentences. */
    summary: text("summary"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    issueKindUniqueIdx: uniqueIndex("roadmap_item_issues_issue_kind_unique_idx").on(table.issueId, table.kind),
    itemIdx: index("roadmap_item_issues_item_idx").on(table.roadmapItemId),
  }),
);

/**
 * A video, picture or copy piece in production. The work itself is its task;
 * this row adds where the request came from (a campaign or a release, and the
 * requesting room), the brief, and the production stage.
 */
export const creativeItems = pgTable(
  "creative_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id").notNull().references(() => issues.id, { onDelete: "cascade" }),
    /** `creative` (marketing video, picture, copy) or `design` (a product screen proposal). */
    kind: text("kind").notNull().default("creative"),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    sourceItemId: uuid("source_item_id").references(() => roadmapItems.id, { onDelete: "set null" }),
    requestedByDepartmentId: uuid("requested_by_department_id").references(() => departments.id, {
      onDelete: "set null",
    }),
    brief: jsonb("brief").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    stage: text("stage").notNull(),
    format: text("format"),
    channel: text("channel"),
    dueDate: date("due_date"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    notes: text("notes"),
    /**
     * Fork (design revisions, plan §7.14): the product screen a design
     * proposal changes. Every proposal of a screen stays linked, so the
     * screen lists all of their revisions; at most one is open at a time
     * (creative_items_open_screen_proposal_uq). Design pieces only.
     */
    designScreenId: uuid("design_screen_id").references((): AnyPgColumn => designScreens.id, { onDelete: "set null" }),
    /**
     * Fork (design revisions, plan §7.12): the build task the approval of a
     * design opened for the product's builder. Set once, so approving twice
     * opens one task.
     */
    buildIssueId: uuid("build_issue_id").references(() => issues.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    issueUniqueIdx: uniqueIndex("creative_items_issue_unique_idx").on(table.issueId),
    companyStageIdx: index("creative_items_company_stage_idx").on(table.companyId, table.kind, table.stage),
    sourceIdx: index("creative_items_source_idx").on(table.sourceItemId),
    designScreenIdx: index("creative_items_design_screen_idx").on(table.designScreenId, table.createdAt),
    // One open proposal per screen: a screen comment finds it or opens it (409 design_proposal_open on a race).
    openScreenProposalUq: uniqueIndex("creative_items_open_screen_proposal_uq")
      .on(table.designScreenId)
      .where(sql`${table.designScreenId} is not null and ${table.stage} in ('brief','script','draft','revision')`),
    designScreenKindCheck: check(
      "creative_items_design_screen_kind_chk",
      sql`${table.designScreenId} is null or ${table.kind} = 'design'`,
    ),
  }),
);

/** One version of a creative piece or design proposal (v1, v2, ...) and the file it shows. */
export const creativeVersions = pgTable(
  "creative_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    creativeItemId: uuid("creative_item_id").notNull().references(() => creativeItems.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    attachmentId: uuid("attachment_id"),
    stage: text("stage").notNull(),
    note: text("note"),
    createdByAgentId: uuid("created_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    createdByUserId: text("created_by_user_id"),
    /**
     * The decision card that asks the deciders about this version. Its answer
     * is the version's verdict, so there is one decision path, not two.
     */
    decisionInteractionId: uuid("decision_interaction_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    itemVersionUniqueIdx: uniqueIndex("creative_versions_item_version_unique_idx").on(
      table.creativeItemId,
      table.versionNumber,
    ),
  }),
);

/**
 * Fork (creative sets, owner 2026-12-04): the pictures of one version when it
 * is a set (an App Store screenshot set: one picture per slot and language).
 * The version's own `attachmentId` stays its cover (the first picture). Each
 * picture carries the deciders' own look at it (`ok` or `fix`), so a change
 * request names the pictures to redo; an `ok` picture that comes back
 * unchanged in the next version keeps its `ok` (`verdictCarried`).
 */
export const creativeVersionMedia = pgTable(
  "creative_version_media",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    versionId: uuid("version_id").notNull().references(() => creativeVersions.id, { onDelete: "cascade" }),
    /** An attachment of the piece's task. */
    attachmentId: uuid("attachment_id").notNull(),
    /** Order in the set, from 0. */
    position: integer("position").notNull(),
    /** Short name of the slot ("1", "Tek dokunuş"). */
    label: text("label"),
    /** Store language of the picture (`en-GB`, `he`, `ar-SA`). */
    locale: text("locale"),
    /** Device size the picture is for (`iphone-6.9`, `ipad-13`, `mac`). */
    device: text("device"),
    /** One line: what the picture shows and where its app screen comes from. */
    caption: text("caption"),
    /** The deciders' look at this picture: `ok`, `fix`, or null (not looked at). */
    verdict: text("verdict"),
    verdictByUserId: text("verdict_by_user_id"),
    verdictAt: timestamp("verdict_at", { withTimezone: true }),
    /** True when `ok` came from the previous version's same picture. */
    verdictCarried: boolean("verdict_carried").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    versionPositionUq: uniqueIndex("creative_version_media_version_position_uq").on(table.versionId, table.position),
    versionAttachmentUq: uniqueIndex("creative_version_media_version_attachment_uq").on(
      table.versionId,
      table.attachmentId,
    ),
    verdictCheck: check(
      "creative_version_media_verdict_chk",
      sql`${table.verdict} is null or ${table.verdict} in ('ok', 'fix')`,
    ),
  }),
);

/** Comments on a creative piece or one of its versions; anyone may comment, deciders decide. */
export const creativeComments = pgTable(
  "creative_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    creativeItemId: uuid("creative_item_id").notNull().references(() => creativeItems.id, { onDelete: "cascade" }),
    versionId: uuid("version_id").references(() => creativeVersions.id, { onDelete: "set null" }),
    /** Fork (creative sets): the picture of a set the comment is about (its pin is on that picture). */
    mediaId: uuid("media_id").references((): AnyPgColumn => creativeVersionMedia.id, { onDelete: "set null" }),
    authorUserId: text("author_user_id"),
    authorAgentId: uuid("author_agent_id").references(() => agents.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    /** Second of the video the comment points at, when it points at one. */
    mediaTimeSec: integer("media_time_sec"),
    /** Point on the picture (0..1 from the left and from the top) the comment points at. */
    pinX: doublePrecision("pin_x"),
    pinY: doublePrecision("pin_y"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    itemIdx: index("creative_comments_item_idx").on(table.creativeItemId, table.createdAt),
  }),
);

/**
 * Performance numbers of a campaign or a creative piece for one period
 * (installs, trials, trial-to-paid, spend...), each with an optional target.
 */
export const performanceMetrics = pgTable(
  "performance_metrics",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    subjectKind: text("subject_kind").notNull(),
    subjectId: uuid("subject_id").notNull(),
    metricKey: text("metric_key").notNull(),
    label: text("label").notNull(),
    value: doublePrecision("value").notNull(),
    target: doublePrecision("target"),
    unit: text("unit"),
    betterWhen: text("better_when").notNull().default("higher"),
    periodStart: date("period_start"),
    periodEnd: date("period_end"),
    source: text("source"),
    recordedByAgentId: uuid("recorded_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    recordedByUserId: text("recorded_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    subjectIdx: index("performance_metrics_subject_idx").on(table.subjectKind, table.subjectId, table.periodEnd),
    companyIdx: index("performance_metrics_company_idx").on(table.companyId, table.createdAt),
  }),
);

/**
 * The live design of a product: one row per screen (Home, Paywall, Settings...),
 * the picture of its current approved version, and the proposal that last
 * changed it. Designers keep it current; people comment on it from Paperclip.
 */
export const designScreens = pgTable(
  "design_screens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    area: text("area").notNull(),
    name: text("name").notNull(),
    platform: text("platform"),
    status: text("status").notNull().default("live"),
    currentAttachmentId: uuid("current_attachment_id"),
    currentVersionLabel: text("current_version_label"),
    lastProposalItemId: uuid("last_proposal_item_id").references(() => creativeItems.id, { onDelete: "set null" }),
    sourceUrl: text("source_url"),
    notes: text("notes"),
    sortOrder: integer("sort_order").notNull().default(0),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    projectAreaIdx: index("design_screens_project_area_idx").on(table.projectId, table.area, table.sortOrder),
    projectNameUniqueIdx: uniqueIndex("design_screens_project_name_unique_idx").on(
      table.projectId,
      table.area,
      table.name,
    ),
  }),
);

/**
 * Fork (design revisions, plan §7.12, §7.14): who works on a product's
 * design. A screen comment wakes the designer; an approved design goes
 * straight to the builder; the decision type routes the revision cards
 * (`design` to the creative room, `technical` for internal panels). The
 * coordinator who approves the build before release is derived from the
 * rooms, not stored. One row per product.
 */
export const projectDesignRoles = pgTable(
  "project_design_roles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").notNull().unique().references(() => projects.id, { onDelete: "cascade" }),
    designerAgentId: uuid("designer_agent_id").references(() => agents.id, { onDelete: "set null" }),
    builderAgentId: uuid("builder_agent_id").references(() => agents.id, { onDelete: "set null" }),
    /** design | technical */
    decisionCategory: text("decision_category").notNull().default("design"),
    designSiteUrl: text("design_site_url"),
    updatedByUserId: text("updated_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyIdx: index("project_design_roles_company_idx").on(table.companyId),
    decisionCategoryCheck: check(
      "project_design_roles_decision_category_check",
      sql`${table.decisionCategory} in ('design','technical')`,
    ),
  }),
);

/**
 * Notes of a release, drafted from its tasks' one-line summaries: one
 * `internal` note (what changed, for whom, task links, known risks; locale '')
 * and one `store` "What's New" text per store language (locale 'tr', 'en-US',
 * 'ar', ...). Deciders approve the store text before submission; after the
 * release the notes stay as the product's version history.
 */
export const roadmapReleaseNotes = pgTable(
  "roadmap_release_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    /** The release; it must be in the row's company (roadmap_release_notes_item_company_fk). */
    roadmapItemId: uuid("roadmap_item_id").notNull(),
    /** internal | store */
    kind: text("kind").notNull(),
    /**
     * '' for the internal note; the store language code for a store note, in
     * canonical case ('tr', 'en-US', 'zh-Hans', 'es-419';
     * RELEASE_NOTE_STORE_LOCALE_PATTERN), so one language has one row.
     */
    locale: text("locale").notNull().default(""),
    body: text("body").notNull().default(""),
    /** draft | approved */
    status: text("status").notNull().default("draft"),
    /** When the body was last drafted from the tasks' summaries. */
    generatedAt: timestamp("generated_at", { withTimezone: true }),
    approvedByUserId: text("approved_by_user_id"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdByUserId: text("created_by_user_id"),
    createdByAgentId: uuid("created_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    updatedByUserId: text("updated_by_user_id"),
    updatedByAgentId: uuid("updated_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    // The release must belong to the row's company; deleting the release deletes its notes.
    itemFk: foreignKey({
      name: "roadmap_release_notes_item_company_fk",
      columns: [table.companyId, table.roadmapItemId],
      foreignColumns: [roadmapItems.companyId, roadmapItems.id],
    }).onDelete("cascade"),
    // Leads with roadmap_item_id, so it also serves the per-release lookups.
    itemKindLocaleUniqueIdx: uniqueIndex("roadmap_release_notes_item_kind_locale_unique_idx").on(
      table.roadmapItemId,
      table.kind,
      table.locale,
    ),
    companyIdx: index("roadmap_release_notes_company_idx").on(table.companyId),
    kindCheck: check("roadmap_release_notes_kind_check", sql`${table.kind} in ('internal','store')`),
    statusCheck: check("roadmap_release_notes_status_check", sql`${table.status} in ('draft','approved')`),
    // One internal note per release (locale ''); every store note names its
    // language in canonical case (RELEASE_NOTE_STORE_LOCALE_PATTERN).
    localeCheck: check(
      "roadmap_release_notes_locale_check",
      sql`(${table.kind} = 'internal' and ${table.locale} = '') or (${table.kind} = 'store' and ${table.locale} ~ '^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$')`,
    ),
  }),
);
