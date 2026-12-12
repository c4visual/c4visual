CREATE TABLE "value_stream_report_mails" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "value_stream_report_mails_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"user_id" uuid NOT NULL,
	"value_stream" text NOT NULL,
	"value_stream_name" text NOT NULL,
	"report_id" uuid,
	"score" real,
	"previous_score" real,
	"reason" text,
	"created_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	CONSTRAINT "value_stream_report_mails_kind" CHECK (("value_stream_report_mails"."kind" = 'report-available' and "value_stream_report_mails"."report_id" is not null) or ("value_stream_report_mails"."kind" = 'report-skipped' and "value_stream_report_mails"."reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "value_stream_report_schedules" (
	"value_stream" text PRIMARY KEY NOT NULL,
	"weekday" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"last_run_at" timestamp with time zone,
	"last_checked_at" timestamp with time zone,
	"last_outcome" text,
	"last_reason" text,
	"last_report_id" uuid,
	"lease_owner" uuid,
	"lease_until" timestamp with time zone,
	CONSTRAINT "value_stream_report_schedules_weekday" CHECK ("value_stream_report_schedules"."weekday" between 1 and 7),
	CONSTRAINT "value_stream_report_schedules_outcome" CHECK ("value_stream_report_schedules"."last_outcome" is null or "value_stream_report_schedules"."last_outcome" in ('created', 'unchanged', 'skipped', 'failed')),
	CONSTRAINT "value_stream_report_schedules_reason" CHECK ("value_stream_report_schedules"."last_reason" is null or "value_stream_report_schedules"."last_reason" in ('disabled', 'missing_key', 'report', 'report_month', 'month', 'no_main', 'no_value_stream', 'refusal', 'max_tokens', 'invalid_response', 'no_valid_points', 'provider'))
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
ALTER TABLE "value_stream_report_mails" ADD CONSTRAINT "value_stream_report_mails_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "value_stream_report_mails" ADD CONSTRAINT "value_stream_report_mails_report_id_value_stream_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."value_stream_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "value_stream_report_schedules" ADD CONSTRAINT "value_stream_report_schedules_last_report_id_value_stream_reports_id_fk" FOREIGN KEY ("last_report_id") REFERENCES "public"."value_stream_reports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "value_stream_report_mails_user" ON "value_stream_report_mails" USING btree ("user_id","kind","created_at");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('ref-update', 'token-create', 'token-revoke', 'role-mapping-create', 'role-mapping-delete', 'proposal-redact', 'role-assignment-create', 'role-assignment-delete', 'sessions-end', 'comment-delete', 'ai-settings-change', 'interview-invite', 'interview-cancel', 'interview-proposal-revoke', 'mirror-sync', 'proposal-edit', 'ai-connection-check', 'mail-queue', 'mail-test', 'local-account', 'login', 'login-failed', 'colour-profile', 'interview-briefing-change', 'interview-pending', 'interview-mail', 'process-comment-delete', 'value-stream-report', 'value-stream-report-schedule'));