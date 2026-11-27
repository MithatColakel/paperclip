CREATE TABLE "decision_routes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"issue_id" uuid,
	"department_id" uuid,
	"category" text,
	"card" jsonb,
	"urgency" text DEFAULT 'normal' NOT NULL,
	"deadline_at" timestamp with time zone,
	"decider_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"escalation_level" integer DEFAULT 0 NOT NULL,
	"escalated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "department_agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"department_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "department_decision_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"department_id" uuid NOT NULL,
	"category" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "department_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"department_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "department_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"department_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "department_standing_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"department_id" uuid NOT NULL,
	"body" text NOT NULL,
	"created_by_user_id" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "departments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"color" text,
	"lead_agent_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creative_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"creative_item_id" uuid NOT NULL,
	"version_id" uuid,
	"author_user_id" text,
	"author_agent_id" uuid,
	"body" text NOT NULL,
	"media_time_sec" integer,
	"pin_x" double precision,
	"pin_y" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creative_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"kind" text DEFAULT 'creative' NOT NULL,
	"project_id" uuid,
	"source_item_id" uuid,
	"requested_by_department_id" uuid,
	"brief" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"stage" text NOT NULL,
	"format" text,
	"channel" text,
	"due_date" date,
	"published_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creative_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"creative_item_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"attachment_id" uuid,
	"stage" text NOT NULL,
	"note" text,
	"created_by_agent_id" uuid,
	"created_by_user_id" text,
	"decision_interaction_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "design_screens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"area" text NOT NULL,
	"name" text NOT NULL,
	"platform" text,
	"status" text DEFAULT 'live' NOT NULL,
	"current_attachment_id" uuid,
	"current_version_label" text,
	"last_proposal_item_id" uuid,
	"source_url" text,
	"notes" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "performance_metrics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"metric_key" text NOT NULL,
	"label" text NOT NULL,
	"value" double precision NOT NULL,
	"target" double precision,
	"unit" text,
	"better_when" text DEFAULT 'higher' NOT NULL,
	"period_start" date,
	"period_end" date,
	"source" text,
	"recorded_by_agent_id" uuid,
	"recorded_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "roadmap_item_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"roadmap_item_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"summary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "roadmap_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"project_id" uuid,
	"department_id" uuid,
	"title" text NOT NULL,
	"label" text,
	"status" text NOT NULL,
	"start_date" date,
	"target_date" date,
	"completed_at" timestamp with time zone,
	"summary" text,
	"notes" text,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"depends_on_item_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_by_user_id" text,
	"created_by_agent_id" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "decision_routes" ADD CONSTRAINT "decision_routes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_routes" ADD CONSTRAINT "decision_routes_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_agents" ADD CONSTRAINT "department_agents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_agents" ADD CONSTRAINT "department_agents_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_agents" ADD CONSTRAINT "department_agents_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_decision_categories" ADD CONSTRAINT "department_decision_categories_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_decision_categories" ADD CONSTRAINT "department_decision_categories_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_members" ADD CONSTRAINT "department_members_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_members" ADD CONSTRAINT "department_members_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_members" ADD CONSTRAINT "department_members_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_projects" ADD CONSTRAINT "department_projects_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_projects" ADD CONSTRAINT "department_projects_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_projects" ADD CONSTRAINT "department_projects_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_standing_rules" ADD CONSTRAINT "department_standing_rules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_standing_rules" ADD CONSTRAINT "department_standing_rules_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_lead_agent_id_agents_id_fk" FOREIGN KEY ("lead_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_comments" ADD CONSTRAINT "creative_comments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_comments" ADD CONSTRAINT "creative_comments_creative_item_id_creative_items_id_fk" FOREIGN KEY ("creative_item_id") REFERENCES "public"."creative_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_comments" ADD CONSTRAINT "creative_comments_version_id_creative_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."creative_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_comments" ADD CONSTRAINT "creative_comments_author_agent_id_agents_id_fk" FOREIGN KEY ("author_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_items" ADD CONSTRAINT "creative_items_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_items" ADD CONSTRAINT "creative_items_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_items" ADD CONSTRAINT "creative_items_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_items" ADD CONSTRAINT "creative_items_source_item_id_roadmap_items_id_fk" FOREIGN KEY ("source_item_id") REFERENCES "public"."roadmap_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_items" ADD CONSTRAINT "creative_items_requested_by_department_id_departments_id_fk" FOREIGN KEY ("requested_by_department_id") REFERENCES "public"."departments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_versions" ADD CONSTRAINT "creative_versions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_versions" ADD CONSTRAINT "creative_versions_creative_item_id_creative_items_id_fk" FOREIGN KEY ("creative_item_id") REFERENCES "public"."creative_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_versions" ADD CONSTRAINT "creative_versions_created_by_agent_id_agents_id_fk" FOREIGN KEY ("created_by_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_screens" ADD CONSTRAINT "design_screens_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_screens" ADD CONSTRAINT "design_screens_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_screens" ADD CONSTRAINT "design_screens_last_proposal_item_id_creative_items_id_fk" FOREIGN KEY ("last_proposal_item_id") REFERENCES "public"."creative_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_metrics" ADD CONSTRAINT "performance_metrics_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "performance_metrics" ADD CONSTRAINT "performance_metrics_recorded_by_agent_id_agents_id_fk" FOREIGN KEY ("recorded_by_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roadmap_item_issues" ADD CONSTRAINT "roadmap_item_issues_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roadmap_item_issues" ADD CONSTRAINT "roadmap_item_issues_roadmap_item_id_roadmap_items_id_fk" FOREIGN KEY ("roadmap_item_id") REFERENCES "public"."roadmap_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roadmap_item_issues" ADD CONSTRAINT "roadmap_item_issues_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roadmap_items" ADD CONSTRAINT "roadmap_items_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roadmap_items" ADD CONSTRAINT "roadmap_items_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roadmap_items" ADD CONSTRAINT "roadmap_items_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roadmap_items" ADD CONSTRAINT "roadmap_items_depends_on_item_id_roadmap_items_id_fk" FOREIGN KEY ("depends_on_item_id") REFERENCES "public"."roadmap_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roadmap_items" ADD CONSTRAINT "roadmap_items_created_by_agent_id_agents_id_fk" FOREIGN KEY ("created_by_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "decision_routes_subject_unique_idx" ON "decision_routes" USING btree ("subject_kind","subject_id");--> statement-breakpoint
CREATE INDEX "decision_routes_company_deadline_idx" ON "decision_routes" USING btree ("company_id","deadline_at");--> statement-breakpoint
CREATE INDEX "decision_routes_company_department_idx" ON "decision_routes" USING btree ("company_id","department_id");--> statement-breakpoint
CREATE UNIQUE INDEX "department_agents_agent_unique_idx" ON "department_agents" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "department_agents_department_idx" ON "department_agents" USING btree ("department_id");--> statement-breakpoint
CREATE UNIQUE INDEX "department_decision_categories_company_category_unique_idx" ON "department_decision_categories" USING btree ("company_id","category");--> statement-breakpoint
CREATE UNIQUE INDEX "department_members_department_user_unique_idx" ON "department_members" USING btree ("department_id","user_id");--> statement-breakpoint
CREATE INDEX "department_members_company_user_idx" ON "department_members" USING btree ("company_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "department_projects_project_unique_idx" ON "department_projects" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "department_projects_department_idx" ON "department_projects" USING btree ("department_id");--> statement-breakpoint
CREATE INDEX "department_standing_rules_department_idx" ON "department_standing_rules" USING btree ("department_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "departments_company_key_unique_idx" ON "departments" USING btree ("company_id","key");--> statement-breakpoint
CREATE INDEX "departments_company_sort_idx" ON "departments" USING btree ("company_id","sort_order");--> statement-breakpoint
CREATE INDEX "creative_comments_item_idx" ON "creative_comments" USING btree ("creative_item_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "creative_items_issue_unique_idx" ON "creative_items" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "creative_items_company_stage_idx" ON "creative_items" USING btree ("company_id","kind","stage");--> statement-breakpoint
CREATE INDEX "creative_items_source_idx" ON "creative_items" USING btree ("source_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "creative_versions_item_version_unique_idx" ON "creative_versions" USING btree ("creative_item_id","version_number");--> statement-breakpoint
CREATE INDEX "design_screens_project_area_idx" ON "design_screens" USING btree ("project_id","area","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "design_screens_project_name_unique_idx" ON "design_screens" USING btree ("project_id","area","name");--> statement-breakpoint
CREATE INDEX "performance_metrics_subject_idx" ON "performance_metrics" USING btree ("subject_kind","subject_id","period_end");--> statement-breakpoint
CREATE INDEX "performance_metrics_company_idx" ON "performance_metrics" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "roadmap_item_issues_issue_kind_unique_idx" ON "roadmap_item_issues" USING btree ("issue_id","kind");--> statement-breakpoint
CREATE INDEX "roadmap_item_issues_item_idx" ON "roadmap_item_issues" USING btree ("roadmap_item_id");--> statement-breakpoint
CREATE INDEX "roadmap_items_company_kind_idx" ON "roadmap_items" USING btree ("company_id","kind","target_date");--> statement-breakpoint
CREATE INDEX "roadmap_items_company_project_idx" ON "roadmap_items" USING btree ("company_id","project_id");