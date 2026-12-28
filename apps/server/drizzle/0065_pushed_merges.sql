CREATE TABLE "pushed_merges" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "pushed_merges_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"head" text NOT NULL,
	"stood_on" text,
	CONSTRAINT "pushed_merges_head_key" UNIQUE("head")
);
--> statement-breakpoint
-- The updates of main and the scenarios the audit log still holds that may have brought a merge made outside the app: pushes, and
-- merges of proposals, whose branches can be pushed. Of two updates to one commit the first counts. No person and no time.
INSERT INTO "pushed_merges" ("head", "stood_on")
SELECT "new_commit", "old_commit"
FROM (
	SELECT DISTINCT ON ("new_commit") "id", "new_commit", "old_commit"
	FROM "audit_events"
	WHERE "type" = 'ref-update'
		AND "new_commit" IS NOT NULL
		AND ("ref" = 'main' OR "ref" LIKE 'scenario/%')
		AND ("origin" = 'git' OR "details"->>'proposal' IS NOT NULL)
	ORDER BY "new_commit", "id"
) AS "updates"
ORDER BY "id";
