CREATE TABLE "value_stream_report_drafts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL,
	"idea" integer NOT NULL,
	"value_stream" text NOT NULL,
	"base_commit" text NOT NULL,
	"locale" text NOT NULL,
	"prompt_version" text NOT NULL,
	"model" text NOT NULL,
	"status" text NOT NULL,
	"draft" json NOT NULL,
	"plan_hash" text,
	"author_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"input_tokens" bigint NOT NULL,
	"output_tokens" bigint NOT NULL,
	"proposal_number" bigint,
	CONSTRAINT "value_stream_report_drafts_locale" CHECK ("value_stream_report_drafts"."locale" in ('de', 'en')),
	CONSTRAINT "value_stream_report_drafts_status" CHECK (("value_stream_report_drafts"."status" = 'ready' and "value_stream_report_drafts"."plan_hash" is not null) or ("value_stream_report_drafts"."status" = 'refused' and "value_stream_report_drafts"."plan_hash" is null and "value_stream_report_drafts"."proposal_number" is null)),
	CONSTRAINT "value_stream_report_drafts_idea_check" CHECK ("value_stream_report_drafts"."idea" between 0 and 1000),
	CONSTRAINT "value_stream_report_drafts_tokens" CHECK ("value_stream_report_drafts"."input_tokens" between 0 and 9007199254740991 and "value_stream_report_drafts"."output_tokens" between 0 and 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_origin_check";--> statement-breakpoint
ALTER TABLE "proposals" DROP CONSTRAINT "proposals_origin_check";--> statement-breakpoint
ALTER TABLE "value_stream_report_drafts" ADD CONSTRAINT "value_stream_report_drafts_report_id_value_stream_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."value_stream_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "value_stream_report_drafts_idea" ON "value_stream_report_drafts" USING btree ("report_id","idea","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "value_stream_report_drafts_proposal" ON "value_stream_report_drafts" USING btree ("proposal_number") WHERE "value_stream_report_drafts"."proposal_number" is not null;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_origin_check" CHECK ("audit_events"."origin" is null or "audit_events"."origin" in ('upload', 'editor', 'form', 'bpmn', 'review', 'merge', 'mcp', 'git', 'interview', 'ref', 'scenario', 'import', 'ai'));--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_origin_check" CHECK ("proposals"."origin" in ('upload', 'editor', 'form', 'bpmn', 'review', 'merge', 'mcp', 'git', 'interview', 'scenario', 'import', 'ai'));