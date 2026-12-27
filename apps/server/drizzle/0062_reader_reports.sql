CREATE TABLE "reader_report_help" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"text" text,
	"link" text,
	CONSTRAINT "reader_report_help_one_row" CHECK ("reader_report_help"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "reader_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"text" text NOT NULL,
	"element_key" text NOT NULL,
	"step" text,
	"read_ref" text NOT NULL,
	"commit" text NOT NULL,
	"ref" text NOT NULL,
	"department" text,
	"day" date NOT NULL,
	"closed_on" date,
	"proposal" bigint,
	"answer_commit" text,
	CONSTRAINT "reader_reports_kind_check" CHECK ("reader_reports"."kind" in ('wrong', 'missing')),
	CONSTRAINT "reader_reports_state_check" CHECK ("reader_reports"."state" in ('open', 'done', 'dismissed')),
	CONSTRAINT "reader_reports_closed_check" CHECK (("reader_reports"."state" = 'open') = ("reader_reports"."closed_on" is null))
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
CREATE INDEX "reader_reports_ref_idx" ON "reader_reports" USING btree ("ref","state");--> statement-breakpoint
ALTER TABLE "proposal_reads" DROP COLUMN "read_at";--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('ref-update', 'token-create', 'token-revoke', 'role-mapping-create', 'role-mapping-delete', 'proposal-redact', 'role-assignment-create', 'role-assignment-delete', 'sessions-end', 'comment-delete', 'ai-settings-change', 'interview-invite', 'interview-cancel', 'interview-proposal-revoke', 'mirror-sync', 'proposal-edit', 'ai-connection-check', 'mail-queue', 'mail-test', 'local-account', 'login', 'login-failed', 'colour-profile', 'interview-briefing-change', 'interview-pending', 'interview-mail', 'process-comment-delete', 'value-stream-report', 'value-stream-report-schedule', 'process-review-status', 'picture', 'reader-report-delete', 'reader-report-help'));