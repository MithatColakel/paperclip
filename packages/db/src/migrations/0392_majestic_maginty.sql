CREATE TABLE "ai_account_company_order" (
	"company_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"updated_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_account_company_order_pk" PRIMARY KEY("company_id","account_id"),
	CONSTRAINT "ai_account_company_order_position_check" CHECK ("ai_account_company_order"."position" between 0 and 99)
);
--> statement-breakpoint
ALTER TABLE "ai_accounts" DROP CONSTRAINT "ai_accounts_limit_reason_check";--> statement-breakpoint
ALTER TABLE "ai_account_agent_bindings" ADD COLUMN "auto_order" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_accounts" ADD COLUMN "usage_cap_percent" integer;--> statement-breakpoint
ALTER TABLE "ai_account_company_order" ADD CONSTRAINT "ai_account_company_order_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_account_company_order" ADD CONSTRAINT "ai_account_company_order_account_id_ai_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ai_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_account_company_order_position_uq" ON "ai_account_company_order" USING btree ("company_id","position");--> statement-breakpoint
CREATE INDEX "ai_account_company_order_account_idx" ON "ai_account_company_order" USING btree ("account_id");--> statement-breakpoint
ALTER TABLE "ai_account_agent_bindings" ADD CONSTRAINT "ai_account_agent_bindings_auto_order_check" CHECK (not "ai_account_agent_bindings"."auto_order" or "ai_account_agent_bindings"."mode" = 'pool_account');--> statement-breakpoint
ALTER TABLE "ai_accounts" ADD CONSTRAINT "ai_accounts_usage_cap_check" CHECK ("ai_accounts"."usage_cap_percent" is null or "ai_accounts"."usage_cap_percent" between 1 and 100);--> statement-breakpoint
ALTER TABLE "ai_accounts" ADD CONSTRAINT "ai_accounts_limit_reason_check" CHECK ("ai_accounts"."limit_reason" is null or "ai_accounts"."limit_reason" in ('provider_quota','credit_balance','manual','usage_cap'));