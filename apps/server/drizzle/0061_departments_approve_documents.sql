CREATE TABLE "proposal_document_checks" (
	"number" bigint PRIMARY KEY NOT NULL,
	"head" text NOT NULL,
	"target_head" text NOT NULL,
	"version" text NOT NULL,
	"department" text,
	"experts_only" text,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "proposal_document_checks_answer_check" CHECK (("proposal_document_checks"."department" is null) <> ("proposal_document_checks"."experts_only" is null))
);
--> statement-breakpoint
ALTER TABLE "document_approvals" ADD COLUMN "writer_id" uuid;--> statement-breakpoint
ALTER TABLE "document_approvals" ADD COLUMN "writer_name" text;--> statement-breakpoint
ALTER TABLE "proposal_document_checks" ADD CONSTRAINT "proposal_document_checks_number_proposals_number_fk" FOREIGN KEY ("number") REFERENCES "public"."proposals"("number") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_approvals" ADD CONSTRAINT "document_approvals_writer_id_users_id_fk" FOREIGN KEY ("writer_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;