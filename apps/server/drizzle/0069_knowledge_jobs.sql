CREATE TABLE "knowledge_container" (
	"id" integer PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"last_contact_at" timestamp with time zone NOT NULL,
	CONSTRAINT "knowledge_container_one_row_check" CHECK ("knowledge_container"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "knowledge_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"lane" text NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"passes_input" boolean DEFAULT false NOT NULL,
	"subject" uuid,
	"parameters" jsonb NOT NULL,
	"kept" jsonb,
	"created_by" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"lease" uuid,
	"lease_until" timestamp with time zone,
	"progress_at" timestamp with time zone,
	"last_batch" integer DEFAULT 0 NOT NULL,
	"pictures" integer DEFAULT 0 NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"reason" text,
	CONSTRAINT "knowledge_jobs_kind_check" CHECK ("knowledge_jobs"."kind" in ('self-test')),
	CONSTRAINT "knowledge_jobs_lane_check" CHECK ("knowledge_jobs"."lane" in ('wiki', 'other')),
	CONSTRAINT "knowledge_jobs_status_check" CHECK ("knowledge_jobs"."status" in ('waiting', 'running', 'done', 'failed')),
	CONSTRAINT "knowledge_jobs_reason_check" CHECK ("knowledge_jobs"."reason" is null or "knowledge_jobs"."reason" in ('unreachable', 'stalled', 'refused', 'error', 'limit', 'file-needed-again')),
	CONSTRAINT "knowledge_jobs_lease_check" CHECK (("knowledge_jobs"."status" = 'running') = ("knowledge_jobs"."lease" is not null and "knowledge_jobs"."lease_until" is not null))
);
--> statement-breakpoint
ALTER TABLE "knowledge_jobs" ADD CONSTRAINT "knowledge_jobs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "knowledge_jobs_status_idx" ON "knowledge_jobs" USING btree ("status","lane","created_at");--> statement-breakpoint
CREATE INDEX "knowledge_jobs_subject_idx" ON "knowledge_jobs" USING btree ("subject");--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_jobs_running_idx" ON "knowledge_jobs" USING btree ("lane") WHERE "knowledge_jobs"."status" = 'running';--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_jobs_self_test_idx" ON "knowledge_jobs" USING btree ("kind") WHERE "knowledge_jobs"."kind" = 'self-test' and "knowledge_jobs"."status" in ('waiting', 'running');