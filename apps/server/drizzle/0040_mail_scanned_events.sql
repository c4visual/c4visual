CREATE TABLE "mail_scanned_events" (
	"event_id" bigint PRIMARY KEY NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mail_scanned_events" ADD CONSTRAINT "mail_scanned_events_event_id_proposal_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."proposal_events"("id") ON DELETE cascade ON UPDATE no action;