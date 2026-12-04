CREATE TABLE "business_cohort_curves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"source_id" uuid,
	"project_id" uuid,
	"segment_kind" text NOT NULL,
	"segment_value" text DEFAULT '' NOT NULL,
	"cohort_unit" text NOT NULL,
	"cohort_start" date NOT NULL,
	"age_days" integer NOT NULL,
	"gross_cents" numeric(24, 7) NOT NULL,
	"proceeds_cents" numeric(24, 7) NOT NULL,
	"net_cents" numeric(24, 7) NOT NULL,
	"paid_subscribers" integer,
	"installs" integer,
	"measured_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_cohort_curves_segment_check" CHECK (("business_cohort_curves"."segment_kind" = 'all' and "business_cohort_curves"."segment_value" = '')
    or ("business_cohort_curves"."segment_kind" = 'duration' and "business_cohort_curves"."segment_value" in ('weekly','monthly','two_months','three_months','six_months','annual','lifetime'))
    or ("business_cohort_curves"."segment_kind" = 'country' and "business_cohort_curves"."segment_value" ~ '^[A-Z]{2}$')
    or ("business_cohort_curves"."segment_kind" = 'keyword' and "business_cohort_curves"."segment_value" ~ '^[A-Za-z0-9._:-]{1,64}$')),
	CONSTRAINT "business_cohort_curves_unit_check" CHECK ("business_cohort_curves"."cohort_unit" in ('week','month')),
	CONSTRAINT "business_cohort_curves_age_check" CHECK ("business_cohort_curves"."age_days" in (7,14,30,60,90,180,270,365)),
	CONSTRAINT "business_cohort_curves_money_check" CHECK ("business_cohort_curves"."gross_cents" >= 0 and "business_cohort_curves"."proceeds_cents" >= 0 and "business_cohort_curves"."net_cents" >= 0),
	CONSTRAINT "business_cohort_curves_counts_check" CHECK (("business_cohort_curves"."paid_subscribers" is null or "business_cohort_curves"."paid_subscribers" >= 0) and ("business_cohort_curves"."installs" is null or "business_cohort_curves"."installs" >= 0))
);
--> statement-breakpoint
CREATE TABLE "business_cohort_predictions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"source_id" uuid,
	"project_id" uuid,
	"segment_kind" text NOT NULL,
	"segment_value" text DEFAULT '' NOT NULL,
	"cohort_unit" text NOT NULL,
	"cohort_start" date NOT NULL,
	"horizon_months" integer NOT NULL,
	"measured_week" date NOT NULL,
	"gross_cents" numeric(24, 7) NOT NULL,
	"proceeds_cents" numeric(24, 7) NOT NULL,
	"net_cents" numeric(24, 7) NOT NULL,
	"ltv_net_cents" numeric(24, 7),
	"paid_subscribers" integer,
	"installs" integer,
	"realized_net_cents" numeric(24, 7),
	"measured_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_cohort_predictions_segment_check" CHECK (("business_cohort_predictions"."segment_kind" = 'all' and "business_cohort_predictions"."segment_value" = '')
    or ("business_cohort_predictions"."segment_kind" = 'duration' and "business_cohort_predictions"."segment_value" in ('weekly','monthly','two_months','three_months','six_months','annual','lifetime'))
    or ("business_cohort_predictions"."segment_kind" = 'country' and "business_cohort_predictions"."segment_value" ~ '^[A-Z]{2}$')
    or ("business_cohort_predictions"."segment_kind" = 'keyword' and "business_cohort_predictions"."segment_value" ~ '^[A-Za-z0-9._:-]{1,64}$')),
	CONSTRAINT "business_cohort_predictions_unit_check" CHECK ("business_cohort_predictions"."cohort_unit" in ('week','month')),
	CONSTRAINT "business_cohort_predictions_horizon_check" CHECK ("business_cohort_predictions"."horizon_months" in (3,6,9,12,18,24)),
	CONSTRAINT "business_cohort_predictions_money_check" CHECK ("business_cohort_predictions"."gross_cents" >= 0 and "business_cohort_predictions"."proceeds_cents" >= 0 and "business_cohort_predictions"."net_cents" >= 0
        and ("business_cohort_predictions"."ltv_net_cents" is null or "business_cohort_predictions"."ltv_net_cents" >= 0)
        and ("business_cohort_predictions"."realized_net_cents" is null or "business_cohort_predictions"."realized_net_cents" >= 0)),
	CONSTRAINT "business_cohort_predictions_counts_check" CHECK (("business_cohort_predictions"."paid_subscribers" is null or "business_cohort_predictions"."paid_subscribers" >= 0) and ("business_cohort_predictions"."installs" is null or "business_cohort_predictions"."installs" >= 0))
);
--> statement-breakpoint
CREATE TABLE "business_forecast_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid,
	"business_campaign_id" uuid NOT NULL,
	"measured_week" date NOT NULL,
	"as_of_day" date NOT NULL,
	"basis" text NOT NULL,
	"model_segment" text NOT NULL,
	"roas7" numeric(12, 4),
	"roas30" numeric(12, 4),
	"roas30_adjusted" numeric(12, 4),
	"roas365_expected" numeric(12, 4),
	"roas365_low" numeric(12, 4),
	"roas365_high" numeric(12, 4),
	"probability_profit" integer,
	"decision" text NOT NULL,
	"spend30_cents" numeric(24, 7) NOT NULL,
	"measured_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_forecast_snapshots_basis_check" CHECK ("business_forecast_snapshots"."basis" in ('d30','d7','prior')),
	CONSTRAINT "business_forecast_snapshots_decision_check" CHECK ("business_forecast_snapshots"."decision" in ('grow','keep','improve','stop','early')),
	CONSTRAINT "business_forecast_snapshots_probability_check" CHECK ("business_forecast_snapshots"."probability_profit" is null or "business_forecast_snapshots"."probability_profit" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "business_keyword_funnel_weeks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"source_id" uuid,
	"project_id" uuid,
	"week_start" date NOT NULL,
	"keyword" text NOT NULL,
	"installs" integer NOT NULL,
	"trials" integer NOT NULL,
	"paid" integer NOT NULL,
	"trial_billing_exits" integer NOT NULL,
	"trial_grace_exits" integer NOT NULL,
	"measured_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_keyword_funnel_weeks_keyword_check" CHECK ("business_keyword_funnel_weeks"."keyword" in ('total','none') or "business_keyword_funnel_weeks"."keyword" ~ '^[A-Za-z0-9._:-]{1,64}$'),
	CONSTRAINT "business_keyword_funnel_weeks_counts_check" CHECK ("business_keyword_funnel_weeks"."installs" >= 0 and "business_keyword_funnel_weeks"."trials" >= 0 and "business_keyword_funnel_weeks"."paid" >= 0 and "business_keyword_funnel_weeks"."trial_billing_exits" >= 0 and "business_keyword_funnel_weeks"."trial_grace_exits" >= 0)
);
--> statement-breakpoint
CREATE TABLE "business_retention_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"source_id" uuid,
	"project_id" uuid,
	"segment_kind" text NOT NULL,
	"segment_value" text DEFAULT '' NOT NULL,
	"cohort_month" date NOT NULL,
	"with_trial" boolean NOT NULL,
	"step" integer NOT NULL,
	"subscribers" integer NOT NULL,
	"measured_week" date NOT NULL,
	"measured_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_retention_snapshots_segment_check" CHECK (("business_retention_snapshots"."segment_kind" = 'all' and "business_retention_snapshots"."segment_value" = '')
    or ("business_retention_snapshots"."segment_kind" = 'duration' and "business_retention_snapshots"."segment_value" in ('weekly','monthly','two_months','three_months','six_months','annual','lifetime'))
    or ("business_retention_snapshots"."segment_kind" = 'country' and "business_retention_snapshots"."segment_value" ~ '^[A-Z]{2}$')
    or ("business_retention_snapshots"."segment_kind" = 'keyword' and "business_retention_snapshots"."segment_value" ~ '^[A-Za-z0-9._:-]{1,64}$')),
	CONSTRAINT "business_retention_snapshots_step_check" CHECK ("business_retention_snapshots"."step" between 0 and 26 and ("business_retention_snapshots"."step" > 0 or "business_retention_snapshots"."with_trial")),
	CONSTRAINT "business_retention_snapshots_count_check" CHECK ("business_retention_snapshots"."subscribers" >= 0)
);
--> statement-breakpoint
CREATE TABLE "business_subscription_event_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"source_id" uuid,
	"project_id" uuid,
	"day" date NOT NULL,
	"event" text NOT NULL,
	"dimension" text NOT NULL,
	"value" text NOT NULL,
	"count" integer NOT NULL,
	"measured_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_subscription_event_days_event_check" CHECK ("business_subscription_event_days"."event" in ('grace_period','billing_issue')),
	CONSTRAINT "business_subscription_event_days_dimension_check" CHECK ("business_subscription_event_days"."dimension" in ('campaign','country','duration')),
	CONSTRAINT "business_subscription_event_days_value_check" CHECK (char_length("business_subscription_event_days"."value") between 1 and 100),
	CONSTRAINT "business_subscription_event_days_count_check" CHECK ("business_subscription_event_days"."count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "business_measures" DROP CONSTRAINT "business_measures_metric_check";--> statement-breakpoint
ALTER TABLE "business_finance_settings" ADD COLUMN "forecast_target_ratio" numeric(12, 4) DEFAULT '1.3000' NOT NULL;--> statement-breakpoint
ALTER TABLE "business_finance_settings" ADD COLUMN "forecast_keep_percent" integer DEFAULT 70 NOT NULL;--> statement-breakpoint
ALTER TABLE "business_finance_settings" ADD COLUMN "forecast_stop_percent" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "business_cohort_curves" ADD CONSTRAINT "business_cohort_curves_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_cohort_curves" ADD CONSTRAINT "business_cohort_curves_source_id_business_data_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."business_data_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_cohort_curves" ADD CONSTRAINT "business_cohort_curves_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_cohort_predictions" ADD CONSTRAINT "business_cohort_predictions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_cohort_predictions" ADD CONSTRAINT "business_cohort_predictions_source_id_business_data_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."business_data_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_cohort_predictions" ADD CONSTRAINT "business_cohort_predictions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_forecast_snapshots" ADD CONSTRAINT "business_forecast_snapshots_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_forecast_snapshots" ADD CONSTRAINT "business_forecast_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_forecast_snapshots" ADD CONSTRAINT "business_forecast_snapshots_business_campaign_id_business_campaigns_id_fk" FOREIGN KEY ("business_campaign_id") REFERENCES "public"."business_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_keyword_funnel_weeks" ADD CONSTRAINT "business_keyword_funnel_weeks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_keyword_funnel_weeks" ADD CONSTRAINT "business_keyword_funnel_weeks_source_id_business_data_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."business_data_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_keyword_funnel_weeks" ADD CONSTRAINT "business_keyword_funnel_weeks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_retention_snapshots" ADD CONSTRAINT "business_retention_snapshots_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_retention_snapshots" ADD CONSTRAINT "business_retention_snapshots_source_id_business_data_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."business_data_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_retention_snapshots" ADD CONSTRAINT "business_retention_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_subscription_event_days" ADD CONSTRAINT "business_subscription_event_days_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_subscription_event_days" ADD CONSTRAINT "business_subscription_event_days_source_id_business_data_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."business_data_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_subscription_event_days" ADD CONSTRAINT "business_subscription_event_days_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "business_cohort_curves_cohort_uq" ON "business_cohort_curves" USING btree ("company_id","source_id","segment_kind","segment_value","cohort_unit","cohort_start","age_days");--> statement-breakpoint
CREATE INDEX "business_cohort_curves_company_segment_idx" ON "business_cohort_curves" USING btree ("company_id","segment_kind","segment_value","cohort_unit","cohort_start");--> statement-breakpoint
CREATE UNIQUE INDEX "business_cohort_predictions_forecast_uq" ON "business_cohort_predictions" USING btree ("company_id","source_id","segment_kind","segment_value","cohort_unit","cohort_start","horizon_months","measured_week");--> statement-breakpoint
CREATE INDEX "business_cohort_predictions_company_segment_idx" ON "business_cohort_predictions" USING btree ("company_id","segment_kind","segment_value","cohort_unit","cohort_start");--> statement-breakpoint
CREATE UNIQUE INDEX "business_forecast_snapshots_week_uq" ON "business_forecast_snapshots" USING btree ("company_id","business_campaign_id","measured_week");--> statement-breakpoint
CREATE INDEX "business_forecast_snapshots_company_week_idx" ON "business_forecast_snapshots" USING btree ("company_id","measured_week");--> statement-breakpoint
CREATE UNIQUE INDEX "business_keyword_funnel_weeks_week_uq" ON "business_keyword_funnel_weeks" USING btree ("company_id","source_id","week_start","keyword");--> statement-breakpoint
CREATE INDEX "business_keyword_funnel_weeks_company_keyword_idx" ON "business_keyword_funnel_weeks" USING btree ("company_id","keyword","week_start");--> statement-breakpoint
CREATE UNIQUE INDEX "business_retention_snapshots_step_uq" ON "business_retention_snapshots" USING btree ("company_id","source_id","segment_kind","segment_value","cohort_month","with_trial","step","measured_week");--> statement-breakpoint
CREATE INDEX "business_retention_snapshots_company_segment_idx" ON "business_retention_snapshots" USING btree ("company_id","segment_kind","segment_value","cohort_month");--> statement-breakpoint
CREATE UNIQUE INDEX "business_subscription_event_days_day_uq" ON "business_subscription_event_days" USING btree ("company_id","source_id","event","dimension","value","day");--> statement-breakpoint
CREATE INDEX "business_subscription_event_days_company_day_idx" ON "business_subscription_event_days" USING btree ("company_id","event","dimension","day");--> statement-breakpoint
ALTER TABLE "business_finance_settings" ADD CONSTRAINT "business_finance_settings_forecast_check" CHECK ("business_finance_settings"."forecast_target_ratio" >= 1 and "business_finance_settings"."forecast_target_ratio" <= 10 and "business_finance_settings"."forecast_stop_percent" >= 1 and "business_finance_settings"."forecast_stop_percent" < "business_finance_settings"."forecast_keep_percent" and "business_finance_settings"."forecast_keep_percent" <= 99);--> statement-breakpoint
ALTER TABLE "business_measures" ADD CONSTRAINT "business_measures_metric_check" CHECK ("business_measures"."metric" in ('ad_impressions','ad_taps','ad_installs','ad_tap_installs','installs','trials_started','new_paid_subscribers','active_paid_subscribers','expired_subscribers','refund_count','trials_started_by_install','new_paid_by_install','screen_revenue_net','screen_revenue_gross','trial_billing_exits_by_install','trial_grace_exits_by_install'));