CREATE TABLE "proposal_change_summaries" (
	"number" bigint PRIMARY KEY NOT NULL,
	"commit" text NOT NULL,
	"summaries" json NOT NULL,
	"count" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "proposal_change_summaries" ADD CONSTRAINT "proposal_change_summaries_number_proposals_number_fk" FOREIGN KEY ("number") REFERENCES "public"."proposals"("number") ON DELETE cascade ON UPDATE no action;