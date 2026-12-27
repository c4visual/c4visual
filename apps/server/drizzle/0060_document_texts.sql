CREATE TABLE "document_texts" (
	"content" text PRIMARY KEY NOT NULL,
	"format" integer NOT NULL,
	"plain" text NOT NULL,
	"words" text NOT NULL,
	"headings" text NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL
);
