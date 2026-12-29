CREATE TABLE "knowledge_confirmations" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "knowledge_confirmations_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"source" uuid NOT NULL,
	"by" uuid,
	"by_name" text,
	"at" timestamp with time zone NOT NULL,
	"answers" jsonb NOT NULL,
	"files" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_state_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"state" uuid NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"bytes" bigint NOT NULL,
	"title" text NOT NULL,
	"version" text,
	"edition" date,
	"pictures" boolean NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"restricted" boolean DEFAULT false NOT NULL,
	"copy_confirmed" boolean DEFAULT false NOT NULL,
	"pages" integer DEFAULT 0 NOT NULL,
	"total" integer,
	"textless" integer DEFAULT 0 NOT NULL,
	"tables" integer DEFAULT 0 NOT NULL,
	"picture_count" integer DEFAULT 0 NOT NULL,
	"before" jsonb,
	"report" jsonb,
	CONSTRAINT "knowledge_state_files_status_check" CHECK ("knowledge_state_files"."status" in ('waiting', 'reading', 'read', 'failed', 'left-out'))
);
--> statement-breakpoint
ALTER TABLE "knowledge_confirmations" ADD CONSTRAINT "knowledge_confirmations_source_knowledge_sources_id_fk" FOREIGN KEY ("source") REFERENCES "public"."knowledge_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_confirmations" ADD CONSTRAINT "knowledge_confirmations_by_users_id_fk" FOREIGN KEY ("by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_state_files" ADD CONSTRAINT "knowledge_state_files_state_knowledge_states_id_fk" FOREIGN KEY ("state") REFERENCES "public"."knowledge_states"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "knowledge_confirmations_source_idx" ON "knowledge_confirmations" USING btree ("source");--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_state_files_name_idx" ON "knowledge_state_files" USING btree ("state","name");