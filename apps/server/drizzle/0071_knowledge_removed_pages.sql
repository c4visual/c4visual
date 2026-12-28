CREATE TABLE "knowledge_removed_pages" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "knowledge_removed_pages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"root" text NOT NULL,
	"reference" text NOT NULL,
	"wiki" text,
	"page_id" bigint,
	"text_hash" text,
	"removed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "knowledge_pages" ADD COLUMN "page_id" bigint;--> statement-breakpoint
ALTER TABLE "knowledge_pages" ADD COLUMN "text_hash" text;--> statement-breakpoint
CREATE INDEX "knowledge_removed_pages_root_idx" ON "knowledge_removed_pages" USING btree ("root");--> statement-breakpoint
CREATE INDEX "knowledge_pages_text_hash_idx" ON "knowledge_pages" USING btree ("text_hash");