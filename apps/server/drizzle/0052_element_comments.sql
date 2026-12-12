CREATE TABLE "element_comment_replies" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "element_comment_replies_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"comment" bigint NOT NULL,
	"body" text NOT NULL,
	"author" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid
);
--> statement-breakpoint
CREATE TABLE "element_comments" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "element_comments_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"element_key" text NOT NULL,
	"step" text,
	"kind" text NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"body" text NOT NULL,
	"author" uuid NOT NULL,
	"commit" text NOT NULL,
	"fingerprint" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"state_changed_at" timestamp with time zone,
	"state_changed_by" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "element_comments_kind_check" CHECK ("element_comments"."kind" in ('change_request', 'question', 'note', 'problem')),
	CONSTRAINT "element_comments_state_check" CHECK ("element_comments"."state" in ('open', 'done', 'rejected'))
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_type_check";--> statement-breakpoint
ALTER TABLE "element_comment_replies" ADD CONSTRAINT "element_comment_replies_comment_element_comments_id_fk" FOREIGN KEY ("comment") REFERENCES "public"."element_comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "element_comment_replies" ADD CONSTRAINT "element_comment_replies_author_users_id_fk" FOREIGN KEY ("author") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "element_comment_replies" ADD CONSTRAINT "element_comment_replies_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "element_comments" ADD CONSTRAINT "element_comments_author_users_id_fk" FOREIGN KEY ("author") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "element_comments" ADD CONSTRAINT "element_comments_state_changed_by_users_id_fk" FOREIGN KEY ("state_changed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "element_comments" ADD CONSTRAINT "element_comments_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "element_comment_replies_comment_idx" ON "element_comment_replies" USING btree ("comment","id");--> statement-breakpoint
CREATE INDEX "element_comments_element_key_idx" ON "element_comments" USING btree ("element_key","id");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('ref-update', 'token-create', 'token-revoke', 'role-mapping-create', 'role-mapping-delete', 'proposal-redact', 'role-assignment-create', 'role-assignment-delete', 'sessions-end', 'comment-delete', 'ai-settings-change', 'interview-invite', 'interview-cancel', 'interview-proposal-revoke', 'mirror-sync', 'proposal-edit', 'ai-connection-check', 'mail-queue', 'mail-test', 'local-account', 'login', 'login-failed', 'colour-profile', 'interview-briefing-change', 'interview-pending', 'interview-mail', 'process-comment-delete'));