CREATE TABLE "app_commits" (
	"commit" text PRIMARY KEY NOT NULL,
	"planned" boolean NOT NULL
);
--> statement-breakpoint
-- The app's content writes the audit log still holds, as appWrittenCommits read them.
INSERT INTO "app_commits" ("commit", "planned")
SELECT "new_commit", bool_and("origin" IN ('form', 'review', 'import') AND ("ref" = 'main' OR "ref" LIKE 'scenario/%'))
FROM "audit_events"
WHERE "type" = 'ref-update'
	AND "new_commit" IS NOT NULL
	AND "origin" IN ('upload', 'editor', 'form', 'bpmn', 'review', 'merge', 'mcp', 'interview', 'import')
	AND coalesce(("details"->>'pathCount')::int, 0) > 0
GROUP BY "new_commit";
