CREATE TABLE "ai_budget_calls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"interview_id" uuid NOT NULL,
	"month" text NOT NULL,
	"model" text NOT NULL,
	"request_hash" text NOT NULL,
	"estimated_input_tokens" bigint NOT NULL,
	"maximum_output_tokens" integer NOT NULL,
	"reserved_tokens" bigint NOT NULL,
	"interview_limit" bigint NOT NULL,
	"monthly_limit" bigint NOT NULL,
	"state" text DEFAULT 'reserved' NOT NULL,
	"charged_tokens" bigint DEFAULT 0 NOT NULL,
	"overshoot_tokens" bigint DEFAULT 0 NOT NULL,
	"actual_usage" jsonb,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ai_budget_calls_state" CHECK ("ai_budget_calls"."state" in ('reserved', 'unknown', 'settled')),
	CONSTRAINT "ai_budget_calls_hash" CHECK ("ai_budget_calls"."request_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "ai_budget_calls_numbers" CHECK ("ai_budget_calls"."estimated_input_tokens" >= 0 and "ai_budget_calls"."maximum_output_tokens" > 0 and "ai_budget_calls"."reserved_tokens" between 1 and 9007199254740991 and "ai_budget_calls"."charged_tokens" between 0 and 9007199254740991 and "ai_budget_calls"."overshoot_tokens" between 0 and 9007199254740991),
	CONSTRAINT "ai_budget_calls_deadline" CHECK ("ai_budget_calls"."expires_at" > "ai_budget_calls"."created_at")
);
--> statement-breakpoint
CREATE TABLE "ai_interview_usage" (
	"interview_id" uuid PRIMARY KEY NOT NULL,
	"consumed_tokens" bigint DEFAULT 0 NOT NULL,
	"reserved_tokens" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_interview_usage_consumed" CHECK ("ai_interview_usage"."consumed_tokens" between 0 and 9007199254740991),
	CONSTRAINT "ai_interview_usage_reserved" CHECK ("ai_interview_usage"."reserved_tokens" between 0 and 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "ai_budget_calls" ADD CONSTRAINT "ai_budget_calls_interview_id_ai_interview_usage_interview_id_fk" FOREIGN KEY ("interview_id") REFERENCES "public"."ai_interview_usage"("interview_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_budget_calls" ADD CONSTRAINT "ai_budget_calls_month_ai_monthly_usage_month_fk" FOREIGN KEY ("month") REFERENCES "public"."ai_monthly_usage"("month") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_budget_calls_expiry" ON "ai_budget_calls" USING btree ("state","expires_at");