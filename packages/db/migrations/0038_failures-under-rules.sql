-- The reading rules a failure no retry mends happened under (ADR-0158): such a failure has no
-- `retry_at`, and is tried again only under newer rules. Null on every row there is, which is what
-- a failure that may pass with time has. Written to run twice, as the migrations after 0029 are:
-- the generator's statement, with `IF NOT EXISTS` by hand.
ALTER TABLE "snapshots" ADD COLUMN IF NOT EXISTS "failed_index_version" integer;
