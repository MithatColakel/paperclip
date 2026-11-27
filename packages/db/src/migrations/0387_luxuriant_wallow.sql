CREATE TABLE "company_integration_definitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"env_vars" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"instructions" jsonb DEFAULT '{"tr":[],"en":[]}'::jsonb NOT NULL,
	"recommended_limits" jsonb DEFAULT '{"allowed":[],"needsDecision":[]}'::jsonb NOT NULL,
	"renew_days" integer,
	"created_by_user_id" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_integration_definitions_key_check" CHECK ("company_integration_definitions"."key" ~ '^custom-[a-z0-9]+([_-][a-z0-9]+)*$')
);
--> statement-breakpoint
CREATE TABLE "issue_wait_reasons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"note" text NOT NULL,
	"until_at" timestamp with time zone,
	"waiting_on_user_id" text,
	"created_by_user_id" text,
	"created_by_agent_id" uuid,
	"updated_by_user_id" text,
	"updated_by_agent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "issue_wait_reasons_kind_check" CHECK ("issue_wait_reasons"."kind" in ('task','person','device','date','other')),
	CONSTRAINT "issue_wait_reasons_until_check" CHECK ("issue_wait_reasons"."kind" <> 'date' or "issue_wait_reasons"."until_at" is not null),
	CONSTRAINT "issue_wait_reasons_note_check" CHECK ("issue_wait_reasons"."note" ~ '[^[:space:]]')
);
--> statement-breakpoint
CREATE TABLE "roadmap_release_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"roadmap_item_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"locale" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"generated_at" timestamp with time zone,
	"approved_by_user_id" text,
	"approved_at" timestamp with time zone,
	"created_by_user_id" text,
	"created_by_agent_id" uuid,
	"updated_by_user_id" text,
	"updated_by_agent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roadmap_release_notes_kind_check" CHECK ("roadmap_release_notes"."kind" in ('internal','store')),
	CONSTRAINT "roadmap_release_notes_status_check" CHECK ("roadmap_release_notes"."status" in ('draft','approved')),
	CONSTRAINT "roadmap_release_notes_locale_check" CHECK (("roadmap_release_notes"."kind" = 'internal' and "roadmap_release_notes"."locale" = '') or ("roadmap_release_notes"."kind" = 'store' and "roadmap_release_notes"."locale" ~ '^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$'))
);
--> statement-breakpoint
ALTER TABLE "decision_routes" ADD COLUMN "outcome" text;--> statement-breakpoint
ALTER TABLE "roadmap_items" ADD COLUMN "issue_label_id" uuid;--> statement-breakpoint
ALTER TABLE "company_integration_definitions" ADD CONSTRAINT "company_integration_definitions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_wait_reasons" ADD CONSTRAINT "issue_wait_reasons_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_wait_reasons" ADD CONSTRAINT "issue_wait_reasons_created_by_agent_id_agents_id_fk" FOREIGN KEY ("created_by_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_wait_reasons" ADD CONSTRAINT "issue_wait_reasons_updated_by_agent_id_agents_id_fk" FOREIGN KEY ("updated_by_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "issue_wait_reasons" ADD CONSTRAINT "issue_wait_reasons_issue_company_fk" FOREIGN KEY ("company_id","issue_id") REFERENCES "public"."issues"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roadmap_release_notes" ADD CONSTRAINT "roadmap_release_notes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roadmap_release_notes" ADD CONSTRAINT "roadmap_release_notes_created_by_agent_id_agents_id_fk" FOREIGN KEY ("created_by_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roadmap_release_notes" ADD CONSTRAINT "roadmap_release_notes_updated_by_agent_id_agents_id_fk" FOREIGN KEY ("updated_by_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Fork: drizzle-kit emits this key after the new tables' foreign keys; it must
-- exist before roadmap_release_notes_item_company_fk, which references it.
ALTER TABLE "roadmap_items" ADD CONSTRAINT "roadmap_items_company_id_uq" UNIQUE("company_id","id");--> statement-breakpoint
ALTER TABLE "roadmap_release_notes" ADD CONSTRAINT "roadmap_release_notes_item_company_fk" FOREIGN KEY ("company_id","roadmap_item_id") REFERENCES "public"."roadmap_items"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "company_integration_definitions_active_company_key_uq" ON "company_integration_definitions" USING btree ("company_id","key") WHERE "company_integration_definitions"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "company_integration_definitions_company_idx" ON "company_integration_definitions" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "issue_wait_reasons_issue_unique_idx" ON "issue_wait_reasons" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "issue_wait_reasons_company_idx" ON "issue_wait_reasons" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "roadmap_release_notes_item_kind_locale_unique_idx" ON "roadmap_release_notes" USING btree ("roadmap_item_id","kind","locale");--> statement-breakpoint
CREATE INDEX "roadmap_release_notes_company_idx" ON "roadmap_release_notes" USING btree ("company_id");--> statement-breakpoint
ALTER TABLE "roadmap_items" ADD CONSTRAINT "roadmap_items_issue_label_id_labels_id_fk" FOREIGN KEY ("issue_label_id") REFERENCES "public"."labels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "roadmap_items_issue_label_unique_idx" ON "roadmap_items" USING btree ("issue_label_id") WHERE "roadmap_items"."issue_label_id" is not null;--> statement-breakpoint
ALTER TABLE "decision_routes" ADD CONSTRAINT "decision_routes_outcome_check" CHECK ("decision_routes"."outcome" is null or "decision_routes"."outcome" in ('approved','rejected','changes_requested','answered','expired','cancelled'));