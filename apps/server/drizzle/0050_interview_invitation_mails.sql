CREATE TABLE "interview_invitation_mails" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "interview_invitation_mails_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"interview_id" uuid,
	"pending_id" uuid,
	"department_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	CONSTRAINT "interview_invitation_mails_one_invitation_check" CHECK (("interview_invitation_mails"."interview_id" is null) <> ("interview_invitation_mails"."pending_id" is null))
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
ALTER TABLE "interview_invitation_mails" ADD CONSTRAINT "interview_invitation_mails_interview_id_interviews_id_fk" FOREIGN KEY ("interview_id") REFERENCES "public"."interviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_invitation_mails" ADD CONSTRAINT "interview_invitation_mails_pending_id_interview_pending_invitations_id_fk" FOREIGN KEY ("pending_id") REFERENCES "public"."interview_pending_invitations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "interview_invitation_mails_interview" ON "interview_invitation_mails" USING btree ("interview_id");--> statement-breakpoint
CREATE UNIQUE INDEX "interview_invitation_mails_pending" ON "interview_invitation_mails" USING btree ("pending_id");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('ref-update', 'token-create', 'token-revoke', 'role-mapping-create', 'role-mapping-delete', 'proposal-redact', 'role-assignment-create', 'role-assignment-delete', 'sessions-end', 'comment-delete', 'ai-settings-change', 'interview-invite', 'interview-cancel', 'interview-proposal-revoke', 'mirror-sync', 'proposal-edit', 'ai-connection-check', 'mail-queue', 'mail-test', 'local-account', 'login', 'login-failed', 'colour-profile', 'interview-briefing-change', 'interview-pending', 'interview-mail'));