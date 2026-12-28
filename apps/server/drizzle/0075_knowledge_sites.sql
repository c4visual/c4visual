CREATE TABLE "knowledge_site_pages" (
	"state" uuid NOT NULL,
	"key" text NOT NULL,
	"address" text NOT NULL,
	"place" bigint GENERATED ALWAYS AS IDENTITY (sequence name "knowledge_site_pages_place_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"is_done" boolean DEFAULT false NOT NULL,
	CONSTRAINT "knowledge_site_pages_state_key_pk" PRIMARY KEY("state","key")
);
--> statement-breakpoint
CREATE TABLE "knowledge_sites" (
	"state" uuid PRIMARY KEY NOT NULL,
	"start" text NOT NULL,
	"pictures" boolean NOT NULL,
	"pause" integer NOT NULL,
	"by_person" boolean DEFAULT false NOT NULL,
	"closed" jsonb,
	"started_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "knowledge_jobs" DROP CONSTRAINT "knowledge_jobs_kind_check";--> statement-breakpoint
ALTER TABLE "knowledge_site_pages" ADD CONSTRAINT "knowledge_site_pages_state_knowledge_sites_state_fk" FOREIGN KEY ("state") REFERENCES "public"."knowledge_sites"("state") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_sites" ADD CONSTRAINT "knowledge_sites_state_knowledge_states_id_fk" FOREIGN KEY ("state") REFERENCES "public"."knowledge_states"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "knowledge_site_pages_next_idx" ON "knowledge_site_pages" USING btree ("state","is_done","place");--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_jobs_site_idx" ON "knowledge_jobs" USING btree ("kind") WHERE "knowledge_jobs"."kind" = 'site' and "knowledge_jobs"."status" in ('waiting', 'running');--> statement-breakpoint
ALTER TABLE "knowledge_jobs" ADD CONSTRAINT "knowledge_jobs_kind_check" CHECK ("knowledge_jobs"."kind" in ('self-test', 'file', 'site-look', 'site'));