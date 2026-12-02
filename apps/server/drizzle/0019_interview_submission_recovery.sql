CREATE TABLE "interview_proposal_evidence" (
	"attempt_id" uuid PRIMARY KEY NOT NULL,
	"proposal_number" bigint NOT NULL,
	"commit" text NOT NULL,
	"evidence" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "interview_proposal_evidence_proposal_number_unique" UNIQUE("proposal_number")
);
--> statement-breakpoint
ALTER TABLE "interview_submission_attempts" ADD COLUMN "execution_version" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "interview_submission_attempts" ADD COLUMN "execution_token_hash" text;--> statement-breakpoint
ALTER TABLE "interview_submission_attempts" ADD COLUMN "execution_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "interview_proposal_evidence" ADD CONSTRAINT "interview_proposal_evidence_attempt_id_interview_submission_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."interview_submission_attempts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_proposal_evidence" ADD CONSTRAINT "interview_proposal_evidence_proposal_number_proposals_number_fk" FOREIGN KEY ("proposal_number") REFERENCES "public"."proposals"("number") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_submission_attempts" ADD CONSTRAINT "interview_submission_execution" CHECK (("interview_submission_attempts"."execution_token_hash" is null) = ("interview_submission_attempts"."execution_expires_at" is null) and ("interview_submission_attempts"."execution_token_hash" is null or "interview_submission_attempts"."execution_token_hash" ~ '^[0-9a-f]{64}$') and "interview_submission_attempts"."execution_version" between 0 and 9007199254740991);