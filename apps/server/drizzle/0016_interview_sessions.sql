CREATE TABLE "interview_sessions" (
	"interview_id" uuid PRIMARY KEY NOT NULL,
	"first_started_at" timestamp with time zone NOT NULL,
	"last_participant_activity_at" timestamp with time zone NOT NULL,
	"deadline_kind" text NOT NULL,
	"terminal_at" timestamp with time zone,
	"content_pruned_at" timestamp with time zone,
	"notice_version" text NOT NULL,
	"notice_accepted_at" timestamp with time zone NOT NULL,
	"original_base_commit" text,
	"accepted_base_commit" text,
	"candidate_main_commit" text,
	"revision" bigint DEFAULT 0 NOT NULL,
	"generation" bigint DEFAULT 0 NOT NULL,
	"lease_hash" text,
	"lease_expires_at" timestamp with time zone,
	"active_turn_id" uuid,
	"replan_state" text DEFAULT 'ready' NOT NULL,
	"replan_claim_id" uuid,
	"needs_reconfirmation" boolean DEFAULT false NOT NULL,
	"replan_issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"content" jsonb NOT NULL,
	"proposal_number" bigint,
	CONSTRAINT "interview_sessions_deadline_kind" CHECK ("interview_sessions"."deadline_kind" in ('idle', 'absolute')),
	CONSTRAINT "interview_sessions_generation" CHECK ("interview_sessions"."generation" between 0 and 9007199254740991),
	CONSTRAINT "interview_sessions_revision" CHECK ("interview_sessions"."revision" between 0 and 9007199254740991),
	CONSTRAINT "interview_sessions_replan_state" CHECK ("interview_sessions"."replan_state" in ('ready', 'replan_required', 'replanning', 'refused')),
	CONSTRAINT "interview_sessions_lease_pair" CHECK (("interview_sessions"."lease_hash" is null) = ("interview_sessions"."lease_expires_at" is null)),
	CONSTRAINT "interview_sessions_lease_hash" CHECK ("interview_sessions"."lease_hash" is null or "interview_sessions"."lease_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "interview_turns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"interview_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"input_hash" text NOT NULL,
	"generation" bigint NOT NULL,
	"revision" bigint NOT NULL,
	"status" text DEFAULT 'claimed' NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "interview_turns_request_key" UNIQUE("interview_id","request_id"),
	CONSTRAINT "interview_turns_state" CHECK ("interview_turns"."status" in ('claimed', 'complete', 'aborted', 'failed')),
	CONSTRAINT "interview_turns_hash" CHECK ("interview_turns"."input_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "interview_turns_generation" CHECK ("interview_turns"."generation" between 0 and 9007199254740991),
	CONSTRAINT "interview_turns_revision" CHECK ("interview_turns"."revision" between 0 and 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_interview_id_interviews_id_fk" FOREIGN KEY ("interview_id") REFERENCES "public"."interviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interview_turns" ADD CONSTRAINT "interview_turns_interview_id_interview_sessions_interview_id_fk" FOREIGN KEY ("interview_id") REFERENCES "public"."interview_sessions"("interview_id") ON DELETE cascade ON UPDATE no action;