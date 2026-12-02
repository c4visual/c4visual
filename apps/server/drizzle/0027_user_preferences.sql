CREATE TABLE "user_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"audience" text,
	"locale" text,
	"theme" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_preferences_audience_check" CHECK ("user_preferences"."audience" is null or "user_preferences"."audience" in ('management', 'keyuser', 'expert')),
	CONSTRAINT "user_preferences_locale_check" CHECK ("user_preferences"."locale" is null or "user_preferences"."locale" in ('de', 'en')),
	CONSTRAINT "user_preferences_theme_check" CHECK ("user_preferences"."theme" is null or "user_preferences"."theme" in ('light', 'dark', 'system'))
);
--> statement-breakpoint
ALTER TABLE "user_preferences" ADD CONSTRAINT "user_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;