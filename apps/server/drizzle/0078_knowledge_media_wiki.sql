ALTER TABLE "knowledge_site_pages" ADD COLUMN "page_id" bigint;--> statement-breakpoint
ALTER TABLE "knowledge_site_pages" ADD COLUMN "revision" text;--> statement-breakpoint
ALTER TABLE "knowledge_sites" ADD COLUMN "media_wiki" jsonb;--> statement-breakpoint
ALTER TABLE "knowledge_sites" ADD COLUMN "licence" jsonb;--> statement-breakpoint
ALTER TABLE "knowledge_sites" ADD COLUMN "is_listed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge_sites" ADD COLUMN "only_changed" boolean DEFAULT false NOT NULL;