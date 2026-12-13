-- Accounts of the installation (ADR-0171) and what they may read (ADR-0172): what a person who
-- signs in with an email and a password has beside their user row, and the grants an
-- administrator gives a member over the packs of the deployment's own directory. Both tables
-- are new and empty, and nothing reads them unless `LOCAL_ACCOUNTS` is on, so the previous
-- release runs beside this one unchanged. Written to run twice, as the migrations after 0029
-- are: the generator's statements, with `IF NOT EXISTS` and the foreign keys inside the tables
-- by hand.
CREATE TABLE IF NOT EXISTS "account_grants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"owner" text,
	"pack" text,
	"may" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_grants_scope_key" UNIQUE NULLS NOT DISTINCT("user_id","owner","pack","may"),
	CONSTRAINT "account_grants_may_check" CHECK ("account_grants"."may" in ('read')),
	CONSTRAINT "account_grants_scope_check" CHECK ("account_grants"."pack" is null or "account_grants"."owner" is not null),
	CONSTRAINT "account_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "account_grants_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "local_accounts" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"password_hash" text NOT NULL,
	"password_must_change" boolean NOT NULL,
	"password_set_at" timestamp with time zone NOT NULL,
	"disabled_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "local_accounts_role_check" CHECK ("local_accounts"."role" in ('admin', 'member')),
	CONSTRAINT "local_accounts_email_check" CHECK ("local_accounts"."email" = lower("local_accounts"."email")),
	CONSTRAINT "local_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "local_accounts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "local_accounts_email_key" ON "local_accounts" USING btree ("email");
