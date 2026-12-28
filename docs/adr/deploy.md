# Decisions: deploy

The deployable and what its operator is given: one image with several roles, PostgreSQL as the only stateful service, the inference servers beside the image, the image of a release and how an installation is made from it, what the server says it was built as, and the limits per client.
How these pages are kept is in [README.md](README.md).

## ADR-0003: One server workspace builds one image, and the container command selects the role

There is one server workspace, `apps/server`, and one container image, and the command a container is started with selects the role it runs.
A role loads what it needs when it starts, so that one role does not pay for another, and applying migrations is a role of its own, run to its end before the others roll.
Shared logic stays in `apps/server` until a second consumer needs it as a package.
Why: the hosted service and a self-hosted installation must run the same build, and the roles share almost all of their code.
Rejected: an app or an image for each role, since two artifacts can drift apart and what they share would have to be a package from the first day.
Spec: [runtime.md](../architecture/runtime.md), "Runtime: one image, several roles"; [deploy/README.md](../../deploy/README.md), "Rollout contract".

## ADR-0004: PostgreSQL is the only stateful service the product requires

Everything a deployment keeps in a service is in PostgreSQL: the index with its full-text search, what is remembered of permissions, the job queue, the bodies of files and the vectors of the search by meaning.
Data access is Drizzle on the `pg` driver and stays inside `packages/db`; migrations are generated SQL files, reviewed and committed, applied by the `migrate` role, and each works with the code of the release before it.
File bodies sit behind the blob-store port of `core`, where a store on S3-compatible storage is planned, and one module of `db` knows the queue's library, so either can leave the database without touching its callers.
Integration tests run against a real PostgreSQL.
Why: every further service is one more thing a self-hosted installation runs, and one more way for it to differ from the hosted service.
Rejected: a search engine, a queue broker or a cache of their own, operational weight for capacity nothing has asked for.
Spec: [data.md](../architecture/data.md), "Data and storage"; [stack.md](../architecture/stack.md), "Stack"; [packages/db/AGENTS.md](../../packages/db/AGENTS.md), "Rules".

## ADR-0065: The search by meaning runs on open-weight models a deployment serves beside the image

A deployment embeds and reranks with open-weight models under a permissive license, on inference servers it runs itself beside the image, as a person does on their machine for the command: no text of a pack goes to a model anyone else operates.
The `Embedder` and `Reranker` ports of `core` are implemented over the two HTTP shapes inference servers share and know no server by name; the reranker may be absent from a deployment.
A model's dimensions and the instruction in front of a query are configuration and the vectors are keyed by the model, so a change of model is configuration and a backfill, never a change of schema.
The model files are not in the image, and which models are recommended, as profiles, is decided in ADR-0067.
Why: the text of a private pack must not leave the deployment to be embedded, and a self-hosted deployment and the hosted service should answer the same pack alike.
Rejected: hosted embedding APIs, even for public packs, two code paths for one answer; the weights inside the image, which every installation that searches by words alone would carry; models under non-commercial licenses, however they score.
Spec: [deploy/README.md](../../deploy/README.md), "The inference server and the model profiles" and "Environment contract"; [extension-points.md](../architecture/extension-points.md), "Extension points".

## ADR-0067: The model profiles share one embedder and differ in the reranker, as a dated recommendation

The deployment documentation names the models as two profiles that share the embedder and differ in the reranker, so moving between them changes the reranker's settings and no vector.
Alternatives that suit some packs or hosts better are named beside them, and a larger embedder is none of them.
Candidates are judged on the evaluation sets, by quality in English and in Korean first, then across other languages, and must carry a license that lets anyone run them.
What is named is a recommendation with its date: a deployment measures its own packs with the same command before it changes a model, and which profile the hosted service runs is not written here.
Why: the reranker is what lifts a search over packs in several languages or full of codes, and the measurements are one machine's over invented packs, enough to rank candidates and not to promise a deployment its numbers.
Rejected: the larger embedder as the better profile, since it measures equal to the small one at several times the embedding time.
Spec: [deploy/README.md](../../deploy/README.md), "The inference server and the model profiles"; [the evaluation sets](../../apps/server/fixtures/retrieval/README.md), "What the models measured".

## ADR-0087, ADR-0116: The release workflow publishes the image of each release, built on a runner of each platform

When the packages of a release are published, the same workflow builds the image from their commit and pushes it to the container registry of the repository's own host, under the version the packages share and as `latest`, with the token of its job and no stored secret.
Each platform is built on a hosted runner of that platform and pushed without a name, and a job of its own names both together, so a tag never means one platform.
Every run makes what the release its commit is of still lacks, from the commit of that release: tags, image and page on the git host; a version the registry has is never built again.
The server workspace is versioned with the packages and never published (ADR-0208), and a deployment may still pin a green commit and build the image itself; how an installation is made from the image is decided in ADR-0115.
Why: trying the product should not take a clone and a toolchain; a build under emulation is the one part of a release that runs on something other than what it is for, and a job with one chance leaves a failed release without its image.
Rejected: an image for every commit of `main`, one deployment's cadence where a self-hoster wants releases; running a failed image job again by hand, which waits for someone to notice.
Spec: [deploy/README.md](../../deploy/README.md), "Building a release"; [stack.md](../architecture/stack.md), "Delivery".

