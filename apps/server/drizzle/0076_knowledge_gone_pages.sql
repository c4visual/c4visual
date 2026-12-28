CREATE TABLE "knowledge_gone_pages" (
	"source" uuid NOT NULL,
	"address" text NOT NULL,
	"gone_at" timestamp with time zone NOT NULL,
	CONSTRAINT "knowledge_gone_pages_source_address_pk" PRIMARY KEY("source","address")
);
--> statement-breakpoint
ALTER TABLE "knowledge_sources" ADD COLUMN "outdated_months" integer DEFAULT 12 NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge_gone_pages" ADD CONSTRAINT "knowledge_gone_pages_source_knowledge_sources_id_fk" FOREIGN KEY ("source") REFERENCES "public"."knowledge_sources"("id") ON DELETE cascade ON UPDATE no action;