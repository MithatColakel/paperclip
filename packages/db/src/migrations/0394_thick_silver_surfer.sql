CREATE TABLE "request_boards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"intake_agent_id" uuid,
	"planner_agent_id" uuid,
	"auto_close_days" integer DEFAULT 3 NOT NULL,
	"created_by_user_id" text,
	"updated_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "request_boards_auto_close_days_check" CHECK ("request_boards"."auto_close_days" between 1 and 30)
);
--> statement-breakpoint
CREATE TABLE "request_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"requester_user_id" text NOT NULL,
	"source" text DEFAULT 'board' NOT NULL,
	"source_ref" text,
	"project_id" uuid,
	"due_on" date,
	"review_started_at" timestamp with time zone,
	"stalled_at" timestamp with time zone,
	"reopened_at" timestamp with time zone,
	"nudged_at" timestamp with time zone,
	"closed_reason" text,
	"closed_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "request_cards_source_check" CHECK ("request_cards"."source" in ('board','trello_import')),
	CONSTRAINT "request_cards_closed_reason_check" CHECK ("request_cards"."closed_reason" is null or "request_cards"."closed_reason" in ('accepted','auto_closed','cancelled'))
);
--> statement-breakpoint
ALTER TABLE "request_boards" ADD CONSTRAINT "request_boards_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_boards" ADD CONSTRAINT "request_boards_intake_agent_id_agents_id_fk" FOREIGN KEY ("intake_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_boards" ADD CONSTRAINT "request_boards_planner_agent_id_agents_id_fk" FOREIGN KEY ("planner_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_cards" ADD CONSTRAINT "request_cards_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_cards" ADD CONSTRAINT "request_cards_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_cards" ADD CONSTRAINT "request_cards_issue_company_fk" FOREIGN KEY ("company_id","issue_id") REFERENCES "public"."issues"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "request_boards_company_unique_idx" ON "request_boards" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "request_cards_issue_unique_idx" ON "request_cards" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "request_cards_company_idx" ON "request_cards" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "request_cards_requester_idx" ON "request_cards" USING btree ("company_id","requester_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "request_cards_source_ref_unique_idx" ON "request_cards" USING btree ("company_id","source","source_ref") WHERE "request_cards"."source_ref" is not null;