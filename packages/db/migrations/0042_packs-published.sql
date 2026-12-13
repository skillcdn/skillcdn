-- Packs published to the deployment's directory (ADR-0173): what a pack token may do within its
-- reach, read or publish, and the account that made it, null for one the operator made; and the
-- record of publications. The columns are new on a small table, every row there is reads as
-- before, and the table is new and empty. Written to run twice, as the migrations after 0029
-- are: the generator's statements, with `IF NOT EXISTS` and the constraint dropped first by hand.
CREATE TABLE IF NOT EXISTS "publications" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"pack" text NOT NULL,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"reason" text,
	"actor" text NOT NULL,
	"token_id" uuid,
	"token_label" text,
	"client_address" text,
	"commit_before" text,
	"commit_after" text,
	"version" text,
	"files" integer,
	"bytes" bigint,
	"diagnostics" integer DEFAULT 0 NOT NULL,
	"changes" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "publications_action_check" CHECK ("publications"."action" in ('publish', 'restore', 'withdraw')),
	CONSTRAINT "publications_outcome_check" CHECK ("publications"."outcome" in ('published', 'unchanged', 'restored', 'withdrawn', 'refused')),
	CONSTRAINT "publications_actor_check" CHECK ("publications"."actor" in ('operator', 'token'))
);
--> statement-breakpoint
ALTER TABLE "pack_tokens" ADD COLUMN IF NOT EXISTS "may" text DEFAULT 'read' NOT NULL;--> statement-breakpoint
ALTER TABLE "pack_tokens" ADD COLUMN IF NOT EXISTS "made_by" uuid;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "publications_created_idx" ON "publications" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "publications_pack_created_idx" ON "publications" USING btree ("pack","created_at");--> statement-breakpoint
ALTER TABLE "pack_tokens" DROP CONSTRAINT IF EXISTS "pack_tokens_may_check";--> statement-breakpoint
ALTER TABLE "pack_tokens" ADD CONSTRAINT "pack_tokens_may_check" CHECK ("pack_tokens"."may" in ('read', 'publish'));
