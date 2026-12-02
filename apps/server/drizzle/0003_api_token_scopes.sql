-- ADR-0024: tokens from before scopes were created by experts and admins and could do everything,
-- so they keep all three scopes. New tokens always name theirs: the column has no default.
ALTER TABLE "api_tokens" ADD COLUMN "scopes" text[] DEFAULT ARRAY['read', 'propose', 'commit']::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "api_tokens" ALTER COLUMN "scopes" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_scopes_check" CHECK (cardinality("api_tokens"."scopes") > 0 and "api_tokens"."scopes" <@ array['read', 'propose', 'commit']::text[]);
