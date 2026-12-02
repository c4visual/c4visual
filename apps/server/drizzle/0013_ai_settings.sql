CREATE TABLE "ai_monthly_usage" (
	"month" text PRIMARY KEY NOT NULL,
	"consumed_tokens" bigint DEFAULT 0 NOT NULL,
	"reserved_tokens" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_monthly_usage_month" CHECK ("ai_monthly_usage"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "ai_monthly_usage_consumed" CHECK ("ai_monthly_usage"."consumed_tokens" between 0 and 9007199254740991),
	CONSTRAINT "ai_monthly_usage_reserved" CHECK ("ai_monthly_usage"."reserved_tokens" between 0 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "ai_settings" (
	"id" integer PRIMARY KEY NOT NULL,
	"settings" jsonb NOT NULL,
	CONSTRAINT "ai_settings_singleton" CHECK ("ai_settings"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('ref-update', 'token-create', 'token-revoke', 'role-mapping-create', 'role-mapping-delete', 'proposal-redact', 'role-assignment-create', 'role-assignment-delete', 'sessions-end', 'comment-delete', 'ai-settings-change'));