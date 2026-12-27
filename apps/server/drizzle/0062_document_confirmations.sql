CREATE TABLE "document_change_origins" (
	"content" text NOT NULL,
	"basis" text NOT NULL,
	"change" text NOT NULL,
	"head" text NOT NULL,
	"commit" text,
	"at" timestamp with time zone,
	"proposal" bigint,
	CONSTRAINT "document_change_origins_content_basis_change_head_pk" PRIMARY KEY("content","basis","change","head"),
	CONSTRAINT "document_change_origins_commit_check" CHECK (("document_change_origins"."commit" is null) = ("document_change_origins"."at" is null))
);
--> statement-breakpoint
CREATE TABLE "document_confirmations" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "document_confirmations_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"document" text NOT NULL,
	"content" text NOT NULL,
	"commit" text NOT NULL,
	"state" text NOT NULL,
	"person_id" uuid,
	"person_name" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"facts" json NOT NULL,
	CONSTRAINT "document_confirmations_key" UNIQUE("document","content","commit","person_id","state"),
	CONSTRAINT "document_confirmations_state_check" CHECK ("document_confirmations"."state" in ('approved', 'taken-over'))
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
ALTER TABLE "document_facts" ADD COLUMN "line" text;--> statement-breakpoint
ALTER TABLE "document_confirmations" ADD CONSTRAINT "document_confirmations_person_id_users_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_confirmations_content_idx" ON "document_confirmations" USING btree ("content");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('ref-update', 'token-create', 'token-revoke', 'role-mapping-create', 'role-mapping-delete', 'proposal-redact', 'role-assignment-create', 'role-assignment-delete', 'sessions-end', 'comment-delete', 'ai-settings-change', 'interview-invite', 'interview-cancel', 'interview-proposal-revoke', 'mirror-sync', 'proposal-edit', 'ai-connection-check', 'mail-queue', 'mail-test', 'local-account', 'login', 'login-failed', 'colour-profile', 'interview-briefing-change', 'interview-pending', 'interview-mail', 'process-comment-delete', 'value-stream-report', 'value-stream-report-schedule', 'process-review-status', 'picture', 'document-confirmation'));--> statement-breakpoint
ALTER TABLE "document_facts" ADD CONSTRAINT "document_facts_line_check" CHECK ("document_facts"."line" is null or "document_facts"."line" in ('given-up', 'kept'));