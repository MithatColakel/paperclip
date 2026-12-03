CREATE TABLE "agent_knowledge_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"body" text NOT NULL,
	"subject_kind" text,
	"subject_id" uuid,
	"subject_label" text,
	"source" text NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"source_issue_id" uuid,
	"source_comment_id" uuid,
	"created_by_user_id" text,
	"created_by_agent_id" uuid,
	"created_by_run_id" uuid,
	"updated_by_user_id" text,
	"archived_at" timestamp with time zone,
	"archived_by_user_id" text,
	"archived_by_agent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_knowledge_entries_source_check" CHECK ("agent_knowledge_entries"."source" in ('board','agent')),
	CONSTRAINT "agent_knowledge_entries_body_check" CHECK (char_length("agent_knowledge_entries"."body") between 1 and 1000),
	CONSTRAINT "agent_knowledge_entries_subject_check" CHECK (("agent_knowledge_entries"."subject_kind" is null and "agent_knowledge_entries"."subject_id" is null and "agent_knowledge_entries"."subject_label" is null) or ("agent_knowledge_entries"."subject_kind" = 'business_campaign' and "agent_knowledge_entries"."subject_id" is not null)),
	CONSTRAINT "agent_knowledge_entries_subject_label_check" CHECK ("agent_knowledge_entries"."subject_label" is null or char_length("agent_knowledge_entries"."subject_label") between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "business_ad_keyword_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"source_id" uuid,
	"business_campaign_id" uuid NOT NULL,
	"day" date NOT NULL,
	"country" text,
	"ad_group_external_id" text NOT NULL,
	"ad_group_name" text,
	"keyword_external_id" text NOT NULL,
	"keyword" text NOT NULL,
	"match_type" text,
	"spend_cents" numeric(24, 7) NOT NULL,
	"currency" text NOT NULL,
	"impressions" integer,
	"taps" integer DEFAULT 0 NOT NULL,
	"installs" integer DEFAULT 0 NOT NULL,
	"tap_installs" integer,
	"dedupe_key" text NOT NULL,
	"batch_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_ad_keyword_days_country_check" CHECK ("business_ad_keyword_days"."country" is null or "business_ad_keyword_days"."country" ~ '^[A-Z]{2}$'),
	CONSTRAINT "business_ad_keyword_days_counts_check" CHECK ("business_ad_keyword_days"."taps" >= 0 and "business_ad_keyword_days"."installs" >= 0 and ("business_ad_keyword_days"."impressions" is null or "business_ad_keyword_days"."impressions" >= 0) and ("business_ad_keyword_days"."tap_installs" is null or "business_ad_keyword_days"."tap_installs" >= 0)),
	CONSTRAINT "business_ad_keyword_days_spend_check" CHECK ("business_ad_keyword_days"."spend_cents" >= 0),
	CONSTRAINT "business_ad_keyword_days_currency_check" CHECK ("business_ad_keyword_days"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "business_ad_keyword_days_names_check" CHECK (char_length("business_ad_keyword_days"."ad_group_external_id") between 1 and 100 and char_length("business_ad_keyword_days"."keyword_external_id") between 1 and 100 and char_length("business_ad_keyword_days"."keyword") between 1 and 200 and ("business_ad_keyword_days"."ad_group_name" is null or char_length("business_ad_keyword_days"."ad_group_name") between 1 and 200) and ("business_ad_keyword_days"."match_type" is null or char_length("business_ad_keyword_days"."match_type") between 1 and 20))
);
--> statement-breakpoint
DROP INDEX "issues_conversation_identity_idx";--> statement-breakpoint
ALTER TABLE "business_finance_settings" ADD COLUMN "campaign_agent_id" uuid;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "conversation_topic" text;--> statement-breakpoint
ALTER TABLE "agent_knowledge_entries" ADD CONSTRAINT "agent_knowledge_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_knowledge_entries" ADD CONSTRAINT "agent_knowledge_entries_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_knowledge_entries" ADD CONSTRAINT "agent_knowledge_entries_source_issue_id_issues_id_fk" FOREIGN KEY ("source_issue_id") REFERENCES "public"."issues"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_knowledge_entries" ADD CONSTRAINT "agent_knowledge_entries_source_comment_id_issue_comments_id_fk" FOREIGN KEY ("source_comment_id") REFERENCES "public"."issue_comments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_knowledge_entries" ADD CONSTRAINT "agent_knowledge_entries_created_by_agent_id_agents_id_fk" FOREIGN KEY ("created_by_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_knowledge_entries" ADD CONSTRAINT "agent_knowledge_entries_archived_by_agent_id_agents_id_fk" FOREIGN KEY ("archived_by_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_ad_keyword_days" ADD CONSTRAINT "business_ad_keyword_days_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_ad_keyword_days" ADD CONSTRAINT "business_ad_keyword_days_source_id_business_data_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."business_data_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_ad_keyword_days" ADD CONSTRAINT "business_ad_keyword_days_business_campaign_id_business_campaigns_id_fk" FOREIGN KEY ("business_campaign_id") REFERENCES "public"."business_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_knowledge_entries_agent_idx" ON "agent_knowledge_entries" USING btree ("company_id","agent_id","archived_at","created_at");--> statement-breakpoint
CREATE INDEX "agent_knowledge_entries_subject_idx" ON "agent_knowledge_entries" USING btree ("company_id","subject_kind","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "business_ad_keyword_days_company_dedupe_uq" ON "business_ad_keyword_days" USING btree ("company_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "business_ad_keyword_days_company_campaign_day_idx" ON "business_ad_keyword_days" USING btree ("company_id","business_campaign_id","day");--> statement-breakpoint
CREATE INDEX "business_ad_keyword_days_company_source_day_idx" ON "business_ad_keyword_days" USING btree ("company_id","source_id","day");--> statement-breakpoint
ALTER TABLE "business_finance_settings" ADD CONSTRAINT "business_finance_settings_campaign_agent_id_agents_id_fk" FOREIGN KEY ("campaign_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "issues_conversation_identity_idx" ON "issues" USING btree ("company_id","conversation_agent_id","conversation_user_id",coalesce("conversation_topic", ''));--> statement-breakpoint
ALTER TABLE "issues" ADD CONSTRAINT "issues_conversation_topic_check" CHECK ("issues"."conversation_topic" is null or (
      "issues"."conversation_agent_id" is not null and char_length("issues"."conversation_topic") between 1 and 200
    ));