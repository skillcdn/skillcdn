-- What a session keeps of the browser it signed in on and of where it was seen, and how it
-- ended (ADR-0166), and where a command's request to connect came from (ADR-0167). Every column
-- is new and null on the rows there are, on two small tables: a session from before says nothing
-- of its browser, and a request from before nothing of its origin. An ended session keeps no
-- token hash, so the column may now be null; the previous release writes one with every session
-- and finds none by a hash that is null, so both run side by side. Written to run twice, as the
-- migrations after 0029 are: the generator's statements, with `IF NOT EXISTS` and the check
-- dropped before it is added by hand.
ALTER TABLE "sessions" ALTER COLUMN "token_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "connect_requests" ADD COLUMN IF NOT EXISTS "from_address" text;--> statement-breakpoint
ALTER TABLE "connect_requests" ADD COLUMN IF NOT EXISTS "from_country" text;--> statement-breakpoint
ALTER TABLE "connect_requests" ADD COLUMN IF NOT EXISTS "from_region" text;--> statement-breakpoint
ALTER TABLE "connect_requests" ADD COLUMN IF NOT EXISTS "from_city" text;--> statement-breakpoint
ALTER TABLE "connect_requests" ADD COLUMN IF NOT EXISTS "user_agent" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "signed_in_with" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "user_agent" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "ua_brands" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "ua_mobile" boolean;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "ua_platform" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "signed_in_address" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "signed_in_country" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "signed_in_region" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "signed_in_city" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "address" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "country" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "region" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "city" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "ended_by" text;--> statement-breakpoint
ALTER TABLE "sessions" DROP CONSTRAINT IF EXISTS "sessions_ended_by_check";--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_ended_by_check" CHECK ("sessions"."ended_by" in ('sign_out', 'ended', 'expired', 'access'));