## ADR-0207: A release is published only from a commit whose checks passed

The release workflow still starts on every push to `main`, and before it packs and publishes it waits for the run of the checks on the same commit and goes on only when that run passed.
Opening the version pull request waits for nothing.
Why: the two workflows ran side by side, so a release could be on the registry before the tests of its commit had ended, or after they had failed.
Rejected: starting the release from the end of the checks' run, which runs the workflow as of the default branch and not of the commit, so that every job would have to be told which commit it is of;
the checks as a job of the release workflow, which runs them twice on every push; a rule of the repository that lets only checked commits reach `main`, a setting that a fork does not carry and that the maintainers' direct pushes would pass by.
Spec: [deploy/README.md](../../deploy/README.md), "Building a release".

## ADR-0115: One script makes an installation, offline from a bundle that also carries what its maker adds

`install.sh` installs the compose bundle on one host: it writes the settings with secrets of its own making, brings the bundle up on the image of the release its files are of and, run again, keeps every setting and every overlay it turned on.
Without internet it installs from a directory that `bundle.sh` filled where there is internet, with the images, the files of `deploy/`, the model files asked for and the digest of every file: it checks each file and pulls nothing.
A bundle also carries what its maker adds, packs, images, compose overlays and files, under the same digests, and the script never replaces a pack the host already has.
A bundle carries no settings and no secret, and neither script takes a secret as an argument.
Why: installing should be one script on a host with docker, and whoever makes installations for others would otherwise fork the compose file, the script and the digests and follow every release by hand.
Rejected: an installer fetched from a URL and piped into a shell, since the script must travel with the files it runs; manifests for a cluster, since what orchestrates more than one host is the operator's.
Spec: [deploy/README.md](../../deploy/README.md), "Installing with the script" and "An installation without internet"; [deploy/AGENTS.md](../../deploy/AGENTS.md), "Rules".

## ADR-0162: What is built from and run is named by its digest, and the release workflow attests its image

The base image is named once in the Dockerfile, by its full version and its digest, and every image a compose file runs by its digest; Dependabot proposes the newer ones.
The install script writes the image it pulled into the settings by its digest, or by its name where a bundle carried it, so an installation moves to another image only when the script is run again, which with the files of a newer release takes that release's image.
The job that names the image of a release attests its digest with the short-lived identity of that job and no key, a run attests only what it built, and `--verify` makes either script take only an image so attested.
Why: a tag means whatever its registry says on the day of a pull, so a restart can run another image than the one installed, and without a signed statement nobody can check that an image is the one the workflow built.
Rejected: a signing key of our own, one to keep, rotate and lose; attesting in a later run or by hand, which vouches for whatever stands under a name; verifying at every installation, since most hosts have neither tool.
Spec: [deploy/README.md](../../deploy/README.md), "Build and run locally", "Installing with the script" and "Verifying a release"; [deploy/AGENTS.md](../../deploy/AGENTS.md), "Rules".

## ADR-0133, ADR-0134: The server says what it was built as: a release, or the packages' version and the commit

The server says what it was built as to whoever asks: as the version of the MCP server info, at every address and at the root, and in the user agent of the calls it makes.
The build of the image works it out and writes it into a file the image names: the version the release workflow passes, and otherwise the version of the packages in the tree with the commit of the checkout after a `+`, which marks it as no release.
The commit is read without git, from the few files of `.git` that `.dockerignore` lets into the build context, and none of them enters the image.
A deployment may name a version of its own in `SERVER_VERSION`; a server run from source says no release, and a value that is no version fails the build or stops the server at start.
Why: which release a deployment runs should be read from outside with one request, and a deployment that builds its own image would otherwise pass an argument at every build or say nothing.
Rejected: the packages' version alone, since a commit after a release would pass for it; all of `.git` in the build, a history and settings that may hold a credential; a route of its own, where the server info is the protocol's place for a version.
Spec: [deploy/README.md](../../deploy/README.md), "Environment contract" and "Building a release"; [tools.md](../specs/tools.md), "Connection and prompt".

## ADR-0165: Each `api` process limits what one client may make it work for, a floor under what is in front

Each `api` process counts, per bucket and client and in its own memory, the few kinds of request that make the deployment work for anyone who asks; reading what is indexed is not counted, and neither is what the deployment does for everyone.
A client is the person a session or a token names, and otherwise the address resolved behind the trusted proxies.
A request past the count is refused and told when to ask again, before anything about a name is looked up, so the refusal says nothing of whether a private repository exists; a search the words can answer and a read an older index can answer get that answer instead.
`RATE_LIMITS` sets the counts or turns them off; the buckets of the admin API, of publishing and of signing in with a password are decided in ADR-0169, ADR-0173 and ADR-0171.
Why: a deployment with nothing in front, which is what the bundle brings up, lets a request from nobody use up for everyone what only a total bounds; counted in memory it is a floor, never a reason to take the limits in front away.
Rejected: counting in the database, a write for every counted request to make a floor exact; a limit on every request per address, which cuts off the people behind an app's address for reads that cost nothing.
Spec: [rest.md](../specs/rest.md), "Limits per client"; [deploy/README.md](../../deploy/README.md), "Environment contract" and "Behind a reverse proxy".
