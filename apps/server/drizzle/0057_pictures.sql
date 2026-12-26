CREATE TABLE "pictures" (
	"hash" text PRIMARY KEY NOT NULL,
	"purpose" text NOT NULL,
	"type" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"bytes" integer NOT NULL,
	"content" "bytea",
	"created_at" timestamp with time zone NOT NULL,
	"created_by" uuid,
	"uploaded_at" timestamp with time zone NOT NULL,
	"removed_at" timestamp with time zone,
	"refused" boolean DEFAULT false NOT NULL,
	CONSTRAINT "pictures_hash_check" CHECK ("pictures"."hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "pictures_purpose_check" CHECK ("pictures"."purpose" in ('document')),
	CONSTRAINT "pictures_type_check" CHECK ("pictures"."type" in ('image/png', 'image/jpeg', 'image/webp')),
	CONSTRAINT "pictures_removed_check" CHECK (("pictures"."content" is null) = ("pictures"."removed_at" is not null) and (not "pictures"."refused" or "pictures"."removed_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
ALTER TABLE "pictures" ADD CONSTRAINT "pictures_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pictures_uploaded_at_idx" ON "pictures" USING btree ("uploaded_at");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('ref-update', 'token-create', 'token-revoke', 'role-mapping-create', 'role-mapping-delete', 'proposal-redact', 'role-assignment-create', 'role-assignment-delete', 'sessions-end', 'comment-delete', 'ai-settings-change', 'interview-invite', 'interview-cancel', 'interview-proposal-revoke', 'mirror-sync', 'proposal-edit', 'ai-connection-check', 'mail-queue', 'mail-test', 'local-account', 'login', 'login-failed', 'colour-profile', 'interview-briefing-change', 'interview-pending', 'interview-mail', 'process-comment-delete', 'value-stream-report', 'value-stream-report-schedule', 'process-review-status', 'picture'));