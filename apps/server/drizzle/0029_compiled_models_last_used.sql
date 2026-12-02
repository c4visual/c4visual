ALTER TABLE "compiled_models" ADD COLUMN "last_used_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "compiled_models" SET "last_used_at" = "created_at";--> statement-breakpoint
CREATE INDEX "compiled_models_engine_version_created_at_idx" ON "compiled_models" USING btree ("engine_version","created_at");--> statement-breakpoint
CREATE INDEX "compiled_models_engine_version_last_used_at_idx" ON "compiled_models" USING btree ("engine_version","last_used_at");
