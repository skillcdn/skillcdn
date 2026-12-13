-- The audit record (ADR-0170): what was done through the doors of the deployment, and who was
-- refused at them. New and empty: a row is written when a request to the admin API changes
-- something or is refused for its token. Written to run twice, as the migrations after 0029
-- are: the generator's statements, with `IF NOT EXISTS` by hand.
CREATE TABLE IF NOT EXISTS "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"actor_kind" text NOT NULL,
	"actor_id" text,
	"actor_label" text,
	"client_address" text,
	"client_country" text,
	"action" text NOT NULL,
	"target" text,
	"outcome" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_events_actor_kind_check" CHECK ("audit_events"."actor_kind" in ('operator', 'account', 'token', 'nobody')),
	CONSTRAINT "audit_events_outcome_check" CHECK ("audit_events"."outcome" in ('done', 'refused', 'failed'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_events_created_idx" ON "audit_events" USING btree ("created_at","id");
