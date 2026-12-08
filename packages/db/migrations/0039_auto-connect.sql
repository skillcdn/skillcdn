-- Auto-connect (ADR-0153): the grants a person makes for a repository, the issuers each trusts,
-- the express setup tokens and the assertions already taken; a grant of an app may now be one
-- issued for an assertion, with an access token and no refresh token. The tables are new and
-- empty, and the column is new on a small table. Written to run twice, as the migrations after
-- 0029 are: the generator's statements, with `IF NOT EXISTS` and the foreign keys inside the
-- tables and the column by hand.
CREATE TABLE IF NOT EXISTS "auto_connect_grants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"repo_id" uuid NOT NULL,
	"address" text NOT NULL,
	"tenant" text NOT NULL,
	"enabled" boolean NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auto_connect_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "auto_connect_grants_repo_id_repos_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."repos"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auto_connect_issuers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"grant_id" uuid NOT NULL,
	"repo_id" uuid NOT NULL,
	"issuer" text NOT NULL,
	"tenant" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auto_connect_issuers_grant_id_auto_connect_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."auto_connect_grants"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "auto_connect_issuers_repo_id_repos_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."repos"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auto_connect_setups" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"token_hash" text NOT NULL,
	"user_id" uuid NOT NULL,
	"oauth_client_id" uuid NOT NULL,
	"address" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auto_connect_setups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "auto_connect_setups_oauth_client_id_oauth_clients_id_fk" FOREIGN KEY ("oauth_client_id") REFERENCES "public"."oauth_clients"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "seen_assertions" (
	"key" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "oauth_tokens" ALTER COLUMN "refresh_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "oauth_tokens" ALTER COLUMN "refresh_expires_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD COLUMN IF NOT EXISTS "auto_connect_issuer_id" uuid CONSTRAINT "oauth_grants_auto_connect_issuer_id_auto_connect_issuers_id_fk" REFERENCES "public"."auto_connect_issuers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "auto_connect_grants_user_repo_key" ON "auto_connect_grants" USING btree ("user_id","repo_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "auto_connect_grants_tenant_key" ON "auto_connect_grants" USING btree ("tenant");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "auto_connect_grants_address_idx" ON "auto_connect_grants" USING btree ("address");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "auto_connect_issuers_repo_issuer_key" ON "auto_connect_issuers" USING btree ("repo_id","issuer");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "auto_connect_issuers_grant_idx" ON "auto_connect_issuers" USING btree ("grant_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "auto_connect_issuers_issuer_idx" ON "auto_connect_issuers" USING btree ("issuer");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "auto_connect_setups_token_hash_key" ON "auto_connect_setups" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "auto_connect_setups_expires_idx" ON "auto_connect_setups" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "seen_assertions_expires_idx" ON "seen_assertions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_grants_auto_connect_issuer_idx" ON "oauth_grants" USING btree ("auto_connect_issuer_id");
