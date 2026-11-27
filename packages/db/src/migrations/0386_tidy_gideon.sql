CREATE TABLE "agent_integration_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"integration_key" text NOT NULL,
	"status" text DEFAULT 'partial' NOT NULL,
	"limits" jsonb DEFAULT '{"allowed":[],"needsDecision":[]}'::jsonb NOT NULL,
	"secret_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"expires_at" timestamp with time zone,
	"last_checked_at" timestamp with time zone,
	"last_check_ok" boolean,
	"last_check_message" text,
	"granted_by_user_id" text,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_integration_grants" ADD CONSTRAINT "agent_integration_grants_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_integration_grants" ADD CONSTRAINT "agent_integration_grants_agent_fk" FOREIGN KEY ("company_id","agent_id") REFERENCES "public"."agents"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_integration_grants_active_agent_key_uq" ON "agent_integration_grants" USING btree ("agent_id","integration_key") WHERE "agent_integration_grants"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "agent_integration_grants_company_idx" ON "agent_integration_grants" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "agent_integration_grants_agent_idx" ON "agent_integration_grants" USING btree ("agent_id");