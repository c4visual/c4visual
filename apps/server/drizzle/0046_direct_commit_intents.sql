CREATE TABLE "direct_commit_intents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"commit" text NOT NULL,
	"planned" boolean NOT NULL
);
