CREATE TABLE "proposal_write_intents" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "proposal_write_intents_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"number" bigint NOT NULL,
	"kind" text NOT NULL,
	"parent" text NOT NULL,
	"commit" text NOT NULL,
	"actor" uuid NOT NULL,
	"data" json DEFAULT '{}'::json NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposal_write_intents_kind_check" CHECK ("proposal_write_intents"."kind" in ('append', 'refresh', 'follow'))
);
--> statement-breakpoint
ALTER TABLE "proposal_write_intents" ADD CONSTRAINT "proposal_write_intents_number_proposals_number_fk" FOREIGN KEY ("number") REFERENCES "public"."proposals"("number") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_write_intents" ADD CONSTRAINT "proposal_write_intents_actor_users_id_fk" FOREIGN KEY ("actor") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "proposal_write_intents_number_idx" ON "proposal_write_intents" USING btree ("number","id");