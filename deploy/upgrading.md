# Upgrading an installation

For whoever runs an installation: what to copy before anything changes, how to move to a newer release, how to move back, and how to bring an installation back from a backup.
What a release keeps on the way is [what a release keeps](../docs/specs/stability.md#an-installation); how the installation is made and configured is [self-hosting](README.md).

The commands are for the compose bundle of this directory, run in `deploy/` of the checkout the installation was made from.
An installation rolled out by other means does the same things with its own tools, in the order of the [rollout contract](README.md#rollout-contract).
Where a step does not go as it says here, [ask](../SUPPORT.md), with the two releases and the lines the script or the log printed.

## What an installation holds

| What | Where | If it is lost |
|---|---|---|
| The database | the volume `postgres-data` of the bundle | Gone: the people and their passwords, tokens and connections, grants, **who may read each pack of the directory**, who published what, the audit record and what was counted of use. The indexes and the vectors in it are made again from the packs and the git host. |
| The packs of the directory | the directory of `--packs`, or the volume `packs` | Gone, with the versions kept of each under `.skillcdn/` |
| The settings | `deploy/.env` | Gone with the secrets in it: without `AUTH_SECRET` nobody's password or session holds, and without the database's password the database is not opened |
| The model files of the search by meaning | `deploy/models/` | Fetched again by `get-models.sh`. |

The database and the packs belong together.
Whether a pack is public or private is written in the database, not in its folder: packs restored without their database are read by the rule of `PACKS_ACCESS` alone, which is `public` unless the installation was made with `--private`.
So restore both from the same backup, or start what was restored with `PACKS_ACCESS=token` until an administrator has said again who reads what ([packs that not everyone may read](README.md#packs-that-not-everyone-may-read)).

## A backup

Take one before every upgrade, and as often besides as you can afford to lose what was done since.
The server may keep running.

```sh
# The database, as one file that pg_restore reads.
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' > skillcdn-db.dump

# The packs: the directory of --packs with .skillcdn/ in it ...
tar -C /srv/packs -czf skillcdn-packs.tar.gz .
# ... or the volume, where the installation keeps them itself.
docker compose run --rm --no-deps -T --entrypoint tar api -C /packs -czf - . > skillcdn-packs.tar.gz

# The settings. They hold secrets: keep the copy as you keep a password.
cp .env skillcdn-env.backup
```

Copy the packs while nothing is being published, or copy them twice and keep the second: a pack exchanged in the instant of the copy is in neither place for that instant.
Note the release the installation runs, the line `SKILLCDN_IMAGE` of `deploy/.env`: a backup is restored under that release or a later one.

## Moving to a newer release

1. Read [the changelog](../CHANGELOG.md) from the release you run to the one you move to.
   An entry that begins with `Breaking:` says what to change first, and one that names `image` is about an installation.
2. Take a backup.
3. Get the files of the new release: in the checkout `git fetch --tags` and `git checkout v<version>`, or its archive unpacked over the old files; `deploy/.env` stays.
   A release before 0.9.0 has no such tag, and is the tag `@skillcdn/cli@<version>`.
4. Run the script again, with no option but the ones that turn something new on: `./install.sh`.
   It keeps every setting, pulls the image of the release the files are of, runs `migrate` and brings the roles up on it.
   An installation whose image is not the release's own says again where its image comes from, since the script otherwise keeps the image the settings name: `--build` where it builds the image, `--image` with the new name where it takes it from a registry of its own, and `--offline`, from the directory of the new bundle, where it has no internet.
   By hand the same is the new image named in `SKILLCDN_IMAGE` and `docker compose up -d`.
5. Wait until `curl -fsS http://127.0.0.1:11188/readyz` answers, at the port of `--port` where the installation was given one, and look at one pack.

The first requests after an upgrade may wait where the release reads repositories by newer rules: an index is made again when its commit is next asked for, and the one from before answers until then.

Where the files of a release name another image for the database, the system under PostgreSQL may be a newer one, and the database then logs at every connection that it `has a collation version mismatch`.
Nothing is lost and the server runs; the indexes over text were built under the earlier system's order.
PostgreSQL's own remedy is to build them again and then say so: `REINDEX DATABASE`, then `ALTER DATABASE ... REFRESH COLLATION VERSION`, both run in `psql` of the `postgres` service while the roles are stopped.
A backup restored as [below](#restoring-a-backup) is under the new system from the start.

## Moving back

When the new release does not do what the installation needs, run the one before again.

1. Name the image of the release you ran before in `SKILLCDN_IMAGE` of `deploy/.env`, the line as the backup of the settings has it.
2. `docker compose up -d`.

The files stay those of the newer release, and `./install.sh` run from them moves the installation up again.
Before the script is run while the installation is to stay on the earlier release, get the files of that release as well.

The database stays as the newer release left it.
A migration only adds, and never takes away what a release of the same minor or of the minor before uses, so the earlier release runs on it; its own `migrate` finds nothing to do.
What the newer release wrote that the earlier one does not know stays where it is and is used again after the next upgrade.

Moving back further than the minor before is not held to work.
There, and wherever the data itself went wrong, restore the backup.

## Restoring a backup

Into an installation of the release the backup was taken under, or a later one.

```sh
# Stop what writes, and keep the database up.
docker compose stop api worker

# The database: made anew and empty, then every table as the backup has it.
docker compose exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" --if-exists --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" -T template0 "$POSTGRES_DB"'
docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner' < skillcdn-db.dump

# The packs, into the directory of --packs, emptied first ...
find /srv/packs -mindepth 1 -delete
tar -C /srv/packs -xzf skillcdn-packs.tar.gz
# ... or into the volume, emptied first.
docker compose run --rm --no-deps -T --entrypoint sh api -c 'find /packs -mindepth 1 -delete && tar -C /packs -xzf -' < skillcdn-packs.tar.gz

# Bring it up: migrate runs first and brings an older backup to this release.
docker compose up -d
```

Both are emptied before they are filled, and not restored over what is there.
A database restored over one that a later release migrated keeps the tables the backup does not know, refuses the backup's rows where those tables hold on to the old ones, and the server then starts on a mixture of the two.
A directory restored over keeps every pack published since the backup: the database no longer says who reads such a pack, so it is read by the rule of `PACKS_ACCESS` alone, by anyone unless the installation was made with `--private`.
The new database is copied from `template0`: after the image of the database changed, PostgreSQL may refuse to copy its usual template for the collation mismatch [above](#moving-to-a-newer-release), and by then the old database is dropped.

On a new host, make the installation first with the settings of the backup in place, `deploy/.env`, and `./install.sh --no-start`, then start the database alone and wait for it, `docker compose up -d --wait postgres`, and go on as above.
The directory of `--packs` has to be there first, and where packs are published into it, the user of the image has to be allowed to write it: the script says the `chown` that mends it.
With other settings than the backup's, the people sign in again and set their passwords again, since those are kept under `AUTH_SECRET`.

Restore the packs and the database from the same backup.
Where only the packs are restored, set `PACKS_ACCESS=token` before the roles start ([what an installation holds](#what-an-installation-holds)).
