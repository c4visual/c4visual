CREATE TABLE "knowledge_terms" (
	"source" uuid NOT NULL,
	"term" text NOT NULL,
	CONSTRAINT "knowledge_terms_source_term_pk" PRIMARY KEY("source","term")
);
--> statement-breakpoint
DROP INDEX "knowledge_tables_columns_idx";--> statement-breakpoint
ALTER TABLE "knowledge_tables" ADD COLUMN "folded_words" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge_terms" ADD CONSTRAINT "knowledge_terms_source_knowledge_sources_id_fk" FOREIGN KEY ("source") REFERENCES "public"."knowledge_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "knowledge_tables_words_idx" ON "knowledge_tables" USING gin ("folded_words") WITH (fastupdate=false);--> statement-breakpoint
CREATE INDEX "knowledge_tables_columns_idx" ON "knowledge_tables" USING gin ("folded_columns") WITH (fastupdate=false);