CREATE TABLE "document_ai_texts" (
	"document" text NOT NULL,
	"content" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "document_ai_texts_content_document_pk" PRIMARY KEY("content","document"),
	CONSTRAINT "document_ai_texts_content_check" CHECK ("document_ai_texts"."content" ~ '^[0-9a-f]{40}([0-9a-f]{24})?$')
);
--> statement-breakpoint
CREATE TABLE "document_draft_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"draft" uuid NOT NULL,
	"position" bigint GENERATED ALWAYS AS IDENTITY (sequence name "document_draft_files_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"type" text NOT NULL,
	"bytes" integer NOT NULL,
	"content" "bytea",
	"markdown" text NOT NULL,
	"lost" jsonb NOT NULL,
	CONSTRAINT "document_draft_files_type_check" CHECK ("document_draft_files"."type" in ('word', 'pdf', 'picture'))
);
--> statement-breakpoint
CREATE TABLE "document_draft_pictures" (
	"draft" uuid NOT NULL,
	"hash" text NOT NULL,
	"type" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"bytes" integer NOT NULL,
	"chosen" boolean DEFAULT true NOT NULL,
	"content" "bytea" NOT NULL,
	CONSTRAINT "document_draft_pictures_draft_hash_pk" PRIMARY KEY("draft","hash"),
	CONSTRAINT "document_draft_pictures_type_check" CHECK ("document_draft_pictures"."type" in ('image/png', 'image/jpeg', 'image/webp'))
);
--> statement-breakpoint
CREATE TABLE "document_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"use" text DEFAULT 'document' NOT NULL,
	"ref" text NOT NULL,
	"subject" jsonb NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"base" text,
	"failure" jsonb,
	"result" jsonb,
	"bytes" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "document_drafts_use_check" CHECK ("document_drafts"."use" in ('document', 'test_cases')),
	CONSTRAINT "document_drafts_state_check" CHECK ("document_drafts"."state" in ('open', 'running', 'ready', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
ALTER TABLE "document_draft_files" ADD CONSTRAINT "document_draft_files_draft_document_drafts_id_fk" FOREIGN KEY ("draft") REFERENCES "public"."document_drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_draft_pictures" ADD CONSTRAINT "document_draft_pictures_draft_document_drafts_id_fk" FOREIGN KEY ("draft") REFERENCES "public"."document_drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_drafts" ADD CONSTRAINT "document_drafts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_draft_files_draft_idx" ON "document_draft_files" USING btree ("draft","position");--> statement-breakpoint
CREATE INDEX "document_drafts_created_by_idx" ON "document_drafts" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "document_drafts_expires_at_idx" ON "document_drafts" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('ref-update', 'token-create', 'token-revoke', 'role-mapping-create', 'role-mapping-delete', 'proposal-redact', 'role-assignment-create', 'role-assignment-delete', 'sessions-end', 'comment-delete', 'ai-settings-change', 'interview-invite', 'interview-cancel', 'interview-proposal-revoke', 'mirror-sync', 'proposal-edit', 'ai-connection-check', 'mail-queue', 'mail-test', 'local-account', 'login', 'login-failed', 'colour-profile', 'interview-briefing-change', 'interview-pending', 'interview-mail', 'process-comment-delete', 'value-stream-report', 'value-stream-report-schedule', 'process-review-status', 'picture', 'document-confirmation', 'reader-report-delete', 'reader-report-help', 'document-draft'));