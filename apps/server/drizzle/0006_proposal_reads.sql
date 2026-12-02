CREATE TABLE "proposal_reads" (
	"number" bigint NOT NULL,
	"user_id" uuid NOT NULL,
	"last_event_id" bigint NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposal_reads_number_user_id_pk" PRIMARY KEY("number","user_id")
);
--> statement-breakpoint
ALTER TABLE "proposal_reads" ADD CONSTRAINT "proposal_reads_number_proposals_number_fk" FOREIGN KEY ("number") REFERENCES "public"."proposals"("number") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_reads" ADD CONSTRAINT "proposal_reads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;