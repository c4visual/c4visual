CREATE TABLE "interview_briefing_versions" (
	"version" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "interview_briefing_versions_version_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" uuid,
	"action" text NOT NULL,
	"restored_from" bigint,
	"briefing" text NOT NULL,
	"department_notes" jsonb NOT NULL,
	CONSTRAINT "interview_briefing_versions_action_check" CHECK ("interview_briefing_versions"."action" in ('save', 'restore', 'reset')),
	CONSTRAINT "interview_briefing_versions_size_check" CHECK (octet_length("interview_briefing_versions"."briefing") <= 20000)
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
ALTER TABLE "interviews" ADD COLUMN "focus_areas" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "interviews" ADD COLUMN "focus_note" text;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('ref-update', 'token-create', 'token-revoke', 'role-mapping-create', 'role-mapping-delete', 'proposal-redact', 'role-assignment-create', 'role-assignment-delete', 'sessions-end', 'comment-delete', 'ai-settings-change', 'interview-invite', 'interview-cancel', 'interview-proposal-revoke', 'mirror-sync', 'proposal-edit', 'ai-connection-check', 'mail-queue', 'mail-test', 'local-account', 'login', 'login-failed', 'colour-profile', 'interview-briefing-change'));--> statement-breakpoint
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_focus_areas_check" CHECK ("interviews"."focus_areas" <@ array['process-review', 'master-data', 'systems', 'tools-and-spreadsheets', 'roles-and-people', 'capabilities']::text[]);--> statement-breakpoint
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_focus_note_check" CHECK ("interviews"."focus_note" is null or char_length("interviews"."focus_note") between 1 and 500);