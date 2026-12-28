ALTER TABLE "knowledge_sites" ADD COLUMN "is_update" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "knowledge_sites" ADD COLUMN "held_for" text[];--> statement-breakpoint
ALTER TABLE "knowledge_sources" ADD COLUMN "update_every" text;--> statement-breakpoint
ALTER TABLE "knowledge_sources" ADD COLUMN "update_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "knowledge_sources" ADD COLUMN "update_halted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "knowledge_sources" ADD CONSTRAINT "knowledge_sources_update_check" CHECK (("knowledge_sources"."update_every" is null and "knowledge_sources"."update_due_at" is null) or ("knowledge_sources"."update_every" in ('weekly', 'monthly') and "knowledge_sources"."update_due_at" is not null));