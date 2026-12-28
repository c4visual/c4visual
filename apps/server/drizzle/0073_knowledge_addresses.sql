ALTER TABLE "knowledge_pages" ADD COLUMN "content_hash" text;--> statement-breakpoint
ALTER TABLE "knowledge_state_pages" ADD COLUMN "address" text;--> statement-breakpoint
UPDATE "knowledge_state_pages" SET "address" = "key";--> statement-breakpoint
ALTER TABLE "knowledge_state_pages" ALTER COLUMN "address" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_state_pages_address_idx" ON "knowledge_state_pages" USING btree ("state","address");