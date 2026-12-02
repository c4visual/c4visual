CREATE TABLE "interviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"department" text NOT NULL,
	"invited_by" uuid,
	"status" text DEFAULT 'invited' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "interviews_status_check" CHECK ("interviews"."status" in ('invited', 'active', 'paused', 'confirmed', 'submitting', 'submitted', 'cancelled', 'expired', 'abandoned')),
	CONSTRAINT "interviews_department_check" CHECK ("interviews"."department" ~ '^[A-Za-z_][A-Za-z0-9_]{0,63}$')
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "interviews_one_open_person_department" ON "interviews" USING btree ("user_id","department") WHERE "interviews"."status" in ('invited', 'active', 'paused', 'confirmed', 'submitting');--> statement-breakpoint
CREATE INDEX "interviews_department_status_idx" ON "interviews" USING btree ("department","status");--> statement-breakpoint
CREATE INDEX "interviews_expiry_idx" ON "interviews" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('ref-update', 'token-create', 'token-revoke', 'role-mapping-create', 'role-mapping-delete', 'proposal-redact', 'role-assignment-create', 'role-assignment-delete', 'sessions-end', 'comment-delete', 'ai-settings-change', 'interview-invite', 'interview-cancel'));