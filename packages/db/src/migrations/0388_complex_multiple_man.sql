CREATE TABLE "project_design_roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"designer_agent_id" uuid,
	"builder_agent_id" uuid,
	"decision_category" text DEFAULT 'design' NOT NULL,
	"design_site_url" text,
	"updated_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_design_roles_project_id_unique" UNIQUE("project_id"),
	CONSTRAINT "project_design_roles_decision_category_check" CHECK ("project_design_roles"."decision_category" in ('design','technical'))
);
--> statement-breakpoint
ALTER TABLE "creative_items" ADD COLUMN "design_screen_id" uuid;--> statement-breakpoint
ALTER TABLE "creative_items" ADD COLUMN "build_issue_id" uuid;--> statement-breakpoint
ALTER TABLE "project_design_roles" ADD CONSTRAINT "project_design_roles_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_design_roles" ADD CONSTRAINT "project_design_roles_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_design_roles" ADD CONSTRAINT "project_design_roles_designer_agent_id_agents_id_fk" FOREIGN KEY ("designer_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_design_roles" ADD CONSTRAINT "project_design_roles_builder_agent_id_agents_id_fk" FOREIGN KEY ("builder_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_design_roles_company_idx" ON "project_design_roles" USING btree ("company_id");--> statement-breakpoint
ALTER TABLE "creative_items" ADD CONSTRAINT "creative_items_design_screen_id_design_screens_id_fk" FOREIGN KEY ("design_screen_id") REFERENCES "public"."design_screens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_items" ADD CONSTRAINT "creative_items_build_issue_id_issues_id_fk" FOREIGN KEY ("build_issue_id") REFERENCES "public"."issues"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "creative_items_design_screen_idx" ON "creative_items" USING btree ("design_screen_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "creative_items_open_screen_proposal_uq" ON "creative_items" USING btree ("design_screen_id") WHERE "creative_items"."design_screen_id" is not null and "creative_items"."stage" in ('brief','script','draft','revision');--> statement-breakpoint
ALTER TABLE "creative_items" ADD CONSTRAINT "creative_items_design_screen_kind_chk" CHECK ("creative_items"."design_screen_id" is null or "creative_items"."kind" = 'design');