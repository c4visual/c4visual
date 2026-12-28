CREATE TABLE "knowledge_state_tables" (
	"state" uuid NOT NULL,
	"key" text NOT NULL,
	"table" bigint NOT NULL,
	CONSTRAINT "knowledge_state_tables_state_key_pk" PRIMARY KEY("state","key")
);
--> statement-breakpoint
CREATE TABLE "knowledge_tables" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "knowledge_tables_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"source" uuid NOT NULL,
	"key" text NOT NULL,
	"database" text,
	"schema" text,
	"name" text NOT NULL,
	"columns" jsonb NOT NULL,
	"column_count" integer NOT NULL,
	"folded_name" text NOT NULL,
	"folded_columns" text[] NOT NULL,
	"folded_keys" text[] NOT NULL,
	"fingerprint" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "knowledge_jobs" DROP CONSTRAINT "knowledge_jobs_kind_check";--> statement-breakpoint
ALTER TABLE "knowledge_jobs" DROP CONSTRAINT "knowledge_jobs_reason_check";--> statement-breakpoint
ALTER TABLE "knowledge_sources" DROP CONSTRAINT "knowledge_sources_kind_check";--> statement-breakpoint
ALTER TABLE "knowledge_sources" DROP CONSTRAINT "knowledge_sources_basis_check";--> statement-breakpoint
ALTER TABLE "knowledge_states" ADD COLUMN "columns" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge_states" ADD COLUMN "dictionary" jsonb;--> statement-breakpoint
ALTER TABLE "knowledge_state_tables" ADD CONSTRAINT "knowledge_state_tables_state_knowledge_states_id_fk" FOREIGN KEY ("state") REFERENCES "public"."knowledge_states"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_state_tables" ADD CONSTRAINT "knowledge_state_tables_table_knowledge_tables_id_fk" FOREIGN KEY ("table") REFERENCES "public"."knowledge_tables"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_tables" ADD CONSTRAINT "knowledge_tables_source_knowledge_sources_id_fk" FOREIGN KEY ("source") REFERENCES "public"."knowledge_sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "knowledge_state_tables_table_idx" ON "knowledge_state_tables" USING btree ("table");--> statement-breakpoint
CREATE INDEX "knowledge_tables_source_idx" ON "knowledge_tables" USING btree ("source");--> statement-breakpoint
CREATE INDEX "knowledge_tables_columns_idx" ON "knowledge_tables" USING gin ("folded_columns");--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_sources_dictionary" ON "knowledge_sources" USING btree ("element") WHERE "knowledge_sources"."kind" = 'dictionary' and "knowledge_sources"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "knowledge_jobs" ADD CONSTRAINT "knowledge_jobs_kind_check" CHECK ("knowledge_jobs"."kind" in ('self-test', 'file'));--> statement-breakpoint
ALTER TABLE "knowledge_jobs" ADD CONSTRAINT "knowledge_jobs_reason_check" CHECK ("knowledge_jobs"."reason" is null or "knowledge_jobs"."reason" in ('unreachable', 'stalled', 'refused', 'error', 'limit', 'file-too-large', 'file-too-slow', 'file-needed-again'));--> statement-breakpoint
ALTER TABLE "knowledge_sources" ADD CONSTRAINT "knowledge_sources_kind_check" CHECK ("knowledge_sources"."kind" in ('files', 'wiki', 'dictionary'));--> statement-breakpoint
ALTER TABLE "knowledge_sources" ADD CONSTRAINT "knowledge_sources_basis_check" CHECK (("knowledge_sources"."basis" is null and "knowledge_sources"."basis_text" is null and "knowledge_sources"."basis_at" is null) or ("knowledge_sources"."basis" in ('licence', 'contract', 'consent', 'own', 'own-database') and "knowledge_sources"."basis_text" <> '' and "knowledge_sources"."basis_at" is not null));