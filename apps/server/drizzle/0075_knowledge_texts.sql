DROP INDEX "knowledge_tables_columns_idx";--> statement-breakpoint
ALTER TABLE "knowledge_tables" ADD COLUMN "folded_texts" text DEFAULT '' NOT NULL;--> statement-breakpoint
UPDATE "knowledge_tables" SET "folded_texts" = coalesce((SELECT string_agg(lower(c->>'description'), E'\n') FROM jsonb_array_elements("columns") c), '');