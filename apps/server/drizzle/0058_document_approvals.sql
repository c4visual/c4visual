CREATE TABLE "document_approvals" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "document_approvals_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"document" text NOT NULL,
	"content" text NOT NULL,
	"commit" text NOT NULL,
	"state" text NOT NULL,
	"person_id" uuid,
	"person_name" text,
	"transport" text,
	"at" timestamp with time zone NOT NULL,
	"from_commit" boolean NOT NULL,
	CONSTRAINT "document_approvals_key" UNIQUE("document","content","commit"),
	CONSTRAINT "document_approvals_state_check" CHECK ("document_approvals"."state" in ('approved', 'taken-over'))
);
--> statement-breakpoint
CREATE TABLE "document_facts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "document_facts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"document" text NOT NULL,
	"content" text NOT NULL,
	"commit" text NOT NULL,
	"target" text NOT NULL,
	"step" text DEFAULT '' NOT NULL,
	"added" boolean NOT NULL,
	"parts" json NOT NULL,
	"from_commit" boolean NOT NULL,
	CONSTRAINT "document_facts_key" UNIQUE("document","content","commit","target","step")
);
--> statement-breakpoint
ALTER TABLE "document_approvals" ADD CONSTRAINT "document_approvals_person_id_users_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_approvals_content_idx" ON "document_approvals" USING btree ("content");--> statement-breakpoint
CREATE INDEX "document_facts_content_idx" ON "document_facts" USING btree ("content");