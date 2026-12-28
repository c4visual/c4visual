ALTER TABLE "ai_budget_calls" DROP CONSTRAINT "ai_budget_calls_purpose";--> statement-breakpoint
ALTER TABLE "ai_monthly_usage" ADD COLUMN "draft_consumed_tokens" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_monthly_usage" ADD COLUMN "draft_reserved_tokens" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_budget_calls" ADD CONSTRAINT "ai_budget_calls_purpose" CHECK ("ai_budget_calls"."purpose" in ('interview', 'report', 'draft'));--> statement-breakpoint
ALTER TABLE "ai_monthly_usage" ADD CONSTRAINT "ai_monthly_usage_draft" CHECK ("ai_monthly_usage"."draft_consumed_tokens" between 0 and 9007199254740991 and "ai_monthly_usage"."draft_reserved_tokens" between 0 and 9007199254740991);