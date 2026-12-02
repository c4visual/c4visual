CREATE TABLE "audit_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"type" text NOT NULL,
	"actor_id" uuid,
	"token_id" uuid,
	"token_name" text,
	"transport" text,
	"origin" text,
	"ref" text,
	"old_commit" text,
	"new_commit" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "audit_events_type_check" CHECK ("audit_events"."type" in ('ref-update', 'token-create', 'token-revoke', 'role-mapping-create', 'role-mapping-delete')),
	CONSTRAINT "audit_events_transport_check" CHECK ("audit_events"."transport" is null or "audit_events"."transport" in ('rest', 'mcp', 'git', 'interview')),
	CONSTRAINT "audit_events_origin_check" CHECK ("audit_events"."origin" is null or "audit_events"."origin" in ('upload', 'editor', 'form', 'bpmn', 'review', 'merge', 'mcp', 'git', 'interview'))
);
--> statement-breakpoint
CREATE INDEX "audit_events_at_idx" ON "audit_events" USING btree ("at");--> statement-breakpoint
CREATE INDEX "audit_events_actor_idx" ON "audit_events" USING btree ("actor_id","id");--> statement-breakpoint
CREATE INDEX "audit_events_ref_idx" ON "audit_events" USING btree ("ref","id");--> statement-breakpoint
CREATE INDEX "audit_events_type_idx" ON "audit_events" USING btree ("type","id");