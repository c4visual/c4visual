CREATE TABLE "search_vectors" (
	"passage" bigint PRIMARY KEY NOT NULL,
	"model" text NOT NULL,
	"vector" "bytea" NOT NULL
);
--> statement-breakpoint
ALTER TABLE "search_vectors" ADD CONSTRAINT "search_vectors_passage_search_passages_id_fk" FOREIGN KEY ("passage") REFERENCES "public"."search_passages"("id") ON DELETE cascade ON UPDATE no action;