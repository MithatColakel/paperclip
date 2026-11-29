CREATE TABLE "business_areas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"channel" text NOT NULL,
	"project_id" uuid,
	"department_id" uuid,
	"return_measure" text NOT NULL,
	"return_target_ratio" numeric(12, 4),
	"status" text DEFAULT 'draft' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_by_user_id" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_areas_channel_check" CHECK ("business_areas"."channel" in ('apple_ads','meta','google_ads','tiktok','creative','store_page','content','other')),
	CONSTRAINT "business_areas_status_check" CHECK ("business_areas"."status" in ('draft','active','archived')),
	CONSTRAINT "business_areas_return_measure_check" CHECK ("business_areas"."return_measure" in ('campaign','total_method','not_measured')),
	CONSTRAINT "business_areas_return_target_ratio_check" CHECK ("business_areas"."return_target_ratio" is null or "business_areas"."return_target_ratio" > 0),
	CONSTRAINT "business_areas_archived_check" CHECK (("business_areas"."status" = 'archived') = ("business_areas"."archived_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "business_budgets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"area_id" uuid,
	"roadmap_item_id" uuid,
	"month" text,
	"amount_cents" numeric(24, 7) NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"reason" text,
	"expected" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"expected_effect" jsonb,
	"target_ratio" numeric(12, 4),
	"previous_budget_id" uuid,
	"drafted_by_agent_id" uuid,
	"drafted_by_user_id" text,
	"requested_by_user_id" text,
	"requested_at" timestamp with time zone,
	"decided_by_user_id" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_budgets_status_check" CHECK ("business_budgets"."status" in ('draft','requested','approved','rejected','superseded')),
	CONSTRAINT "business_budgets_subject_check" CHECK (num_nonnulls("business_budgets"."area_id", "business_budgets"."roadmap_item_id") <= 1),
	CONSTRAINT "business_budgets_month_check" CHECK ("business_budgets"."month" is null or "business_budgets"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "business_budgets_campaign_month_check" CHECK ("business_budgets"."roadmap_item_id" is null or "business_budgets"."month" is null),
	CONSTRAINT "business_budgets_area_month_check" CHECK ("business_budgets"."area_id" is null or "business_budgets"."month" is not null),
	CONSTRAINT "business_budgets_amount_check" CHECK ("business_budgets"."amount_cents" >= 0),
	CONSTRAINT "business_budgets_target_ratio_check" CHECK ("business_budgets"."target_ratio" is null or "business_budgets"."target_ratio" > 0)
);
--> statement-breakpoint
CREATE TABLE "business_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"kind" text DEFAULT 'ad_campaign' NOT NULL,
	"external_id" text NOT NULL,
	"screen_filter" text,
	"name" text NOT NULL,
	"channel" text NOT NULL,
	"project_id" uuid,
	"area_id" uuid,
	"roadmap_item_id" uuid,
	"brand_search" boolean DEFAULT false NOT NULL,
	"attribution_key" text,
	"countries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"provider_status" text,
	"first_seen_day" date,
	"last_seen_day" date,
	"mapped_by_user_id" text,
	"mapped_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_campaigns_kind_check" CHECK ("business_campaigns"."kind" in ('ad_campaign','adapty_screen')),
	CONSTRAINT "business_campaigns_external_id_check" CHECK ("business_campaigns"."external_id" ~ '^[A-Za-z0-9._:-]{1,64}$'),
	CONSTRAINT "business_campaigns_screen_filter_check" CHECK ((("business_campaigns"."kind" = 'adapty_screen') = ("business_campaigns"."screen_filter" is not null)) and ("business_campaigns"."screen_filter" is null or "business_campaigns"."screen_filter" in ('placement_id','paywall_id','flow_id'))),
	CONSTRAINT "business_campaigns_seen_days_check" CHECK ("business_campaigns"."kind" = 'adapty_screen' or ("business_campaigns"."first_seen_day" is not null and "business_campaigns"."last_seen_day" is not null))
);
--> statement-breakpoint
CREATE TABLE "business_cohort_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"source_id" uuid,
	"project_id" uuid,
	"scope" text NOT NULL,
	"business_campaign_id" uuid,
	"install_day" date NOT NULL,
	"age_days" integer NOT NULL,
	"gross_cents" numeric(24, 7) NOT NULL,
	"proceeds_cents" numeric(24, 7) NOT NULL,
	"net_cents" numeric(24, 7) NOT NULL,
	"paid_subscribers" integer,
	"installs" integer,
	"measured_at" timestamp with time zone NOT NULL,
	"dedupe_key" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_cohort_returns_scope_check" CHECK ("business_cohort_returns"."scope" in ('campaign','organic','all') and ("business_cohort_returns"."scope" = 'campaign' or "business_cohort_returns"."business_campaign_id" is null)),
	CONSTRAINT "business_cohort_returns_age_check" CHECK ("business_cohort_returns"."age_days" in (7,14,21,30,45,60,120,180,270,365)),
	CONSTRAINT "business_cohort_returns_amounts_check" CHECK ("business_cohort_returns"."gross_cents" >= 0 and "business_cohort_returns"."proceeds_cents" >= 0 and "business_cohort_returns"."net_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "business_data_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"mode" text NOT NULL,
	"service" text NOT NULL,
	"project_id" uuid,
	"connection_status" text DEFAULT 'not_connected' NOT NULL,
	"status_code" text,
	"last_error" text,
	"secret_id" uuid,
	"secret_origin" text,
	"last_test_ok_at" timestamp with time zone,
	"last_test_secret_version" integer,
	"expires_at" timestamp with time zone,
	"late_after_hours" integer DEFAULT 36 NOT NULL,
	"pull_local_time" text DEFAULT '07:00' NOT NULL,
	"next_pull_at" timestamp with time zone,
	"failure_count" integer DEFAULT 0 NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_data_day" date,
	"backfill_from" date,
	"backfill_cursor" date,
	"resend_from" date,
	"lease_token" uuid,
	"lease_expires_at" timestamp with time zone,
	"field_mapping" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"device_agent_id" uuid,
	"environment_id" uuid,
	"device_id" uuid,
	"expected_account_count" integer DEFAULT 1 NOT NULL,
	"scope_proof" jsonb,
	"provider_currency" text,
	"provider_time_zone" text,
	"connected_at" timestamp with time zone,
	"disconnected_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_data_sources_mode_check" CHECK ("business_data_sources"."mode" in ('server_pull','device_push','manual','internal')),
	CONSTRAINT "business_data_sources_service_check" CHECK ("business_data_sources"."service" in ('adapty','apple_ads','manual_expenses','manual_income','paperclip_costs','app_store_payouts','meta_ads','google_ads','tiktok_ads')),
	CONSTRAINT "business_data_sources_connection_status_check" CHECK ("business_data_sources"."connection_status" in ('not_connected','setting_up','connected','error')),
	CONSTRAINT "business_data_sources_secret_origin_check" CHECK ("business_data_sources"."secret_origin" is null or "business_data_sources"."secret_origin" in ('created','selected')),
	CONSTRAINT "business_data_sources_service_mode_check" CHECK (("business_data_sources"."service" in ('adapty','meta_ads','google_ads','tiktok_ads') and "business_data_sources"."mode" = 'server_pull') or ("business_data_sources"."service" in ('apple_ads','app_store_payouts') and "business_data_sources"."mode" = 'device_push') or ("business_data_sources"."service" in ('manual_expenses','manual_income') and "business_data_sources"."mode" = 'manual') or ("business_data_sources"."service" = 'paperclip_costs' and "business_data_sources"."mode" = 'internal')),
	CONSTRAINT "business_data_sources_secret_mode_check" CHECK ("business_data_sources"."secret_id" is null or "business_data_sources"."mode" = 'server_pull'),
	CONSTRAINT "business_data_sources_device_mode_check" CHECK (("business_data_sources"."device_agent_id" is null and "business_data_sources"."environment_id" is null and "business_data_sources"."device_id" is null) or "business_data_sources"."mode" = 'device_push'),
	CONSTRAINT "business_data_sources_late_after_check" CHECK ("business_data_sources"."late_after_hours" between 1 and 744),
	CONSTRAINT "business_data_sources_pull_time_check" CHECK ("business_data_sources"."pull_local_time" ~ '^(0[4-9]|10):[0-5][0-9]$'),
	CONSTRAINT "business_data_sources_expected_accounts_check" CHECK ("business_data_sources"."expected_account_count" between 1 and 20)
);
--> statement-breakpoint
CREATE TABLE "business_decision_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"interaction_id" uuid,
	"issue_id" uuid,
	"budget_id" uuid,
	"area_id" uuid,
	"roadmap_item_id" uuid,
	"month" text,
	"business_campaign_id" uuid,
	"source_id" uuid,
	"requested_service" text,
	"requested_project_id" uuid,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"opened_by_actor_type" text NOT NULL,
	"opened_by_id" text NOT NULL,
	"outcome_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_decision_links_kind_check" CHECK ("business_decision_links"."kind" in ('budget_request','budget_overrun','campaign_stop','connection_request')),
	CONSTRAINT "business_decision_links_state_check" CHECK ("business_decision_links"."state" in ('open','approved','rejected','changes_requested','expired','cancelled')),
	CONSTRAINT "business_decision_links_month_check" CHECK ("business_decision_links"."month" is null or "business_decision_links"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "business_decision_links_opened_by_check" CHECK ("business_decision_links"."opened_by_actor_type" in ('user','agent'))
);
--> statement-breakpoint
CREATE TABLE "business_device_setups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"agent_id" uuid,
	"environment_id" uuid,
	"device_id" uuid,
	"project_id" uuid,
	"issue_id" uuid,
	"recheck_issue_id" uuid,
	"status" text DEFAULT 'task_queued' NOT NULL,
	"started_by_user_id" text NOT NULL,
	"provider_public_key_pem" text,
	"provider_key_fingerprint" text,
	"provider_key_reused" boolean,
	"device_key_id" uuid,
	"kit" jsonb,
	"failure_code" text,
	"last_check" jsonb,
	"last_check_code" text,
	"last_check_at" timestamp with time zone,
	"provider_done_at" timestamp with time zone,
	"activated_at" timestamp with time zone,
	"connected_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_device_setups_status_check" CHECK ("business_device_setups"."status" in ('task_queued','keys_reported','provider_done','check_failed','active','connected','failed','cancelled','expired','superseded')),
	CONSTRAINT "business_device_setups_fingerprint_check" CHECK ("business_device_setups"."provider_key_fingerprint" is null or "business_device_setups"."provider_key_fingerprint" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "business_finance_settings" (
	"company_id" uuid PRIMARY KEY NOT NULL,
	"enabled_at" timestamp with time zone,
	"enabled_by_user_id" text,
	"reporting_currency" text DEFAULT 'USD' NOT NULL,
	"time_zone" text DEFAULT 'Europe/Istanbul' NOT NULL,
	"income_basis" text DEFAULT 'net' NOT NULL,
	"include_salaries" boolean DEFAULT false NOT NULL,
	"include_fixed_costs" boolean DEFAULT false NOT NULL,
	"verdict_days" integer DEFAULT 60 NOT NULL,
	"verdict_profitable_min" numeric(12, 4) DEFAULT '1.0000' NOT NULL,
	"verdict_borderline_min" numeric(12, 4) DEFAULT '0.8000' NOT NULL,
	"early_age_days" integer DEFAULT 30 NOT NULL,
	"early_spend_min_cents" numeric(24, 7) DEFAULT '20000.0000000' NOT NULL,
	"budget_warn_percent" integer DEFAULT 80 NOT NULL,
	"budget_warn_enabled" boolean DEFAULT true NOT NULL,
	"overrun_cards_enabled" boolean DEFAULT true NOT NULL,
	"late_source_warning_enabled" boolean DEFAULT true NOT NULL,
	"stop_card_suggestions_enabled" boolean DEFAULT true NOT NULL,
	"agent_reader_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"target_confirmed_at" timestamp with time zone,
	"cash_settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"cash_balance_cents" numeric(24, 7),
	"cash_balance_day" date,
	"cash_balance_entered_by_user_id" text,
	"device_kit_version" text,
	"device_kit_sha256" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_finance_settings_reporting_currency_check" CHECK ("business_finance_settings"."reporting_currency" = 'USD'),
	CONSTRAINT "business_finance_settings_income_basis_check" CHECK ("business_finance_settings"."income_basis" in ('net','gross')),
	CONSTRAINT "business_finance_settings_verdict_days_check" CHECK ("business_finance_settings"."verdict_days" in (30,45,60)),
	CONSTRAINT "business_finance_settings_thresholds_check" CHECK ("business_finance_settings"."verdict_borderline_min" > 0 and "business_finance_settings"."verdict_borderline_min" < "business_finance_settings"."verdict_profitable_min"),
	CONSTRAINT "business_finance_settings_early_age_days_check" CHECK ("business_finance_settings"."early_age_days" between 1 and 365),
	CONSTRAINT "business_finance_settings_early_spend_check" CHECK ("business_finance_settings"."early_spend_min_cents" >= 0),
	CONSTRAINT "business_finance_settings_budget_warn_percent_check" CHECK ("business_finance_settings"."budget_warn_percent" between 1 and 100),
	CONSTRAINT "business_finance_settings_device_kit_check" CHECK (("business_finance_settings"."device_kit_version" is null or char_length("business_finance_settings"."device_kit_version") between 1 and 40) and ("business_finance_settings"."device_kit_sha256" is null or "business_finance_settings"."device_kit_sha256" ~ '^[0-9a-f]{64}$'))
);
--> statement-breakpoint
CREATE TABLE "business_fx_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"day" date NOT NULL,
	"currency" text NOT NULL,
	"usd_per_unit" numeric(24, 12) NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"entered_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_fx_rates_currency_check" CHECK ("business_fx_rates"."currency" ~ '^[A-Z]{3}$' and "business_fx_rates"."currency" <> 'USD'),
	CONSTRAINT "business_fx_rates_rate_check" CHECK ("business_fx_rates"."usd_per_unit" > 0),
	CONSTRAINT "business_fx_rates_source_check" CHECK ("business_fx_rates"."source" in ('manual'))
);
--> statement-breakpoint
CREATE TABLE "business_ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"day" date NOT NULL,
	"direction" text NOT NULL,
	"category" text NOT NULL,
	"entry_kind" text NOT NULL,
	"area_id" uuid,
	"project_id" uuid,
	"roadmap_item_id" uuid,
	"business_campaign_id" uuid,
	"country" text,
	"subscription_kind" text,
	"acquisition" text,
	"source_id" uuid,
	"amount_cents" numeric(24, 7) NOT NULL,
	"currency" text NOT NULL,
	"fx_rate" numeric(24, 12) NOT NULL,
	"fx_rate_day" date,
	"fx_estimated" boolean DEFAULT false NOT NULL,
	"usd_cents" numeric(24, 7) NOT NULL,
	"certainty" text DEFAULT 'estimated' NOT NULL,
	"dedupe_key" text NOT NULL,
	"writer_kind" text NOT NULL,
	"entered_by_user_id" text,
	"source_key_id" uuid,
	"batch_key" text,
	"vendor" text,
	"note" text,
	"attachment_asset_id" uuid,
	"recurring" boolean DEFAULT false NOT NULL,
	"recurring_key" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"revision_history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"first_received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"replaces_entry_id" uuid,
	"voided_at" timestamp with time zone,
	"voided_by_user_id" text,
	"void_reason" text,
	"adjusts_month" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_ledger_entries_direction_check" CHECK ("business_ledger_entries"."direction" in ('income','expense')),
	CONSTRAINT "business_ledger_entries_entry_kind_check" CHECK ("business_ledger_entries"."entry_kind" in ('source','manual','replacement','close_adjustment','prior_period_adjustment')),
	CONSTRAINT "business_ledger_entries_certainty_check" CHECK ("business_ledger_entries"."certainty" in ('estimated','final')),
	CONSTRAINT "business_ledger_entries_writer_kind_check" CHECK ("business_ledger_entries"."writer_kind" in ('user','device','pull','system')),
	CONSTRAINT "business_ledger_entries_acquisition_check" CHECK ("business_ledger_entries"."acquisition" is null or "business_ledger_entries"."acquisition" in ('ad','organic','unknown')),
	CONSTRAINT "business_ledger_entries_subscription_kind_check" CHECK ("business_ledger_entries"."subscription_kind" is null or "business_ledger_entries"."subscription_kind" in ('new','renewal')),
	CONSTRAINT "business_ledger_entries_category_check" CHECK (("business_ledger_entries"."direction" = 'income' and "business_ledger_entries"."category" in ('customers_paid','store_tax','refunds','store_commission','in_app_ads','other_income')) or ("business_ledger_entries"."direction" = 'expense' and "business_ledger_entries"."category" in ('ad_spend','creative','store_page','content','servers','tools','subscriptions','salaries','fixed_other','other_expense'))),
	CONSTRAINT "business_ledger_entries_sign_check" CHECK ("business_ledger_entries"."entry_kind" in ('close_adjustment','prior_period_adjustment') or ("business_ledger_entries"."category" in ('store_tax','refunds','store_commission') and "business_ledger_entries"."amount_cents" <= 0 and "business_ledger_entries"."usd_cents" <= 0) or ("business_ledger_entries"."category" not in ('store_tax','refunds','store_commission') and "business_ledger_entries"."amount_cents" >= 0 and "business_ledger_entries"."usd_cents" >= 0)),
	CONSTRAINT "business_ledger_entries_subscription_fields_check" CHECK (("business_ledger_entries"."subscription_kind" is null and "business_ledger_entries"."acquisition" is null) or "business_ledger_entries"."category" in ('customers_paid','store_tax','refunds','store_commission')),
	CONSTRAINT "business_ledger_entries_area_check" CHECK ("business_ledger_entries"."area_id" is null or "business_ledger_entries"."category" in ('ad_spend','creative','store_page','content')),
	CONSTRAINT "business_ledger_entries_currency_check" CHECK ("business_ledger_entries"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "business_ledger_entries_usd_rate_check" CHECK ("business_ledger_entries"."currency" <> 'USD' or "business_ledger_entries"."fx_rate" = 1),
	CONSTRAINT "business_ledger_entries_fx_rate_check" CHECK ("business_ledger_entries"."fx_rate" > 0),
	CONSTRAINT "business_ledger_entries_country_check" CHECK ("business_ledger_entries"."country" is null or "business_ledger_entries"."country" ~ '^[A-Z]{2}$'),
	CONSTRAINT "business_ledger_entries_adjusts_month_check" CHECK ("business_ledger_entries"."adjusts_month" is null or "business_ledger_entries"."adjusts_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "business_ledger_entries_void_check" CHECK (("business_ledger_entries"."voided_at" is null) = ("business_ledger_entries"."voided_by_user_id" is null)),
	CONSTRAINT "business_ledger_entries_revision_check" CHECK ("business_ledger_entries"."revision" >= 1)
);
--> statement-breakpoint
CREATE TABLE "business_measures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"day" date NOT NULL,
	"metric" text NOT NULL,
	"unit" text NOT NULL,
	"value" numeric(24, 7) NOT NULL,
	"project_id" uuid,
	"business_campaign_id" uuid,
	"country" text,
	"acquisition" text,
	"source_id" uuid,
	"dedupe_key" text NOT NULL,
	"source_key_id" uuid,
	"batch_key" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_measures_metric_check" CHECK ("business_measures"."metric" in ('ad_impressions','ad_taps','ad_installs','ad_tap_installs','installs','trials_started','new_paid_subscribers','active_paid_subscribers','expired_subscribers','refund_count','trials_started_by_install','new_paid_by_install','screen_revenue_net','screen_revenue_gross')),
	CONSTRAINT "business_measures_unit_check" CHECK ("business_measures"."unit" in ('count','usd_cents')),
	CONSTRAINT "business_measures_value_check" CHECK ("business_measures"."value" >= 0),
	CONSTRAINT "business_measures_country_check" CHECK ("business_measures"."country" is null or "business_measures"."country" ~ '^[A-Z]{2}$'),
	CONSTRAINT "business_measures_acquisition_check" CHECK ("business_measures"."acquisition" is null or "business_measures"."acquisition" in ('ad','organic','unknown')),
	CONSTRAINT "business_measures_unit_metric_check" CHECK (("business_measures"."metric" in ('screen_revenue_net','screen_revenue_gross')) = ("business_measures"."unit" = 'usd_cents'))
);
--> statement-breakpoint
CREATE TABLE "business_month_closes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"month" text NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"checklist" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"store_reports" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"dismissed_reminders" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"diff" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by_user_id" text,
	"reopened_at" timestamp with time zone,
	"reopened_by_user_id" text,
	"reopen_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_month_closes_month_check" CHECK ("business_month_closes"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "business_month_closes_state_check" CHECK ("business_month_closes"."state" in ('open','closed')),
	CONSTRAINT "business_month_closes_closed_check" CHECK ("business_month_closes"."state" <> 'closed' or "business_month_closes"."closed_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "business_source_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"setup_id" uuid,
	"public_key_spki" text NOT NULL,
	"fingerprint" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"activated_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	"replaced_by_key_id" uuid,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_source_keys_state_check" CHECK ("business_source_keys"."state" in ('pending','active','revoked')),
	CONSTRAINT "business_source_keys_revoked_reason_check" CHECK ("business_source_keys"."revoked_reason" is null or "business_source_keys"."revoked_reason" in ('disconnected','rotated','superseded','setup_cancelled','leak_suspected','source_archived')),
	CONSTRAINT "business_source_keys_revoked_check" CHECK (("business_source_keys"."state" = 'revoked') = ("business_source_keys"."revoked_at" is not null)),
	CONSTRAINT "business_source_keys_fingerprint_check" CHECK ("business_source_keys"."fingerprint" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "business_areas" ADD CONSTRAINT "business_areas_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_areas" ADD CONSTRAINT "business_areas_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_areas" ADD CONSTRAINT "business_areas_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_budgets" ADD CONSTRAINT "business_budgets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_budgets" ADD CONSTRAINT "business_budgets_area_id_business_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."business_areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_budgets" ADD CONSTRAINT "business_budgets_roadmap_item_id_roadmap_items_id_fk" FOREIGN KEY ("roadmap_item_id") REFERENCES "public"."roadmap_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_budgets" ADD CONSTRAINT "business_budgets_previous_budget_id_business_budgets_id_fk" FOREIGN KEY ("previous_budget_id") REFERENCES "public"."business_budgets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_budgets" ADD CONSTRAINT "business_budgets_drafted_by_agent_id_agents_id_fk" FOREIGN KEY ("drafted_by_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_campaigns" ADD CONSTRAINT "business_campaigns_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_campaigns" ADD CONSTRAINT "business_campaigns_source_id_business_data_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."business_data_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_campaigns" ADD CONSTRAINT "business_campaigns_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_campaigns" ADD CONSTRAINT "business_campaigns_area_id_business_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."business_areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_campaigns" ADD CONSTRAINT "business_campaigns_roadmap_item_id_roadmap_items_id_fk" FOREIGN KEY ("roadmap_item_id") REFERENCES "public"."roadmap_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_cohort_returns" ADD CONSTRAINT "business_cohort_returns_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_cohort_returns" ADD CONSTRAINT "business_cohort_returns_source_id_business_data_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."business_data_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_cohort_returns" ADD CONSTRAINT "business_cohort_returns_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_cohort_returns" ADD CONSTRAINT "business_cohort_returns_business_campaign_id_business_campaigns_id_fk" FOREIGN KEY ("business_campaign_id") REFERENCES "public"."business_campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_data_sources" ADD CONSTRAINT "business_data_sources_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_data_sources" ADD CONSTRAINT "business_data_sources_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_data_sources" ADD CONSTRAINT "business_data_sources_secret_id_company_secrets_id_fk" FOREIGN KEY ("secret_id") REFERENCES "public"."company_secrets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_data_sources" ADD CONSTRAINT "business_data_sources_device_agent_id_agents_id_fk" FOREIGN KEY ("device_agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_data_sources" ADD CONSTRAINT "business_data_sources_environment_id_environments_id_fk" FOREIGN KEY ("environment_id") REFERENCES "public"."environments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_data_sources" ADD CONSTRAINT "business_data_sources_device_id_ai_account_hosts_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."ai_account_hosts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_decision_links" ADD CONSTRAINT "business_decision_links_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_decision_links" ADD CONSTRAINT "business_decision_links_interaction_id_issue_thread_interactions_id_fk" FOREIGN KEY ("interaction_id") REFERENCES "public"."issue_thread_interactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_decision_links" ADD CONSTRAINT "business_decision_links_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_decision_links" ADD CONSTRAINT "business_decision_links_budget_id_business_budgets_id_fk" FOREIGN KEY ("budget_id") REFERENCES "public"."business_budgets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_decision_links" ADD CONSTRAINT "business_decision_links_area_id_business_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."business_areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_decision_links" ADD CONSTRAINT "business_decision_links_roadmap_item_id_roadmap_items_id_fk" FOREIGN KEY ("roadmap_item_id") REFERENCES "public"."roadmap_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_decision_links" ADD CONSTRAINT "business_decision_links_business_campaign_id_business_campaigns_id_fk" FOREIGN KEY ("business_campaign_id") REFERENCES "public"."business_campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_decision_links" ADD CONSTRAINT "business_decision_links_source_id_business_data_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."business_data_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_decision_links" ADD CONSTRAINT "business_decision_links_requested_project_id_projects_id_fk" FOREIGN KEY ("requested_project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_device_setups" ADD CONSTRAINT "business_device_setups_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_device_setups" ADD CONSTRAINT "business_device_setups_source_id_business_data_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."business_data_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_device_setups" ADD CONSTRAINT "business_device_setups_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_device_setups" ADD CONSTRAINT "business_device_setups_environment_id_environments_id_fk" FOREIGN KEY ("environment_id") REFERENCES "public"."environments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_device_setups" ADD CONSTRAINT "business_device_setups_device_id_ai_account_hosts_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."ai_account_hosts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_device_setups" ADD CONSTRAINT "business_device_setups_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_device_setups" ADD CONSTRAINT "business_device_setups_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_device_setups" ADD CONSTRAINT "business_device_setups_recheck_issue_id_issues_id_fk" FOREIGN KEY ("recheck_issue_id") REFERENCES "public"."issues"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_device_setups" ADD CONSTRAINT "business_device_setups_device_key_id_business_source_keys_id_fk" FOREIGN KEY ("device_key_id") REFERENCES "public"."business_source_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_finance_settings" ADD CONSTRAINT "business_finance_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_fx_rates" ADD CONSTRAINT "business_fx_rates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_ledger_entries" ADD CONSTRAINT "business_ledger_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_ledger_entries" ADD CONSTRAINT "business_ledger_entries_area_id_business_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."business_areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_ledger_entries" ADD CONSTRAINT "business_ledger_entries_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_ledger_entries" ADD CONSTRAINT "business_ledger_entries_roadmap_item_id_roadmap_items_id_fk" FOREIGN KEY ("roadmap_item_id") REFERENCES "public"."roadmap_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_ledger_entries" ADD CONSTRAINT "business_ledger_entries_business_campaign_id_business_campaigns_id_fk" FOREIGN KEY ("business_campaign_id") REFERENCES "public"."business_campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_ledger_entries" ADD CONSTRAINT "business_ledger_entries_source_id_business_data_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."business_data_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_ledger_entries" ADD CONSTRAINT "business_ledger_entries_source_key_id_business_source_keys_id_fk" FOREIGN KEY ("source_key_id") REFERENCES "public"."business_source_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_ledger_entries" ADD CONSTRAINT "business_ledger_entries_attachment_asset_id_assets_id_fk" FOREIGN KEY ("attachment_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_ledger_entries" ADD CONSTRAINT "business_ledger_entries_replaces_entry_id_business_ledger_entries_id_fk" FOREIGN KEY ("replaces_entry_id") REFERENCES "public"."business_ledger_entries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_measures" ADD CONSTRAINT "business_measures_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_measures" ADD CONSTRAINT "business_measures_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_measures" ADD CONSTRAINT "business_measures_business_campaign_id_business_campaigns_id_fk" FOREIGN KEY ("business_campaign_id") REFERENCES "public"."business_campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_measures" ADD CONSTRAINT "business_measures_source_id_business_data_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."business_data_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_measures" ADD CONSTRAINT "business_measures_source_key_id_business_source_keys_id_fk" FOREIGN KEY ("source_key_id") REFERENCES "public"."business_source_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_month_closes" ADD CONSTRAINT "business_month_closes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_source_keys" ADD CONSTRAINT "business_source_keys_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_source_keys" ADD CONSTRAINT "business_source_keys_source_id_business_data_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."business_data_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_source_keys" ADD CONSTRAINT "business_source_keys_setup_id_business_device_setups_id_fk" FOREIGN KEY ("setup_id") REFERENCES "public"."business_device_setups"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_source_keys" ADD CONSTRAINT "business_source_keys_replaced_by_key_id_business_source_keys_id_fk" FOREIGN KEY ("replaced_by_key_id") REFERENCES "public"."business_source_keys"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "business_areas_company_key_uq" ON "business_areas" USING btree ("company_id","key");--> statement-breakpoint
CREATE INDEX "business_areas_company_status_idx" ON "business_areas" USING btree ("company_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "business_budgets_area_month_approved_uq" ON "business_budgets" USING btree ("company_id","area_id","month") WHERE "business_budgets"."status" = 'approved';--> statement-breakpoint
CREATE UNIQUE INDEX "business_budgets_area_month_requested_uq" ON "business_budgets" USING btree ("company_id","area_id","month") WHERE "business_budgets"."status" = 'requested';--> statement-breakpoint
CREATE UNIQUE INDEX "business_budgets_area_month_draft_uq" ON "business_budgets" USING btree ("company_id","area_id","month") WHERE "business_budgets"."status" = 'draft';--> statement-breakpoint
CREATE UNIQUE INDEX "business_budgets_campaign_approved_uq" ON "business_budgets" USING btree ("company_id","roadmap_item_id") WHERE "business_budgets"."status" = 'approved';--> statement-breakpoint
CREATE UNIQUE INDEX "business_budgets_campaign_requested_uq" ON "business_budgets" USING btree ("company_id","roadmap_item_id") WHERE "business_budgets"."status" = 'requested';--> statement-breakpoint
CREATE INDEX "business_budgets_company_month_idx" ON "business_budgets" USING btree ("company_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "business_campaigns_company_source_external_uq" ON "business_campaigns" USING btree ("company_id","source_id","external_id");--> statement-breakpoint
CREATE INDEX "business_campaigns_company_area_idx" ON "business_campaigns" USING btree ("company_id","area_id");--> statement-breakpoint
CREATE INDEX "business_campaigns_company_roadmap_idx" ON "business_campaigns" USING btree ("company_id","roadmap_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "business_cohort_returns_company_dedupe_uq" ON "business_cohort_returns" USING btree ("company_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "business_cohort_returns_company_campaign_install_idx" ON "business_cohort_returns" USING btree ("company_id","business_campaign_id","install_day");--> statement-breakpoint
CREATE UNIQUE INDEX "business_data_sources_company_key_uq" ON "business_data_sources" USING btree ("company_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "business_data_sources_company_service_project_uq" ON "business_data_sources" USING btree ("company_id","service","project_id") WHERE "business_data_sources"."archived_at" is null and "business_data_sources"."project_id" is not null;--> statement-breakpoint
CREATE INDEX "business_data_sources_next_pull_idx" ON "business_data_sources" USING btree ("next_pull_at") WHERE "business_data_sources"."mode" = 'server_pull' and "business_data_sources"."next_pull_at" is not null;--> statement-breakpoint
CREATE INDEX "business_data_sources_company_mode_idx" ON "business_data_sources" USING btree ("company_id","mode");--> statement-breakpoint
CREATE UNIQUE INDEX "business_decision_links_interaction_uq" ON "business_decision_links" USING btree ("interaction_id") WHERE "business_decision_links"."interaction_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "business_decision_links_budget_open_uq" ON "business_decision_links" USING btree ("company_id","budget_id") WHERE "business_decision_links"."kind" = 'budget_request' and "business_decision_links"."state" = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "business_decision_links_overrun_uq" ON "business_decision_links" USING btree ("company_id","area_id","month") WHERE "business_decision_links"."kind" = 'budget_overrun' and "business_decision_links"."state" in ('open','approved','rejected','changes_requested');--> statement-breakpoint
CREATE UNIQUE INDEX "business_decision_links_stop_open_uq" ON "business_decision_links" USING btree ("company_id","business_campaign_id") WHERE "business_decision_links"."kind" = 'campaign_stop' and "business_decision_links"."state" = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "business_decision_links_connection_open_uq" ON "business_decision_links" USING btree ("company_id","requested_service","requested_project_id") WHERE "business_decision_links"."kind" = 'connection_request' and "business_decision_links"."state" = 'open';--> statement-breakpoint
CREATE INDEX "business_decision_links_company_kind_state_idx" ON "business_decision_links" USING btree ("company_id","kind","state");--> statement-breakpoint
CREATE UNIQUE INDEX "business_device_setups_source_open_uq" ON "business_device_setups" USING btree ("source_id") WHERE "business_device_setups"."status" in ('task_queued','keys_reported','provider_done','check_failed','active');--> statement-breakpoint
CREATE INDEX "business_device_setups_company_source_idx" ON "business_device_setups" USING btree ("company_id","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "business_fx_rates_company_currency_day_uq" ON "business_fx_rates" USING btree ("company_id","currency","day");--> statement-breakpoint
CREATE UNIQUE INDEX "business_ledger_entries_company_dedupe_uq" ON "business_ledger_entries" USING btree ("company_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "business_ledger_entries_company_day_idx" ON "business_ledger_entries" USING btree ("company_id","day");--> statement-breakpoint
CREATE INDEX "business_ledger_entries_company_area_day_idx" ON "business_ledger_entries" USING btree ("company_id","area_id","day");--> statement-breakpoint
CREATE INDEX "business_ledger_entries_company_roadmap_idx" ON "business_ledger_entries" USING btree ("company_id","roadmap_item_id");--> statement-breakpoint
CREATE INDEX "business_ledger_entries_company_campaign_day_idx" ON "business_ledger_entries" USING btree ("company_id","business_campaign_id","day");--> statement-breakpoint
CREATE INDEX "business_ledger_entries_company_source_day_idx" ON "business_ledger_entries" USING btree ("company_id","source_id","day");--> statement-breakpoint
CREATE INDEX "business_ledger_entries_company_recurring_idx" ON "business_ledger_entries" USING btree ("company_id","recurring_key") WHERE "business_ledger_entries"."recurring_key" is not null and "business_ledger_entries"."voided_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "business_measures_company_dedupe_uq" ON "business_measures" USING btree ("company_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "business_measures_company_metric_day_idx" ON "business_measures" USING btree ("company_id","metric","day");--> statement-breakpoint
CREATE INDEX "business_measures_company_campaign_day_idx" ON "business_measures" USING btree ("company_id","business_campaign_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "business_month_closes_company_month_uq" ON "business_month_closes" USING btree ("company_id","month");--> statement-breakpoint
CREATE UNIQUE INDEX "business_source_keys_fingerprint_uq" ON "business_source_keys" USING btree ("fingerprint");--> statement-breakpoint
CREATE UNIQUE INDEX "business_source_keys_source_active_uq" ON "business_source_keys" USING btree ("source_id") WHERE "business_source_keys"."state" = 'active';--> statement-breakpoint
CREATE INDEX "business_source_keys_company_source_idx" ON "business_source_keys" USING btree ("company_id","source_id");