CREATE TABLE "business_attribution_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"source_id" uuid,
	"project_id" uuid,
	"day" date NOT NULL,
	"media_source" text NOT NULL,
	"agency" text,
	"campaign" text,
	"channel" text,
	"installs" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"cost_cents" numeric(24, 7),
	"currency" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"batch_key" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_attribution_days_channel_check" CHECK ("business_attribution_days"."channel" is null or "business_attribution_days"."channel" in ('apple_ads','meta','google_ads','tiktok','other')),
	CONSTRAINT "business_attribution_days_counts_check" CHECK ("business_attribution_days"."installs" >= 0 and "business_attribution_days"."clicks" >= 0 and "business_attribution_days"."impressions" >= 0),
	CONSTRAINT "business_attribution_days_cost_check" CHECK ("business_attribution_days"."cost_cents" is null or "business_attribution_days"."cost_cents" >= 0),
	CONSTRAINT "business_attribution_days_currency_check" CHECK ("business_attribution_days"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "business_attribution_days_names_check" CHECK (char_length("business_attribution_days"."media_source") between 1 and 200 and ("business_attribution_days"."agency" is null or char_length("business_attribution_days"."agency") between 1 and 200) and ("business_attribution_days"."campaign" is null or char_length("business_attribution_days"."campaign") between 1 and 300)),
	CONSTRAINT "business_attribution_days_revision_check" CHECK ("business_attribution_days"."revision" >= 1)
);
--> statement-breakpoint
ALTER TABLE "business_data_sources" DROP CONSTRAINT "business_data_sources_service_check";--> statement-breakpoint
ALTER TABLE "business_data_sources" DROP CONSTRAINT "business_data_sources_service_mode_check";--> statement-breakpoint
ALTER TABLE "business_data_sources" ADD COLUMN "provider_app_id" text;--> statement-breakpoint
ALTER TABLE "business_attribution_days" ADD CONSTRAINT "business_attribution_days_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_attribution_days" ADD CONSTRAINT "business_attribution_days_source_id_business_data_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."business_data_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_attribution_days" ADD CONSTRAINT "business_attribution_days_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "business_attribution_days_company_dedupe_uq" ON "business_attribution_days" USING btree ("company_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "business_attribution_days_company_source_day_idx" ON "business_attribution_days" USING btree ("company_id","source_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "business_data_sources_company_app_uq" ON "business_data_sources" USING btree ("company_id","provider_app_id") WHERE "business_data_sources"."archived_at" is null and "business_data_sources"."provider_app_id" is not null;--> statement-breakpoint
ALTER TABLE "business_data_sources" ADD CONSTRAINT "business_data_sources_provider_app_check" CHECK (("business_data_sources"."service" = 'appsflyer') = ("business_data_sources"."provider_app_id" is not null) and ("business_data_sources"."provider_app_id" is null or ("business_data_sources"."provider_app_id" ~ '^id[0-9]+$' and char_length("business_data_sources"."provider_app_id") <= 32)));--> statement-breakpoint
ALTER TABLE "business_data_sources" ADD CONSTRAINT "business_data_sources_service_check" CHECK ("business_data_sources"."service" in ('adapty','apple_ads','manual_expenses','manual_income','paperclip_costs','app_store_payouts','meta_ads','google_ads','tiktok_ads','appsflyer'));--> statement-breakpoint
ALTER TABLE "business_data_sources" ADD CONSTRAINT "business_data_sources_service_mode_check" CHECK (("business_data_sources"."service" in ('adapty','meta_ads','google_ads','tiktok_ads','appsflyer') and "business_data_sources"."mode" = 'server_pull') or ("business_data_sources"."service" in ('apple_ads','app_store_payouts') and "business_data_sources"."mode" = 'device_push') or ("business_data_sources"."service" in ('manual_expenses','manual_income') and "business_data_sources"."mode" = 'manual') or ("business_data_sources"."service" = 'paperclip_costs' and "business_data_sources"."mode" = 'internal'));