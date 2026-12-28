# Upgrading an installation

For whoever runs an installation: what to copy before anything changes, how to move to a newer release, how to move back, and how to bring an installation back from a backup.
What a release keeps on the way is [what a release keeps](../docs/specs/stability.md#an-installation); how the installation is made and configured is [self-hosting](README.md).

The commands are for the compose bundle of this directory, run in `deploy/` of the checkout the installation was made from.
An installation rolled out by other means does the same things with its own tools, in the order of the [rollout contract](README.md#rollout-contract).

## What an installation holds

| What | Where | Lost, it is |
|---|---|---|
| The database | the volume `postgres-data` of the bundle | gone: the people and their passwords, tokens and connections, grants, **who may read each pack of the directory**, who published what, the audit record and what was counted of use. The indexes and the vectors in it are made again from the packs and the git host. |
| The packs of the directory | the directory of `--packs`, or the volume `packs` | gone, with the versions kept of each under `.skillcdn/` |
| The settings | `deploy/.env` | gone with the secrets in it: without `AUTH_SECRET` nobody's password or session holds, and without the database's password the database is not opened |
| The model files of the search by meaning | `deploy/models/` | fetched again by `get-models.sh` |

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
3. Get the files of the new release, `git fetch --tags` and `git checkout` its tag in the checkout, or its archive unpacked over the old files; `deploy/.env` stays.
4. Run the script again, with no option but the ones that turn something new on: `./install.sh`.
   It keeps every setting, pulls the image of the release the files are of, runs `migrate` and brings the roles up on it.
   By hand the same is the new image named in `SKILLCDN_IMAGE` and `docker compose up -d`.
5. Wait until `curl -fsS http://127.0.0.1:11188/readyz` answers, and look at one pack.

The first requests after an upgrade may wait where the release reads repositories by newer rules: an index is made again when its commit is next asked for, and the one from before answers until then.

## Moving back

When the new release does not do what the installation needs, run the one before again.

1. Name the image of the release you ran before in `SKILLCDN_IMAGE` of `deploy/.env`, the line as the backup of the settings has it.
2. `docker compose up -d`.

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

# The database: every table as the backup has it.
docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' < skillcdn-db.dump

# The packs, into the directory of --packs ...
tar -C /srv/packs -xzf skillcdn-packs.tar.gz
# ... or into the volume.
docker compose run --rm --no-deps -T --entrypoint tar api -C /packs -xzf - < skillcdn-packs.tar.gz

# Bring it up: migrate runs first and brings an older backup to this release.
docker compose up -d
```

On a new host, make the installation first with the settings of the backup in place, `deploy/.env`, and `./install.sh --no-start`, then start the database alone, `docker compose up -d postgres`, and go on as above.
With other settings than the backup's, the people sign in again and set their passwords again, since those are kept under `AUTH_SECRET`.

Restore the packs and the database from the same backup.
Where only the packs are restored, set `PACKS_ACCESS=token` before the roles start ([what an installation holds](#what-an-installation-holds)).
