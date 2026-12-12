CREATE TABLE "value_stream_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"value_stream" text NOT NULL,
	"commit" text NOT NULL,
	"locale" text NOT NULL,
	"prompt_version" text NOT NULL,
	"model" text NOT NULL,
	"score" real,
	"report" jsonb NOT NULL,
	"author_kind" text NOT NULL,
	"author_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"input_tokens" bigint NOT NULL,
	"output_tokens" bigint NOT NULL,
	CONSTRAINT "value_stream_reports_locale" CHECK ("value_stream_reports"."locale" in ('de', 'en')),
	CONSTRAINT "value_stream_reports_author" CHECK (("value_stream_reports"."author_kind" = 'user' and "value_stream_reports"."author_id" is not null) or ("value_stream_reports"."author_kind" = 'schedule' and "value_stream_reports"."author_id" is null)),
	CONSTRAINT "value_stream_reports_tokens" CHECK ("value_stream_reports"."input_tokens" between 0 and 9007199254740991 and "value_stream_reports"."output_tokens" between 0 and 9007199254740991),
	CONSTRAINT "value_stream_reports_score" CHECK ("value_stream_reports"."score" is null or "value_stream_reports"."score" between 1 and 10)
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
ALTER TABLE "ai_budget_calls" ADD COLUMN "purpose" text DEFAULT 'interview' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_monthly_usage" ADD COLUMN "report_consumed_tokens" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_monthly_usage" ADD COLUMN "report_reserved_tokens" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "value_stream_reports_judged" ON "value_stream_reports" USING btree ("value_stream","commit","locale","prompt_version","model");--> statement-breakpoint
CREATE INDEX "value_stream_reports_stream_created" ON "value_stream_reports" USING btree ("value_stream","created_at");--> statement-breakpoint
ALTER TABLE "ai_budget_calls" ADD CONSTRAINT "ai_budget_calls_purpose" CHECK ("ai_budget_calls"."purpose" in ('interview', 'report'));--> statement-breakpoint
ALTER TABLE "ai_monthly_usage" ADD CONSTRAINT "ai_monthly_usage_report" CHECK ("ai_monthly_usage"."report_consumed_tokens" between 0 and 9007199254740991 and "ai_monthly_usage"."report_reserved_tokens" between 0 and 9007199254740991);--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('ref-update', 'token-create', 'token-revoke', 'role-mapping-create', 'role-mapping-delete', 'proposal-redact', 'role-assignment-create', 'role-assignment-delete', 'sessions-end', 'comment-delete', 'ai-settings-change', 'interview-invite', 'interview-cancel', 'interview-proposal-revoke', 'mirror-sync', 'proposal-edit', 'ai-connection-check', 'mail-queue', 'mail-test', 'local-account', 'login', 'login-failed', 'colour-profile', 'interview-briefing-change', 'interview-pending', 'interview-mail', 'process-comment-delete', 'value-stream-report'));