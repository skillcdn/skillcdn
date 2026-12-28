# Spec: what a release keeps

- Status: **In force from 0.9.0**, the first beta release, for every release whose major is 0.
- Decided in [ADR-0205](../adr/packages.md), on the version rule of [ADR-0058](../adr/packages.md).
  Held by the tests and the checks named under [how it is held](#how-it-is-held).

SkillCDN is in beta.
To whoever connects an agent, writes a pack, calls the API or runs an installation, that means three things:

1. Moving to the next release breaks nothing they use.
2. What is going to change is said a release ahead, and the way it was keeps working meanwhile.
3. An installation that moved to a release can move back to the one before.

This page says what that covers, how something covered is changed, and what stays free to change.
Version 1.0.0 comes when the specifications are declared stable; from then on major, minor and patch mean what semantic versioning says.

## What a version number says

Everything is released at one version: the packages on npm, the image, and the documentation of that release ([ADR-0058](../adr/packages.md)).
There is no pre-release suffix: `0.9.0` is a beta release, and `latest`, on npm and on the image, names the newest one.

| Step | Example | What it may do to something covered |
|---|---|---|
| Patch | `0.9.1` to `0.9.2` | Nothing. It mends and it adds, and can be installed without reading the changelog. |
| Minor | `0.9.2` to `0.10.0` | It may take away what a release of the minor before announced ([changing something covered](#changing-something-covered)), and nothing else. |

An addition is never a change in this sense, and each surface below says what counts as one.
So a program is written to pass over what it does not know: a field of an answer, a key of a file, a line printed for a person.

## What is covered

### Addresses

An address that names a pack keeps naming it: the grammar of [addresses](address.md), where the ref ends, the encoding and the canonical form, and the same address as the path of the MCP endpoint, of the REST routes, of the page and of a `skill://` URI.
A further git host is a further first segment and changes no address that exists ([hosts whose namespaces nest](address.md#hosts-whose-namespaces-nest)).

### What an agent gets over MCP

Of [the tools](tools.md): their names; the name, the type and the meaning of each input, and which inputs are required; that a result is text; and of the skills extension its methods and the URIs it answers by.
A new tool, a new optional input and a new method are additions.

The words are not covered: the description of a tool or of an input, the instructions of a connection, the text of a result and the sentence of an error are written for a model, and change whenever a model does better with other words.
A program reads a pack through the REST API, never by taking a tool's text apart.

### The REST API

Under `/api/v1`, of [the REST API](rest.md): the routes and their methods, the parameters and what they mean, the fields of an answer with their types, and the status and the `code` of an error.
A new route, a new optional parameter, a new field of an answer and a code for a condition that did not exist are additions.
The admin API of an installation, under `/admin/v1`, is kept the same way.

### The SkillCDN Format

A repository that is a pack stays one, and what its author wrote keeps its meaning: the keys of `SKILLCDN.md` and of a skill's front-matter, which folders are skills and which are documents, how a link is resolved and which files are served for it ([the format](skill-repo.md)).
A new optional key is an addition.

What is worked out where the author said nothing is not covered: the title and the description of a document that names none, the license read from a text, the order of a search.
Those are read better from one release to the next, and an index is made again when they are.
`skillcdn check` may find more in a later release than in an earlier one; a pack that passed keeps passing through the patches of a minor.

### The `skillcdn` command

Of [the command](../../packages/cli/README.md): its commands, their options and what they mean, the exit codes, the variables it reads, the files `.skillcdn.json` and the credentials file, and what `--json` prints, which is kept as the REST answer it is.
What is printed for a person is not covered, and neither is a line on standard error.

### An installation

Of [self-hosting](../../deploy/README.md):

- The names and the meanings of the environment variables.
  A new variable has a default under which the installation behaves as it did.
- The roles of the image (`api`, `worker`, `migrate`, `check`, `purge`), their exit codes, and the routes `GET /healthz` and `GET /readyz`.
- **Moving up.**
  An installation at any release since 0.9.0 moves to a later one by running `migrate` of the new release and then its roles; one installed with the script runs the script of the new release.
  An installation that passes over a minor reads the changelog of the one it passed over: what that minor announced is gone in the next.
- **Moving back.**
  An installation that moved up runs the release it ran before, of the same minor or of the minor before, on the database as it now is: a migration adds and never takes away what such a release uses.
  What the later release wrote and the earlier one does not know is left as it is.
- What an installation holds stays: its people, their tokens and connections, the packs of its directory and who may read them, its audit record.
  An index is made from git and may be made again by any release, which costs time and no data.

[Upgrading an installation](../../deploy/upgrading.md) is the procedure, with the backup that comes first.

## Changing something covered

Something covered is taken away, renamed or given another meaning in three steps.

1. **A release announces it.**
   Its changelog entry begins with `Deprecated:` and says what goes, what takes its place and in which release it goes; the page that describes the thing says the same where it describes it.
   Where the thing can say so itself it does: the command prints a line on standard error, the server writes one to its log at start.
2. **Both ways work** in that release and in every later release of its minor.
3. **A minor takes it away**, the next one at the earliest.
   Its changelog entry begins with `Breaking:` and says what to do.

Three things come sooner than that.

- **A mend of a fault** through which someone could read or do what was not theirs to, or could keep an installation from serving, is released at once, in a patch where that is the next release.
  Its changelog entry says what is different for someone who relied on how it was.
- **What is forced from outside**: a git host that ends a route, or a revision of the MCP specification that the hosts move to.
  It is announced as soon as it is known.
- **What a page marks as experimental** is not covered until the mark is gone.

## What is not covered

- The words written for a model or for a person, as said above, and the order and the scores of a search.
- The numbers a deployment sets or that are measured to be changed: bounds, budgets, page sizes, limits per client.
  A bound that a pack's author has to keep to is part of the format and is covered.
- The pages of the web UI: their addresses other than those of a pack and of the documentation, their looks and their words.
- What the packages export to a program that imports them.
  A minor may change an export, and its changelog entry begins with `Breaking:` ([ADR-0058](../adr/packages.md)); such a program depends on the minor, which a caret does while the major is 0.
- The tables of the database, the job queue and whatever else an installation keeps for itself: they are reached through the admin API and the roles.
- How the hosted service is run.
  This page is about the software; an operator says what they promise of their deployment.

## How it is held

- The names an agent, a program and an operator go by are written down, one a line, in `surface/` of the workspace that declares them: the address rules, the tools and their inputs, the routes, fields and error codes of the REST API, the keys of the format, the commands, options and exit codes, the settings and the roles of the image.
  A test prints each from what the code declares and fails where the two differ, so a change of a record is a change of something covered, seen in review, and its commit carries the changelog entry the steps above ask for.
- The checks of the repository move an installation from the release before to the commit at hand and back, with a pack in it, and run the installation script.
- A release is published only from a commit whose checks passed ([ADR-0207](../adr/deploy.md)).

## Where it is said, and where to ask

- **What changed** in a release, for the packages and the image alike, is in [the changelog](../../CHANGELOG.md), newest first; every entry that takes something away begins with `Breaking:`, and every announcement of one with `Deprecated:`.
- **Fixes** go into the newest release, and an installation gets them by moving to it.
  No older release is mended.
- **A question** about using SkillCDN is asked in the help channels of [the community's chat](https://discord.gg/uJ5BQ89pqD) or by mail to [hi@skillcdn.ai](mailto:hi@skillcdn.ai), in English or in Korean.
- **A defect** is reported as [an issue](https://github.com/skillcdn/skillcdn/issues), and anything that touches security privately, as [SECURITY.md](../../SECURITY.md) says.
  [Getting help](../../SUPPORT.md) says what to bring.
