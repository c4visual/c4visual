CREATE TABLE "interview_pending_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"department" text NOT NULL,
	"invited_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"focus_areas" text[] DEFAULT '{}'::text[] NOT NULL,
	"focus_note" text,
	CONSTRAINT "interview_pending_invitations_email_check" CHECK ("interview_pending_invitations"."email" = lower(btrim("interview_pending_invitations"."email")) and char_length("interview_pending_invitations"."email") between 3 and 254),
	CONSTRAINT "interview_pending_invitations_department_check" CHECK ("interview_pending_invitations"."department" ~ '^[A-Za-z_][A-Za-z0-9_]{0,63}$'),
	CONSTRAINT "interview_pending_invitations_focus_areas_check" CHECK ("interview_pending_invitations"."focus_areas" <@ array['process-review', 'master-data', 'systems', 'tools-and-spreadsheets', 'roles-and-people', 'capabilities', 'kpis-and-reports', 'value-stream']::text[]),
	CONSTRAINT "interview_pending_invitations_focus_note_check" CHECK ("interview_pending_invitations"."focus_note" is null or char_length("interview_pending_invitations"."focus_note") between 1 and 500)
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
ALTER TABLE "interview_pending_invitations" ADD CONSTRAINT "interview_pending_invitations_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "interview_pending_invitations_email_department" ON "interview_pending_invitations" USING btree ("email","department");--> statement-breakpoint
CREATE INDEX "interview_pending_invitations_expiry_idx" ON "interview_pending_invitations" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('ref-update', 'token-create', 'token-revoke', 'role-mapping-create', 'role-mapping-delete', 'proposal-redact', 'role-assignment-create', 'role-assignment-delete', 'sessions-end', 'comment-delete', 'ai-settings-change', 'interview-invite', 'interview-cancel', 'interview-proposal-revoke', 'mirror-sync', 'proposal-edit', 'ai-connection-check', 'mail-queue', 'mail-test', 'local-account', 'login', 'login-failed', 'colour-profile', 'interview-briefing-change', 'interview-pending'));