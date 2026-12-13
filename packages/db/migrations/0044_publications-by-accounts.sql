-- The record of publications names an administrator's account (ADR-0175): a version put back
-- or a pack withdrawn through the pages of an installation's administrators is theirs, by the
-- account's id and the email it had then, kept without a reference so that the row outlives the
-- account. The columns are new and null on the rows there are, and the previous release writes
-- `operator` and `token` as before, which the wider check still takes. Written to run twice, as
-- the migrations after 0029 are: the generator's statements, with `IF NOT EXISTS` and the check
-- dropped before it is added by hand.
ALTER TABLE "publications" DROP CONSTRAINT IF EXISTS "publications_actor_check";--> statement-breakpoint
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "account_id" uuid;--> statement-breakpoint
ALTER TABLE "publications" ADD COLUMN IF NOT EXISTS "account_label" text;--> statement-breakpoint
ALTER TABLE "publications" ADD CONSTRAINT "publications_actor_check" CHECK ("publications"."actor" in ('operator', 'token', 'account'));
