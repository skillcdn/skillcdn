-- When the last slice of a snapshot's embedding ended at a bound (ADR-0203): what tells the sweep
-- the snapshots it can go on with from the ones a bound holds. The column is empty and has no
-- default, so no row is rewritten, and the previous release, which runs beside this one, never
-- names it: what that one records keeps whatever is there. Written to run twice, as the
-- migrations after 0029 are: the generator's statement, with `IF NOT EXISTS`.
ALTER TABLE "snapshot_embeddings" ADD COLUMN IF NOT EXISTS "held_at" timestamp with time zone;
