CREATE TABLE "knowledge_state_leads" (
	"state" uuid NOT NULL,
	"key" text NOT NULL,
	"to" text NOT NULL,
	CONSTRAINT "knowledge_state_leads_state_key_pk" PRIMARY KEY("state","key")
);
--> statement-breakpoint
ALTER TABLE "knowledge_state_leads" ADD CONSTRAINT "knowledge_state_leads_state_knowledge_states_id_fk" FOREIGN KEY ("state") REFERENCES "public"."knowledge_states"("id") ON DELETE cascade ON UPDATE no action;