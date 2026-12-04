CREATE TABLE "creative_version_media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"label" text,
	"locale" text,
	"device" text,
	"caption" text,
	"verdict" text,
	"verdict_by_user_id" text,
	"verdict_at" timestamp with time zone,
	"verdict_carried" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "creative_version_media_verdict_chk" CHECK ("creative_version_media"."verdict" is null or "creative_version_media"."verdict" in ('ok', 'fix'))
);
--> statement-breakpoint
ALTER TABLE "creative_comments" ADD COLUMN "media_id" uuid;--> statement-breakpoint
ALTER TABLE "creative_version_media" ADD CONSTRAINT "creative_version_media_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_version_media" ADD CONSTRAINT "creative_version_media_version_id_creative_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."creative_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "creative_version_media_version_position_uq" ON "creative_version_media" USING btree ("version_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "creative_version_media_version_attachment_uq" ON "creative_version_media" USING btree ("version_id","attachment_id");--> statement-breakpoint
ALTER TABLE "creative_comments" ADD CONSTRAINT "creative_comments_media_id_creative_version_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."creative_version_media"("id") ON DELETE set null ON UPDATE no action;