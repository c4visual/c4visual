CREATE TABLE "word_import_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"import" uuid NOT NULL,
	"position" bigint GENERATED ALWAYS AS IDENTITY (sequence name "word_import_files_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"bytes" integer NOT NULL,
	"content" "bytea" NOT NULL,
	"markdown" text NOT NULL,
	"lost" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "word_import_pictures" (
	"import" uuid NOT NULL,
	"hash" text NOT NULL,
	"type" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"bytes" integer NOT NULL,
	"content" "bytea" NOT NULL,
	CONSTRAINT "word_import_pictures_import_hash_pk" PRIMARY KEY("import","hash"),
	CONSTRAINT "word_import_pictures_type_check" CHECK ("word_import_pictures"."type" in ('image/png', 'image/jpeg', 'image/webp'))
);
--> statement-breakpoint
CREATE TABLE "word_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"bytes" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "word_import_files" ADD CONSTRAINT "word_import_files_import_word_imports_id_fk" FOREIGN KEY ("import") REFERENCES "public"."word_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "word_import_pictures" ADD CONSTRAINT "word_import_pictures_import_word_imports_id_fk" FOREIGN KEY ("import") REFERENCES "public"."word_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "word_imports" ADD CONSTRAINT "word_imports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "word_import_files_import_idx" ON "word_import_files" USING btree ("import","position");--> statement-breakpoint
CREATE INDEX "word_imports_created_by_idx" ON "word_imports" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "word_imports_expires_at_idx" ON "word_imports" USING btree ("expires_at");