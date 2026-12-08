CREATE TABLE "oauth_refresh_history" (
	"refresh_token_hash" text PRIMARY KEY NOT NULL,
	"token_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "oauth_refresh_history" ADD CONSTRAINT "oauth_refresh_history_token_id_api_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."api_tokens"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "oauth_refresh_history_token_id_idx" ON "oauth_refresh_history" USING btree ("token_id");