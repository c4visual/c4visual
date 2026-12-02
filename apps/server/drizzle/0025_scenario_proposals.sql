ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_origin_check";--> statement-breakpoint
ALTER TABLE "proposals" DROP CONSTRAINT "proposals_origin_check";--> statement-breakpoint
ALTER TABLE "proposals" ADD COLUMN "source_ref" text;--> statement-breakpoint
ALTER TABLE "proposals" ADD COLUMN "source_head" text;--> statement-breakpoint
CREATE INDEX "proposals_source_ref_idx" ON "proposals" USING btree ("source_ref");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_origin_check" CHECK ("audit_events"."origin" is null or "audit_events"."origin" in ('upload', 'editor', 'form', 'bpmn', 'review', 'merge', 'mcp', 'git', 'interview', 'ref', 'scenario'));--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_source_check" CHECK (("proposals"."source_ref" is null) = ("proposals"."source_head" is null));--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_origin_check" CHECK ("proposals"."origin" in ('upload', 'editor', 'form', 'bpmn', 'review', 'merge', 'mcp', 'git', 'interview', 'scenario'));