DROP INDEX "knowledge_tables_columns_idx";--> statement-breakpoint
ALTER TABLE "knowledge_tables" ADD COLUMN "folded_names" text;--> statement-breakpoint
ALTER TABLE "knowledge_tables" ADD COLUMN "folded_texts" text;--> statement-breakpoint
UPDATE "knowledge_tables" SET "folded_names" = E'\n' || array_to_string("folded_columns", E'\n') || E'\n', "folded_texts" = coalesce((SELECT string_agg(lower(c->>'description'), E'\n') FROM jsonb_array_elements("columns") c), '');--> statement-breakpoint
ALTER TABLE "knowledge_tables" ALTER COLUMN "folded_names" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge_tables" ALTER COLUMN "folded_texts" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge_tables" DROP COLUMN "folded_columns";