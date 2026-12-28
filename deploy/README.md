# deploy/

Everything needed to build the image, to install it on a host of your own, and to hand it to whatever runs it.
This repository stops at an image that builds and at the image of each release, published for everyone ([ADR-0087](../docs/adr/deploy.md)): a deployment's registries, pipelines, infrastructure, DNS, TLS, CDN and rollout live outside it ([ADR-0008](../docs/adr/repository.md)).

| File | Purpose |
|---|---|
| [`Dockerfile`](Dockerfile) | The one multi-stage image. Roles `api`, `worker`, `migrate`, `check` and `purge` are selected by the container command. Its base image is named once, by its version and its digest ([ADR-0162](../docs/adr/deploy.md)). |
| [`compose.dev.yaml`](compose.dev.yaml) | Local development dependencies (PostgreSQL 18 with the `vector` extension). Not a production topology. |
| [`compose.yaml`](compose.yaml) | The self-hosting bundle for one host: PostgreSQL, `migrate`, `api` and `worker` from one image ([Running with compose](#running-with-compose)). |
| [`compose.meaning.yaml`](compose.meaning.yaml), [`compose.rerank.yaml`](compose.rerank.yaml), [`compose.gpu.yaml`](compose.gpu.yaml) | Overlays on the bundle: the embedding server of the search by meaning, the reranker, and both on an NVIDIA GPU. |
| [`compose.packs.yaml`](compose.packs.yaml) | An overlay: the packs of a directory of the host, mounted read-only and served at `local` addresses ([packs from a directory](#packs-from-a-directory-of-the-deployment)). |
| [`compose.publish.yaml`](compose.publish.yaml) | An overlay on that one: packs are published to the deployment, into the directory mounted writable into `api` alone, or into a volume of the installation where no directory is named ([publishing to the directory](#publishing-to-the-directory)). |
| [`compose.no-git-host.yaml`](compose.no-git-host.yaml) | An overlay on the packs overlay: no git host, `GIT_HOSTS=none` given to `api` and `worker`, the two roles that have the directory it needs ([an installation without a git host](#an-installation-without-a-git-host)). |
| [`install.sh`](install.sh) | Installs the bundle on this host: checks for docker, writes the settings with secrets of its own making, names the image it pulled by its digest there, brings the bundle up and waits until it is ready ([Installing with the script](#installing-with-the-script)). With `--verify` it installs only an image the release workflow built ([Verifying a release](#verifying-a-release)). |
| [`bundle.sh`](bundle.sh) | Makes the directory an installation without internet is made from: the images, these files, the model files asked for, and the digest of every file ([An installation without internet](#an-installation-without-internet)). With `--verify` it makes the bundle only of a server image the release workflow built. |
| [`get-models.sh`](get-models.sh) | Fetches the model files of a profile into [`models/`](models/) and checks their digests, pinned in the script: `base` unless named, `quality`, `quality-4bit`, `cpu-reranker` or `kure`, several at once ([the profiles](#the-inference-server-and-the-model-profiles)); the directory stays out of git and of the image. |
| [`test-installation.mjs`](test-installation.mjs) | Tests an installation on a real image, with docker: moved up from the release before and back again, and installed and updated with `install.sh` ([Testing an installation](#testing-an-installation)). The image job of CI runs it on the image it built; it is the repository's own and travels in no bundle. |
| [`../.github/workflows/ci.yml`](../.github/workflows/ci.yml) | Lint, build, typecheck, tests (integration tests run against a PostgreSQL service container, browser tests in the Chrome of the runner), secret scan, and an image build that is then exercised: exit codes, `migrate`, the `worker` taking the queue up and handing it back, readiness, non-root user, clean shutdown, and an installation moved up from the release before and back, and installed with the script ([Testing an installation](#testing-an-installation)). It needs no secrets. Every commit on `main` gets a run of its own, which no later push cancels, since any of them may be deployed and a deployment pinned to a commit waits for its verdict; on other refs a newer push cancels the run before it. |
| [`../.github/workflows/release.yml`](../.github/workflows/release.yml) | Versions and publishes the npm packages from the pending changesets, once the checks of the commit have passed. The image of the release follows, from the same commit, to this repository's own container registry ([ADR-0087](../docs/adr/deploy.md)), and then the release on the git host. The runs of several pushes wait for one another and none is cancelled. |
| [`upgrading.md`](upgrading.md) | For whoever runs an installation: the backup, moving to a newer release and back, restoring. |

One file needs more than its row:

- [`../.github/workflows/release.yml`](../.github/workflows/release.yml): Versions and publishes the npm packages from the pending changesets:
  a pull request that bumps versions and changelogs and writes the new version into the address of its documentation in each package's README ([ADR-0190](../docs/adr/docs-site.md)), and, once it is merged, a publish,
  each package packed with the pages of the documentation it implements ([ADR-0192](../docs/adr/docs-site.md)), through the registry's trusted publishing, with provenance and no stored secret ([ADR-0046](../docs/adr/packages.md)).
  Before it packs, it waits for the run of `ci.yml` on the same commit and stops unless that run passed (`scripts/await-checks.mjs`, [ADR-0207](../docs/adr/deploy.md)); a run of the checks that failed and was started again is waited for by starting the job `checks` again.
  A version gets one release on the git host, `v<version>`, with the section the root `CHANGELOG.md` has of it ([ADR-0208](../docs/adr/packages.md)).
  The image of the release follows, from the same commit, to this repository's own container registry ([ADR-0087](../docs/adr/deploy.md)): each platform built on a runner of its own, and both named together.
  The workflow then attests the image, under its digest, as built by it ([ADR-0162](../docs/adr/deploy.md)), which [anyone can check](#verifying-a-release).
  Every run asks whether the registry has the image of the release the pushed commit is of, and builds a missing one from the commit of that release ([ADR-0116](../docs/adr/deploy.md)).

The compose bundle for self-hosting is [below](#running-with-compose), with the script that installs it.

## Build and run locally

```sh
# From the repository root. The image reads a directory without any settings:
docker build -f deploy/Dockerfile -t skillcdn .
docker run --rm -v "$PWD:/repo:ro" skillcdn check /repo    # what an agent would get from this directory

# Serving needs the settings and a database: here the one of local development, asked by its
# name on the network of its compose project.
cp .env.example .env
docker compose -f deploy/compose.dev.yaml up -d
export DATABASE_URL=postgres://skillcdn:skillcdn-dev-only@postgres:5432/skillcdn
docker run --rm --network skillcdn-dev_default --env-file .env -e DATABASE_URL skillcdn migrate
docker run --rm --network skillcdn-dev_default --env-file .env -e DATABASE_URL -p 127.0.0.1:11188:11188 skillcdn api
```

The image runs as a non-root user that reads the application files and can change none of them, contains production dependencies only, and has no secrets and no configuration baked in.
It carries the fonts of the web UI under their own license; see [`THIRD-PARTY-NOTICES.md`](../THIRD-PARTY-NOTICES.md).

What the image is built from, and what the compose files run beside it, is named by its digest ([ADR-0162](../docs/adr/deploy.md)): the base image in the `Dockerfile`, with its version, the database's image in both compose files, and the inference server's in the overlays.
A tag can come to mean another image; a digest cannot.
Dependabot proposes the newer ones each week, as pull requests the image job of CI builds.
When the digest in `compose.dev.yaml` has moved, `docker compose -f deploy/compose.dev.yaml up -d` makes the container of the local database again from the new image; its volume, and so its data, stays.

## Running with compose

[`compose.yaml`](compose.yaml) runs the whole product on one host: PostgreSQL with the `vector` extension, `migrate` once, then `api` and `worker` from one image, and, as overlays, the servers of the search by meaning and the packs of a directory of the host.
It is a topology for one machine, not a cluster.

### Who reaches it

The bundle publishes the server on every address of the host, at port `11188` (`SKILLCDN_PORT` moves it): the other machines of the host's network reach the installation wherever the host's firewall lets them in ([ADR-0169](../docs/adr/installation.md)).
`SKILLCDN_BIND=127.0.0.1` in `deploy/.env` keeps it to the host itself, for an installation behind a reverse proxy on the same host, or one that is only being tried; any other address of the host publishes it there alone.
The admin API is not on that port.
The bundle gives it a port of its own (`ADMIN_PORT`, `11187`) and publishes that one on `127.0.0.1` of the host whatever `SKILLCDN_BIND` says (`SKILLCDN_ADMIN_PORT` moves it there), so [the admin API](#the-admin-api) is asked from a shell on the host, and a request to `/admin/` on the server's port is answered like any path that is nothing, with the operator's token or without.
The three `SKILLCDN_` variables are the bundle's own, read by compose from `deploy/.env` and not by the server; set in the environment of the shell, even empty, they win over the file, for compose and for `install.sh` alike, whose closing lines name what compose published.

Before other machines reach an installation, decide:

- **Who may read.**
  What the installation serves, it serves to whoever reaches it: the public repositories of its git host, and the packs of its directory but those made private, one by one or all of them with `PACKS_ACCESS=token` ([packs that not everyone may read](#packs-that-not-everyone-may-read)).
  A private repository is read by the people who signed in and can see it at the git host, and by nobody else ([signing in](#signing-in-and-private-repositories)).
- **What may be written.**
  Nothing, from that port, unless a setting turns it on: a request there reads, and has the installation index what it reads, within `RATE_LIMITS`.
  The lists, the tokens of the packs and everything else of the operator's are written through the admin API, on the host.
- **Whether the network is trusted.**
  The port speaks plain HTTP, so a token a request presents crosses the network in the clear, a pack's and a person's alike.
  Where that is not acceptable, put a proxy with TLS in front ([below](#behind-a-reverse-proxy)), keep the server to the host with `SKILLCDN_BIND=127.0.0.1`, and publish the proxy.
- **Which networks.**
  The bundle opens nothing in a firewall and closes nothing.
  Narrow the host's rule for the port to the networks that are to reach the installation.

An installation made before the server was published this way was on the loopback of its host: updated with these files it is reachable from other machines, unless `SKILLCDN_BIND=127.0.0.1` is in its settings first.

### Installing with the script

On a host with docker and its compose plugin, from this directory of a checkout at a release, `<version>` being that of [the newest one](https://github.com/skillcdn/skillcdn/releases/latest) or of the one you mean to run:

```sh
git clone --branch v<version> --depth 1 https://github.com/skillcdn/skillcdn
cd skillcdn/deploy
./install.sh --url https://skills.example.com --packs /srv/packs
```

[`install.sh`](install.sh) writes `deploy/.env` when there is none, with a database password, an admin token and the key of the usage statistics of its own making, readable by its owner alone;
pulls the image of the release these files are of, `ghcr.io/skillcdn/skillcdn:<version>`, which the release workflow publishes for `linux/amd64` and `linux/arm64`, and names it in the settings by the digest it was pulled under; brings the bundle up; and waits until the server is ready at `http://127.0.0.1:11188`.
It takes no secret as an argument, and prints none but the first administrator's password under `--admin`, once.
Its options:

| Option | What it does |
|---|---|
| `--url ORIGIN` | The origin people and agents use, `PUBLIC_URL`, which the links the pages show are made of. Where the installation keeps accounts, people sign in there and nowhere else, and a command's connect code opens a page there: on a network, name the address its people open, such as `http://packs.example:11188`, not `localhost` or `127.0.0.1`, which only the host reaches. |
| `--allow-host NAME` | Another name people and agents reach the installation by, as many times as there are, added to `ALLOWED_HOSTS` ([ADR-0177](../docs/adr/installation.md)). A name is checked as the server checks it, and an IP address is refused: one is answered as it is. With a git host, naming one keeps the installation to its names as well. |
| `--port PORT` | The port of the host the server answers on, `11188` unless said (`SKILLCDN_PORT`). |
| `--packs DIR` | Serves the packs of the directory ([below](#packs-from-a-directory-of-the-deployment)). |
| `--private` | Makes those packs private: read by a request that presents a token made for the pack, a member a grant covers and an administrator. Either way, an administrator can still make an owner or a pack public or private, one by one ([packs that not everyone may read](#packs-that-not-everyone-may-read)). |
| `--publish` | Takes packs published to the installation ([below](#publishing-to-the-directory)), into the directory of `--packs` or, with none named, into a volume of its own. |
| `--no-git-host` | Reads no git host ([below](#an-installation-without-a-git-host)). It needs packs, of `--packs`, of `--publish` or of the bundle, and refuses to begin without. With no `--url` and no `--allow-host`, and neither in the settings, it writes the host's own name to `ALLOWED_HOSTS`, as `hostname` gives it, with the fully qualified name `/etc/hosts` gives it where that differs, and says so. |
| `--meaning`, `--rerank`, `--gpu` | The servers of the search by meaning, fetching the model files of the base profile when there are none. With a directory of packs, `EMBEDDINGS_SCOPE=all` unless the settings name a scope, so that a pack made private is still searched by meaning. |
| `--image REF`, `--build` | Another image, or one built from the checkout. |
| `--verify` | Installs only an image the release workflow built ([Verifying a release](#verifying-a-release)). |
| `--offline` | Reaches nothing outside the host, with what a bundle carries ([below](#an-installation-without-internet)). Without `--no-git-host` it says that the installation still has a git host, whose every address then fails slowly. |
| `--with FILE` | A compose file of your own beside the script, laid over the bundle's. |
| `--admin EMAIL` | Keeps accounts of the installation's own (`LOCAL_ACCOUNTS=true`), with that email as their first administrator ([below](#people-of-the-installation)), made through the admin API once the server is up. It needs `--url`, the address people sign in at. |
| `--no-start` | Pulls the image, writes the settings and stops. |

Run again, it keeps every setting that is there and brings the bundle up on what it is told: that is also how an installation is updated, with the files of the new release.
The overlays it turned on are written into the settings, so `docker compose ps`, `logs` and `down` in this directory mean the installation as it was installed, and what `--publish`, `--no-git-host` and the search by meaning turned on stays on: to turn one off, take its file out of `COMPOSE_FILE` in `deploy/.env` and run the script again.
Every other setting of the [environment contract](#environment-contract) is a line you add to `deploy/.env` before you run the script again: `INDEX_AHEAD=packs`, for one, on an installation that serves its organization's repositories from a git host ([the worker](#the-worker)).

When it is done the script says, in one block:

- where the server answers: on the host, and for other machines, wherever the host's firewall lets them in, at the origin of `--url` unless that is the host's alone, and at the host's name or, where the installation keeps to its names, at those it answers under, with how to add one;
- how to keep the server to the host;
- where its packs are, and with `--private` how an agent is given a token;
- where the admin API answers, which is on the host alone ([who reaches it](#who-reaches-it)), and which file holds the settings;
- with `--publish`, the line that makes a token to publish with, which reads the admin token from the settings and prints none, and, where there are accounts, the `skillcdn login ... --publish` a member granted publishing connects the command with;
- with `--verify`, who built the image.

Where the installation keeps accounts it says besides:

- that people sign in at the origin of `--url` alone and read without signing in at the other addresses;
- a warning that people on other machines cannot sign in, where that origin is `localhost`, `127.*` or `::1` while other machines reach the installation, with the two ways out: a `--url` they reach, or `SKILLCDN_BIND=127.0.0.1`;
- with `--admin`, the password of the first administrator, this once, and where to sign in with it;
- that administrators manage people, grants, tokens and packs at `/manage`.

The settings name the image as `SKILLCDN_IMAGE=ghcr.io/skillcdn/skillcdn:<version>@sha256:<digest>` ([ADR-0162](../docs/adr/deploy.md)): docker runs the image of that digest, and the tag is there for whoever reads the line.
A restart, a `docker compose up -d` and a `docker compose pull` in this directory therefore all mean the same image, whatever the tag has come to mean, and an installation moves to another image only when the script is run again: with the files of a newer release it pulls that release's image and writes its digest.
An image of the releases' registry always follows the release of the files, unless `--image` names another for that run.
An image named with `--image` is pulled and named by its digest in the same way, and one that is not of the releases' registry is then the installation's own: later runs keep it as the settings name it and pull nothing, until `--image` names it again, and the same holds for an image you write into `SKILLCDN_IMAGE` yourself.
An image built here (`--build`) or loaded from a bundle has no digest of a registry and keeps its name.
Where no registry answers and the host has the image, the script takes the one the host has and says so.

### By hand

1. Build the image from the repository root, `docker build -f deploy/Dockerfile -t skillcdn:local .`, or name another in `SKILLCDN_IMAGE`: the image of a release, `ghcr.io/skillcdn/skillcdn:<version>`, or one you built elsewhere.
   Name it with its digest, `ghcr.io/skillcdn/skillcdn:<version>@sha256:<digest>`, the form the script writes, with the digest `docker buildx imagetools inspect ghcr.io/skillcdn/skillcdn:<version>` prints, and it stays that image whatever the tag means later.
2. Settings: `cp .env.example deploy/.env`, then set `POSTGRES_PASSWORD` to a long random value, from which the bundle builds `DATABASE_URL`, and what your installation needs besides, `PUBLIC_URL`, `GITHUB_TOKEN`, the variables of signing in.
   The containers read the file, and compose reads it for the variables of the bundle itself; git ignores it.
3. `docker compose -f deploy/compose.yaml up -d`.
   The server answers at `http://127.0.0.1:11188` (`SKILLCDN_PORT` moves it) once `migrate` has run, and at that port of the host's other addresses unless `SKILLCDN_BIND` says otherwise; the admin API at `http://127.0.0.1:11187` ([who reaches it](#who-reaches-it)).
   `down` stops the bundle; `down -v` drops the database as well.
   To update, build the new image or name the new one, and `up -d` again: `migrate` runs first, then `api` and `worker` restart on the new image, as the [rollout contract](#rollout-contract) asks.

The search by meaning joins as overlays.
Run [`get-models.sh`](get-models.sh) once: it fetches the two files of the base profile ([the profiles](#the-inference-server-and-the-model-profiles)) into `deploy/models/`, 1.3 GB, and checks their digests;
`get-models.sh quality`, `quality-4bit`, `cpu-reranker` or `kure` fetches the file of another profile or alternative beside them, each pinned to its digest, and `EMBEDDING_GGUF` and `RERANKER_GGUF` then name the files the overlays run.
Then:

```sh
docker compose -f deploy/compose.yaml -f deploy/compose.meaning.yaml up -d
# and, for the reranker as well
docker compose -f deploy/compose.yaml -f deploy/compose.meaning.yaml -f deploy/compose.rerank.yaml up -d
# on an NVIDIA GPU, with the container toolkit installed
docker compose -f deploy/compose.yaml -f deploy/compose.meaning.yaml -f deploy/compose.rerank.yaml -f deploy/compose.gpu.yaml up -d
```

The overlays set `EMBEDDINGS_URL`, `EMBEDDINGS_MODEL`, `EMBEDDINGS_SCOPE` (`public`; `all` sends the text of private repositories to the server too, which is yours) and the query instruction, and the reranker's variables;
`deploy/.env` may override any of them, and `EMBEDDING_GGUF`, `RERANKER_GGUF`, `EMBEDDING_POOLING`, `MODELS_DIR` and `LLAMA_CPP_IMAGE` choose other files, another profile or another server image.
The overlays name the inference server's image by its digest, as `compose.yaml` names the database's, where `POSTGRES_IMAGE` names another: the build that runs is the one the tag meant when the digest was last moved, not whatever is newest on the day of a pull.
On a CPU the reranker overlay is best left out, as [the evaluation set showed](../apps/server/fixtures/retrieval/README.md#what-the-models-measured); the GPU overlay names both servers, so it goes with the reranker overlay and stacks last.

### An installation without internet

At run time the bundle reaches nothing outside the host but the git host the packs come from, which may be a GitHub Enterprise Server inside the network (`GITHUB_API_URL`), or no git host at all, with the packs in a directory of the host and `GIT_HOSTS=none` ([below](#an-installation-without-a-git-host)).
To install where there is no internet:

1. Where there is, from a checkout at the release: `deploy/bundle.sh --platform linux/amd64 --models "base" skillcdn-bundle`.
   [`bundle.sh`](bundle.sh) pulls the image of the release and, by the digests the compose files name, the database's and, with `--models`, the inference server's (`--gpu` for the one for NVIDIA GPUs), saves them into one archive,
   fetches the model files of the profiles named and checks their digests, copies these files, and writes `SHA256SUMS` over everything and `VERSION` with what it took along, the digest the server image was pulled under among it.
   `--image` with `--no-pull` takes an image the host built instead.
   `--verify` makes the bundle only when the release workflow built the server image, and `VERSION` then says that it was checked and with what ([Verifying a release](#verifying-a-release)).
   No settings and no secret go into it.
2. Carry the directory over, by whatever the installation admits, and on the host: `./install.sh --offline --packs /srv/packs`, with `--meaning` when the bundle has models, and `--no-git-host` where the network has no git host ([below](#an-installation-without-a-git-host)).
   A bundle carries no settings, so whatever the installation is to be is said here, on its host; the packs a bundle carries (`bundle.sh --packs`) are packs enough for `--no-git-host` without `--packs`.
   It checks every file against `SHA256SUMS` and installs nothing when one differs, loads the images, and brings the bundle up without pulling anything.
   A loaded image answers to its name and to no digest of a registry, so the settings of such an installation name the images as the bundle carried them: `SKILLCDN_IMAGE` by its tag, and `POSTGRES_IMAGE` and `LLAMA_CPP_IMAGE` for the database and the inference server.
   With `--verify` the script takes only a bundle that was made with `--verify`: nothing can be asked of a registry there, so the check is the one the bundle's maker ran, as `VERSION` records it under the digests, and it is worth what the way the bundle was carried is worth.
   The packs are the installation's own: copy them into the directory, `<owner>/<name>` each, and the worker finds and indexes them within a minute or two ([the worker](#the-worker)).
3. Keep the bundle with the installation, as what it runs: an update is the bundle of the new release and the same command.
   Keep the model files with the installation as you keep the images.
   A change of model is a change of configuration and a backfill ([the worker](#the-worker)), never a file swapped under a running server; the vectors are keyed by the model's name, so a file replaced in place under the same name would be searched by the vectors of another model.

The `skillcdn` command is in neither the bundle nor the image, and it is what publishes a pack, connects a member with `skillcdn login` and makes tokens with `skillcdn admin`.
Everything it is made of is JavaScript, so a folder installed where there is internet runs as it is on any machine with Node.js 24 or newer:

1. Where there is internet: `npm install --prefix ./skillcdn-cli @skillcdn/cli@<release>`.
2. Carry the folder in beside the bundle, whole, as `tar -czf skillcdn-cli.tgz skillcdn-cli` keeps it.
3. Run `node ./skillcdn-cli/node_modules/@skillcdn/cli/dist/bin.js`, or put `./skillcdn-cli/node_modules/.bin` on `PATH` and run `skillcdn`.

The pages tell an agent to install the command with `npm install -g @skillcdn/cli`, which reaches the public registry.
Where the installation's people do not, say the line that works there with `CLI_INSTALL`: the one of a registry inside the network, one that installs from where the folder is kept, or, where every machine has the command, `skillcdn --version`.

Whoever makes bundles for installations of their own, an organization's packs with a service beside the server, adds to the product's bundle instead of making another ([ADR-0115](../docs/adr/deploy.md)).
Each of these may be given as many times as there are:

| `bundle.sh` | What goes along | What `install.sh` does with it |
|---|---|---|
| `--packs DIR` | The packs of the directory, `<owner>/<name>` each, without their `.git` | Serves them from the bundle where the installation names no directory, as `/local/<owner>/<name>`; with `--packs DIR`, or a `PACKS_PATH` set before, puts each into that directory where no pack of its name is yet. A pack that is there is the installation's and is left: remove it and run the script again to take the bundle's. An installation that takes published packs into a volume (`--publish` with no directory named) leaves them in the bundle and says so: the bundle's files are under its digests and are not written, so publish them to it, or name a directory. |
| `--add-image REF` | Another image, in the same archive | Loads it with the others. |
| `--overlay FILE` | A compose file of yours, named `compose.<name>.yaml`, beside the bundle's | Lays it over the bundle's own, last, and keeps it on at every run: the services it adds come up with the rest. |
| `--add PATH` | A file or a directory beside these files: what the overlay mounts, a manual | Checks it against the digests like every file. |

`VERSION` names the overlays and says that packs came along, and `SHA256SUMS` covers every file, so an installation checks what you added as it checks the product.
A file named `.env` among what you add is refused: the settings of an installation are made on its host.
`install.sh --with compose.<name>.yaml` turns on an overlay that stands beside the script without a bundle having named it, and an overlay turned on stays on at every later run.

## Environment contract

The server is configured only through environment variables.
[`.env.example`](../.env.example) is the source of truth; this table adds what operators need to know.
Both are updated in the same change as the config module.

| Variable | Roles | Required | Secret | Notes |
|---|---|---|---|---|
| `NODE_ENV` | all | no | no | The image sets `production`. |
| `LOG_LEVEL` | all | no | no | Default `info`. |
| `SERVER_VERSION` | `api`, `worker` | no | no | What the deployment was built as, which the server says of itself to whoever asks: as the version of the MCP server info, at every address and at the root, and in the user agent of its calls to the git host and to the inference servers ([ADR-0133](../docs/adr/deploy.md)). Unset, an image says what its build wrote ([below](#building-a-release)): the image of a release its version, an image you build the version of the packages with the commit (`1.2.3+abc1234`). Set it to say something else, `0.0.0` to say neither. A server run from source says `0.0.0`. Three numbers and what a build may write after them (`1.2.3`, `1.2.3+abc1234`); anything else is refused at startup. |
| `SERVER_VERSION_FILE` | `api`, `worker` | no | no | The file that holds what the build of the image wrote, read when `SERVER_VERSION` is unset ([ADR-0134](../docs/adr/deploy.md)). The image sets it to `/app/version`; leave it as it is. |
| `HOST`, `PORT` | `api` | no | no | Defaults `0.0.0.0` and `11188`. |
| `SHUTDOWN_GRACE_SECONDS` | `api`, `worker` | no | no | Default `20`. Keep the platform's stop timeout above it. The worker gives its running jobs this long before it lets go of them; a slice of embedding still running then stops before its next call to the embeddings server, and the next worker goes on from the body it was at. |
| `HTTP_KEEP_ALIVE_SECONDS`, `HTTP_REQUEST_TIMEOUT_SECONDS` | `api` | no | no | Defaults `65` and `60`. See [Behind a reverse proxy](#behind-a-reverse-proxy). |
| `ACCESS_LOG` | `api` | no | no | Default `true`: one log line per request, probes excluded. Each line carries the client address and user agent: keep the log only as long as your privacy policy says, or turn it off. The usage statistics hold neither. |
| `TRUSTED_PROXIES` | `api` | no | no | Addresses or CIDR networks whose forwarding headers are believed. Default: none. |
| `CLIENT_IP_HEADER`, `REQUEST_ID_HEADER` | `api` | no | no | Defaults `x-forwarded-for` and `x-request-id`. Read only from trusted proxies. |
| `RATE_LIMITS` | `api` | no | no | What one client may make a process work for in a time ([ADR-0165](../docs/adr/deploy.md)): entries of `bucket=count/seconds`, separated by commas or spaces, each in place of that bucket's default; `bucket=off` turns one bucket off, and `off` alone all of them. |
| `CLIENT_COUNTRY_HEADER` | `api` | no | no | The header in which a trusted proxy or CDN names the visitor's country (ISO 3166-1 alpha-2, or a subdivision as `US-CA`), which decides whether a page asks before analytics run ([ADR-0051](../docs/adr/web.md)). Default: none, and every visitor is asked. Read only from trusted proxies. Where people sign in, the country is also shown to a person beside their sessions and beside a command's request to connect. |
| `CLIENT_REGION_HEADER`, `CLIENT_CITY_HEADER` | `api` | no | no | The headers in which a trusted proxy or CDN names the visitor's region and city, as text. Where people sign in, a person sees them with the country and the address beside each of their sessions ([ADR-0166](../docs/adr/access.md)) and beside a command's request to connect ([ADR-0167](../docs/adr/access.md)); they decide nothing. Default: none, and the address is shown with what else is known. Read only from trusted proxies; a value is cut to 80 characters. |
| `CORS_ORIGINS` | `api` | no | no | Which pages of other origins may read the deployment through a browser ([ADR-0177](../docs/adr/installation.md)): `*`, any, without credentials; `none`; or origins separated by commas, such as `https://app.example,http://10.0.0.7:8080`, each a scheme, a host and perhaps a port. Default: `*` where there is a git host, `none` where `GIT_HOSTS` is `none`. It decides every CORS header the server sends: on the addresses, under `/api/` and on the open endpoints of the authorization server. A page of a listed origin is answered with its own origin and `Vary: Origin`; credentials are never allowed. The deployment's own pages need none of it, and neither does anything that is no browser. Anything else stops the server at start. |
| `ALLOWED_HOSTS` | `api` | no | no | The host names the deployment answers under beside `localhost`, an IP address and the host of `PUBLIC_URL` ([ADR-0177](../docs/adr/installation.md)): names separated by commas, without a scheme or a port, such as `packs.example,shelf`, compared without case; a wildcard, or anything else, stops the server at start. Where `GIT_HOSTS` is `none`, a request addressed to any other name is answered `421` with the name it asked for and what to set, whether this is set or not ([an installation without a git host](#an-installation-without-a-git-host)). With a git host every name is answered unless this is set, and then the same holds. `/healthz` and `/readyz` are answered under any name. |
| `DATABASE_URL` | all | yes | **yes** | PostgreSQL connection string. The search by meaning keeps its vectors under the `vector` extension (pgvector): `migrate` creates the extension and its table where the server offers the extension and the role may create it, and otherwise logs the database's notice and makes neither, so that the search stays by words and everything else runs; the next `migrate` after the extension is installed makes them ([ADR-0064](../docs/adr/search.md)). `migrate` also installs the schema of the job queue, `pgboss`, which `api` and `worker` use without migrating ([the worker](#the-worker)). |
| `DATABASE_POOL_MAX` | `api`, `worker` | no | no | Default `10` connections per process. |
| `GIT_HOSTS` | `api`, `worker` | no | no | The git hosts repositories are read from: `gh` (the default) or `none`, for [an installation without a git host](#an-installation-without-a-git-host), which then needs `PACKS_DIR` and takes none of the sign-in settings but `AUTH_SECRET`, where it keeps accounts of its own (`LOCAL_ACCOUNTS`). Set it the same on both roles: the compose bundle gives it in an overlay (`install.sh --no-git-host`), since `migrate`, which reads `deploy/.env` too, has no `PACKS_DIR`. |
| `GITHUB_API_URL` | `api`, `worker` | no | no | Default `https://api.github.com`. GitHub Enterprise Server: `https://<host>/api/v3`. |
| `GITHUB_TOKEN` | `api`, `worker` | no | **yes** | Optional, no scopes needed. Raises the GitHub rate limit for public-repo reads; without it the anonymous limit applies to the whole deployment. |
| `GITHUB_WEB_URL` | `api` | no | no | Where people sign in at the git host. Default: derived from `GITHUB_API_URL` (`https://github.com`, or the origin of a GitHub Enterprise Server). |
| `GITHUB_APP_ID`, `GITHUB_APP_CLIENT_ID` | `api` | no | no | The id and the client id of the GitHub App people sign in through. See [Signing in and private repositories](#signing-in-and-private-repositories). |
| `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_CLIENT_SECRET` | `api` | no | **yes** | The app's private key in PEM format (a value with `\n` for line breaks is accepted; `GITHUB_APP_PRIVATE_KEY_FILE` is the natural way to mount one) and its client secret. |
| `GITHUB_APP_WEBHOOK_SECRET` | `api` | no | **yes** | The secret of the app's webhook, at least 32 characters. Set, the server receives the app's events at `/webhooks/gh`, verifies each against this secret, and ends what it remembers when they say so ([ADR-0038](../docs/adr/access.md)). Unset: there is no such route, and what is remembered ends when its time is up. Read only together with the app's other variables. |
| `AUTH_SECRET` | `api` | no | **yes** | What the tokens of the git host are encrypted under at rest, and what requests in flight are sealed with. At least 32 characters, the same on every replica. Changing it signs everyone out. Signing in at the git host exists only when this and the four app variables are all set; setting some of them is a configuration error. With `LOCAL_ACCOUNTS=true` it is set without them, and is what the passwords of the accounts are hashed under: changing it then makes every password wrong. |
| `LOCAL_ACCOUNTS` | `api` | no | no | `true` keeps accounts of the installation's own, made for people by whoever runs it, who sign in with an email and a password ([people of the installation](#people-of-the-installation), [ADR-0171](../docs/adr/installation.md)). Default `false`. Needs `AUTH_SECRET`, `PUBLIC_URL` and the web UI, with a git host or without one; together with the variables of a git host's app it is a configuration error, since people sign in one way. |
| `SESSION_TTL_DAYS` | `api` | no | no | How long a browser stays signed in without being used. Default `30`. A session that is used has no other end: its person sees it on their account page and ends it there ([ADR-0166](../docs/adr/access.md)). |
| `SESSION_HISTORY_DAYS` | `api` | no | no | How long a session that ended is kept as a past sign-in its person can see, with the browser and the address it had: `0` to `3650`, default `90`. `0` keeps none, and an ended session is removed at once. |
| `ACCESS_TOKEN_TTL_SECONDS`, `REFRESH_TOKEN_TTL_DAYS` | `api` | no | no | How long an AI app's access token lasts, and how long it can renew it without the person. Defaults `3600` and `30`. |
| `PERMISSION_TTL_SECONDS` | `api` | no | no | How long the git host's answer about what a person can see is believed: someone removed at the host keeps access for at most this long. Default `60`; `0` asks on every request. |
| `WEB_ROOT` | `api` | no | no | Directory of a web UI build. The image sets `/app/web`; set it to an empty value to run without a UI. The build's render module runs inside the server, so only ever point this at a build made from this repository or its `@skillcdn/web` package, by you or by someone you trust, with or without pages of your own ([below](#a-ui-with-pages-of-your-own)). |
| `PUBLIC_URL` | `api` | no | no | The origin visitors use, such as `https://skills.example.com`. Goes into canonical links, the sitemap and the URLs pages show. Unset: the origin of each request, which is right behind one hostname and wrong behind several; set it for any public deployment. Required for signing in: it is where the git host sends people back, the issuer of every token, and what the session cookie is bound to. |
| `SOCIAL_CARD_CONCURRENCY` | `api` | no | no | How many social previews of addresses one process draws at once (default `2`, 1 to 64). A preview is drawn once for what it shows and kept for an hour; past this bound a new one is refused with `503 social.busy` and `retry-after`, and the link that asked unfurls without it until asked again ([ADR-0157](../docs/adr/web.md)). |
| `PACKS_DIR` | `api`, `worker` | no | no | A directory of packs the deployment serves at `local` addresses, besides the git host ([packs from a directory](#packs-from-a-directory-of-the-deployment)). Unset: a `local` address is a name that is nothing. Required where `GIT_HOSTS` is `none`. |
| `PACKS_ACCESS` | `api`, `worker` | no | no | Who reads a pack of `PACKS_DIR` that has no setting of its own and whose owner has none ([ADR-0088](../docs/adr/installation.md), [ADR-0180](../docs/adr/installation.md)): `public` (the default), everyone the deployment serves; `token`, nobody but those a private pack is read by: an administrator, a member a grant covers it for and a request that presents a token made for it. An administrator makes an owner or a pack public or private, over this value ([packs that not everyone may read](#packs-that-not-everyone-may-read)). Give the two roles the same value. |
| `PACKS_PUBLISH` | `api` | no | no | Whether packs are published to `PACKS_DIR` over the REST API ([ADR-0173](../docs/adr/installation.md), [publishing](#publishing-to-the-directory)): `off` (the default), the routes are not there; `on`, which needs `PACKS_DIR` writable by the `api` role, checked at start, and `ADMIN_TOKEN`, which makes the tokens that publish. |
| `PACKS_PUBLISH_MAX_BYTES`, `PACKS_PUBLISH_MAX_FILE_BYTES`, `PACKS_PUBLISH_MAX_FILES` | `api` | no | no | What an upload may be, counted on its unpacked bytes: all of it (default `1073741824`, 1 GiB; 1 MiB to 64 GiB, since a pack carries the originals its documents were made from), one file (default `268435456`, 256 MiB; 1 KiB to 64 GiB) and how many files (default `20000`; 1 to 1,000,000). What is over is refused and nothing changes. |
| `PACKS_PUBLISH_KEEP` | `api` | no | no | How many trees a pack had before the one in place are kept to go back to (default `3`; 0 to 100). Each is a whole copy of the pack on disk. |
| `PACKS_PUBLISH_TIMEOUT_SECONDS` | `api` | no | no | How long an upload may take to arrive (default `900`; 60 to 86400). Every other request keeps `HTTP_REQUEST_TIMEOUT_SECONDS` ([behind a reverse proxy](#behind-a-reverse-proxy)). |
| `PACKS_PUBLISH_RECORD_DAYS` | `api` | no | no | How long a row of the record of publications is kept (default `365` days; up to 3650; `0` keeps every row). |
| `ADMIN_TOKEN` | `api` | no | **yes** | Bearer token of the [admin API](#the-admin-api). At least 32 characters. Unset: the admin API does not exist. |
| `ADMIN_PORT` | `api` | no | no | A port of the [admin API](#the-admin-api)'s own, on `HOST` ([ADR-0169](../docs/adr/installation.md)). Set, `api` opens a second listener there that answers the admin API and nothing else, and the listener of `PORT` holds nothing of the admin API: a request to `/admin/` there is answered like any path that is nothing, whatever it presents. Publish the port where the operator's shell is and nowhere else: published to a network, the door is moved there, not closed. Unset: one listener, and the admin API answers on `PORT`. Another port than `PORT`; without `ADMIN_TOKEN` it opens nothing. The compose bundle sets `11187` and publishes it on the loopback of the host ([who reaches it](#who-reaches-it)). |
| `AUDIT_RETENTION_DAYS` | `api` | no | no | How many days an event of [the audit record](#the-audit-record) is kept ([ADR-0170](../docs/adr/installation.md)). Default `365`, at most `3650`. `0` removes nothing: every event is kept until someone removes it from the database by hand. The record holds client addresses for as long as it is kept. |
| `GOOGLE_SITE_VERIFICATION` | `api` | no | no | The content of the `google-site-verification` meta tag a search console asks for; written into the head of every page. |
| `GOOGLE_ANALYTICS_ID` | `api` | no | no | A Google Analytics measurement id (`G-...`). |
| `ANALYTICS_CONSENT_REGIONS` | `api` | no | no | Where the pages ask before analytics run: a comma-separated list of regions (ISO 3166-1 alpha-2, or a subdivision as `US-CA`), `*` for everywhere, `none` for nowhere. Default: the European Economic Area, the United Kingdom and Switzerland. Matters only with `GOOGLE_ANALYTICS_ID`. |
| `TERMS_URL`, `PRIVACY_URL` | `api` | no | no | Where the deployment's terms of service and privacy policy are, when they are hosted elsewhere. A page written into the deployment through the [admin API](#the-admin-api) is served at `/terms` or `/privacy` and comes first ([ADR-0029](../docs/adr/web.md)). Whichever exists is written into the head of every page as a standard link type and shown in the footer. See [Operating a public deployment](#operating-a-public-deployment). |
| `CONTACT_EMAIL` | `api` | no | no | The mail address people write to about the deployment: a question, a takedown request, a report. The footer of every page has a link to it, only when set. |
| `CONSOLE_URL` | `api` | no | no | Where the console this deployment's builders work on is, when there is one ([ADR-0047](../docs/adr/repository.md)): the console section of the front page links it, for the people who have a seat there, beside the console pack every visitor's AI connects to. Unset: no link. Written into the head of every page, which the pages read; the pages that depend on it are rendered per request rather than served prerendered. |
| `CLI_INSTALL` | `api` | no | no | The line that installs the `skillcdn` command where this deployment's people are ([ADR-0191](../docs/adr/installation.md)): one line of at most 200 characters, which the pages say wherever they tell an agent to install the command, in the connect guide of a pack and on the token pages of an account. For a network that does not reach the public registry: the line of a registry inside it, or of wherever [the command was carried to](#an-installation-without-internet). Unset: `npm install -g @skillcdn/cli`. Written into the head of every page, as `CONSOLE_URL` is. |
| `OPENAI_APPS_CHALLENGE` | `api` | no | no | The token ChatGPT's app directory gives whoever lists an address of the deployment, to see that they control its hostname ([listing an address](#listing-an-address-in-an-app-directory)): one line without spaces, at most 512 characters. Set, `GET /.well-known/openai-apps-challenge` answers it as plain text and nothing else. Unset: nothing is there. It is no secret, since anyone can read it at that path. |
| `SECURITY_CONTACT`, `SECURITY_POLICY` | `api` | no | no | Where a security report goes, which the server says to whoever looks for it ([RFC 9116](https://www.rfc-editor.org/rfc/rfc9116), [a public deployment](#operating-a-public-deployment)): the contacts, separated by commas with the preferred one first, at most 10, each `mailto:` and one address or a link that begins with `https://`; and a link that begins with `https://` to the policy on reports, where there is one, read only with a contact. Set, `GET /.well-known/security.txt` answers them as the file the RFC describes. Unset: nothing is there. |
| `USAGE_STATS`, `USAGE_STATS_FLUSH_SECONDS` | `api` | no | no | Daily counts per public repository (connections, tool calls, skill loads, file reads, distinct clients) and for the deployment as a whole over every repository, public or not, which name no repository and count distinct clients by the app they named; without anything that identifies a client: addresses are hashed under the key of the day, and the rows of a day are folded into counts and deleted when it is over. Read through the [admin API](#the-admin-api). Defaults `true` and `15`. |
| `USAGE_HASH_SECRET` | `api` | no | **yes** | What client hashes are keyed from ([ADR-0027](../docs/adr/access.md)); at least 32 characters. Unset, each process makes its own at start, and replicas or restarts within a day count a client more than once. Set it for more than one replica, or for exact counts. |
| `REPO_TTL_SECONDS`, `REF_TTL_SECONDS` | `api`, `worker` | no | no | How long repository facts and moving refs are trusted before revalidation, and a name the git host said is no repository, or no ref or commit of one ([ADR-0155](../docs/adr/indexing.md)), is answered so without asking it again. Default `60` each. |
| `INDEX_WAIT_MS` | `api` | no | no | How long a tool call waits for a new commit's index. Default `20000`. |
| `INDEX_CONCURRENCY`, `INDEX_LEASE_SECONDS` | `api`, `worker` | no | no | Commits indexed at once per process, and the lifetime of an indexing claim. `INDEX_CONCURRENCY=0` makes an `api` process index nothing and serve only what another process, on any version, has indexed; the `worker` indexes what it is asked to, one commit at a time at least, and looks ahead at as many packs at once ([the worker](#the-worker)). |
| `INDEX_TIMEOUT_SECONDS` | `api`, `worker` | no | no | How long one indexing may take, from its claim until its index is written, whatever it waits for (default `600`, 10 to 86400). Past it the indexing fails as `indexer.timeout`, gives its slot back and is tried again after a backoff, as a host that could not be reached is ([ADR-0159](../docs/adr/indexing.md)). Raise it where large packs are read from a slow host. |
| `INDEX_AHEAD` | `worker` | no | no | What the worker indexes ahead of requests ([ADR-0085](../docs/adr/indexing.md), [the worker](#the-worker)): `listed` (the default), the packs of `PACKS_DIR` and the repositories on the operator's lists; `packs`, every repository that is a pack as well; `none`, nothing, and every commit is indexed by the request for it. A push the git host announces is followed for every pack unless it is `none`. An installation that serves its own organization's repositories sets `packs`; a deployment that serves the public stays at `listed`; one whose packs are all in `PACKS_DIR` needs neither ([which to set](#the-worker)). |
| `INDEX_AHEAD_MINUTES`, `INDEX_AHEAD_LIMIT` | `worker` | no | no | How long after the git host was asked where a ref points the worker asks again (default `15`, 1 to 1440), which is also how soon a changed file of a pack in `PACKS_DIR` is seen; and how many repositories one pass, every minute, queues (default `50`, 1 to 1000), of which a worker looks at thirty a minute for each of its `INDEX_CONCURRENCY`. |
| `INDEX_RETENTION_DAYS` | `worker` | no | no | How long an index is kept after it was last read, where no ref of a pack points at its commit ([ADR-0086](../docs/adr/indexing.md), [ADR-0145](../docs/adr/indexing.md)): a commit an address is pinned to, a commit a branch moved on from, and every commit of a repository that is no pack. Default `30`; `0` keeps every index. For a pack, the commit a ref somebody asked for points at, and the one it pointed at last, are kept whatever their age, while there is room (`INDEX_CAPACITY_BYTES`). Without a worker nothing is removed for its age. |
| `INDEX_KEEP_PER_REPOSITORY`, `INDEX_KEEP_PER_ACCOUNT` | `api`, `worker` | no | no | How many indexes of commits no ref points at are kept, the last read of them, whatever their age ([ADR-0199](../docs/adr/indexing.md), [how much index is kept](#how-much-index-is-kept)): of one repository (default `10`, 0 to 100000), and of the repositories of one account together (default `50`, 0 to 1000000). A commit an address is pinned to and a commit a branch moved on from are such commits; the commit a ref somebody asked for points at, and the one it pointed at last, are neither counted nor removed. What is over goes when an index of the account is written and is indexed again when it is next asked for. `0` is no bound. |
| `INDEX_CAPACITY_BYTES` | `api`, `worker` | no | no | How much index the installation holds ([ADR-0199](../docs/adr/indexing.md), [choosing it](#choosing-how-much-index-is-held)): in bytes as the indexes count themselves, which is less than they take on disk. Default `4294967296`, 4 GiB; `0` is no bound. Once it holds that much, the indexes nobody read for the longest are removed as a commit without an index is asked for, and are indexed again when next asked for; where none may go, that commit answers `index.full`. One that holds more than the bound, as after an update or with a bound set lower, comes down to it the same way: set the bound before that. `GET /admin/v1/indexes/repositories` says what it holds as `total.size`. |
| `EMBEDDINGS_URL`, `EMBEDDINGS_MODEL` | `api`, `worker` | no | no | The embeddings server of the search by meaning ([ADR-0064](../docs/adr/search.md), [ADR-0065](../docs/adr/deploy.md)): the endpoint of the common embeddings shape (`POST <url>` with `input` and `model`) and the model it serves, which the vectors are keyed by. Unset: nothing is embedded and the search is by words alone. |
| `EMBEDDINGS_SCOPE` | `api`, `worker` | no | no | Which repositories are embedded ([ADR-0064](../docs/adr/search.md)): `none` (the default), `public`, or `all`, which includes the private repositories the deployment serves, whose text then goes to the embedding server as well ([operating a public deployment](#operating-a-public-deployment)). Under `none` nothing new is embedded and a search by meaning finds what was embedded before. Read only with `EMBEDDINGS_URL`. Within the scope, the `Entitlements` port decides per repository, how much is embedded is bounded (the next row), and a manifest may keep its documents out ([format](../docs/specs/skill-repo.md#the-repository-manifest-skillcdnmd)). |
| `EMBEDDINGS_MAX_REPOSITORY_BYTES`, `EMBEDDINGS_MAX_ACCOUNT_DAY_BYTES` | `worker` | no | no | How much text the worker embeds, in bytes ([ADR-0203](../docs/adr/embedding.md)): of one repository (default `8388608`), and of the repositories of one account in a day (default `33554432`). The repositories on the operator's lists and the packs of `PACKS_DIR` are held to neither. A repository at a bound is served and searched by its words as before, and by meaning in what was embedded of it. `0`: no bound; else up to `1099511627776`. |
| `EMBEDDINGS_DIMENSIONS` | `api`, `worker` | no | no | How many numbers every vector has. Default `1024`. A longer vector the model answers is cut to them and normalized, as the models of ADR-0065 allow; a model that answers fewer is the wrong model. A change of dimensions is a change of model, with a backfill. |
| `EMBEDDINGS_QUERY_INSTRUCTION` | `api` | no | no | The one-line task told to the model in front of a query, never of a document, as the instruction-tuned models take it (`Instruct: <task>` on one line, `Query:<text>` on the next). Default: none; the models of ADR-0065 lose a few points of retrieval without one. |
| `EMBEDDINGS_KEY`, `RERANKER_KEY` | `api`, `worker` | no | **yes** | Bearer tokens for the servers, when they want one. |
| `EMBEDDINGS_TIMEOUT_MS`, `EMBEDDINGS_QUERY_TIMEOUT_MS`, `RERANKER_TIMEOUT_MS` | `api`, `worker` | no | no | How long a call may take: embedding documents (default `60000`), embedding a query (`5000`) and reranking (`5000`). A query and a reranking count the wait for their turn in it, since a search waits for them; a call embedding documents may wait that long for its turn and then has the whole time, up to the ten minutes `EMBEDDINGS_TIMEOUT_MS` may be set to: nothing else ends a call the server has not answered yet. A search whose query cannot be embedded or reranked in time is answered by words alone; a worker whose call fails tries the slice again later. |
| `EMBEDDINGS_QUERY_TOKENS` | `api`, `worker` | no | no | What a query is cut to before it is embedded, in the tokens they are estimated to be (default `128`, [ADR-0109](../docs/adr/search.md)): some hundred words of English, 160 characters of Korean. Its words are searched whole. A server embeds a query more slowly the longer it is, and three queries in a row that run out of `EMBEDDINGS_QUERY_TIMEOUT_MS` leave every search of the process to the words for ten seconds; raise it where the server embeds a long query within that time. |
| `EMBEDDINGS_NEAR`, `EMBEDDINGS_FAR` | `api` | no | no | What the embedding model's similarity means, for the search to say how a result matches ([ADR-0138](../docs/adr/search.md)): the cosine similarity from which a section is near a query, which makes its result a close match, and the one under which a result is far from it, which counts against it. No default, since the scale is the model's own: unset, the search judges nothing by meaning, and says only what the words and the reranker tell it. What the models of the profiles measured, and how another model is measured, is under [the model profiles](#what-the-numbers-of-a-model-mean). `-1` to `1`, the second not over the first. Read only with `EMBEDDINGS_URL`. |
| `EMBEDDINGS_CONCURRENCY`, `RERANKER_CONCURRENCY` | `api`, `worker` | no | no | Calls one process has in flight at once to each server; the rest wait their turn within their timeout, and a call that cannot start in time is not sent. Default `2` each: enough to keep a server of several cores busy. After three failures in a row a server is left alone for ten seconds, then asked once. The worker runs as many slices of embedding at once as this. |
| `EMBEDDINGS_BATCH_TEXTS`, `EMBEDDINGS_BATCH_CHARS`, `EMBEDDINGS_TEXT_CHARS`, `EMBEDDINGS_TEXT_TOKENS` | `api`, `worker` | no | no | How sections are packed into one call, at most this many texts (default `16`) and this many characters over them (`32000`), and what a text is cut to before it is embedded: this many characters (`8000`), and then this many tokens as they are estimated for its script (`4096`, ADR-0105), which leaves eight thousand characters of English whole and cuts Korean or a list of hashes near five thousand. |
| `RERANKER_URL`, `RERANKER_MODEL` | `api` | no | no | The reranking server of the search by meaning ([ADR-0065](../docs/adr/deploy.md)): the endpoint of the common reranking shape (`POST <url>` with `query` and the candidates, spelled `documents` and `texts` both, answered with each candidate's `index` and its `relevance_score` or `score`) and its model. Optional beside the embeddings server: unset, the fused results are not reranked. |
| `RERANKER_CANDIDATES` | `api` | no | no | How many of the first results of a search the reranker scores before the page is cut, each by its title, heading path and the start of its best section. Default `10`, at most `32`: about what a CPU server scores within `RERANKER_TIMEOUT_MS`; a GPU takes more. |
| `RERANKER_RELEVANT`, `RERANKER_IRRELEVANT` | `api` | no | no | What the reranker's score means, in the scale its server answers in, a probability from one and a logit from another ([ADR-0138](../docs/adr/search.md)): the score from which a result is relevant, which makes it a close match, and the one under which it is irrelevant, which counts against it. No default: unset, the reranker only orders. Either may be set alone, for a reranker trusted to say yes and not no. Read only with `RERANKER_URL`. |
| `HUB_SEARCH` | `api`, `worker` | no | no | Whether the root of the deployment is searched across every public pack it serves, over MCP and at `GET /api/v1/search` ([ADR-0070](../docs/adr/search-across.md)). Default `true`; `false` leaves the route and the server out, and keeps no copy of the entries that search reads ([the worker](#the-worker)): set it the same on both roles. |
| `HUB_SEARCH_TIMEOUT_MS`, `HUB_SEARCH_CANDIDATES` | `api` | no | no | How long each statement of that search over every pack may take before the database cancels it (default `2000`, 100 to 60000), and how many entries the words, and the meaning, each bring to the fusion of a search (default `50`, 5 to 200). A deployment with many packs raises the time or lowers the candidates as it measures. |
| `HUB_SEARCH_PARTS` | `api` | no | no | How many parts of the packs' documents that search picks by meaning before it compares their sections ([ADR-0092](../docs/adr/search-across.md)): a part is eight consecutive sections of a document, compared by the mean of their vectors. Default `200`, 0 to 10000. |
| `SEARCH_CACHE_SECONDS`, `SEARCH_CACHE_ENTRIES` | `api` | no | no | How long the answer to a search across packs is kept ([ADR-0075](../docs/adr/web.md)): in each process, where the same question asked within the time is answered from what was kept, and as what the page of a term and `GET /api/v1/search` tell a cache in front of the deployment (`public, max-age=60, s-maxage=<seconds>`, not to be served stale). Defaults `300` and `1000` answers per process; `0` keeps nothing and answers `no-store`. |
| `SEARCH_CONCURRENCY` | `api` | no | no | How many searches across packs one process runs at once (default `8`); past that a search, on the page or on the API, is refused with `503 search.busy` and `retry-after`. The same question asked twice at once runs once. |
| `SEARCH_SITEMAP_TERMS` | `api` | no | no | Terms, comma-separated, whose pages of results (`/search/<term>`) the sitemap lists in every language. Default: none. A page of results is offered to search engines only when it has at least three results, whether listed here or not. |
| `LANDING_SECTIONS` | `api` | no | no | The sections the landing shows after its first screen, comma-separated from `agents`, `organizations`, `showcase`, `console`, `packs`, `steps`, `builders`, `faq` and `cta`, in the page's own order. Unset: every section. `none`: no landing, and the front page is the browse page, in plain words, with the featured packs and the packs of `PACKS_DIR`; `/start` and `/explore` then lead to `/` ([ADR-0168](../docs/adr/installation.md)). Without a git host it is `none` whatever is unset, and naming a section is refused. Written into the head of every page, which the pages read; the pages that depend on it are rendered per request rather than served prerendered. |
| `INDEX_MAX_*`, `READ_MAX_FILE_BYTES` | `api`, `worker`, `check` | no | no | Limits on the work one repository may cause, including the unpacked size of a commit archive; see [`.env.example`](../.env.example). A file over `READ_MAX_FILE_BYTES` is not served: the skill is listed without it and names it with where to fetch it ([ADR-0033](../docs/adr/skills.md)). The decision is made when a commit is indexed, so a changed limit shows after re-indexing. Of this table, `check` and the `skillcdn check` command read these and nothing else; the command has two variables of its own, which [its page](../packages/cli/README.md#checking-a-pack) names. |

Some variables need more than their row:

- `RATE_LIMITS`: The buckets and their defaults, which are generic and sized for a small installation:
  `register=30/3600` (a client registering itself, or named for the first time by its metadata document),
  `connect=20/600` (a command asking to connect with a code),
  `connect-code=30/600` (a signed-in person's look at a code that names nothing),
  `discover=300/600` (a question to the git host about a repository, a ref, a commit or an account nothing is known of),
  `index=60/3600` (the start of an indexing),
  `search=120/60` (a search across the packs that is run, or a search inside a mount that asks a model),
  `operator=10/600` (a request to the [admin API](#the-admin-api) that does not present the operator's token, for its address; past the count the admin API refuses that address whatever it presents),
  `publish=60/3600` (a request to [the routes that publish](#publishing-to-the-directory) a pack, the reads there with the publishes, for its address and before its credential is looked at),
  `sign-in=10/600` (a password that was not the account's, where the installation keeps [accounts of its own](#people-of-the-installation), for its address; past the count signing in is refused to that address whatever it sends).
  Counted per process and in memory, for the person a session or a token names and otherwise for the client address as `TRUSTED_PROXIES` resolves it, an IPv6 address as its `/64`.
  Past a count the answer is `429 request.limited` with `retry-after`.
  A count of 1 to 1000000 within 1 to 86400 seconds; anything else, or a bucket that is not one, stops the server at start.
  A floor under the limits in front, not in their place ([behind a reverse proxy](#behind-a-reverse-proxy)).
- `GOOGLE_ANALYTICS_ID`: Set, the pages run analytics ([ADR-0051](../docs/adr/web.md)): where the visitor's region asks first (`ANALYTICS_CONSENT_REGIONS`), and whenever the visitor could not be placed (`CLIENT_COUNTRY_HEADER`), a banner asks once and the script loads only after they agree;
  elsewhere it loads at once and the footer offers to turn it off; a browser that signals Global Privacy Control is never asked and never loads it.
  The script's consent mode starts denied in the regions that ask and granted elsewhere, advertising denied everywhere.
  The content security policy allows the script's sources and nothing else new.
  The pages send their own page views and the events of one funnel, naming only public repositories ([ADR-0050](../docs/adr/web.md)); the property is set up to match, once ([below](#the-analytics-property)).
- `SECURITY_CONTACT`, `SECURITY_POLICY`: The file holds a `Contact:` line for each contact, in the order given; `Expires:`, thirty days after the moment it is asked for; `Canonical:`, the path at `PUBLIC_URL`, where that is an `https` origin; and `Policy:`, where one is set.
  It is answered to `GET` and `HEAD` as `text/plain; charset=utf-8`, the same to everyone and under every name the deployment answers under, with or without the web UI, and says `no-store`; a request for it is counted neither against `RATE_LIMITS` nor in the usage statistics.
  Under another name of the deployment the file still names `PUBLIC_URL` as where it is, and a reader that goes by the RFC then trusts the copy it fetches from there.
  The file is written for every request from what is set, so the thirty days are how long a copy someone took away is believed: a contact that was changed or withdrawn is in no valid copy a month on.
  A URI goes into the file as it is written here: no spaces, nothing outside ASCII, and a comma inside one as `%2C`; anything else stops the server at start.
  The file holds no other field and is not signed: a deployment that wants more of the RFC leaves both unset and answers the path with a file of its own in front of the server.
  Where a proxy in front routes by path, the path has to reach the server, like `/gh/*`.
- `EMBEDDINGS_URL`, `EMBEDDINGS_MODEL`: Set, the `worker` embeds the sections of the indexed commits of the packs it ranks for it, and of the rest when a search asks ([the worker](#the-worker)), `api` queues the commits it indexes for it, and a search embeds its query and fuses the sections nearest in meaning with the words' results ([words and meaning](../docs/specs/tools.md#words-and-meaning));
  a query the server does not answer within `EMBEDDINGS_QUERY_TIMEOUT_MS` is answered by words alone, and the result says so.
  Give the two roles the same model: a worker embeds under its own, and leaves a job for another alone.
  On CPUs, give them a server each, from the same model file: a query that shares a server with the worker's batches waits behind them, often past `EMBEDDINGS_QUERY_TIMEOUT_MS`, and is then answered by words alone.
- `EMBEDDINGS_MAX_REPOSITORY_BYTES`, `EMBEDDINGS_MAX_ACCOUNT_DAY_BYTES`: The bounds are for what anyone can have the deployment embed: every index of a pack queues an embedding, and so does a search by meaning of any other repository ([the worker](#the-worker)).
  They count the bytes of the documents and skills whose sections were written, the `bytes` of `GET /admin/v1/embeddings/repositories` and of `GET /admin/v1/embeddings/usage` ([the admin API](#the-admin-api)).
  A document is written whole, so where the embeddings server fails or the worker stops in the middle of one, what was embedded of it counts as well, and again when it is sent again: a commit that always fails at its end reaches the bound and is not sent without limit.
  For a repository they are counted over the indexes kept of it, under the configured model: a file counts once however many commits hold the same bytes, a changed file counts again, and what an index took is given back when the index is removed (`INDEX_RETENTION_DAYS`) or built again.
  For an account they are counted over all its repositories in a day, by UTC.
  The defaults follow from what an index admits with nothing set (`INDEX_MAX_FILES`, `INDEX_MAX_TOTAL_BYTES`): for a repository, as many files as an index admits at four kibibytes each, a quarter of the bytes it admits, which a pack of documents stays far under; for an account's day, the bytes one index admits, which is four repositories at their bound.
  A repository on the operator's `verified` or `featured` list and a pack of `PACKS_DIR` are held to neither, and what is embedded of them is counted to their account's day all the same.
  Where the `Entitlements` port names a bound as well, the smaller of the two holds, and the port's holds for a listed repository too.
  At a bound the worker stops before the document that would pass it.
  The repository is served and searched by its words as before, and by meaning in what was embedded of it; a search and the page of the pack say how many of its documents are embedded so far, and `GET /admin/v1/embeddings/repositories` shows it with fewer `completed` than `snapshots`.
  The worker logs `the embedding stopped at a bound` at info, with the `address` of the repository, the `bound` (`repository` or `account`) and its `limit`, and `worker started` says the `bounds` it runs with.
  A pack at a bound is tried again by the sweep, after every pack that no bound holds, the one tried longest ago first: every hour while a sweep, which takes a thousand packs, has room for all of them, and in turn past that.
  So another day, a bound raised, a repository listed and an index removed are each found with nothing done by hand; a repository that is no pack is tried again whenever a search asks.
  To let a repository past, list it, raise the bound or set `0`; having it indexed by hand (`POST /admin/v1/embeddings/index/<address>`) puts it first in the queue and past no bound.
  While a pack is held at a bound its embedding is not complete: `pending` of `GET /admin/v1/embeddings` stays above zero, and the sweep's line, `embeddings swept`, says how many of its `pending` are `held`.
  An installation that serves its own organization's repositories lists them or sets both to `0`: the bounds guard a deployment that anyone can ask.
  Slices that run at once for one account each read its day as it stood when they began, so a day can end over its bound by what they embedded.
- `EMBEDDINGS_BATCH_TEXTS`, `EMBEDDINGS_BATCH_CHARS`, `EMBEDDINGS_TEXT_CHARS`, `EMBEDDINGS_TEXT_TOKENS`: The defaults suit a CPU of eight cores, where they were measured, and a GPU takes more.
  On two CPU cores the base embedder reads some fifty to sixty tokens a second, so that a call of the default batch runs for minutes, past the default `EMBEDDINGS_TIMEOUT_MS`: take `EMBEDDINGS_BATCH_TEXTS=2`, `EMBEDDINGS_BATCH_CHARS=8000`, `EMBEDDINGS_CONCURRENCY=1` and `EMBEDDINGS_TIMEOUT_MS=180000` there.
  The timeout has to cover the longest single text as well, which no batch setting shortens: a text of the full `EMBEDDINGS_TEXT_CHARS` in a script that spends a token on every character is several thousand tokens, and a server reads a long text more slowly a token than a short one.
  A call that does not end in time is made again a text at a time, each cut to a quarter of `EMBEDDINGS_TEXT_TOKENS`, and the worker logs `a call of the embedder ran out of time, so its sections were embedded from their beginnings` with the file: where that line keeps coming, raise `EMBEDDINGS_TIMEOUT_MS`, to its most (`600000`) if need be, or lower `EMBEDDINGS_TEXT_TOKENS`.
  The timeout is the whole of what bounds a call: the server may take as long as it says to begin its answer.
  Keep `EMBEDDINGS_TEXT_TOKENS` within what the server takes as one input.
  A section already embedded keeps its vector when the setting changes; one whose text was cut is found again by the text as it was cut, so after the setting is raised such a section is embedded anew the next time its file changes, and until then its vector is that of its beginning.
- `HUB_SEARCH_TIMEOUT_MS`, `HUB_SEARCH_CANDIDATES`: The meaning running out leaves the words to answer, and is not asked again for a minute; the words running out leave the meaning to answer alone, which the answer says (`ranking.words: false`) and no cache keeps; `503 search.timeout` where neither answered ([ADR-0091](../docs/adr/search-across.md)).
  A statement that runs out of its time is named in the log of `api`, at warning (`statement`: `count`, `words` or `meaning`), and an answer that took longer than this limit says there, at info, how long each of its parts took in milliseconds (`took`: `packs`, `count`, `words`, `embed`, `meaning`, `items`, `rerank`).
- `HUB_SEARCH_PARTS`: More parts find a little more and read more sections, eight for each, from their copies at half precision ([ADR-0103](../docs/adr/search-across.md)); `0` compares every section of every pack, as before the parts, which a deployment of a few packs can afford and one of many cannot.
  Needs nothing set up: the worker makes the vectors of the parts from those of the sections ([the worker](#the-worker)), on a database whose `vector` extension is 0.7.0 or newer; on an older one every section is compared.
- `SEARCH_CACHE_SECONDS`, `SEARCH_CACHE_ENTRIES`: It is also how long a repository made private can still be in an answer: the process that receives the host's event lets go of its answers at once, the other processes and a cache in front only once their time is up ([ADR-0161](../docs/adr/search-across.md)).
  An answer that came without its words or without its meaning is never kept, whatever is set here ([ADR-0096](../docs/adr/search-across.md)): while the embeddings server is away, every search is answered from the database.
  Nor is one that left out a result because the git host could not say in time whether its repository is still public ([ADR-0097](../docs/adr/search-across.md)).

Invalid configuration stops the process with exit code `78` and a message that names the variable and the rule, never the value.

Every secret `NAME` may instead be provided as `NAME_FILE`, a path to a file holding the value, so secret mounts work.
Secrets are injected at runtime by the platform (for example a task definition that references a secret store).
They are never build arguments, image layers or committed files.

## Packs from a directory of the deployment

A deployment serves packs from its own filesystem as well as from the git host ([ADR-0071](../docs/adr/installation.md)), for an installation whose packs live where no git host can be read from.
`PACKS_DIR` names a directory whose children are owners and their children packs: the directory `acme/handbook` under it is served at `/local/acme/handbook`, to MCP, the REST API, the pages and the search across every pack, indexed and searched like a repository.
Mount the directory into the `api` and the `worker` containers at the same path and set the variable to it; the server reads it with its own permissions and nothing outside it, executes nothing in it, and follows no symbolic link.
Names are letters, digits, `.`, `_` and `-`, with no leading dot.
A pack's names are the names of its two folders as the directory lists them, letter for letter ([ADR-0198](../docs/adr/installation.md)): the folder `Acme/Handbook` is `/local/Acme/Handbook` and no other spelling of it, whatever the file system under the directory would open it by, and a setting, a token and a grant name it by the same letters.
A file system that does not tell the case of a letter apart therefore holds one of two packs whose names differ by nothing else; with names in lower case the question never comes up.

When `api` or `worker` starts, it removes what the database keeps of every pack the directory lists no folder of: its row, the names that led to it, its index, its place in the search across packs and what was counted of its use.
That is a pack whose folder is in the directory no more, withdrawn or taken away by other means, and whatever an earlier version wrote down under a spelling other than the folder's; the upgrade needs nothing else.
Settings, tokens, grants and the record of publications stay, under the names they were made for.
A directory that cannot be listed, or that lists nothing, removes nothing, and neither does an owner's folder in that state: a volume that is not mounted when the server starts costs no index.
A folder taken out and put back later is indexed again as a pack that is new.

A pack has no commits: the hash of its tree stands in for one, and a changed file is a new commit, seen by the next request once the ref's time is up (`REF_TTL_SECONDS`), by the worker every `INDEX_AHEAD_MINUTES` with nobody asking ([the worker](#the-worker)), or when an administrator asks for an index now ([the admin API](#the-admin-api)); the commit before answers until the new one is indexed.
A directory copied in is found by the worker within a minute and indexed before anyone asks for it, so that the search across packs finds it.
Every directory pack counts as verified, whoever writes to the directory decides what is served, and a pack is public to everyone the deployment serves unless it is made private (below).
The files of a pack that are not text, its pictures and the originals its documents were made from, are sent from the directory as attachments by `GET /api/v1/raw/<address>?path=` ([REST](../docs/specs/rest.md#get-apiv1rawaddresspath), [ADR-0077](../docs/adr/serving.md)), whatever their size, with the headers that keep a browser from running anything in them;
a read of such a file names that route, and the pictures a pack declares are loaded from it.
Feature a pack or vouch for it as any repository.
Set `PUBLIC_URL`, so that the source a result names for a file of such a pack is a page visitors can open.

### Packs that not everyone may read

A pack of the directory is public or private ([ADR-0180](../docs/adr/installation.md), [permissions](../docs/specs/permissions.md#packs-of-the-deployments-own-directory)).
A private pack is read by an administrator, by a member a grant covers it for ([people of the installation](#people-of-the-installation)), and by an agent that presents, in its `authorization` header, a token made for it;
to anyone else it is a name that is nothing: the pages, the search across packs, the listing and the featured packs never name it, and MCP and the REST API answer for it as for a pack that is not there.
Which it is comes from the pack's own setting, else from its owner's, else from `PACKS_ACCESS`: `public`, the default, or `token`, which makes private every pack set no other way.
You or an administrator set an owner or a pack, at the admin API or under `/api/v1/manage` with an administrator's session:

```sh
curl -X PUT -H "Authorization: Bearer $ADMIN_TOKEN" -H "content-type: application/json" \
  --data '{"visibility":"private"}' \
  http://127.0.0.1:11187/admin/v1/packs/local/acme/visibility
```

`/packs/local/acme/handbook/visibility` sets one pack; `"public"` makes it public, and `null` takes the setting away, so that the level above decides.
The answer says what was set and what holds now, `effective`.
A setting holds from the next request; a pack copied in later under a private owner is private from the start, and every setting is an event of [the audit record](#the-audit-record).
The command does the same, `skillcdn admin visibility local/acme private` (`public`, `private` or `inherit`), and `GET /admin/v1/packs` and `skillcdn admin packs` say of every pack which it is and why.
Where the installation keeps accounts, an administrator does it on [the administrators' pages](#people-of-the-installation) too.
An agent reads a private pack with a token you made for it:

```sh
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" -H "content-type: application/json" \
  --data '{"address":"/local/acme/handbook","label":"the survey agent","expiresInDays":90}' \
  http://127.0.0.1:11187/admin/v1/pack-tokens
```

The answer holds the token, this once; the deployment keeps its hash.
`"address":"/local/acme"` makes a token for every pack of that owner, `"address":"/local"` one for every pack of the directory, and `"expiresInDays":null` one without an end; left out, a token ends in 90 days ([ADR-0181](../docs/adr/installation.md)).
Give each agent a token of its own, so that one can be ended without the others, and keep a token as you keep a password: in the agent's own settings, never in a pack.
With the search by meaning, a private pack is embedded only where `EMBEDDINGS_SCOPE` is `all`, since its text then goes to the embedding server, which is yours; the install script sets `all` with `--meaning` wherever the installation has a directory, unless the settings already name a scope.
A proxy in front has to pass the `authorization` header through.

### An installation without a git host

Where no git host can be reached, or none is wanted, `GIT_HOSTS=none` makes the directory all the deployment serves ([ADR-0168](../docs/adr/installation.md)).
The server then constructs no connection to a git host: an address of a repository (`/gh/...`) is answered at once as a name that is nothing, over MCP, the REST API and the pages, nothing is featured by default, and no request leaves for a host, whatever is asked.
What the deployment indexed from a git host before stays in the database, reachable by nothing, until the retention removes it or a purge does ([the admin API](#the-admin-api)); the retention leaves the commit a ref of a pack points at, whatever its age.
These settings decide the rest together:

| Setting | Without a git host | What the web UI shows |
|---|---|---|
| `GIT_HOSTS` | `none` | No box that opens a repository by its address, and a connect guide that leads with the apps running on the person's own machine. |
| `PACKS_DIR` | Required: the server does not start without it. | The front page lists the packs of the directory under the name of each owner, a page at a time; `/local/<owner>` is the page of an owner. With no pack yet, the front page says where one goes. |
| `PACKS_ACCESS` | `public` (the default) or `token`, for the packs set no other way ([packs that not everyone may read](#packs-that-not-everyone-may-read)). | A browser is shown the packs everyone reads, and of a private pack nothing; where none is left to show, the front page says that the packs here are private and read with a token. An agent's token lists what it reads at `GET /api/v1/packs`: one pack, an owner's packs or every pack, as it was made. Where the installation keeps [accounts](#people-of-the-installation), a person who signed in is shown the packs their account may read. |
| `LANDING_SECTIONS` | Leave it unset: it is `none`, and naming a section is refused. | The front page is the browse page; the header leads to the search and the documentation. |
| `HUB_SEARCH` | `true` (the default) searches the packs of the directory where everyone reads them. | `false` takes the search box and the header's link to the search away. |

**What a browser may be used for.**
Such an installation is there to be reached from the machines beside it, and a browser on one of them runs pages from anywhere.
So that a page from elsewhere cannot read the installation through a colleague's browser, two rules hold where `GIT_HOSTS` is `none` ([ADR-0177](../docs/adr/installation.md)):

- **No page of another origin reads it.**
  The server sends no CORS header, so a browser hands a page of another site nothing of what the installation answers.
  The installation's own pages are not affected, and neither is anything that is no browser: an agent, the `skillcdn` command, an MCP client on a person's machine.
  A client of another origin that runs in a browser and should read the installation is listed by its origin, `CORS_ORIGINS=http://desk.example:8080`, several separated by commas; `CORS_ORIGINS=*` lets every page read, as a public deployment does.
- **It answers only under its own names**: `localhost`, an IP address, the host of `PUBLIC_URL` and the names of `ALLOWED_HOSTS`.
  A page can make a host name of its own resolve to the installation's address, and would then be a page of the installation's own to the browser; the name is what tells the two apart.
  A request addressed to any other name is answered `421`, with the name it asked for and the two settings.
  Reached by its IP address, an installation needs neither set.
  Where people reach it by a name, set `PUBLIC_URL` to the address they use, `PUBLIC_URL=http://packs.example:11188`, which also goes into the links the pages show, and list every other name it is called by, such as the machine's short name, in `ALLOWED_HOSTS=packs,packs.lab.example`.
  Behind a proxy, see [the host asked for](#behind-a-reverse-proxy).

Neither rule signs anyone in: a program on the network that is no browser sends whatever it likes and is answered.
Packs that not everyone on the network may read are made private ([packs that not everyone may read](#packs-that-not-everyone-may-read)), and are read with a token or a grant.

Signing in at a git host needs one, so the settings of its app (`GITHUB_APP_*`) are refused with `GIT_HOSTS=none`, and so is `AUTH_SECRET` unless the installation keeps accounts of its own (`LOCAL_ACCOUNTS=true`, [people of the installation](#people-of-the-installation)); `GITHUB_API_URL` and `GITHUB_TOKEN` are read by nothing.

**With the compose bundle**, `./install.sh --no-git-host` sets such an installation up, from a bundle carried over as from a checkout.
For the people of a closed network, in one command: packs their agents publish and read with a token each, and accounts the people sign in to its pages with, the first an administrator who decides what each member reads ([people of the installation](#people-of-the-installation)):

```sh
./install.sh --offline --no-git-host --publish --private --admin dana@example.test --url http://packs.example:11188
```

`--url` is the address the people of the network open, by a name or an IP address of the host: they sign in there and nowhere else, and at any other address they read as someone who has not signed in.
A `--url` of `localhost` or `127.0.0.1` is signed in at from the host alone, and the script warns of it where other machines reach the installation.
The `skillcdn` command their agents publish with is carried in beside the bundle ([above](#an-installation-without-internet)).

It lays [`compose.no-git-host.yaml`](compose.no-git-host.yaml) over the bundle, which gives `GIT_HOSTS=none` to `api` and `worker`: a line of `deploy/.env` would reach `migrate` as well, which has no directory, and stop it.
It needs packs, of `--packs`, of `--publish` or of the bundle, and refuses to begin without them.
Where it is given no name, neither `--url` nor `--allow-host`, and the settings hold none, it writes the host's own name to `ALLOWED_HOSTS`, as `hostname` gives it and fully qualified where `/etc/hosts` says so, and never an IP address, which is answered as it is; each `--allow-host NAME` adds one.
It stays on at later runs: to give the installation a git host again, take `compose.no-git-host.yaml` out of `COMPOSE_FILE` in `deploy/.env`, and `ALLOWED_HOSTS` with it to have it answer under every name again, and run the script again.

### Publishing to the directory

With `PACKS_PUBLISH=on` a pack is published to the directory over the REST API ([ADR-0173](../docs/adr/installation.md), [REST](../docs/specs/rest.md#publishing-to-the-directory)): what a push is to a repository of a git host, for an installation without one.
An author's agent sends the finished pack as one archive, with [`skillcdn publish`](../packages/cli/README.md#publishing-a-pack-to-a-deployment), which a network without internet carries in as a folder ([above](#an-installation-without-internet)), or one line of `tar` and `curl` ([the guide](../docs/guide/publish-a-pack.md), for whoever publishes and for you);
the server checks it, its paths, its sizes and the pack's diagnostics as `skillcdn check` names them, and only then puts it in place, at once.
The address resolves to the new commit from the next request on, without the wait described above, and the commit before answers until the new one is indexed.
A pack published for the first time is on the browse page and in `GET /api/v1/packs` from then on, for whoever reads it, and a pack withdrawn leaves both at once.
The directory may still be written by other means: a pack copied in is served as before, and can be published over.
The tree copied in is then kept as a version like any other, and can be put back.

- **Who publishes.**
  A token made as above with `"may":"publish"`, which begins `scdn_pub_`, within its reach: `"address":"/local/acme/handbook"` for one pack, `"address":"/local/acme"` for every pack of an owner, those not there yet included, `"address":"/local"` for the whole directory.
  Give an agent the narrowest that does its work: whoever publishes a pack decides what the agents that read it take as instructions.
  Each publish answers, and the record keeps, which rule files, skills and scripts it changed.
  Where the installation keeps [accounts of its own](#people-of-the-installation), an account given a grant that publishes makes such a token itself, or connects `skillcdn login ... --publish` with a code it approves, and the token stops when the grant does.
- **`ADMIN_TOKEN` publishes nothing.**
  It is taken at [the admin API](#the-admin-api) and nowhere else: the routes that publish refuse it like any other credential that may not, so the token that can do everything to an installation is never sent to the address its visitors reach.
  To publish yourself, make a token that may, `"address":"/local"` for one that publishes anywhere, and publish with it.
  Putting a kept version back and withdrawing a pack are yours, at the admin API, or an administrator's where the installation keeps accounts ([people of the installation](#people-of-the-installation)), and each is an event of [the audit record](#the-audit-record) as well as a row of the pack's own record:

  ```sh
  curl -H "Authorization: Bearer $ADMIN_TOKEN" http://127.0.0.1:11187/admin/v1/packs/local/acme/handbook
  curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" http://127.0.0.1:11187/admin/v1/packs/local/acme/handbook/versions/<id>/restore
  curl -X DELETE -H "Authorization: Bearer $ADMIN_TOKEN" http://127.0.0.1:11187/admin/v1/packs/local/acme/handbook
  ```

  [`skillcdn admin`](../packages/cli/README.md#the-operators-commands) does the same with `--url http://127.0.0.1:11187`, the address of the admin API, for everything it does.
- **One pack a name.**
  A publish goes to the folder the directory lists under exactly the names of its address, or makes it.
  Where the directory holds something else by those names, a folder whose names differ only by what its file system does not tell apart, or a file or a link, the publish is answered `409 publish.name_taken` and nothing changes: publish under the names the pack has.
- **How often one address may ask.**
  Every request to the routes that publish is counted for its client address before its credential is looked at, a publish, a pack read back and its archive alike: the bucket `publish` of `RATE_LIMITS`, 60 an hour unless you set another.
  Past it that address is answered `429` with `retry-after` whatever it presents, so a token is tried no faster than that.
  An agent that publishes and reads its pack back uses two of the count, and agents that publish from one address share it: raise the count where many do, and behind a proxy name the proxy in `TRUSTED_PROXIES`, or every author is one client.
- **The directory is the `api` role's to write**, and the worker reads it: mount it writable into `api` and read-only into `worker`, at the same path, on one file system (a tree is put in place by renaming it), and give `PACKS_PUBLISH` to `api` alone, or to every role together with `PACKS_DIR`.
  The image runs as the user `node`, uid 1000 as it is built here, never as root: a directory of the host has to be writable by that user, with every owner's and every pack's directory in it.
  The server says so at start when it cannot write, and stops.
- **With the compose bundle**, `./install.sh --publish` lays [`compose.publish.yaml`](compose.publish.yaml) over the bundle, and it stays on at every later run.
  With `--packs DIR` the packs are in that directory of the host: the script asks the image whether its user may write it and each pack in it, and where it may not, stops before anything starts and says the `chown` that mends it.
  With no directory named they are in a volume of the installation, `packs`, which the image's user owns from its first use, so nobody sets who may write it; back it up as you back up the database's volume.
  By hand, the same is `docker compose -f compose.yaml -f compose.packs.yaml -f compose.publish.yaml up -d`, with `PACKS_PATH` in `deploy/.env` for a directory of the host and without it for the volume.
- **What the server keeps there**, under `.skillcdn/`, a name no owner can have: `staging/`, an upload being unpacked, removed when it is done and, where a process stopped half-way, at the next start; `current/`, the manifest of each tree in place, every file by its SHA-256;
  `versions/<owner>/<name>/<id>/`, the trees before, the newest `PACKS_PUBLISH_KEEP` of each pack; `removed/<owner>/<name>/<id>/`, the packs withdrawn, which the server never empties: remove what you no longer want of it.
  Disk use is the served trees, the kept versions, what was withdrawn and the uploads in flight.
- **A backup** of the directory, `.skillcdn/` included, holds the packs, their versions and their manifests.
  Who published what, and when, is in the database.
- **One `api` process takes the publishes.**
  A pack is exchanged under a lock of the process and a note on disk that every reader of the directory waits for, so a reader in any process sees the tree before or the tree after.
  Beyond that, two `api` processes are not kept apart: each may unpack an upload of the same pack, the later one wins, and a process that was asked for a name before another published a first pack there finds it when `REPO_TTL_SECONDS` are over, and lists it when `REF_TTL_SECONDS` are.
- **In front of the server**, a proxy has to let a request body of the size you allow through, unbuffered where it can, and wait as long as `PACKS_PUBLISH_TIMEOUT_SECONDS` for it.

## The inference server and the model profiles

The search by meaning runs on open-weight models the deployment serves itself ([ADR-0065](../docs/adr/deploy.md)), through the common embeddings and reranking shapes the adapters speak: any server that speaks them serves, and the adapters know none by name.
The one measured here, and the one the compose bundle runs ([Running with compose](#running-with-compose)), is llama.cpp's `llama-server` with the models as GGUF files, which runs on a CPU or a GPU from one image and is the one server that scores the Qwen3 reranker as its authors intend.
A GGUF of that reranker converted before llama.cpp knew the reranker, in September 2025, scores at random: take a file whose header carries the reranking metadata (`qwen3.pooling_type`, `tokenizer.chat_template.rerank`), such as the ones named below.

Two profiles, named by the reranker they run, recommended as of 2026-10-23 from a measurement on one machine over two invented packs ([ADR-0067](../docs/adr/deploy.md), [what the models measured](../apps/server/fixtures/retrieval/README.md#what-the-models-measured)); they share the embedder, so moving between them is a change of the reranker's settings and no backfill.
Which one a deployment runs, and whether an alternative below suits its packs better, is its own choice, made by configuration and checked on its own packs with the evaluation command.

| Profile | Embedder | Reranker | Runs on |
|---|---|---|---|
| **base** | Qwen3-Embedding-0.6B: `Qwen/Qwen3-Embedding-0.6B-GGUF`, `Qwen3-Embedding-0.6B-Q8_0.gguf` (0.6 GB) | Qwen3-Reranker-0.6B: `ggml-org/Qwen3-Reranker-0.6B-Q8_0-GGUF`, `qwen3-reranker-0.6b-q8_0.gguf` (0.6 GB) | the embedder on a few CPU cores or any GPU; the reranker on a GPU, where a search takes a quarter of a second, since on a CPU it takes five to ten seconds, so a deployment on CPUs alone leaves it out, or runs bge-reranker-v2-m3 with `RERANKER_CANDIDATES` of five, two to three seconds a search within the default timeout, for most of the reranker's gain |
| **quality** | the same | Qwen3-Reranker-4B from a current conversion: `giladgd/Qwen3-Reranker-4B-GGUF`, `Qwen3-Reranker-4B.Q8_0.gguf` (4.3 GB) or `Qwen3-Reranker-4B.Q4_K_M.gguf` (2.5 GB) | one GPU: the 8-bit file with 6 GB free (`-np 1 -b 1024 -ub 1024`), the 4-bit file beside the embedder in 4 GB; a search takes about a second |

The alternatives of ADR-0065 and ADR-0067, measured beside the profiles: KURE-v1 as the embedder (`Bingsu/KURE-v1-Q8_0-GGUF`, `kure-v1-q8_0.gguf`, a fine-tune of BGE-M3:
`--pooling cls`, no query instruction, 1024 dimensions, an input of 8192 tokens), the best embedder measured on both evaluation sets, alone and with either reranker, and so the one to prefer on CPUs alone and for packs that are Korean above all (the file named is a community conversion; the official weights at `nlpai-lab/KURE-v1` convert with the current llama.cpp as the harrier models do);
harrier-oss-v1-0.6b as the embedder (`microsoft/harrier-oss-v1-0.6b`, MIT, no official GGUF: converted with the current llama.cpp, `convert_hf_to_gguf.py --outtype q8_0`), served exactly as the base embedder is, `--pooling last`, the same query instruction and 1024 dimensions, the best embedder within one language and on codes and designations and one that does not search across languages;
and bge-reranker-v2-m3 as the lighter reranker (`gpustack/bge-reranker-v2-m3-GGUF`, `bge-reranker-v2-m3-Q8_0.gguf`), a quarter of a second on a GPU and two and a half to five seconds on a CPU.
Qwen3-Embedding-4B (`Qwen/Qwen3-Embedding-4B-GGUF`) measured equal to the 0.6B embedder on both sets and is no longer a profile; a deployment that runs it keeps working, and changes it with a backfill when it wants to.

How the two servers of a profile are started, the ports, the paths and the key files as examples.
The servers are sent the text of what is embedded and searched, a private repository's too where `EMBEDDINGS_SCOPE` is `all`, so give each a key, a line of your own making in a file only you can read, and let only the `api` and `worker` reach them:
the ports below answer on this host alone, and where the `api` and `worker` run in containers, publish no port and put the servers on a network they share, as the compose overlays do:

```sh
# The embedder: pooled embeddings, with a context that holds a whole section.
docker run -d -p 127.0.0.1:8080:8080 -v ./models:/models:ro -v ./keys/embeddings.key:/keys/api.key:ro \
  ghcr.io/ggml-org/llama.cpp:server \
  -m /models/Qwen3-Embedding-0.6B-Q8_0.gguf --embeddings --pooling last -c 8192 -b 8192 -ub 8192 --no-webui \
  --api-key-file /keys/api.key
# The reranker.
docker run -d -p 127.0.0.1:8081:8080 -v ./models:/models:ro -v ./keys/reranker.key:/keys/api.key:ro \
  ghcr.io/ggml-org/llama.cpp:server \
  -m /models/qwen3-reranker-0.6b-q8_0.gguf --reranking -c 8192 -b 8192 -ub 8192 --no-webui \
  --api-key-file /keys/api.key
```

The server of the image sends each key as a bearer token: `EMBEDDINGS_KEY` and `RERANKER_KEY`, or `EMBEDDINGS_KEY_FILE` and `RERANKER_KEY_FILE` naming the same files mounted into `api` and `worker`.
On a GPU, the `:server-cuda` image with `--gpus all` and `-ngl 99`.
Then `EMBEDDINGS_URL=http://<host>:8080/v1/embeddings` and `RERANKER_URL=http://<host>:8081/v1/rerank`; `EMBEDDINGS_MODEL` and `RERANKER_MODEL` name the models, which this server takes as any name and answers with the model it loaded, so give the name once and keep it for the model's life, since the vectors are keyed by it;
`EMBEDDINGS_QUERY_INSTRUCTION` as in `.env.example` for the Qwen3 and harrier embedders and unset for KURE-v1.
What the profiles and the alternatives measured on the two evaluation sets, and the defaults that follow for a CPU and for a GPU, are in [the evaluation sets' page](../apps/server/fixtures/retrieval/README.md#what-the-models-measured).

### What the numbers of a model mean

A search says which of its results match the query closely and says so when none does ([ADR-0138](../docs/adr/search.md), [how a result matches](../docs/specs/tools.md#how-a-result-matches)).
By the words it does so on every deployment.
By the meaning and by the reranker it does so only where the deployment says what their numbers mean, since the scale of a similarity is the embedding model's own and the scale of a score the reranker's and its server's: `EMBEDDINGS_NEAR` and `EMBEDDINGS_FAR`, `RERANKER_RELEVANT` and `RERANKER_IRRELEVANT`, which have no default.
A bound that does not fit the model is worse than none: one too high for it tells every search that nothing matches.

What the models measured here take, as of 2026-12-01 and from these files through llama.cpp ([how a match was measured](../apps/server/fixtures/retrieval/README.md#how-a-match-was-measured)); the compose overlays set the base profile's:

| Model | Bounds |
|---|---|
| Qwen3-Embedding-0.6B, with the query instruction of `.env.example` | `EMBEDDINGS_NEAR=0.6`, `EMBEDDINGS_FAR=0.45` |
| KURE-v1 | the same two |
| Qwen3-Reranker-0.6B, which answers a probability | `RERANKER_RELEVANT=0.5`, `RERANKER_IRRELEVANT=0.01` |
| bge-reranker-v2-m3, which answers a logit through this server | `RERANKER_RELEVANT=0`, `RERANKER_IRRELEVANT=-9`, or the second left unset where packs are asked in another language than they are written in, which is where this reranker is least sure |

The other models named above were not measured for it, and neither is any model on a deployment's own packs:
`eval:search` with `--foreign`, the questions of a pack the measured one does not answer, says where the similarities and the scores of a model stand for the questions a pack answers and for those it does not, and with `--near`, `--far`, `--relevant` and `--irrelevant` what the bounds come to.
Near belongs where the foreign questions end and far under where the pack's own begin; until a model is measured its bounds stay unset, and the search judges by the words.

## The worker

The `worker` role runs the jobs of the deployment ([ADR-0064](../docs/adr/search.md)), kept by pg-boss in the database, in the schema `pgboss` that `migrate` installs.
It takes the same environment as `api` and needs no port.
One worker is enough; several share the queue, and a worker that is stopped hands its running jobs back within `SHUTDOWN_GRACE_SECONDS`.

```sh
docker run -d --env-file .env skillcdn worker
```

What it runs, first to last in the order the queue takes them ([ADR-0072](../docs/adr/embedding.md)):

- **A repository indexed on request.**
  An address is resolved as everyone sees the name, indexed if it is not, and its sections are then embedded ahead of everything else, whatever the repository.
  `POST /admin/v1/embeddings/index/<address>` asks for it ([the admin API](#the-admin-api)), which also reads how the queues stand; so does a person who administers the repository at the git host, from its page, for a repository that is not public as well ([REST](../docs/specs/rest.md#get-apiv1meindexaddress-and-post-apiv1meindexaddress)).
  A commit that failed as `indexer.tree_truncated` is not read again for it, nor when `INDEX_MAX_TREE_ENTRIES` is raised: the request asks for the same snapshot, which stays failed until a new commit or a release with newer reading rules ([ADR-0158](../docs/adr/indexing.md)).
- **A pack, ahead of the requests for it** ([ADR-0085](../docs/adr/indexing.md)), unless `INDEX_AHEAD` is `none`.
  Every minute a pass queues the repositories with a ref that is due, one job each, and the job asks the git host where the refs somebody asked for point, the ten asked of it last, and indexes a commit that has no index.
  A ref is due when the git host announced a push, for every pack whose owner installed the app ([signing in](#signing-in-and-private-repositories)); when the host was not asked about it for `INDEX_AHEAD_MINUTES`, for the packs of `PACKS_DIR` and the listed repositories, and under `packs` for every pack;
  and when its commit has no index under this build's reading rules, so that a deployment of new rules is rebuilt by the worker, by rank, while every pack is served from the index it had.
  While packs it looks at are left to index under the rules in force, the worker logs `packs looked at ahead of requests are left to index under the reading rules in force` with how many, each time the number changes, and `every pack looked at ahead of requests is indexed under the reading rules in force` when none is: after a release, the time of that line is when the rebuilding ended.
  A directory of `PACKS_DIR` nobody asked for is found and indexed.
  A repository with neither a manifest nor a skill is left to the requests for it.
  One look per repository waits and one runs, and a worker runs `INDEX_CONCURRENCY` of them at once, each slot beginning one every two seconds: with the default of two it looks at sixty repositories a minute at most.
  Raise it with the processors of the worker, and `INDEX_AHEAD_LIMIT` with it, where a release or a change of many packs is to be indexed sooner.
  A pass queues at most `INDEX_AHEAD_LIMIT`; a git host that limits its answers or gives none is left alone for the time it names, five minutes at least.
  What the worker indexes is then embedded as below.
- **The copy of the entries searched across the packs** ([ADR-0104](../docs/adr/search-across.md)), every minute: the findable entries of the commits the search across packs covers, with their search vectors, which its words are counted and matched in.
  An index the search covers is copied as it is written; the pass copies what no write did (a default branch moved back to a commit indexed before, a repository public again) and drops what the search covers no longer.
  After the update that brought it, the first pass copies everything the search covers, which takes about as long as reading those entries once, and until a pack is copied its words are read from the entries of every commit, as before.
  The copy takes about 1.3 times what the vectors of those entries take; with `HUB_SEARCH` `false` nothing is copied, and the pass drops what was.
  Its line, `the entries of the search across packs were copied`, says how many snapshots it copied (`copied`), dropped (`dropped`) and left for the next pass (`left`), and is written only when it did something.
- **The indexes nothing keeps, removed** ([ADR-0086](../docs/adr/indexing.md)), hourly, unless `INDEX_RETENTION_DAYS` is `0`: the index of a commit that no ref of a pack points at or pointed at last, once nobody has read it for that many days, with the stored bodies and the vectors that no index names any more.
  What a ref of a pack serves is never among them, a pack being what the worker ranks as one: a pack of `PACKS_DIR`, a repository on your lists, one that is private, and one that holds a manifest or a skill, but never one the git host stopped showing to everyone that nobody who can see it has opened since ([ADR-0154](../docs/adr/indexing.md)).
  An address pinned to a commit keeps its index by being read, and so does a repository that is no pack, its default branch included ([ADR-0145](../docs/adr/indexing.md)): either is indexed again when it is next asked for after going unread for the time, and such a repository is searched across packs only while its index is there.
  Each index goes in a transaction of its own, its entries a thousand at a time, so that an index of a large repository is removed like any other ([ADR-0139](../docs/adr/indexing.md));
  a pass removes indexes for five minutes and five hundred at most, the longest unread first, and the next goes on with what is left, so a backlog, such as the one that falls due a retention time after the update that brought retention, drains over the hours after.
  Its line, `indexes nothing points at and nobody read were removed`, says how many indexes, entries and bodies went.
  An index whose removal failed is kept whole, counted as read at that moment, so that the pass goes on and the next does not start with it, and named in a warning, `an index nothing keeps could not be removed, and is kept as if it was read now`, with what failed.
  How many indexes no ref points at are kept before their time is up is not this pass's to say ([how much index is kept](#how-much-index-is-kept)).
  The update that brought this builds an index of the entries by their body during `migrate`, while the old version keeps writing, as the [rollout contract](#rollout-contract) says.
- **The sections of an indexed commit**, where `EMBEDDINGS_URL` is set, `EMBEDDINGS_SCOPE` admits the repository and the database has the `vector` extension, by the repository's rank:
  the repositories the operator lists ([the admin API](#the-admin-api)) and the packs of its own directory first; then the packs that declare themselves with a `SKILLCDN.md`, and the private repositories where the scope embeds them; then the repositories that hold a `SKILL.md`.
  Within the operator's rank, what a search by meaning just asked for comes first, then what `api` just indexed; within the others, what `api` just indexed comes first, then what a search asked for ([ADR-0160](../docs/adr/embedding.md)); the backfill comes last in each.
  A repository that is none of these is embedded only when a search by meaning reaches it, behind everything else, or on request; until then it is searched by words, and the search across packs finds it by words alone.
  The worker asks the scope, the `Entitlements` port and the rank again before it embeds, stops at the bounds the deployment configured (`EMBEDDINGS_MAX_REPOSITORY_BYTES`, `EMBEDDINGS_MAX_ACCOUNT_DAY_BYTES`, [above](#environment-contract)) and those the port names, leaves out the documents a manifest keeps to the words, and embeds the Markdown documents and skills of the commit body by body,
  in slices of five minutes, or of 256 sections where the server is faster, each slice a job of its own that goes back to the queue at its priority, so that a large pack takes turns with the others of its rank and a restart loses at most the body it was at.
  An embedding that a bound stopped stays under way for as long as the bound holds: a search of that commit goes on saying how many of its documents are embedded so far, and a document left without vectors keeps the place its words give it ([ADR-0126](../docs/adr/search.md)).
  The queue hears from a running slice every half minute, so a slice whose worker died is tried again within a couple of minutes; an attempt counts as failed only past four hours, far beyond the largest body on two cores, and a slice whose attempt is failed stops before its next call to the embeddings server.
  A body embedded once serves every commit, ref and fork that holds the same bytes.
  The embedder's calls stay within `EMBEDDINGS_BATCH_*`; a call that fails is tried again with a delay that doubles, and what was written stays.
- **The sweep**, once at start and every hour: the snapshots served right now, the ready index of the commit a ref points at, of the ranked repositories, that have no complete embedding under the configured model are queued as the backfill, by rank, and what a bound held when it was last tried after all of them.
  After a change of `EMBEDDINGS_MODEL` or `EMBEDDINGS_DIMENSIONS` that is every served pack, the backfill of ADR-0065; once nothing is left to embed under the new model but what a bound holds, the vectors of the old one are dropped, and not before, so that a configuration turned back finds them whole.
  To change the model: set the new one on `api` and `worker`, redeploy, and let the sweep run; nothing else.
  While a pack waits for its vectors under the new model its search answers by words alone, and its results say how they were ranked: a query is embedded by the configured model and compared with that model's vectors, so the old ones answer nothing meanwhile.
  A change of model is a time of search by words for each pack, as long as its backfill takes, and is made when that is acceptable.
  Searching by the old vectors until the new are whole would take the old model's server beside the new one and twice the vectors; nothing does that, and it is left until a change of model asks for it.
  Before it queues anything, a sweep gives every embedding job that waits the priority this build gives it, by the rank its repository has now, and queues nothing for a snapshot whose slice waits: what a build before queued, while a rollout ran the two side by side, and what waits since the operator listed its repository, are in order after the next sweep ([ADR-0073](../docs/adr/embedding.md)).
  The worker runs the sweep at start in its own process, before it takes a slice, so that a worker of the build before, still running, cannot take it.
  A section whose text was embedded before under the model, in any body, is given that vector and costs no call ([ADR-0093](../docs/adr/embedding.md)): a pushed file costs the sections that changed, and the line a slice logs, `embedding slice done`, says how many it wrote so (`reused`).
  The vectors written before the update that brought this are not found by their text, so a file's first change after it embeds the file whole once more.
  A sweep also makes the vectors of the parts of what is embedded, which a search across the packs compares first ([ADR-0092](../docs/adr/search-across.md)), and a copy of each section's vector at half precision, which it compares the sections of the parts it picked by ([ADR-0103](../docs/adr/search-across.md)), wherever they are missing:
  after the update that brought them, for everything embedded before it, in batches and without calling the model; a slice writes them with the sections from then on.
  Until that first sweep is through, a search across the packs finds by meaning only what it has reached, and compares the sections that have no copy yet with their own vectors.
  The copies take about two and a half kilobytes a section, beside the four of the section's own vector.
  A skill is embedded as its sections and as its head, its name and description as one text ([ADR-0094](../docs/adr/search.md)):
  a slice writes the head with the sections, and the hourly sweep gives the skills embedded before the update that brought this theirs, one short text a skill, for at most five minutes a sweep and those a search reads now first, so a deployment with thousands of skills on a CPU takes many sweeps to have them all;
  the sweep's line, `embeddings swept`, says how many it gave (`heads`) and how many are still without one (`headsLeft`), `0` once it is done.
  A sweep that gave none while some are left had an embedder that did not answer, which a warning beside it says.
  Nothing else is embedded again for it, and the sweep at start embeds nothing.

**Which repositories the worker looks at ahead is yours to set** (`INDEX_AHEAD`), and it follows from whose repositories the deployment serves:

- **An installation that serves its own organization's repositories sets `packs`.**
  Every pack is then asked about every `INDEX_AHEAD_MINUTES`, whether or not its pushes are announced, which they are not where the git host cannot reach the installation with its events; and a release with new reading rules is rebuilt for all of them before anyone asks.
  The packs are the organization's own, so what it costs, one question to the git host per ref per interval, is bounded by what the organization has.
  Give the deployment a token (`GITHUB_TOKEN`) or the app, so that the questions are not asked on the anonymous allowance.
- **A deployment that serves other people's repositories to the public stays at `listed`**, the default.
  Under `packs` it would ask the git host about every pack anybody ever asked it for, every interval, whether or not anyone still reads it, out of the allowance of its own token, and anyone adds to that by publishing a manifest and asking for it once.
  The repositories that are to be fresh before anyone asks are the ones you list ([the admin API](#the-admin-api)); the push of a repository whose owner installed the app is followed under both settings.
- **An installation whose packs are all in `PACKS_DIR` needs neither**: the packs of the directory are looked at under every setting but `none`.

Without `EMBEDDINGS_URL` the worker indexes, on request and ahead of requests, and embeds nothing.
With it and without the extension it says so and embeds nothing; so does `EMBEDDINGS_SCOPE=none`.
Every slice adds the bytes, sections and tokens it embedded to the account's day, and tells the `UsageSink` port the tokens the model read, for whoever meters the deployment.
The queue's own maintenance, the deletion of finished jobs after a week among it, runs in the worker as well.

### How much index is kept

Beside the time an unread index lives, three bounds hold what a deployment keeps of indexes ([ADR-0199](../docs/adr/indexing.md)).
Each has a default, and `0` is no bound.
Every process that indexes holds to them, `api` and `worker` alike, so they hold without a worker as well.

- **Of the commits no ref points at, a repository keeps `INDEX_KEEP_PER_REPOSITORY` and the repositories of an account together `INDEX_KEEP_PER_ACCOUNT`**: a commit an address is pinned to, and a commit a branch moved on from, the last read of them.
  What is over goes when an index of the account is written, the longest unread first and ten at most for each index written, so a bound that was lowered is reached over the indexes that follow.
  The line is `indexes no ref points at were removed, over what a repository and an account keep`, with how many indexes, entries and bodies went.
  The commit a ref somebody asked for points at, and the one it pointed at last, are neither counted nor removed, whether or not the repository is a pack; neither is a commit that waits to be indexed.
  A commit that went is indexed again when it is next asked for, as one that went unread for `INDEX_RETENTION_DAYS` is: whoever reads it waits for the index once more and loses nothing else.
  Where people pin more commits of one account's repositories than the second bound keeps, the same commits are indexed again and again: raise it there.
- **The installation holds `INDEX_CAPACITY_BYTES` of index.**
  What it holds is counted as the indexes count themselves: the text each made searchable, and 512 bytes for each file it lists.
  That is a measure of what was indexed and not of the disk, which holds the search vectors and the stored bodies as well ([choosing it](#choosing-how-much-index-is-held)).
  `GET /admin/v1/indexes/repositories` says it as `total.size`, beside the bound as `total.capacity` ([the admin API](#the-admin-api)).
  A process reads it once a minute at most and counts what it writes itself in between, so room may be made a little late or early.
  An index is read again under newer reading rules in its own place, so a release is rebuilt whatever the installation holds.

Once the installation holds that much, a commit that has no index has room made for it: the process that was asked removes indexes until a twentieth of the bound is free, five hundred at most at a time, and indexes the commit meanwhile.
One process of the installation removes at a time, and no request waits for it.

- **First go the indexes nobody read again once their first hour was over**, and then the rest, the longest unread first, whether or not a ref points at them.
- **Last go those read or written within the hour**, the longest ago first, whether or not they were read before: so an index that was made or read a moment ago goes only where all the others that may go do not make enough room.
  A read is noted every ten minutes at most, so an index counts as read within the hour for up to ten minutes more, and what was noted since it was found to be removed stays.
- **Never removed** are an index that is being built, or waits to be built again for somebody who asked within the hour; what a ref on your lists is served from ([the admin API](#the-admin-api)), which is the default branch of a repository listed without a ref and no other branch, tag or commit of it; and the packs of `PACKS_DIR`.
- **What goes with an index** is what goes with one unread for its time, and the refs remembered at its commit.
  The repository stays, with its settings, its tokens and who may read it, and whoever asks for it next waits for the index as the first visitor did.
  Until then the search across the packs does not find it, the worker does not index it ahead, and what was embedded of it alone is embedded again afterwards.
- **The line** is `the indexes read longest ago were removed to make room for new ones`, with how many indexes, entries and bodies went, what they counted as (`removed`), and what the installation held (`size`) of how much it may (`capacity`).

Where all that may go leaves no room, nothing goes and a commit that has no index is given none.
Its address answers that the commit could not be indexed, with `index.full`, and nothing is written of the commit, so the next request asks again.
Everything indexed is served as before, and a moving ref answers from the commit it was at ([ADR-0068](../docs/adr/indexing.md)).
The line is `the installation holds as much index as it may, so a commit that has no index is given none` with `size`, `capacity` and `removable`, what of it might go, once a minute at most; and `the installation has room for new indexes again` once it has.
Meanwhile the worker leaves a repository whose new commit was given no index alone for five minutes at least, and an indexing somebody asked for by name fails and is tried again by the queue.
Commits are given none as well while new indexes come faster than room is made for them and the installation is a twentieth past its bound, which `new indexes came faster than room was made for them, so a commit that has no index is given none for now` says; that ends by itself.

What the bounds do not count is small: the row of a repository, of a ref, and of a commit that was asked for and never indexed, and the files an indexing stored that failed before its index was written.
Those files go by themselves once one indexing can no longer be under way, `INDEX_TIMEOUT_SECONDS`: every `api` process looks at five thousand of the stored files each quarter of an hour, and says how many it removed as `strayBodies` in `what time has ended was removed`.

### Choosing how much index is held

- **By the disk of the database.**
  For each byte counted the database took about two and a half on disk for packs of skills and documents, four for documents alone, and half of one for repositories that are mostly code, when this was measured in December 2026, and about ten bytes more for each byte of text that is embedded at 1024 dimensions.
  So without the search by meaning give the database four times the bound, 16 GB for the default; with it, ten times the text you expect to be embedded on top, which `EMBEDDINGS_SCOPE` and `EMBEDDINGS_MAX_REPOSITORY_BYTES` hold down.
  Read `total.size` beside what the database takes once yours has run for a while: your own ratio is better than these.
- **The default fits a small server**, of two processors, four gigabytes of memory and some tens of gigabytes of disk: it holds about a hundred of the largest repositories the limits admit, or thousands of packs.
  The bound costs no memory: what is held is counted from one row an index, in milliseconds for thousands of them.
  A larger server raises it with its disk, and nothing else has to change with it.
- **By what one client may have indexed in an hour**, the bucket `index` of `RATE_LIMITS`, so that what one client asks for does not put out what others read meanwhile.
  With the defaults that is sixty indexes, a megabyte or two each for a usual pack and about forty for the largest repository the limits admit: the bound should hold it many times over, so a server for the public with little disk lowers that rate or `INDEX_MAX_TOTAL_BYTES` before it lowers the bound.
- **By the log.**
  Room made now and then is the bound at work.
  Raise the bound where room is made many times a day and the same repositories are indexed again and again: then more is in use than the bound holds.
  Where `index.full` is given out, your lists and `PACKS_DIR` hold all of it but what `removable` says: raise the bound, or list less.
- **A repository that is always to be there goes on your lists**, and what the lists hold has to fit within the bound with room to spare.
- **A bound set lower frees no disk by itself.**
  PostgreSQL gives the space of removed rows to the next ones and not back to the disk, so the database stops growing rather than shrinks.

## The admin API

The operator's lists and the takedown ([ADR-0026](../docs/adr/format.md)) are managed through `/admin/v1`, which exists only while `ADMIN_TOKEN` is set and answers to nothing else than that token as a bearer token.
Every answer is JSON and never cached.

**Where it answers.**
With `ADMIN_PORT` set, on that port and on no other ([ADR-0169](../docs/adr/installation.md)): the port visitors reach answers `/admin/` like any path that is nothing, so the token is of no use from there.
The compose bundle sets it and publishes the port on the loopback of the host, where the examples below ask: `http://127.0.0.1:11187`.
The token is the whole of the operator's rights, so the port belongs where the operator's shell is: on the host, or behind a tunnel to it, never published to a network.
Without `ADMIN_PORT` the admin API answers on the port of everything else, and whatever is in front must not forward it ([behind a reverse proxy](#behind-a-reverse-proxy)).
A page of your own ([below](#a-ui-with-pages-of-your-own)) can call it only there, with the token typed into the page by whoever has it: the token is then in that browser, and is good for everything this API does.

**A token that is not the operator's.**
A request that presents another token, or none, is answered `401`, logged at warning with its address, method and path, never with what it presented, written to [the audit record](#the-audit-record) as `operator.refused`, and counted for its client address: ten in ten minutes, the bucket `operator` of `RATE_LIMITS`.
Past the count every request of that address to the admin API is answered `429` with `retry-after` until the time is over, the right token with it, so a token is guessed no faster than that; a right token resets nothing.
Requests through a published port of a container arrive from one address, so on the host the count is one for everyone with a shell there.

| Request | What it does |
|---|---|
| `GET /admin/v1/repositories[?kind=verified\|featured\|blocked]` | The lists, in the order entries were added. |
| `PUT /admin/v1/repositories/<kind>/gh/<owner>/<repo>[@<ref>][/path]` | Adds an entry and answers with the address it was stored under. A `verified` or `blocked` entry names a repository, without a ref or a path; a `featured` one is any address. Adding what is already there changes nothing. |
| `DELETE /admin/v1/repositories/<kind>/gh/<owner>/<repo>[@<ref>][/path]` | Removes an entry; `404` when there was none. |
| `POST /admin/v1/purge/gh/<owner>/<repo>` | Removes what was indexed for the repository: its snapshots, their index entries, its cached refs, and the file bodies nothing references any more. Answers with the counts, or `404` when the repository was never indexed. The next request for the repository indexes it again, unless it is blocked as well. |
| `GET /admin/v1/indexes/repositories[?limit=]` | Where the indexes went and what keeps them ([ADR-0086](../docs/adr/indexing.md)), the most index entries first, and what the installation holds in all beside how much it may ([ADR-0199](../docs/adr/indexing.md)). |
| `GET /admin/v1/embeddings` | The search by meaning ([ADR-0064](../docs/adr/search.md)): `configured`, the model, its dimensions, the scope and the reranking model, or `null` where it is not configured; `vectors`, whether the database keeps them; `pending`, the served snapshots within the scope the sweep has still to embed under the model, those of the ranked repositories ([the worker](#the-worker)); `queues`, each with `queued`, `active`, `failed`, `total` and `oldestWaitSeconds`, how long the oldest job ready to run has waited as of the queue's last pass; and `failures`, the jobs that failed for good, newest first, each with the `queue`, what the `job` carried, its `priority`, `attempts` and `error`. The last three are `null` where this process has no queue. |
| `GET /admin/v1/embeddings/repositories[?limit=]` | Where the embedding went, the most bytes first: per repository its `address`, `visibility` (as for the indexes above), `snapshots` with an embedding and how many are `completed`, and the `bodies`, `sections`, `bytes` and `tokens` they took, with `lastEmbeddedAt`. Private repositories are named here, to their operator. `limit` is up to 500, 50 unless said. Empty where the search by meaning is not configured. |
| `GET /admin/v1/embeddings/usage[?from=&to=]` | What was embedded per day over every account: `bytes`, `sections` and `tokens`, under the same `from` and `to` as the usage statistics. |
| `POST /admin/v1/embeddings/index/<address>` | Asks the worker to index the address now and embed it ahead of everything else, the designated indexing of ADR-0064: `/gh/<owner>/<repo>[@ref]`, or `/local/<owner>/<name>` for a pack of the deployment's directory, which is how a pack just written or changed there is read at once and not at the worker's next look. |
| `POST /admin/v1/embeddings/import` | Writes vectors computed elsewhere, for an operator who runs a model in bulk. |
| `GET /admin/v1/pack-tokens[?query=&limit=&cursor=]` | Where the deployment has a directory, whose private packs are read with a token ([ADR-0088](../docs/adr/installation.md), [ADR-0180](../docs/adr/installation.md)) and published to with one (`PACKS_PUBLISH=on`), the tokens that have not ended, newest first, a page at a time ([ADR-0183](../docs/adr/installation.md)). |
| `POST /admin/v1/pack-tokens` | Makes a token from a JSON body: the `address` it reaches, a pack of the directory, `/local/<owner>` for every pack of an owner, those not there yet included, or `/local` for every pack; a `label` of up to 100 characters, whose agent holds it; optionally `may`, `read` (the default) or `publish`, which reads too and makes a token that begins `scdn_pub_`; and optionally `expiresInDays`, 1 to 366, 90 when left out, or `null` for a token without an end. Answers `201` with the `token`, shown this once, and the `item` as the list shows it; `400 token.not_a_pack` for any other address, `400 token.invalid` for anything else, `409 token.limit` when the deployment holds a thousand. |
| `DELETE /admin/v1/pack-tokens/<id>` | Removes a token, which ends it at once: `204`, or `404` when there was none. |
| `GET /admin/v1/packs[?query=&address=&limit=&cursor=]` | The packs of the directory, by owner and then by name, a page at a time as the tokens are ([ADR-0183](../docs/adr/installation.md)), counted up to 10,000 (`total`); `query` keeps the packs whose `<owner>/<name>` holds it, `address=/local/<owner>/<name>` that pack alone; `400 pack.invalid_query` for anything else. |
| `PUT /admin/v1/packs/local/<owner>/visibility` | Who reads the packs of an owner that have no setting of their own, from a JSON body, `{"visibility":"public"}`, `"private"`, or `null` for what `PACKS_ACCESS` says. Holds from the next request, for the packs the owner has and those still to come. Answers with the `address`, the `visibility` set and the `effective` value; `400 pack.invalid_address` for a name the directory cannot hold, `400 request.invalid` for any other body. An event of the audit record, `pack.visibility_set`. |
| `PUT /admin/v1/packs/local/<owner>/<name>/visibility` | The same for one pack, whose setting holds over its owner's; `null` takes it from the owner. A pack that is not there yet may be set. |
| `GET /admin/v1/packs/local/<owner>/<name>` | Where packs are published to the directory, one pack as its publisher sees it ([REST](../docs/specs/rest.md#get-apiv1packslocalownername)): `address`, `commit`, `published`, the tree in place, `versions`, the trees kept before it, newest first, `index`, and `visibility` as the list says it. `404 publish.not_found` where the directory holds no such pack and keeps nothing of one. |
| `POST /admin/v1/packs/local/<owner>/<name>/versions/<id>/restore` | Puts a kept version back in place, as a publish of it: the tree it replaces is kept in its turn, and the tree is checked again by the reading rules as they are now. Answers as a publish does, with `outcome: "restored"`; `422` where the tree no longer passes, `404 publish.not_found` for a version that is not kept, `409 publish.in_progress` while something else is done to the pack. The operator's alone: no route outside the admin API does it. |
| `DELETE /admin/v1/packs/local/<owner>/<name>` | Withdraws a published pack: its tree leaves the directory for `.skillcdn/removed/`, the address is nothing from the next request on, and what was indexed of it is removed. The versions kept before stay, and one of them can be put back. Answers with the `address`, `outcome: "withdrawn"`, the `commit` it was served as, the `version` its tree is kept under, `files` and `bytes`; `404 publish.not_found` where there is no such pack. The operator's alone. |
| `GET /admin/v1/publications[?address=&limit=&before=]` | Where packs are published to the directory, the record of it, newest first: a row for every publish, restore and withdrawal, and for every upload refused for what it held. |
| `GET /admin/v1/accounts[?query=&role=&disabled=&limit=&cursor=]` | Where the installation keeps accounts of its own (`LOCAL_ACCOUNTS=true`, [people of the installation](#people-of-the-installation)), the accounts by their email, a page at a time as the tokens are ([ADR-0183](../docs/adr/installation.md)): `query` keeps those whose email or name holds it, `role` (`admin`, `member`) and `disabled` (`true`, `false`) narrow them, `400 account.invalid_query` for anything else. |
| `POST /admin/v1/accounts` | Makes an account from a JSON body: an `email`, a `role`, optionally a `name` of up to 80 characters, and optionally `grants`, each as the route of a grant below takes it. Answers `201` with the `password` the server made, shown this once, and the `item` as the list shows it; `400 account.invalid` for a body that is not that, `409 account.exists` for an email an account has already, `409 account.limit` when the installation holds a thousand. |
| `PATCH /admin/v1/accounts/<id>` | Changes the `name` (`null` for none), the `role`, or both, and answers with the `item`. `409 account.last_admin` for the last enabled administrator made a member; `404` for an id that is no account's, as on the routes below. |
| `POST /admin/v1/accounts/<id>/password` | Has the server make the account a new password, which ends every session it had: the `password`, shown this once, and the `item`. The account sets its own with it at its next sign-in. |
| `POST /admin/v1/accounts/<id>/grants` | Gives the account a grant from a JSON body: the `address` of what it covers, `/local` for every pack of the directory, `/local/<owner>` for the packs of an owner or `/local/<owner>/<name>` for one, and optionally `may`, `read` (the default) or `publish`, which reads too ([ADR-0178](../docs/adr/installation.md)). An account holds one grant of the same packs: given again with the other `may`, the grant is changed to it. Answers `201` with the `item`, the account as the list shows it, or `200` where the account had a grant of those packs already, changed or not; `400 grant.invalid` for any other address, `409 grant.limit` when the account holds a hundred. |
| `DELETE /admin/v1/accounts/<id>/grants/<grant>` | Takes the grant away, which holds from the account's next request on: the `item`, or `404 grant.not_found` for a grant the account does not hold. |
| `POST /admin/v1/accounts/<id>/disable`, `.../enable` | Disables the account, which ends its sessions at once and refuses its sign-in, or enables it again; the `item`. Asking for what is already so changes nothing. `409 account.last_admin` for the last enabled administrator disabled. |
| `GET /admin/v1/pack-owners[?query=&limit=&cursor=]` | Where the deployment has a directory, its owners for who reads their packs ([ADR-0183](../docs/adr/installation.md)): the owners of its packs and those given a setting that have none, by name, a page at a time as the packs are, `query` searching the name; per owner its `owner`, its own `visibility` (`public`, `private`, or `null` where the installation's default decides), how many `packs` it has and how many of them, `apart`, have a setting of their own; besides the items, the installation's `default`. `400 pack.invalid_query` for anything else. |
| `GET /admin/v1/summary` | The installation at a glance, what the administrators' overview reads ([ADR-0183](../docs/adr/installation.md)). |
| `GET /admin/v1/showcase` | The entries the front page leads with and the organizations named beside them ([ADR-0028](../docs/adr/web.md)), as `GET /api/v1/showcase` shows them to everyone. |
| `PUT /admin/v1/showcase/<id>` | Writes the entry named `<id>` (a lowercase slug) from a JSON body, replacing what was there; the body is described below. Answers with the entry as the pages read it, or `400` with `problems` that say what is wrong. |
| `DELETE /admin/v1/showcase/<id>` | Removes the entry. Its uploads stay. |
| `GET /admin/v1/organizations` | The organizations the front page names beside the showcase, in order. |
| `PUT /admin/v1/organizations/<id>` | Writes the organization named `<id>` (a lowercase slug) from a JSON body with its `name`, its `url` (where its mark leads) and `logo`, the hash of an uploaded picture, with an optional `position`; replaces what was there. Until the operator writes one, the pages show the organization that operates the reference deployment. |
| `DELETE /admin/v1/organizations/<id>` | Removes the organization. Its upload stays. |
| `GET /admin/v1/images` | The pictures of addresses ([ADR-0031](../docs/adr/web.md)): the address, the upload's hash or `null`, and the URL the pages load the picture from. |
| `PUT /admin/v1/images/gh/<owner>/<repo>[@ref][/path]` | Gives the address a picture, replacing what was there, from a JSON body with exactly one of `media` (the hash of an upload that is a picture) and `url` (an `https` URL). The explorer's card and the page of that address, and of every address of that repository when the picture is the repository's, show it in place of what the repository's manifest declares. A URL keeps the picture's traffic off the deployment; an upload is served from it. |
| `DELETE /admin/v1/images/gh/<owner>/<repo>[@ref][/path]` | Removes the picture; `404` when there was none. The repository's own picture, when it declares one, shows again. |
| `GET /admin/v1/media` | The uploads: hash, type, size, URL, and which entries and addresses use each. |
| `POST /admin/v1/media` | Stores the request body as an upload of the `content-type` sent: `video/mp4`, `video/webm`, `image/avif`, `image/webp`, `image/png`, `image/jpeg`, `image/gif` or `application/pdf`, at most 16 MiB. Answers with its `sha`, the SHA-256 of the bytes, and the `url` it is served at for everyone, `/media/<sha>`, immutably. The same bytes are the same upload. |
| `DELETE /admin/v1/media/<sha>` | Removes an upload; `409` while an entry or the picture of an address uses it. |
| `GET /admin/v1/legal` | The deployment's own pages that have been written ([ADR-0029](../docs/adr/web.md)): its terms of service and its privacy policy. |
| `PUT /admin/v1/legal/<kind>` | Writes the page of `<kind>` (`terms` or `privacy`) from a JSON body, replacing what was there: `texts` by language tag, each with a `title` and a `body` in Markdown, and an optional `revised` date (`YYYY-MM-DD`). The page is then served at `/terms` or `/privacy` on the deployment's own origin, and every page links to it. |
| `DELETE /admin/v1/legal/<kind>` | Removes the page. The configured URL, when there is one, is linked again. |
| `GET /admin/v1/usage[?from=&to=]` | The usage statistics ([architecture](../docs/architecture.md)) of the deployment as a whole, per day: `items` of `day`, `metric` (`connection`, `tool_call`, `skill_load`, `file_read`, `client`, `client_app`), `subject` (the tool, or the REST route as `rest/<route>`; the name of the client app; or empty) and `count`. Every read of the statistics takes `from` and `to`, days as `YYYY-MM-DD` in UTC, both included and at most 366 apart; left out, the last thirty days. |
| `GET /admin/v1/usage/repositories?metric=[&from=&to=&limit=]` | The public repositories with the highest total of one metric (`connection`, `tool_call`, `skill_load`, `file_read`, `client`), most first: `address`, with `host`, `owner` and `name` as the host spells them, and `count`. `limit` is up to 500, 50 unless said. |
| `GET /admin/v1/usage/subjects?metric=[&from=&to=&limit=]` | The subjects of one metric (`tool_call`, `skill_load`, `file_read`) with the highest totals across public repositories, each with its repository as above and its `subject`: the most loaded skills by directory, the most read files by path, the most called tools and REST routes. |
| `GET /admin/v1/usage/gh/<owner>/<repo>[?from=&to=]` | What was counted for one public repository, summed over the days: `items` of `metric`, `subject` and `count`. `404` for a repository that is unknown or not public, which read the same. |
| `GET /admin/v1/audit[?action=&from=&to=&actor=&limit=&cursor=]` | [The audit record](#the-audit-record), newest first: `items`, each an event, and `nextCursor`, which the next request sends as `cursor` for the page after, or `null` at the end. `limit` is up to 200, 50 unless said. `action` keeps the actions whose name begins so: `pack_token.` for everything about the tokens of packs. `from` and `to` are days as `YYYY-MM-DD` in UTC, both included, or instants with their offset such as `2026-12-13T09:30:00Z`, of which `to` is excluded. `actor` keeps what one actor did: `operator`, `nobody`, or the `id` of an account or a token. `400 audit.invalid_query` says what a question may be. Nothing changes an event or removes one through the API. |

Some requests need more than their row:

- `GET /admin/v1/indexes/repositories[?limit=]`: Where the indexes went and what keeps them ([ADR-0086](../docs/adr/indexing.md)), the most index entries first: per repository its `address` and `visibility`, `public`, `private`, or `withdrawn` for one the git host stopped showing to everyone that nobody who can see it has opened since, which is no pack ([ADR-0154](../docs/adr/indexing.md));
  its `tier`, the rank [the worker](#the-worker) gives it, `listed`, `declared`, `skills`, or `other` for a repository that is no pack; the `snapshots` kept of it and how many of them are `held` by a ref the deployment remembers, which keeps them whatever their age where the repository is a pack and not otherwise;
  their `entries`, one for each file of each commit read, which is what the largest table of the database grows by; the `bytes` they index; the `refs` remembered; and `lastReadAt`.
  Beside `items`, `total` says what the installation holds in all, of every repository and not only those listed: its `snapshots`, `entries` and `bytes`, their `size` as `INDEX_CAPACITY_BYTES` counts it, and `capacity`, that bound, or `null` where there is none ([how much index is kept](#how-much-index-is-kept)).
  Private repositories are named here, to their operator.
  `limit` is up to 500, 50 unless said.
- `POST /admin/v1/embeddings/index/<address>`: Answers `202` with the `address` and whether it was `queued`, false when the same address waits in the queue already; `400` for an address with a path; `503` where this process has no queue, which it has only with the search by meaning: without it, an address is indexed when it is next read.
  The worker resolves a repository as everyone sees it: one that is not public is not indexed this way, only from its page by someone who administers it.
  A pack of the directory is the deployment's own to index, whoever may read it.
- `POST /admin/v1/embeddings/import`: Writes vectors computed elsewhere, for an operator who runs a model in bulk:
  a JSON body with the `model`, `dimensions` and `sectioningVersion` they were made under, which must be what the deployment embeds with, and `items`, up to 2,000, each the `blobSha` the index names a stored body by,
  the `section` index as the sectioning rules count it, or `-1` for the head of a skill, the vector of its name and description as one text, its `heading` path, `offset` and `length`, and the `vector`.
  Answers with how many were `written` and how many were `skipped` as there already; `409` with `embeddings.other_model` for another key, `400` with `embeddings.unknown_bodies` for bodies not stored here, since a vector is reached only through an index entry, `503` where the search by meaning is not configured or the database keeps no vectors.
  The body may be up to 48 MiB.
- `GET /admin/v1/pack-tokens[?query=&limit=&cursor=]`: Where the deployment has a directory, whose private packs are read with a token ([ADR-0088](../docs/adr/installation.md), [ADR-0180](../docs/adr/installation.md)) and published to with one (`PACKS_PUBLISH=on`), the tokens that have not ended, newest first, a page at a time ([ADR-0183](../docs/adr/installation.md)):
  `limit` 1 to 100, 20 unless said; `cursor`, the `nextCursor` of the page before, `null` on the last; `query` keeps the tokens whose label holds it, in any case; `total` says how many the question holds.
  Per token its `id`; the `address` each reaches, `/local/<owner>/<name>` for one pack, `/local/<owner>` for every pack of an owner, `/local` for every pack; what it `may`, `read` or `publish` ([ADR-0173](../docs/adr/installation.md));
  `madeBy`, the account that made it, and `maker`, its `email` and `name`, both `null` for one the operator made ([ADR-0178](../docs/adr/installation.md)); its `label`, `createdAt`, `expiresAt` or `null`, and `lastUsedAt`, noted every five minutes at most.
  Never a token.
  `400 token.invalid_query` for a limit, cursor or query the route does not take.
- `GET /admin/v1/packs[?query=&address=&limit=&cursor=]`: Where the deployment has a directory ([ADR-0173](../docs/adr/installation.md)), per pack its `address`; `commit`, the commit the deployment last resolved it to, or `null`; `index`, the state of that commit's index, `status` (`pending`, `indexing`, `ready` or `failed`) and `errorCode`, or `null`;
  `embedding`, `status` `none`, `under_way` or `completed`, or `null` where nothing is embedded; `published`, the tree in place when it was published (`id`, `commit`, `publishedAt`, `publishedBy`, `files`, `bytes`), `null` for one that came by other means; `versions`, the trees kept before it, newest first;
  `lastPublication`, the pack's last row of the record; and `visibility`, who reads it ([ADR-0180](../docs/adr/installation.md)): `own`, its own setting, and `owner`, its owner's, each `public`, `private` or `null`, `effective`, what holds, and `from`, `pack`, `owner` or `installation`.
  Besides the items, `visibility` holds the `default` of `PACKS_ACCESS`, `public` or `private`, and the `owners` with a setting.
- `GET /admin/v1/publications[?address=&limit=&before=]`: Each has its `id`, `address`, `action` (`publish`, `restore`, `withdraw`), `outcome` (`published`, `unchanged`, `restored`, `withdrawn`, `refused`) with the `reason` of a refusal, `by` (`{"kind":"token","id","label"}` for a publish, the label as it was then;
  `{"kind":"operator"}` for what was done here; or `{"kind":"account","id","label"}` for what an administrator did under `/api/v1/manage`, the label being the account's email then), `clientAddress`, `commitBefore`, `commitAfter`, `version`, `files`, `bytes`, how many `diagnostics`, `changes`, what changed for agents as the publish answered it, and `createdAt`.
  `address` keeps to one pack; `limit` is up to 500, 50 unless said; `nextCursor` is what `before` takes for the next page, `null` at the end.
  No route changes or removes a row; rows older than `PACKS_PUBLISH_RECORD_DAYS` are removed.
  A request refused for its credential is in the log, not here.
- `GET /admin/v1/accounts[?query=&role=&disabled=&limit=&cursor=]`: Per account its `id`, `email`, `name` or `null`, `role` (`admin` or `member`), `disabledAt` or `null`, `passwordMustChange`, true while the password is one the server made, `passwordSetAt`, `createdAt`, and its `grants`, each with an `id`, the `address` it covers, what it allows (`may`) and `createdAt`.
  Never a password or what it was hashed to.
  The routes of the accounts do not exist where the installation keeps none.
- `GET /admin/v1/summary`: The installation at a glance, what the administrators' overview reads ([ADR-0183](../docs/adr/installation.md)): `people`, the accounts `total`, `admins`, `disabled` and `waiting`, enabled with a password the server made, or `null` without accounts of its own;
  `tokens`, those that have not ended, `total`, those that may `publish` and those `ending` within seven days, or `null` without a directory; `packs`, the directory's `total` with those whose index is `ready`, `indexing` (or waiting to be) and `failed`, or `null`;
  and `attention`, at most twenty of each: the people `waiting`, by email, as the list of accounts shows them, the tokens `ending`, soonest first, as the list of tokens shows them, and the packs whose index `failed`, each an `address` and its `errorCode`.

What the lists do: a `verified` repository carries no provenance notice on its default branch; a `featured` address is shown by the explorer, and while there is none the reference repository of this project is; a `blocked` repository answers exactly like one that does not exist.
The sitemap lists the featured addresses and the verified repositories, minus anything blocked.
A process sees a change made through another process within thirty seconds.

```sh
curl -X PUT -H "Authorization: Bearer $ADMIN_TOKEN" http://127.0.0.1:11187/admin/v1/repositories/blocked/gh/owner/repo
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" http://127.0.0.1:11187/admin/v1/purge/gh/owner/repo
```

The same purge runs without the API, from a shell with the database configured: `node dist/main.js purge /gh/owner/repo`.

What the front page leads with is the showcase: a list of entries the operator writes, each a card with a result, the way to the result itself and the way to the skill it came from, in order.
Until the operator writes one, the page shows the build's own showcase: real results of the reference repository's skills.
Upload the media first, then write the entry that names it; a result that is a document, a deck as PDF, say, is uploaded the same way and named by the entry's `link`:

```sh
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" -H "content-type: image/webp" --data-binary @poster.webp http://127.0.0.1:11187/admin/v1/media
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" -H "content-type: video/mp4" --data-binary @clip.mp4 http://127.0.0.1:11187/admin/v1/media
curl -X PUT -H "Authorization: Bearer $ADMIN_TOKEN" -H "content-type: application/json" --data @entry.json http://127.0.0.1:11187/admin/v1/showcase/spring-ad
```

An entry is a JSON document:

- `address`: the skill the result was made with, any address such as `/gh/owner/repo` or `/gh/owner/repo@main/skills/ad`.
  The card leads to its pack: the address without its path.
- `link`: where the result itself is: an `https` URL, or a path of the deployment such as an upload (`/media/<sha>`).
  A path that begins with `//` or holds a backslash is refused, since a browser reads either as a link to another host.
  The card leads to the address, not here; `llms.txt` names the result beside the entry.
- `origin`: whose work the entry shows: `pack`, a result made with the pack at the address (the default), or `builder`, a builder's own case running on their site, made with that pack.
- `position`: its place in the list, lowest first; `0` when left out.
- `width` and `height`: the pixel size of the clip and its poster.
- `media`: uploads by hash.
  `poster` is required, a picture of the result at 16:10; `clip` (a video of it), `animation` (the clip as an animated image, for browsers that will not play video) and `social` (a 1200 x 630 picture for link previews) are optional; `reference` and `picture` are kept for an entry written before the pages stopped showing the example conversation.
  A `clip` needs `durationMs`, one pass of it, and `published`, its date as `YYYY-MM-DD`.
  An upload may also be a PDF (`application/pdf`), which no slot takes and `link` points at.
- `texts`: the words by language tag (`en`, `ko`), at least one language.
  Each has `title` (what was asked, in quotes, is what the cards of the build say), `body` (what came back) and `action` (the words of the way to the result, or to the address without a `link`), and optionally `tags` (up to four),
  `requirement` (what the skill needs besides the AI app), `clip` (what the poster or the clip shows, for whoever cannot see it), `credit` (what the result came from, said beside whose work it is) and `demo`, an example conversation the pages no longer show.
  A visitor is shown their language, else the default language of the pages.
- `cuts`: optional, by language tag: the result cut in that language, for a result with words in it.
  Each cut has a `link` and `media` with any of `poster`, `clip`, `animation` and `social`, uploads by hash as above; a page in that language shows them in place of the entry's own, and what a cut leaves out is the entry's own.
  A clip in a cut is the same length as the entry's: `durationMs` and `published` are the entry's.

```json
{
  "address": "/gh/owner/repo/marketing/skills/short-ad",
  "link": "https://example.com/ads/spring",
  "origin": "builder",
  "width": 1440,
  "height": 900,
  "durationMs": 9500,
  "published": "2026-10-01",
  "media": { "poster": "<sha of poster.webp>", "clip": "<sha of clip.mp4>" },
  "cuts": {
    "ko": {
      "link": "https://example.com/ads/spring-ko",
      "media": { "poster": "<sha of poster-ko.webp>", "clip": "<sha of clip-ko.mp4>" }
    }
  },
  "texts": {
    "en": {
      "title": "“Make a 15-second ad for this product”",
      "body": "A product picture went in; a vertical ad with captions came back.",
      "tags": ["15 seconds", "Captions"],
      "action": "Watch the ad",
      "credit": "Example Co. · marketing"
    }
  }
}
```

The organizations named beside the showcase are written the same way, each with an uploaded picture as its mark:

```sh
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" -H "content-type: image/png" --data-binary @mark.png http://127.0.0.1:11187/admin/v1/media
curl -X PUT -H "Authorization: Bearer $ADMIN_TOKEN" -H "content-type: application/json" --data '{"name":"Example Co.","url":"https://example.com","logo":"<sha of mark.png>"}' http://127.0.0.1:11187/admin/v1/organizations/example
```

A repository declares its own picture in its manifest ([format](../docs/specs/skill-repo.md#the-repository-manifest-skillcdnmd)).
To show another one on a repository's card and page, give its address a picture: an `https` URL, or an upload from `POST /admin/v1/media`.

```sh
curl -X PUT -H "Authorization: Bearer $ADMIN_TOKEN" -H "content-type: application/json" --data '{"url":"https://example.com/pictures/skills.png"}' http://127.0.0.1:11187/admin/v1/images/gh/owner/repo
curl -X PUT -H "Authorization: Bearer $ADMIN_TOKEN" -H "content-type: application/json" --data '{"media":"<sha of banner.webp>"}' http://127.0.0.1:11187/admin/v1/images/gh/owner/repo@main/skills/ad
```

The deployment's own pages take the same shape in miniature.
Writing them here keeps their URLs on your own origin, `/terms` and `/privacy`, which is what the head, the footer and the consent banner then link to; `TERMS_URL` and `PRIVACY_URL` are for pages hosted elsewhere.
A visitor reads their language, else the default language of the pages.

```sh
curl -X PUT -H "Authorization: Bearer $ADMIN_TOKEN" -H "content-type: application/json" --data @terms.json http://127.0.0.1:11187/admin/v1/legal/terms
```

```json
{
  "revised": "2026-10-01",
  "texts": {
    "en": { "title": "Terms of service", "body": "## Scope\n\nThese terms govern ..." },
    "ko": { "title": "이용약관", "body": "## 적용 범위\n\n이 약관은 ..." }
  }
}
```

A `body` is rendered as repository Markdown is, never as HTML ([ADR-0029](../docs/adr/web.md)): raw HTML stays text, and a link leads to `http(s)` or `mailto` or, written as a relative path, to that path of the deployment (`privacy` is `/privacy`).
A picture with an `https` URL is shown, and one named by a relative path, which has no repository behind it, stands as its text.

**Vectors brought in.**
A vector brought in through `POST /admin/v1/embeddings/import` must be the embedding of the text the deployment itself would embed for that section, as `embeddedTextsOf` of `@skillcdn/core` writes it ([ADR-0064](../docs/adr/search.md)).
That is the entry's title, a skill's name where it has none, left out where the first heading says the same, and the section's heading path, joined by ` > `, then `: ` and the section's text without its heading line; the head of a skill is its name and description as `name: description`.
The route cannot check this, and a vector made of other text is searched as if it were the section's.

### The audit record

Every request to the admin API that changes something leaves one event in the database, whether the operator sent it or an administrator at the part given to one, and so does every request the API refused for its token ([ADR-0170](../docs/adr/installation.md)).
Reads leave none.
An event says:

- `createdAt`: when.
- `actor`: who, as a `kind` with an `id` and a `label` where there is one.
  `operator` is the operator's token, which has neither; `nobody` is a request that presented nothing the deployment knows; `account` is an account of the installation, with its `id` and its email as the `label`:
  one that signed in, or an administrator at the operations given to one ([people of the installation](#people-of-the-installation)); `token` is a token of the installation, with its `id` and its label: one that published a pack.
- `client`: from where, as the `address` and the `country` a trusted proxy named, each `null` when unknown.
- `action` and `target`: what, from the table below, and on what: an address, an id or a name.
- `outcome`: `done`; `refused`, for what the request got wrong, a status from 400; or `failed`, for what the deployment could not do, a status from 500.
- `details`: a few facts, with the `status` of the answer where it was not done.
  Never a token, a password or a header: a token is named by its id.

| Action | What was asked | Target and details |
|---|---|---|
| `operator.refused` | A request to the admin API with another token than the operator's, or none. Recorded while the count of `RATE_LIMITS` lets the address ask; the requests refused with `429` are not. | The path, without its query; `method`, and `credential`: `wrong` or `none`. |
| `list_entry.added`, `list_entry.removed` | An entry of the operator's lists. | The address; `kind`, the list. |
| `purge.done` | What was indexed for a repository, removed. | The address; the `snapshots` and `blobs` removed. |
| `showcase_entry.written`, `showcase_entry.removed` | An entry of the showcase. | Its name. |
| `organization.written`, `organization.removed` | An organization named beside the showcase. | Its name. |
| `media.uploaded`, `media.removed` | An upload. | Its hash; `type` and `size`. |
| `image.written`, `image.removed` | The picture of an address. | The address. |
| `legal_document.written`, `legal_document.removed` | One of the deployment's own pages. | `terms` or `privacy`. |
| `pack_token.made`, `pack_token.ended` | A token that reads the packs of the directory, or publishes to it: by the operator, by an administrator, or by an account for its own agents, on its account page or for a command that connected with a code. | The token's id; the `address` it reaches, its `label` and what it `may` (`read` or `publish`), which name it once it is gone; for one made, `expiresAt`, and `connected` for one made for a command. |
| `pack.published` | A pack published to the directory, or an upload refused for what it held ([ADR-0182](../docs/adr/installation.md)), by the token, the account or the operator that published. | The pack's address; the `version` and whether it was `unchanged`, or the `code` of the refusal. |
| `pack.restored` | A kept version of a published pack, put back in place. | The pack's address; the `version` put back, the `commit` it is served as and `keptAs`, the name the tree in place is kept under from then on; the `reason` where the tree no longer passed the check. |
| `pack.withdrawn` | A published pack, taken out of the directory. | The pack's address; the `commit` it was served as and `keptAs`, the name its tree is kept under. |
| `pack.visibility_set` | Who reads a pack of the directory, or the packs of an owner that have no setting of their own, set by the operator or an administrator. | The address of the pack, or `/local/<owner>` for an owner's; the `visibility` set: `public`, `private`, or `null` for what stands above it. |
| `account.made`, `account.changed`, `account.password_reset`, `account.disabled`, `account.enabled` | An account of the installation made, renamed or given another role, given a new password by the server, disabled or enabled. | The account's email; its `id`, and the `role` it was made with or changed to, with the one it `was`. |
| `grant.made`, `grant.removed` | What an account may read or publish, given, changed or taken away. | The account's email; its `id`, the `grant`, the `address` it covers and what it allows (`may`); for one given, whether anything `changed`, and what it allowed before (`was`) where a grant of the same packs was changed. |
| `account.signed_in` | An account signed in, by the account itself. | The account's email. |
| `account.sign_in_refused` | A sign-in refused, by `nobody`: with a wrong email or password, which is what the count of `RATE_LIMITS` counts, or with the right password of a disabled account. | The email where it is an account's, and nothing of an email that is none; the `reason`, `credentials` or `disabled`, and whether the email is `known`. |
| `account.password_changed` | An account set a password: its first, with the one the server made, or another, with its current one. | The account's email; whether it was the `first`, and how many other sessions `ended`. |
| `index.requested` | A repository indexed on request. | The address; `queued`. |
| `vectors.imported` | Vectors computed elsewhere, brought in. | How many were `written` and `skipped`. |
| `operation.unnamed` | A route that changes something and has not been given a name here yet. | The path; `method` and `route`. |

```sh
curl -H "Authorization: Bearer $ADMIN_TOKEN" "http://127.0.0.1:11187/admin/v1/audit?action=pack_token.&from=2026-12-01"
curl -H "Authorization: Bearer $ADMIN_TOKEN" "http://127.0.0.1:11187/admin/v1/audit?action=operator.refused&limit=20"
```

An event is kept `AUDIT_RETENTION_DAYS`, a year unless set, and `0` keeps every one.
The record is the operator's view of what went through the deployment's doors: it holds the client addresses of those requests for as long as it is kept, and whoever can write to the database can change it.
An event the database did not take is in the log at `error`, whole.
An event is written once the request has its answer and outside the transaction of the change, so a change whose process ended before the write has no event; the log has the line of its request.

## Signing in and private repositories

Without the variables below a deployment serves public repositories to everyone and knows nobody.
With them, people sign in with their GitHub account, open the private repositories GitHub lets them see, and connect their AI apps to them ([specs/permissions.md](../docs/specs/permissions.md)).
It needs the web UI (`WEB_ROOT`, which the image sets) and `PUBLIC_URL`, over TLS for anything but local development.

Register a **GitHub App** (not an OAuth app) under the account that operates the deployment:

| Setting | Value |
|---|---|
| Homepage URL | `PUBLIC_URL` |
| Callback URL | `PUBLIC_URL/auth/gh/callback` |
| Expire user authorization tokens | On. The server renews them. |
| Request user authorization (OAuth) during installation | Off. People sign in from the deployment's own pages; an authorization that starts at GitHub is not one this server asked for and is refused. |
| Setup URL | `PUBLIC_URL/account/repositories`, with "Redirect on update" on, so that whoever installs the app comes back to the page that lists what they can now open. |
| Webhook | Active, with the URL `PUBLIC_URL/webhooks/gh` and a secret of your making (`openssl rand -base64 48`), which is also `GITHUB_APP_WEBHOOK_SECRET`. Not active: the server receives nothing, and everything it remembers ends when its time is up. |
| Subscribe to events | Push and Repository. What the app is told about installations and revoked authorizations comes without subscribing. |
| Repository permissions | Contents: read-only. Metadata: read-only. Nothing else, and no account permissions. |
| Organization permissions | None: reading needs no more, and an app should hold nothing it can do without. A change of collaborators, teams or members then takes effect within `PERMISSION_TTL_SECONDS`. An operator who wants it at once adds Members: read-only, with the events Member, Membership, Team, Team add and Organization, and has to decide that before accounts install the app: a permission added later has to be accepted again by every account that installed it, and does not apply to an installation until it is. |
| Where can this GitHub App be installed? | Any account for a deployment open to others; only this account for a private one. |

Then set `GITHUB_APP_ID` and `GITHUB_APP_CLIENT_ID` from the app's page, generate a client secret for `GITHUB_APP_CLIENT_SECRET` and a private key for `GITHUB_APP_PRIVATE_KEY`, and make up `AUTH_SECRET` (`openssl rand -base64 48`).
On GitHub Enterprise Server, `GITHUB_API_URL` names the installation and the app is registered there.

What then happens, and what to know when operating it:

- A person signs in from the deployment's own pages, and every time GitHub shows its account picker first, so that they see which account they continue with before they are back ([ADR-0042](../docs/adr/access.md)).
  Nothing is configured for it.
- An owner installs the app on the repositories it may read.
  A person signs in, and the server asks GitHub, as that person, whether they can see a repository; content is read with the app's installation token, never with a person's.
  A private repository without the app installed is not found, for its members too.
- The person's GitHub token is stored encrypted under `AUTH_SECRET` and used for nothing but asking.
  Sessions, authorization codes and the tokens of AI apps are stored as hashes.
  `AUTH_SECRET` is the one value to guard: keep it with your other secrets, the same on every replica.
- `PERMISSION_TTL_SECONDS` is the staleness bound for whatever the git host does not announce.
  With the webhook active, a push is served by the next request, or indexed by the worker with nobody asking ([the worker](#the-worker)), a repository made private or deleted closes at once, a person who revokes the app is signed out, and taking the app off a repository that is not public removes what was indexed of it.
  GitHub does not send a failed delivery again by itself: the lifetimes cover a delivery that never arrived, and an operator can send one again from the app's settings for a few days.
- A delivery only ever ends what is remembered, so the receiver needs no protection beyond the signature: an unsigned request is refused after one hash over at most 4 MiB, and a signed one that is sent twice makes the server ask GitHub again.
- The deployment is the OAuth authorization server of its own addresses: `/.well-known/oauth-authorization-server/oauth`, `/.well-known/oauth-protected-resource/...`, `/oauth/*` and `/auth/*` have to reach the server, like `/gh/*`.
  Serve nothing of your own at `/.well-known/oauth-authorization-server`, `/.well-known/openid-configuration` or `/.well-known/oauth-protected-resource`: the server leaves them empty on purpose, so that a public address looks to every client like one that needs no sign-in.
  AI apps register themselves; a registration grants nothing until a person agrees on the consent page.
  `POST /oauth/register` lets anyone write a row: the server keeps the number of clients nobody uses bounded, removes them after a week, and counts how fast one client asks (the bucket `register` of `RATE_LIMITS`).
  Where as many are stored as it keeps, a new one takes the place of the one stored longest ago, so a full table refuses nobody, and an app somebody signed in through is never removed so ([clients](../docs/specs/permissions.md#clients)).
- A person can make a token for an agent that has nobody to sign in: a scheduled job, a server ([ADR-0040](../docs/adr/access.md)).
  It reads one repository, as that person, until it expires or they remove it, and it is checked against GitHub like every other request of theirs.
  Nothing is configured for it.
  A proxy in front has to pass the `authorization` header of such an agent through, as it does for an app that signed in.
- To read an app's metadata document the server makes one kind of request to a URL somebody else chose: over TLS, to public addresses only.
  An installation without outbound internet access still works with the apps that register themselves instead.
- A process ends the sessions nobody used for `SESSION_TTL_DAYS`, and removes the past sign-ins older than `SESSION_HISTORY_DAYS`, expired codes, tokens and stale answers on its own, every quarter of an hour; nothing has to be scheduled.

## People of the installation

An installation may keep accounts of its own, with a git host or without one ([ADR-0171](../docs/adr/installation.md), [specs/permissions.md](../docs/specs/permissions.md#accounts-of-the-installation)): people it was told of, who sign in on its pages with an email and a password.
It is for an installation whose people have no account at a git host it reads, or that reads none.

```sh
LOCAL_ACCOUNTS=true
PUBLIC_URL=https://skills.example.com
AUTH_SECRET=<openssl rand -base64 48>
```

`LOCAL_ACCOUNTS=true` needs `PUBLIC_URL`, `AUTH_SECRET` and the web UI (`WEB_ROOT`, which the image sets), and the server says which is missing when it does not start.
People sign in one way: together with the variables of a git host's app it is a configuration error.
To a git host an account of the installation is nobody, so it is served no private repository of a host.
People sign in at the origin of `PUBLIC_URL` alone: the pages opened at another address the installation answers under, its IP address or another of its names, say so where they offer signing in, and link to the same page there.

**The first administrator, with the script.**
`./install.sh --url https://skills.example.com --admin dana@example.test` turns `LOCAL_ACCOUNTS` on, makes `AUTH_SECRET` and the admin token where the settings have none, brings the bundle up, and then makes that email an administrator through the admin API, from inside the api container.
It prints the password the server made, this once, with the address to sign in at: the sign-in asks for a password of your own, and only that one signs you in.
It needs `--url`, or a `PUBLIC_URL` in the settings, and refuses an installation whose people sign in at a git host.
That address is the one people sign in at: the server takes a sign-in, and every request of a session that changes something, from the origin of `PUBLIC_URL` alone, and answers any other `403` with `auth.forbidden_origin`.
Where people come from other machines, it is the address they open, not `localhost` or `127.0.0.1` ([an installation without a git host](#an-installation-without-a-git-host)).
Run again with an email that is an account already, it lists the accounts, finds the email, and changes nothing of the account, its password included, and says so; the record keeps no refused making of it.
Without the script, set the three lines above and make the first administrator as any account, below, with `"role":"admin"`.

**Nobody registers.**
An account is made for a person through the [admin API](#the-admin-api), with an email, a role and optionally a name:

```sh
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"email":"dana@example.test","name":"Dana","role":"member"}' \
  http://127.0.0.1:11187/admin/v1/accounts
```

The answer holds a `password` the server made, this once: it is stored as a hash and written to no log.
Hand it to the person over a channel you trust.
It signs nobody in by itself: at their first sign-in the person sets a password of their own with it, and only then are they signed in.
Nothing is mailed, so a person who forgot their password asks whoever manages the accounts, who has the server make a new one the same way (`POST /admin/v1/accounts/<id>/password`), which ends every session the account had.

**What a member reads.**
A member reads what everyone reads, and on the pages the private packs a grant covers; where every pack is private and no grant covers one, the member is told that an administrator decides what they read:

```sh
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"address":"/local/atlas"}' \
  http://127.0.0.1:11187/admin/v1/accounts/<id>/grants
```

A grant covers every pack (`/local`), the packs of an owner or one pack, and holds from the member's next request, as taking it away does.
With `"may":"publish"` it lets the member publish there as well, where packs are published to the directory.
A session is not looked at over MCP: an agent reads with a pack token, and a member makes one for it within the grants.

**Tokens the people make for their agents.**
Where the deployment has a directory, an account makes pack tokens for its agents on its account page, under "Tokens for agents", within its grants: one that reads within any grant, one that publishes only within a grant that publishes ([ADR-0178](../docs/adr/installation.md)).
Or the command asks for one, `skillcdn login --url https://skills.example.com local/atlas --publish`, and the person approves its code on the pages after signing in ([ADR-0179](../docs/adr/installation.md)).
Such a token is never more than its maker is now: a grant narrowed or taken away, a role taken back and an account disabled stop it at the next request.
An account holds fifty, each ending within 366 days, 90 unless it says, or without an end where it says so.
You and the administrators see every token with the account that made it, and end any; each one made and ended is an event of [the audit record](#the-audit-record).
A token that should outlive any person's grants is one you make.

**What an administrator does.**
An administrator reads every pack, and manages what the people of the installation need, signed in, with no token of the operator's:
the accounts and their grants, the tokens of the packs, the list of the directory's packs and what is done to a published one (its versions, a version put back, a withdrawal and the record of publications, [ADR-0175](../docs/adr/installation.md)), who reads the packs of an owner or one pack, the featured list, having a pack of the directory read now, and reading the audit record.
Emptying what was withdrawn stays yours.
These are operations of the [admin API](#the-admin-api), answered a second time under `/api/v1/manage` on the port everyone reaches, to an administrator's session alone ([ADR-0172](../docs/adr/installation.md), [REST](../docs/specs/rest.md#apiv1manage-what-an-administrator-does)).
Everything else stays yours: `/admin/v1` answers to no session, your token opens nothing under `/api/v1/manage`, and an administrator sees neither the token nor any setting.
The first administrator is made with your token, by the script or as above with `"role":"admin"`.

**The administrators' pages.**
Signed in, an administrator has an entry in the header's menu to `/manage`, pages of the product that use these operations and no others ([ADR-0175](../docs/adr/installation.md)), in the look of the account pages.
They open on an *overview*: how many people, tokens and packs there are, what needs a look (a person who has not chosen a password, a token that ended or ends within a week, a pack whose index failed) and the latest of the record.
Beside it are *People*, where an account is made with its one-time password shown once and, in a panel of its own, renamed, given another role and the packs it reads or publishes, given a new one-time password, disabled and enabled; *Tokens*, where a pack token is made with the line its agent is given, shown once, and disconnected;
*Packs*, with what each pack serves, who published it, its index and who reads it, public or private and from which setting, who reads each owner's packs, the record of publications, and a pack's page where who reads it is set, a kept version put back, the pack withdrawn or read now, a change of who reads asked first in words that say who stops or starts reading;
and *Record*, the audit record a page at a time under a heading for each day, by the start of an action's name, who acted and a range of days, the reader's own.
Every list there is read a page at a time and searched on the server ([ADR-0183](../docs/adr/installation.md)).
To anyone else, members included, `/manage` is the page of a path that is nothing, and where `LOCAL_ACCOUNTS` is off the server has no such page.
The featured list, the pages of the deployment's own, the pictures, the showcase, the other lists, the usage statistics and the purge have no page there and stay yours through the admin API; a [page of your own](#a-ui-with-pages-of-your-own) reaches the administrators' operations with the session of whoever is signed in too.

What to know when operating it:

- **Roles.**
  `admin` or `member`.
  The last enabled administrator is neither disabled nor made a member: make another one first.
  Give the role to people you would give what it holds: an administrator makes other administrators and tokens that read every pack, and reads the audit record whole.
- **A proxy in front forwards `/api/v1/manage` like the rest of `/api/`**, and never `/admin/` ([behind a reverse proxy](#behind-a-reverse-proxy)).
- **An account that leaves is disabled** (`POST /admin/v1/accounts/<id>/disable`), which ends its sessions at once.
  No account is removed, so what it did stays named in the audit record.
- **A password** is 10 to 256 characters and is not the account's email; no rule says which characters.
  The person changes it on their account page with the current one, which ends their other sessions.
- **`AUTH_SECRET` is part of every password.**
  Keep it with your other secrets, the same on every replica.
  Changing it makes every password wrong: each account is then made a new one.
- **Guessing is bounded per address, never per account.**
  A wrong password counts for the client address in the bucket `sign-in` of `RATE_LIMITS`; past the count that address waits, and nobody is locked out of their account by someone else's guesses.
  Behind a proxy, set `TRUSTED_PROXIES`, or every client counts as one address.
- **Over plain HTTP the password and the session cookie cross the network in the clear**, at every sign-in and with every request after it.
  Where the network between the people and the installation is not one you trust, put a proxy with TLS in front and name its `https` address in `PUBLIC_URL` ([behind a reverse proxy](#behind-a-reverse-proxy)); the cookie is then kept to TLS.
- **What is recorded.**
  Every sign-in, every refused one that was counted, and every change of an account is an event of [the audit record](#the-audit-record).
  A password is in none.
- **Agents do not sign in.**
  An account is for a person at the pages.
  The installation is no OAuth authorization server for its accounts: an agent reads a pack of the directory with a token made for the pack, by you, an administrator or the account itself, or handed to a command for a code the account approved ([packs from a directory](#packs-from-a-directory-of-the-deployment)).
- `SESSION_TTL_DAYS` and `SESSION_HISTORY_DAYS` mean what they mean for any session.

## Operating a public deployment

Everything above suits a private installation as it comes.
A deployment that serves other people's repositories to the public has more to say and to answer for.
Before opening one up:

- Set `PUBLIC_URL` to the origin visitors use, so that canonical links and the sitemap are yours.
- Publish terms of service and a privacy policy: write them into the deployment through the [admin API](#the-admin-api), which serves them at `/terms` and `/privacy` in every language you write them in, or host them elsewhere and set `TERMS_URL` and `PRIVACY_URL`.
  Set `CONTACT_EMAIL` to an address where someone reads questions, takedown requests and content reports.
  The pages show all three in the footer and carry them in the head.
  Where people sign in, the button they sign in with says under it that continuing agrees to the terms and the privacy policy, each where you have one, so have them in place before you let people in: the first sign-in is what makes an account.
- Say where a security report goes: set `SECURITY_CONTACT` to an address or a page that someone reads, and `SECURITY_POLICY` where you have a policy on reports.
  The deployment then answers `/.well-known/security.txt`, where whoever found something looks first ([RFC 9116](https://www.rfc-editor.org/rfc/rfc9116)); without it they have to guess.
- Know what the service does with content, and say it where your visitors can read it: it reads, indexes and serves what a repository publishes, keeps copies only to serve them, and serves or describes a skill by the license it carries ([format](../docs/specs/skill-repo.md#licenses)).
  A takedown is one entry on the blocked list and one purge through the [admin API](#the-admin-api); keep `ADMIN_TOKEN` where only the operator can reach it, and give the admin API a port of its own that nothing in front forwards (`ADMIN_PORT`).
- Decide what you vouch for.
  A `verified` repository is served in full on its default branch whatever its license says, and carries no provenance notice: put only repositories there whose owners agreed.
- Analytics ask first where the visitor's region asks, and run elsewhere with the footer offering to turn them off ([ADR-0051](../docs/adr/web.md)); name the header your proxy or CDN sets with the visitor's country in `CLIENT_COUNTRY_HEADER`, or every visitor is asked.
  Say in your privacy policy what `GOOGLE_ANALYTICS_ID` sends where, that analytics run unless the visitor is asked first or turns them off in the footer, and that a browser signaling Global Privacy Control is left alone; or leave it unset.
  What the pages send names no repository that is not public and nothing a visitor typed ([ADR-0050](../docs/adr/web.md)), and the property is set up to match, once ([below](#the-analytics-property)).
  The banner asks for analytics and nothing else: advertising would be a consent of its own.
- Where people sign in, a session keeps the address it signed in from and was last seen at, what the browser said it is, and the place your proxy or CDN names for the address, and shows them to the session's person alone; a session that ended is kept so for `SESSION_HISTORY_DAYS`.
  A command's request to connect keeps the same of where it came from until it is answered or its time is up.
  Say so in your privacy policy, with the time you set.
- The access log (`ACCESS_LOG`) holds client addresses, each beside the path that was asked for, which for an agent's call is the address of a pack; the page of a search across the packs is written without the term that was searched for.
  Give it a retention that your privacy policy states, or turn it off.
  The usage statistics hold none: set `USAGE_HASH_SECRET` so that distinct clients count once across replicas, and keep it with your other secrets (ADR-0027).
  Changing it costs at most the count of distinct clients of the day it is changed on, when a client seen before and after the change counts twice: the days before are counts already, and no secret, a leaked one included, matches anything of them.
- Say in your privacy policy what an agent's call sends you and what you keep of it: the person whose agent connects sees neither.
  A call carries the address of the pack, the name of the tool and its input (a query, the name of a skill, the path of a file), the client's address and what the client app calls itself, with a token where the pack asks for one.
  The server asks the app for nothing else, so it never holds the conversation, the person's account with the app or anything of their device, beyond what the app wrote into a query.
  Of a call, the access log keeps the address of the pack with the client's address and user agent, and the usage statistics count the tool, the app and, for a public repository, the skill or the file that was read.
  The query of a call is stored nowhere: it is answered, and stays for a while in the memory of the process among other recent ones, tied to no client (the answer to a search across the packs for `SEARCH_CACHE_SECONDS`, the vector of a query for ten minutes where the search by meaning is on).
  [What is kept of a call](../docs/architecture/data.md) says each of these in full, with what an error log holds and where what is asked travels in a URL.
- The pages show the pictures a repository's Markdown and manifest name, and the picture of its owner ([ADR-0030](../docs/adr/web.md)): the visitor's browser loads each from the git host or from the `https` URL written, without a referrer, so that host learns the visitor's address and user agent and not which page was read.
  Say so in your privacy policy.
- Put TLS, caching and rate limiting in front of the image ([below](#behind-a-reverse-proxy)): the server itself bounds only what makes it work for a request from nobody (`RATE_LIMITS`), each process for itself, and leaves every other request to what is in front.
  Those limits bound how fast a request from nobody adds to what the deployment keeps, not how much is kept.
  How much index is kept has bounds of its own, `INDEX_KEEP_PER_REPOSITORY`, `INDEX_KEEP_PER_ACCOUNT` and `INDEX_CAPACITY_BYTES`: set the last by the disk the database has and by what one client may have indexed in an hour, and watch for its lines in the log ([choosing how much index is held](#choosing-how-much-index-is-held)).
  Beyond the indexes, a row stays for every repository of the git host that anyone ever had the deployment find, and nothing removes it.
  Put a token without scopes in `GITHUB_TOKEN` so that the anonymous rate limit of the git host is not what your visitors get.
  The page of an account lists from the git host on behalf of whoever opens it, search engines included, which is one more reason for the token.
  The search across packs asks the host as well: before it shows a result of a repository the host was not asked about for a day, it asks whether the repository is still public, at most once a pack a day and only for packs that appear in results, and while the host does not answer, as when its limit is spent, such results are left out ([REST](../docs/specs/rest.md#get-apiv1searchquerylimit)).
- Leave `INDEX_AHEAD` at `listed`, and list the repositories that are to be fresh before anyone asks: under `packs` the deployment would go on asking the git host about every pack anyone ever asked it for ([the worker](#the-worker)).
- Crawlers and link previews that say what they are in their User-Agent index nothing: they are shown what is indexed already, and a repository nobody has opened is not even asked of the git host for them ([ADR-0074](../docs/adr/indexing.md));
  the REST API answers them the same way, for a crawler that runs the pages' script, and refuses what it holds no index of with `403 mount.not_read` ([ADR-0144](../docs/adr/indexing.md)).
  So what the deployment indexes is what people and agents opened, and what you list; and what it keeps of a repository that is no pack is what was read within `INDEX_RETENTION_DAYS`, which `GET /admin/v1/indexes/repositories` shows by repository ([ADR-0145](../docs/adr/indexing.md)).
  A known limitation follows: a link to a repository nobody has opened yet unfurls in a chat with the site's own card, and with the repository's once someone has opened it.
- Where the search by meaning is on, keep a bound on what is embedded (`EMBEDDINGS_MAX_REPOSITORY_BYTES`, `EMBEDDINGS_MAX_ACCOUNT_DAY_BYTES`), and list the repositories that are to be embedded whole: a search by meaning of any repository within `EMBEDDINGS_SCOPE` has the worker embed it, and the bounds are what holds how much of one, and of one account's in a day.
- Where the search by meaning is on (`EMBEDDINGS_URL`), the text of every document embedded leaves the image for the embedding server you run, and a query does too ([ADR-0064](../docs/adr/search.md), [ADR-0065](../docs/adr/deploy.md)): say in your privacy policy where that server runs and that the text goes no further.
  `EMBEDDINGS_SCOPE=public` keeps private repositories out of it; `all` sends their text too, so set it only where the server is yours and the people whose repositories they are know.
  Under `all` a text is read by the model once for the whole deployment ([ADR-0093](../docs/adr/embedding.md)): a section whose exact text was embedded before, in any repository, is given that vector without a call, so how soon a pack answers a search by meaning can tell someone who already holds a text that the deployment embedded the same text before, and nothing beyond that.
  A repository keeps its documents out with `search: { meaning: false }` in its manifest.
- Where people sign in ([above](#signing-in-and-private-repositories)), say in your privacy policy what is kept about them: their account's id, name and login at the git host, the encrypted token, their sessions, which apps they allowed to read which address, and the tokens they made for their agents, as hashes.
  Signing out ends a session; removing an app ends its access; when GitHub stops vouching for a person, everything of theirs is deleted.

## Listing an address in an app directory

Claude and ChatGPT each keep a directory from which people add an MCP server to the app, and check a server before they list it.
What they check of the server itself needs nothing from you: every tool carries a title and states its hints ([tools](../docs/specs/tools.md#connection-and-prompt)), a public address asks for no sign-in, and a wrong input is answered with what to do next.
Both ask for a privacy policy, which is the one of [a public deployment](#operating-a-public-deployment); what it is to say of an agent's call is listed there.
Two more things are the operator's:

- **Proof of the hostname.**
  ChatGPT's directory gives whoever submits an address a token, and reads it back as plain text from `https://<host>/.well-known/openai-apps-challenge`.
  Set `OPENAI_APPS_CHALLENGE` to the token and restart the `api`; where a proxy in front routes by path, the path has to reach the server, like `/gh/*`.
  The answer is the token and nothing else, and says `no-store`.
  The path belongs to the hostname, not to an address, and holds one token: the directory says to give a second listing another hostname or a parent domain, and not to replace a token that is in use.
  The server knows one token and answers it at whatever hostname it is reached by, so the token of a second listing is answered in front of it.
  Whoever lists a pack on a deployment they do not operate cannot prove its hostname.
- **Being reachable.**
  A directory, and an app that runs at its maker's, calls from the maker's network and not from the person's, so many people arrive from a few addresses.
  A firewall, a bot rule or a rate limit in front that answers it `403` or `429` looks to the person like a server that cannot be connected.
  Keep the per-client limits on the paths of addresses all the same: they are where they matter most, since they are what anyone can make the deployment work for, the MCP server at the root and under `/gh/`, the REST API under `/api/`, the pages of addresses and of searches, the badges under `/badge/` and the social cards under `/social/`.
  Give the ranges the makers publish an allowance of their own, sized for the people behind them, rather than taking the limits off those paths.
  The server's own counts are per address for whoever presents nothing (`RATE_LIMITS`): the people behind such an app share its `discover`, `index` and `search`, so raise those for a deployment that is listed, or turn them off and keep the limits in front.

## The analytics property

With `GOOGLE_ANALYTICS_ID` set, the pages send their own page views and the events of one funnel, naming only what is public ([ADR-0050](../docs/adr/web.md); the events and their parameters are listed in the [web UI's README](../apps/web/README.md#analytics)), and a visitor is asked first only where their region asks ([ADR-0051](../docs/adr/web.md)).
Nothing an agent does is sent to the analytics service: what agents do is counted in the database alone, and only a page opened in a browser sends anything.
The property has to be set up to match, once:

1. **Enhanced measurement.**
   Turn off *Page changes based on browser history events*: the pages count their own page changes, and with it on every page is counted twice, the second time with the raw URL and title.
   Turn off *Site search*: it reads the search term out of the URL.
   Turn off *Outbound clicks*, *File downloads* and *Form interactions*: their events carry the URL of a link or where a form goes, which on the page of a private repository can name it.
   Scrolls and video may stay on; every event the script sends of its own names its page as the pages last told it.
2. **Custom dimensions**, event-scoped, one per parameter the pages send: `view`, `visibility`, `outcome`, `skill`, `site_language`, `kind`, `id`, `client`, `method`, `from`, `approved`.
   Without them the parameters arrive but cannot be reported on.
3. **Key events.**
   Mark `connect_start`, `login`, `token_create` and `app_consent` as key events: they are the funnel's conversions.
4. **No advertising.**
   Leave Google signals and ads personalization off, and link no advertising account: the consent the pages ask for is for analytics only, and the consent mode denies advertising storage everywhere.
   Advertising would be a consent of its own, with new words in the banner.
5. **Data retention and the privacy policy.**
   Choose the retention your privacy policy states, and say in it what is sent: page views as public addresses or stand-ins, the events, and nothing a visitor typed; that visitors in the regions that ask are asked first; that elsewhere analytics run until turned off in the footer's cookie settings; and that a browser signaling Global Privacy Control is left alone.
   A browser's Do Not Track signal is not read: Global Privacy Control is the one signal by which a browser keeps analytics off.
6. **Check it.**
   In the property's DebugView, from a browser with the debugging extension: the `page_location` of a `page_view` is the address of a public repository or `/gh/-/-`, never a private name, and an event sent on that page, `sign_in_open` say, carries the same;
   `/oauth/consent` arrives without its query and `/connect/<code>` as `/connect`; a search arrives as the address with `view` set to `search` and no term; the connection guide's install and copy actions send `connect_start`; and a visitor placed outside the regions that ask sees no banner and sends from the first page.

## A UI with pages of your own

The image's web UI is the product's pages.
An installation that needs screens of its own, for its operator or for its people, builds the same pages with those among them and serves that build instead ([ADR-0099](../docs/adr/web.md), [the web workspace](../apps/web/README.md#pages-of-an-installations-own)); nothing of the server changes, and no fork is kept.

1. **Write the pages** in a directory of your own: a configuration file that names each page, its address under `/pages/`, its word in the menu and what it shows, with the page's components and style sheets beside it.
   A page is given the REST client of the deployment, the language and the way to move between pages.
2. **Build** with the published pages of the release your image is ([ADR-0101](../docs/adr/packages.md)): in that directory, `npm install @skillcdn/web@<release> vite @vitejs/plugin-react` (Node.js 24), then `npx skillcdn-web build --config site.config.tsx --out web`.
   The output is `web`; the directory is emptied first.
   It holds no source maps unless `--source-maps` asks for them, which anyone who loads the pages could then read, your pages' sources among them.
   A checkout of this repository at the release builds the same: `SKILLCDN_WEB_CONFIG=/path/to/site.config.tsx pnpm --filter @skillcdn/web run build`, into `apps/web/dist`.
3. **Serve it:** copy the output over `/app/web` in an image made `FROM` the release's, or mount it there, or point `WEB_ROOT` at where it is.
   The server reads a build once, when it starts.

- **A page is yours, and so is what it does.**
  It is drawn in the browser, is never listed for a search engine, and is as public as the deployment: there is no sign-in in front of `/pages/`.
  A screen for an operator asks for what it needs, the admin token for one, and shows nothing without it; keep it off the public internet with the admin API it calls.
  It reaches the admin API only where that answers on the port of the pages: with `ADMIN_PORT` set, as in the compose bundle, it does not.
- **A page reaches the deployment's own origin and nothing else**, by the content security policy of every page.
  A service you run beside the deployment is reached where your reverse proxy puts it under the same origin, a path of its own that the server does not answer.
- **A build is of one release.**
  The pages and the server change together: build again with the package of the release you move to.
  The `version` of `routes.json` is what the server checks.
  The documentation the pages show is that release's, carried in the package.
- **The marks stay as the pages show them.**
  A build made with the package may show the SkillCDN name and logos where the pages do, as the UI of your deployment; they remain KDX Labs' marks, and your own pages may not use them for anything of yours ([trademark policy](../TRADEMARKS.md)).

## Behind a reverse proxy

The `api` role speaks plain HTTP and expects TLS, caching and per-client rate limiting to happen in front of it.
An installation on a private network that has none of that is still read by the `skillcdn` command from the machines beside it:
named `http://<address or name>:<port>`, the command speaks plain HTTP to a deployment on its own machine or a private network, and to a host its person lists in `SKILLCDN_PLAIN_HTTP` where the network numbers itself otherwise,
and to no other, so across the internet it wants `https://` and the front described here ([the command's reference](../packages/cli/README.md#a-deployment-without-tls), [ADR-0176](../docs/adr/cli.md)).
What the server needs to know about that front:

- **What the server bounds itself.**
  Per client and per process, only the requests that make it work for anyone who asks ([ADR-0165](../docs/adr/deploy.md), `RATE_LIMITS`):
  registering a client, asking to connect with a code, looking for connect codes, having the git host asked about a name nothing is known of, starting an indexing, a search that is run across the packs or asks a model, and a request to the routes that publish a pack.
  It answers `429` with `retry-after` past a count; pass both through.
  Everything else, the reads of what is indexed above all, it takes from anyone as fast as they ask: that is the front's to limit.
  With several `api` processes each counts for itself, so the count a client gets is the count times the processes; one count across them is the front's as well.

- **What not to forward.**
  Forward the port of `PORT` and nothing else, and never a path under `/admin/`.
  The admin API is the operator's whole right over the deployment behind one token, and a front that forwards `/` to a server whose admin API answers on that port hands it to everyone who reaches the front.
  With `ADMIN_PORT` set, which the compose bundle does, that port holds no admin API to forward ([ADR-0169](../docs/adr/installation.md)), and what is left to see to is that the other port is neither published nor forwarded to.
  Without it, refuse `/admin/` in the front, or let it through from the operator's address alone.
- **Who the proxies are.**
  List their addresses or networks in `TRUSTED_PROXIES`.
  Forwarding headers are believed only when the peer on the socket is on that list; from anyone else they are ignored, because anyone can send them.
  With `x-forwarded-for` the client is the nearest address in the chain that is not a trusted proxy.
  If your proxy passes the client address in a header of its own, name it in `CLIENT_IP_HEADER`; it is then read as a single address.
  Make sure the proxy overwrites that header instead of passing on what the client sent.
  The server's own limits count by this address, and it is the address a person sees beside their sessions and beside a request to connect:
  with a proxy in front that is not listed, every request has the proxy's address, so all visitors are one client who share one count, a person's sessions all show that address, and every request to connect looks as if it came from the browser's own address; with a proxy listed that passes on what the client sent, a client is whoever it says it is.
  The commands that wait to connect are counted by it as well: behind a proxy that is not listed they all share the places one address may hold, and one more is refused `429 connect.limit` once that many wait ([connecting](../docs/specs/permissions.md#a-command-connects-with-a-code)).
- **Request ids.**
  A trusted proxy's id (`REQUEST_ID_HEADER`) is adopted; otherwise the server makes one.
  Either way it is in every log line of the request and in the `x-request-id` response header, so a report from a user can be matched to the logs.
- **Where visitors are.**
  If your proxy or CDN adds a header with the visitor's country, name it in `CLIENT_COUNTRY_HEADER`: it decides whether a page asks before analytics run ([ADR-0051](../docs/adr/web.md)), and is read only from trusted proxies, like the address.
  Make sure the proxy overwrites it rather than passing on what the client sent; a visitor it could not place, or sent no header for, is asked.
  If it also adds headers with the visitor's region and city, name them in `CLIENT_REGION_HEADER` and `CLIENT_CITY_HEADER`, under the same care: a person then sees where each of their sessions signed in from and was last seen, and where a command's request to connect came from, as a place beside the address.
- **Idle connections.**
  Keep `HTTP_KEEP_ALIVE_SECONDS` above the idle timeout of the proxy.
  When the server closes an idle connection first, the proxy occasionally sends a request into it and answers its client with a gateway error.
- **Slow answers.**
  A tool call may wait up to `INDEX_WAIT_MS` for an index.
  The proxy's response timeout has to be longer than that.
- **Streaming.**
  MCP responses may be event streams.
  Do not buffer or transform `text/event-stream` responses.
- **Cross-origin calls.**
  The REST API under `/api/` and the MCP endpoint of an address answer browsers by themselves, on the origins `CORS_ORIGINS` allows: pass `OPTIONS` requests and `access-control-*` headers through, and add none in front, which would let read whom the server did not.
- **The host asked for.**
  Where the deployment keeps to its names (`GIT_HOSTS=none`, or `ALLOWED_HOSTS` set), the server reads the name a request is addressed to from its `Host` header, and from no forwarding header.
  Have the proxy pass on the `Host` it was asked under; where it asks the server under a name of its own instead, list that name in `ALLOWED_HOSTS`.
  A request under any other name is answered `421`, and the answer names the host the server was asked for, which shows what the proxy sent.
- **Events.**
  Where the app's webhook is active, `POST /webhooks/gh` has to reach the server from the git host, with bodies of up to 4 MiB and without anything in front asking for a credential: the server verifies the host's signature itself, over the body exactly as it arrived, so nothing in front may rewrite it.
- **Credentials.**
  Where people sign in, pass `cookie`, `set-cookie`, `authorization` and `www-authenticate` through untouched, and never cache a response that says `private` or `no-store`: the page and the answers of a private repository are one person's.
  Pass the browser's `sec-fetch-site` request header through as it came, too: by it the server tells a sign-in begun on its own pages from a link that was followed from somewhere else, which it only offers to sign in ([ADR-0041](../docs/adr/access.md)).
  A `/gh/...` path answers differently with and without a session, which the response says with its own cache headers rather than with `Vary`; a cache must revalidate, as the page asks.
- **Pages.**
  With a web UI, set `PUBLIC_URL`.
  The server then answers `/robots.txt` itself: it allows every path but `/api/` and names `/sitemap.xml` at the public origin.
  A page URL with the `lang` query parameter, and every file, has exactly one representation and may be cached by URL, query string included.
  A page URL without the parameter is answered in the language the request's `Accept-Language` asks for, else the default, and says `vary: accept-language` ([ADR-0021](../docs/adr/web.md)): a cache that ignores `Vary` must not cache it.
  HTML asks to be revalidated; files under `/assets/` never change.
  Every file answers byte ranges (`Accept-Ranges: bytes`), which video playback on phones depends on: a cache in front passes `Range` through, or serves whole files itself.
  On an address (`/gh/...`) the response depends on the request: a `GET` or a `HEAD` gets a page rendered with what the address serves, unless its `Accept` names `application/json` or `text/event-stream`, and everything else is MCP.
  The page says `vary: accept`, and `accept-language` as well without the parameter, and asks to be revalidated; MCP responses say `no-store`.
  A cache that honors both may cache the path; one that ignores `Vary` must not.
  A page of the documentation (`/docs/...`) depends on the request the same way: a request whose `Accept` prefers `text/markdown` is answered with the page's Markdown, which `/docs/<page>.md` serves as well, and everything else with the page ([ADR-0189](../docs/adr/docs-site.md)).
  A request prefers Markdown when its `Accept` names `text/markdown` with a weight no lower than the one it gives `text/html` or `application/xhtml+xml`; a wildcard counts for neither, so a request that does not name Markdown gets the page.
  Both say `vary: accept`, and each has a validator of its own; a cache that ignores `Vary` must not keep these paths, or an agent that asks for Markdown is handed a page and a browser Markdown.
  A page of the documentation names its Markdown in a `Link` header (`rel="alternate"; type="text/markdown"`), and the answer at `/docs/<page>.md` names the page in one (`rel="canonical"`); a front passes both through.
- **Probes.**
  `GET /healthz` and `GET /readyz` are not written to the access log, and are answered under any host name.

The access log is one JSON line per request: request id, method, path without its query string, status, duration until the response started, client address and user agent.

## Verifying a release

The image of every release after 0.6.6 carries an attestation: a statement that the release workflow of this repository built the image of that digest, signed through Sigstore with the short-lived identity GitHub Actions gives the job, and with no key of anybody's ([ADR-0162](../docs/adr/deploy.md)).
It is kept with the repository and beside the image in the registry, and anyone can check it:

```sh
# with gh, signed in to any account (gh auth login)
gh attestation verify oci://ghcr.io/skillcdn/skillcdn:<version> --repo skillcdn/skillcdn

# with cosign 3 or newer, and no account
cosign verify-attestation --type slsaprovenance1 \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity https://github.com/skillcdn/skillcdn/.github/workflows/release.yml@refs/heads/main \
  ghcr.io/skillcdn/skillcdn:<version>
```

Both find the digest the tag means and verify the attestation of that digest: gh as written accepts any workflow of this repository as the signer, and `--cert-identity` with the address of the cosign line narrows it to `release.yml` on `main`, which is what the cosign line asks for.
The attestation names the workflow, the ref and the run that built the image.
Where the image of a release was built by a later run of the workflow, because the image job of the release's own run failed, its attestation names that later run and the commit that was pushed then.
The commit the image was built from is the revision the image carries as a label (`org.opencontainers.image.revision`), which is also the source its build's provenance names.
For a machine with neither tool, `https://api.github.com/repos/skillcdn/skillcdn/attestations/sha256:<digest>` gives the attestation of a digest to anyone.

`install.sh --verify` and `bundle.sh --verify` run this check on the digest they pulled, before anything is written or started, and stop with nothing installed when it fails: with `gh` where it is installed and signed in, asking for `release.yml` on `main`, otherwise with `cosign`.
A host that has neither is told which to install, and without the flag the scripts need neither.
The images of the releases up to 0.6.6 were published without an attestation and fail the check, as an image of your own does.
The check is of the server image alone: the database's image and the inference server's are other projects', and the compose files name them by their digests.

The npm packages carry a provenance attestation of the same kind, which the registry's trusted publishing makes ([ADR-0046](../docs/adr/packages.md)): the page of a version on the registry shows the commit and the run it was built from, and `npm audit signatures` checks it for what a project installed.

## Building a release

The release workflow publishes the image of each release, `ghcr.io/skillcdn/skillcdn:<version>` and `latest`, built from the commit the packages of that version were published from, for `linux/amd64` and `linux/arm64`, with the build's provenance and a list of what it contains attached ([ADR-0087](../docs/adr/deploy.md)); `docker buildx imagetools inspect` shows both.
It then attests the image under its digest ([above](#verifying-a-release)).
Should a release stop after its packages are on npm, nothing has to be done by hand: the next push to `main` makes what is missing.
That is the tag of a package, at the commit its provenance names ([`tag-published.mjs`](../scripts/tag-published.mjs)), the image, built from the commit of the release, and the release on the git host; a version the registry has is never built again ([ADR-0116](../docs/adr/deploy.md)).
One failure is mended by hand: when the job named the image and failed before it had attested it, the release has its image and no attestation, and `--verify` refuses it.
Run the failed job of that run again (`Re-run failed jobs`, which keeps what the builds of that run gave): it names the same image again and attests it.
No later run does, because a run attests only what it built.
A deployment that follows `main` between releases, or keeps its images in a registry of its own, builds the image itself:

1. Pin a commit of this repository, preferably one whose `CI` run is green.
   `main` is kept releasable, so any green commit is a candidate.
2. Build `deploy/Dockerfile` from the repository root for the platforms you run (`docker buildx build --platform linux/arm64 -f deploy/Dockerfile .`).
   The build needs no secrets and no arguments.
   The `api` role draws social previews with a canvas library that is installed as a prebuilt binary for the platform, with no install script: an image built for a platform the library publishes no binary for cannot run the `api` role ([ADR-0032](../docs/adr/web.md)).
   The server of the image says what it was built from ([`SERVER_VERSION`](#environment-contract)): the version of the packages in the tree with the commit, as `1.2.3+abc1234` ([ADR-0134](../docs/adr/deploy.md)).
   The build reads the commit from the head of the checkout it is given, `.git/HEAD` and the branch it names, which with `packed-refs` are all of `.git` that `.dockerignore` lets through.
   From a build context without them, such as an archive or a worktree, the server says `1.2.3+source`, and the commit says nothing of changes that were not committed.
   The build argument `VERSION` names a version instead, which is how the workflow names the release; one that is no version fails the build.
3. Tag the image with the commit it was built from, keep tags immutable in your registry, and deploy by digest.

The image carries what it is distributed under at `/app`: `LICENSE` (the Apache License 2.0) and `NOTICE`, with `THIRD-PARTY-NOTICES.md` and `TRADEMARKS.md`; the web build carries the licenses of its bundled packages at `/licenses/npm.txt`, linked from every page, and the notices of its fonts and icons next to it.

## Testing an installation

An installation moves up to a later release, moves back to the one it ran before, and is installed and updated by the script: [what a release keeps](../docs/specs/stability.md#an-installation) promises it, and [upgrading](upgrading.md) is how an operator does it.
[`test-installation.mjs`](test-installation.mjs) holds an image to that with docker, in the image job of CI and on any machine with docker and Node.js:

```sh
docker build -f deploy/Dockerfile -t skillcdn:local .
node deploy/test-installation.mjs upgrade --image skillcdn:local
node deploy/test-installation.mjs install --image skillcdn:local
```

A run makes a database, a network, volumes and containers of its own, all named `skillcdn-test-<run>`, publishes its ports on the loopback alone, and removes everything it made when it ends, passed, failed or interrupted.
It touches no installation the host runs, needs no secret and signs in nowhere; its credentials are throwaway and written in the script, and the packs it serves are invented.
`pnpm check` does not run it.

`upgrade` moves an installation up and back, in three steps:

1. **The release before** runs `migrate`, then `api` and `worker`, on an empty database, with a directory of two packs and no git host.
   A pack is read over REST: its listing, a skill and a document.
   Through the admin API the other pack is made private, a token is made for it, and a member is made with a grant on it, who sets a password and is signed in.
2. **The image under test** runs `migrate` on that database while the release before still serves, which has to go on answering, and then takes the roles over.
   The pack answers what it answered, at the same commit.
   The private pack is still refused to anyone else, and read by its token and by the member's session as before; the member's password signs in; the operator is shown the same accounts, grants and tokens, and every event of the audit record.
   The test says whether the image made the index again, which it does where it reads by newer rules ([ADR-0068](../docs/adr/indexing.md)).
3. **The release before again**, on the database as the image left it: its `migrate`, which has to find nothing to do and end with 0, then its roles.
   Everything of step 2 is asked again, with a token that was made under the image, and the test says what the earlier release does with an index written by newer rules.

Every role is stopped as a rollout stops it and has to end with 0.

The release before is the newest release the registry has an image of.
The versions are read from `packages/cli/CHANGELOG.md`, newest first, and the first whose image is there, `ghcr.io/skillcdn/skillcdn:<version>`, is pulled: on a commit between two releases the version of the tree, and on the commit that versions a release, whose image is built after it, the one before.
The registry is asked without a sign-in, so a pull request from a fork runs the test as `main` does.
`--from REF` names the image to move up from instead, one the host has or one to pull: for a host that does not reach the registry, or to move up from an older release.
Where the registry cannot be asked, the test fails at once with a sentence that says so and names `--from`.

`install` runs [`install.sh`](install.sh) from a copy of this directory, under a compose project of the run's name and on ports of its own: with `--image`, `--no-git-host`, `--private` and `--packs`.
It waits until the server is ready and reads a private pack with a token the admin API makes.
Then it runs the script a second time with the image under another name, as the files of a later release name another image: every other setting has to be as it was, the roles have to run the newly named image, and the pack has to read as before.

Neither covers packs published to the installation and the versions kept of them, the search by meaning, an installation with a git host, a bundle for a host without internet, or a move across more than one release.
The step back meets a newer schema only where a migration was added since the release before; between two releases without one it runs on the schema it knows.

## Rollout contract

Whatever rolls the image out must do this, in this order:

1. Run the new image with the `migrate` command to completion.
   A non-zero exit aborts the rollout.
   It brings the database's schema and the job queue's up to this build.
   An index of a large table is built while the old version keeps writing to it, which takes as long as reading the table twice; a run that is cut short is finished by the next one.
2. Roll `api` and `worker` to the new image.
   Old and new versions overlap, which is why migrations are backward compatible (see the rules in [`packages/db/README.md`](../packages/db/README.md)).
3. Gate traffic on `GET /readyz`, restart on `GET /healthz` failures, and send `SIGTERM` with a grace period before killing.
4. Roll back by redeploying the previous digest.
   Because migrations only expand, the previous version keeps working: a release runs on the database a later release of its minor, or of the next, has migrated ([what a release keeps](../docs/specs/stability.md#an-installation)).

[Upgrading an installation](upgrading.md) is the same for the compose bundle, with the backup that comes first.

`api` is stateless and scales horizontally behind any load balancer without session affinity; indexing in flight is handed back to the database on shutdown, so a replica may be stopped at any moment.
So may a `worker`: its running jobs go back to the queue, and the next worker takes them.

## Rules

The rules for changing `deploy/` and `.github/`, and the gotchas learned there, are in [`AGENTS.md`](AGENTS.md).
