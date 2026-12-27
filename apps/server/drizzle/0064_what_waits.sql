CREATE TABLE "proposal_mail_duties" (
	"number" bigint PRIMARY KEY NOT NULL,
	"duty" text,
	"answer" text,
	"told" text[] DEFAULT '{}'::text[] NOT NULL,
	"silent" boolean DEFAULT false NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_summary_mails" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"week" timestamp with time zone NOT NULL,
	"seen" text[],
	"queued_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "mail_outbox" DROP CONSTRAINT "mail_outbox_kind_check";--> statement-breakpoint
ALTER TABLE "mail_cursor" ADD COLUMN "duties_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mail_outbox" ADD COLUMN "duty" text;--> statement-breakpoint
ALTER TABLE "proposal_document_checks" ADD COLUMN "conflict_department" text;--> statement-breakpoint
ALTER TABLE "proposal_mail_duties" ADD CONSTRAINT "proposal_mail_duties_number_proposals_number_fk" FOREIGN KEY ("number") REFERENCES "public"."proposals"("number") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_summary_mails" ADD CONSTRAINT "work_summary_mails_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_outbox" ADD CONSTRAINT "mail_outbox_kind_check" CHECK ("mail_outbox"."kind" in ('review-requested', 'changes-requested', 'commented', 'author-replied', 'merged', 'declined', 'refreshed', 'review-conflict'));