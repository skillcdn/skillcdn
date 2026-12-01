-- built: concurrently
CREATE INDEX IF NOT EXISTS "index_entries_blob_sha_idx" ON "index_entries" USING btree ("blob_sha");
