-- Grants that publish and tokens an account makes (ADR-0178), and a command that connects to a
-- pack of the directory to read or to publish (ADR-0179): a grant allows reading or publishing,
-- one grant a scope, so the scope alone is unique now; a request to connect says what its token
-- is to do, read unless it says; and the tokens an account made are found by their maker. Every
-- grant there is reads, so the narrower key holds for the rows of the previous release, which
-- runs beside this one: it never writes a grant that publishes, and a request it stores reads.
-- Written to run twice, as the migrations after 0029 are: the generator's statements, with
-- `IF NOT EXISTS` and each constraint dropped first by hand.
ALTER TABLE "account_grants" DROP CONSTRAINT IF EXISTS "account_grants_scope_key";--> statement-breakpoint
ALTER TABLE "account_grants" DROP CONSTRAINT IF EXISTS "account_grants_may_check";--> statement-breakpoint
ALTER TABLE "connect_requests" ADD COLUMN IF NOT EXISTS "may" text DEFAULT 'read' NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pack_tokens_made_by_idx" ON "pack_tokens" USING btree ("made_by");--> statement-breakpoint
ALTER TABLE "account_grants" ADD CONSTRAINT "account_grants_scope_key" UNIQUE NULLS NOT DISTINCT("user_id","owner","pack");--> statement-breakpoint
ALTER TABLE "account_grants" ADD CONSTRAINT "account_grants_may_check" CHECK ("account_grants"."may" in ('read', 'publish'));--> statement-breakpoint
ALTER TABLE "connect_requests" DROP CONSTRAINT IF EXISTS "connect_requests_may_check";--> statement-breakpoint
ALTER TABLE "connect_requests" ADD CONSTRAINT "connect_requests_may_check" CHECK ("connect_requests"."may" in ('read', 'publish'));
