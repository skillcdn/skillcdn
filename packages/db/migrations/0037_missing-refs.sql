-- The refs and pinned commits the git host said are nothing of a repository's own (ADR-0155).
-- New and empty: a row is written when a request finds a ref that is nothing. Written to run
-- twice, as the migrations after 0029 are: the generator's statements, with `IF NOT EXISTS` and
-- the foreign keys inside the table by hand.
CREATE TABLE IF NOT EXISTS "missing_refs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"account_id" uuid NOT NULL,
	"repo_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "missing_refs_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action,
	CONSTRAINT "missing_refs_repo_id_repos_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."repos"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "missing_refs_repo_ref_key" ON "missing_refs" USING btree ("repo_id","ref");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "missing_refs_checked_idx" ON "missing_refs" USING btree ("checked_at");
