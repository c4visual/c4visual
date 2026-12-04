CREATE TABLE "proposal_push_intents" (
	"branch" text PRIMARY KEY NOT NULL,
	"actor" uuid NOT NULL,
	"plan" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "proposal_push_intents" ADD CONSTRAINT "proposal_push_intents_actor_users_id_fk" FOREIGN KEY ("actor") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;