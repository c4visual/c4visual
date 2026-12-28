ALTER TABLE "interview_pending_invitations" ADD COLUMN "documents" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "interviews" ADD COLUMN "documents" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "interview_pending_invitations" ADD CONSTRAINT "interview_pending_invitations_documents_check" CHECK (cardinality("interview_pending_invitations"."documents") <= 10);--> statement-breakpoint
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_documents_check" CHECK (cardinality("interviews"."documents") <= 10);