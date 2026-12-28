CREATE TABLE "search_passages" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "search_passages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"page" bigint,
	"document" text,
	"format" integer NOT NULL,
	"number" integer NOT NULL,
	"path" text[] NOT NULL,
	"heading" integer NOT NULL,
	"text" text NOT NULL,
	"length" integer NOT NULL,
	"terms" text[] NOT NULL,
	"times" integer[] NOT NULL,
	CONSTRAINT "search_passages_owner_check" CHECK (("search_passages"."page" is null) <> ("search_passages"."document" is null))
);
--> statement-breakpoint
CREATE TABLE "search_terms" (
	"term" text PRIMARY KEY NOT NULL,
	"passages" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "search_totals" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"passages" bigint NOT NULL,
	"words" bigint NOT NULL,
	CONSTRAINT "search_totals_one_row" CHECK ("search_totals"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "search_passages" ADD CONSTRAINT "search_passages_page_knowledge_pages_id_fk" FOREIGN KEY ("page") REFERENCES "public"."knowledge_pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "search_passages_terms_idx" ON "search_passages" USING gin ("terms") WITH (fastupdate=false);--> statement-breakpoint
CREATE INDEX "search_passages_page_idx" ON "search_passages" USING btree ("page");--> statement-breakpoint
CREATE INDEX "search_passages_document_idx" ON "search_passages" USING btree ("document");