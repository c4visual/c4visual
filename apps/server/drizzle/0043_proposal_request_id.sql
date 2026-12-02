ALTER TABLE "proposals" ADD COLUMN "request_id" uuid;--> statement-breakpoint
ALTER TABLE "proposals" ADD COLUMN "request_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "proposals_created_by_request_id_unique" ON "proposals" USING btree ("created_by","request_id") WHERE "proposals"."request_id" is not null;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_request_check" CHECK (("proposals"."request_id" is null) = ("proposals"."request_hash" is null));