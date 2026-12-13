-- Who reads a pack of the deployment's own directory, where an administrator or the operator said
-- so (ADR-0180): a row for one pack, or for every pack of an owner with an empty name. The table
-- is new and empty, and the previous release reads nothing of it, so it runs beside this one
-- unchanged. Written to run twice, as the migrations after 0029 are: the generator's statement,
-- with `IF NOT EXISTS`.
CREATE TABLE IF NOT EXISTS "pack_visibility" (
	"owner" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"visibility" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pack_visibility_owner_name_pk" PRIMARY KEY("owner","name"),
	CONSTRAINT "pack_visibility_visibility_check" CHECK ("pack_visibility"."visibility" in ('public', 'private'))
);
