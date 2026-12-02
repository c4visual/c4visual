CREATE TABLE "role_mappings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"idp_group" text NOT NULL,
	"role" text NOT NULL,
	"department" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "role_mappings_group_role_department_key" UNIQUE NULLS NOT DISTINCT("idp_group","role","department"),
	CONSTRAINT "role_mappings_role_check" CHECK ("role_mappings"."role" in ('viewer', 'keyuser', 'expert', 'admin')),
	CONSTRAINT "role_mappings_department_check" CHECK (("role_mappings"."department" is not null) = ("role_mappings"."role" = 'keyuser'))
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "id_token" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "groups" text[] DEFAULT '{}'::text[] NOT NULL;