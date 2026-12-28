CREATE TABLE "knowledge_pages" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "knowledge_pages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"source" uuid NOT NULL,
	"reference" text NOT NULL,
	"title" text NOT NULL,
	"text" text NOT NULL,
	"bytes" integer NOT NULL,
	"original" jsonb NOT NULL,
	"version" text,
	"date" date,
	"revision" text,
	"lost" jsonb NOT NULL,
	"unread" text,
	"pictures" text[] NOT NULL,
	"fingerprint" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"element" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"publisher" text NOT NULL,
	"version" text,
	"language" text,
	"licence" text,
	"rights_holder" text,
	"responsible" text,
	"ended" boolean DEFAULT false NOT NULL,
	"basis" text,
	"basis_text" text,
	"basis_by" uuid,
	"basis_by_name" text,
	"basis_at" timestamp with time zone,
	"ai" boolean DEFAULT false NOT NULL,
	"ai_by" uuid,
	"ai_by_name" text,
	"ai_at" timestamp with time zone,
	"live_state" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "knowledge_sources_kind_check" CHECK ("knowledge_sources"."kind" in ('files', 'wiki')),
	CONSTRAINT "knowledge_sources_publisher_check" CHECK ("knowledge_sources"."publisher" in ('vendor', 'own', 'other')),
	CONSTRAINT "knowledge_sources_basis_check" CHECK (("knowledge_sources"."basis" is null and "knowledge_sources"."basis_text" is null and "knowledge_sources"."basis_at" is null) or ("knowledge_sources"."basis" in ('licence', 'contract', 'consent', 'own') and "knowledge_sources"."basis_text" <> '' and "knowledge_sources"."basis_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "knowledge_state_pages" (
	"state" uuid NOT NULL,
	"key" text NOT NULL,
	"page" bigint NOT NULL,
	"parent" text,
	"below" text,
	"position" integer NOT NULL,
	"children" integer DEFAULT 0 NOT NULL,
	"read_at" timestamp with time zone NOT NULL,
	CONSTRAINT "knowledge_state_pages_state_key_pk" PRIMARY KEY("state","key")
);
--> statement-breakpoint
CREATE TABLE "knowledge_state_pictures" (
	"state" uuid NOT NULL,
	"hash" text NOT NULL,
	CONSTRAINT "knowledge_state_pictures_state_hash_pk" PRIMARY KEY("state","hash")
);
--> statement-breakpoint
CREATE TABLE "knowledge_states" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" uuid NOT NULL,
	"status" text NOT NULL,
	"prepared_kind" text NOT NULL,
	"prepared_by" uuid,
	"prepared_by_name" text,
	"uploaded" boolean NOT NULL,
	"base" uuid,
	"last_batch" integer DEFAULT 0 NOT NULL,
	"slow_pages" integer DEFAULT 0 NOT NULL,
	"pages" integer DEFAULT 0 NOT NULL,
	"bytes" bigint DEFAULT 0 NOT NULL,
	"picture_bytes" bigint DEFAULT 0 NOT NULL,
	"report" jsonb NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"used_at" timestamp with time zone,
	CONSTRAINT "knowledge_states_status_check" CHECK ("knowledge_states"."status" in ('filling', 'complete', 'stopped', 'failed', 'live', 'gone')),
	CONSTRAINT "knowledge_states_prepared_kind_check" CHECK ("knowledge_states"."prepared_kind" in ('person', 'schedule'))
);
--> statement-breakpoint
CREATE TABLE "knowledge_totals" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"text_bytes" bigint NOT NULL,
	CONSTRAINT "knowledge_totals_one_row" CHECK ("knowledge_totals"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "picture_totals" (
	"purpose" text PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"bytes" bigint NOT NULL,
	CONSTRAINT "picture_totals_purpose_check" CHECK ("picture_totals"."purpose" in ('document', 'knowledge'))
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
ALTER TABLE "pictures" DROP CONSTRAINT "pictures_purpose_check";--> statement-breakpoint
ALTER TABLE "knowledge_pages" ADD CONSTRAINT "knowledge_pages_source_knowledge_sources_id_fk" FOREIGN KEY ("source") REFERENCES "public"."knowledge_sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_sources" ADD CONSTRAINT "knowledge_sources_basis_by_users_id_fk" FOREIGN KEY ("basis_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_sources" ADD CONSTRAINT "knowledge_sources_ai_by_users_id_fk" FOREIGN KEY ("ai_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_state_pages" ADD CONSTRAINT "knowledge_state_pages_state_knowledge_states_id_fk" FOREIGN KEY ("state") REFERENCES "public"."knowledge_states"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_state_pages" ADD CONSTRAINT "knowledge_state_pages_page_knowledge_pages_id_fk" FOREIGN KEY ("page") REFERENCES "public"."knowledge_pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_state_pictures" ADD CONSTRAINT "knowledge_state_pictures_state_knowledge_states_id_fk" FOREIGN KEY ("state") REFERENCES "public"."knowledge_states"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_states" ADD CONSTRAINT "knowledge_states_source_knowledge_sources_id_fk" FOREIGN KEY ("source") REFERENCES "public"."knowledge_sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_states" ADD CONSTRAINT "knowledge_states_prepared_by_users_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "knowledge_pages_source_idx" ON "knowledge_pages" USING btree ("source");--> statement-breakpoint
CREATE INDEX "knowledge_sources_element_idx" ON "knowledge_sources" USING btree ("element");--> statement-breakpoint
CREATE INDEX "knowledge_state_pages_level_idx" ON "knowledge_state_pages" USING btree ("state","below","position","key");--> statement-breakpoint
CREATE INDEX "knowledge_state_pages_page_idx" ON "knowledge_state_pages" USING btree ("page");--> statement-breakpoint
CREATE INDEX "knowledge_state_pictures_hash_idx" ON "knowledge_state_pictures" USING btree ("hash");--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_states_open" ON "knowledge_states" USING btree ("source") WHERE "knowledge_states"."status" in ('filling', 'complete', 'stopped');--> statement-breakpoint
CREATE INDEX "knowledge_states_source_idx" ON "knowledge_states" USING btree ("source");--> statement-breakpoint
CREATE INDEX "knowledge_states_status_idx" ON "knowledge_states" USING btree ("status");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('ref-update', 'token-create', 'token-revoke', 'role-mapping-create', 'role-mapping-delete', 'proposal-redact', 'role-assignment-create', 'role-assignment-delete', 'sessions-end', 'comment-delete', 'ai-settings-change', 'interview-invite', 'interview-cancel', 'interview-proposal-revoke', 'mirror-sync', 'proposal-edit', 'ai-connection-check', 'mail-queue', 'mail-test', 'local-account', 'login', 'login-failed', 'colour-profile', 'interview-briefing-change', 'interview-pending', 'interview-mail', 'process-comment-delete', 'value-stream-report', 'value-stream-report-schedule', 'process-review-status', 'picture', 'document-confirmation', 'reader-report-delete', 'reader-report-help', 'document-draft', 'knowledge-source'));--> statement-breakpoint
ALTER TABLE "pictures" ADD CONSTRAINT "pictures_purpose_check" CHECK ("pictures"."purpose" in ('document', 'knowledge'));--> statement-breakpoint
-- What is stored already, so that the running total is right from the first upload on.
INSERT INTO "picture_totals" ("purpose", "count", "bytes") SELECT "purpose", count(*)::int, sum("bytes") FROM "pictures" WHERE "removed_at" IS NULL GROUP BY "purpose";
