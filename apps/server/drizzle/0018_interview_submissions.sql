CREATE TABLE "interview_submission_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"interview_id" uuid NOT NULL,
	"confirmation_id" uuid NOT NULL,
	"revision" bigint NOT NULL,
	"generation" bigint NOT NULL,
	"confirmation_hash" text NOT NULL,
	"base_commit" text NOT NULL,
	"plan_hash" text NOT NULL,
	"result_hash" text NOT NULL,
	"content_hash" text NOT NULL,
	"intent" jsonb,
	"state" text DEFAULT 'pending' NOT NULL,
	"proposal_number" bigint,
	"proposal_commit" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "interview_submission_confirmation" UNIQUE("interview_id","confirmation_id"),
	CONSTRAINT "interview_submission_proposal_number" UNIQUE("proposal_number"),
	CONSTRAINT "interview_submission_state" CHECK ("interview_submission_attempts"."state" in ('pending', 'completed', 'aborted')),
	CONSTRAINT "interview_submission_revision" CHECK ("interview_submission_attempts"."revision" between 0 and 9007199254740991),
	CONSTRAINT "interview_submission_generation" CHECK ("interview_submission_attempts"."generation" between 0 and 9007199254740991),
	CONSTRAINT "interview_submission_hashes" CHECK ("interview_submission_attempts"."confirmation_hash" ~ '^[0-9a-f]{64}$' and "interview_submission_attempts"."plan_hash" ~ '^[0-9a-f]{64}$' and "interview_submission_attempts"."result_hash" ~ '^[0-9a-f]{64}$' and "interview_submission_attempts"."content_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "interview_submission_pending_intent" CHECK ("interview_submission_attempts"."state" <> 'pending' or "interview_submission_attempts"."intent" is not null),
	CONSTRAINT "interview_submission_completed_receipt" CHECK ("interview_submission_attempts"."state" <> 'completed' or ("interview_submission_attempts"."proposal_number" is not null and "interview_submission_attempts"."proposal_commit" is not null and "interview_submission_attempts"."completed_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD COLUMN "confirmation" jsonb;--> statement-breakpoint
ALTER TABLE "interview_submission_attempts" ADD CONSTRAINT "interview_submission_attempts_interview_id_interview_sessions_interview_id_fk" FOREIGN KEY ("interview_id") REFERENCES "public"."interview_sessions"("interview_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "interview_submission_one_live_or_completed" ON "interview_submission_attempts" USING btree ("interview_id") WHERE "interview_submission_attempts"."state" in ('pending','completed');