# Spec: address scheme

- Status: **Beta.**
  An address that names a pack keeps naming it from one release to the next ([what a release keeps](stability.md)); a further git host is added beside the ones here and changes none of their addresses ([hosts whose namespaces nest](#hosts-whose-namespaces-nest)).
  What a ref may resolve to is decided in [ADR-0039](../adr/addresses.md).
- Implemented by: `packages/core` (`parseAddress`, `formatAddress`).
  Nothing else parses addresses.

An address identifies the pack an agent mounts: a repository, or a folder of it, at a ref ([the format](skill-repo.md)).
It is the path of the MCP endpoint URL, so the whole onboarding is one URL.

```
https://<service-host>/<git-host>/<owner>/<repo>[@<ref>][/<path>]

/gh/<owner>/<repo>                       default branch, latest commit
/gh/<owner>/<repo>@v1.2.0                a tag, a branch or a commit
/gh/<owner>/<repo>@main/skills/ads       a sub-path inside the repo
/gh/<owner>/<repo>/skills/ads            the same sub-path on the default branch
/gh/<owner>/<repo>@release/1.2:          a ref that contains "/"
/gh/<owner>/<repo>@release/1.2:skills    ... with a sub-path
/local/<owner>/<name>[/<path>]           a pack served from a machine by the skillcdn command
```

## Components

| Part | Meaning | Rules |
|---|---|---|
| `<host>` | Which host adapter serves the repo. | `gh` is GitHub, the only git host served; other values are reserved for further adapters ([hosts whose namespaces nest](#hosts-whose-namespaces-nest)). `local` is no git host: a pack served from a machine by the `skillcdn` command, or from a directory of a deployment ([served from a machine](#served-from-a-machine)). Lowercase only. |
| `<owner>`, `<repo>` | Repository coordinates on the host. | Validated against the host's naming rules before any network call. GitHub matches names case-insensitively, so the canonical form is lowercase. A trailing `.git` is rejected. On `local`, letters, digits, `.`, `_` and `-`, with no leading dot, kept and compared as written: a capital is another name. |
| `@<ref>` | Branch, tag or commit. Optional. | Omitted means the default branch. Must be a valid git ref name. A full 40-digit commit hash is *pinned*; everything else is *moving*. |
| `/<path>` | Directory inside the repo to mount. Optional. | Relative, never escapes the repo root. `.` and `..` segments, backslashes, empty segments (including a trailing slash) and control or invisible characters are rejected, not repaired. |

## Where the ref ends

Branch and tag names may contain `/`, so the grammar has to say where the ref stops:

1. The ref starts after the first `@` in the repository segment.
   Later `@` characters are literal (`@@scope/pkg@1.0.0:` names the tag `@scope/pkg@1.0.0`).
2. If a `:` follows, the ref ends at the first `:` and the path is everything after it.
   Git forbids `:` in ref names, so this is never ambiguous.
   It mirrors git's own `<rev>:<path>` syntax.
3. Otherwise the ref ends at the first `/`.

So `@main/skills/ads` and `@main:skills/ads` are the same address, and a ref with a slash always needs the terminator: `@release/1.2:` with no path, `@release/1.2:skills` with one.
Written without it, `@release/1.2` means the ref `release` and the path `1.2`; when that ref does not exist, the error message points at this rule.

Parsing never consults the repository.
An address means the same thing whatever refs exist, and its canonical form is computable offline.

## Encoding

- Segments are percent-decoded exactly once, as UTF-8.
  Malformed escapes and malformed UTF-8 are rejected.
- An encoded slash (`%2F`) or backslash (`%5C`) is rejected everywhere: intermediaries disagree on whether to decode it, so it would mean different things in different deployments.
- Encoded delimiters (`%40`, `%3A`) are equivalent to `@` and `:`.
- Refs and paths are case-sensitive and are not Unicode-normalized.
- The whole address is at most 2048 characters, a ref at most 255 and a path at most 1024.

## Canonical form

`formatAddress(parseAddress(x))` is the canonical form of `x`, and it parses back to the same address.
It lowercases the owner, the repo and a full commit hash, percent-encodes what a URL path requires, and uses the `:` terminator only when it is needed (a `/` in the ref, or a `:` in the path).

A fully qualified ref (`refs/tags/v1`, `heads/main`) is a valid ref name, read as the branch or tag it says it is, and the canonical form keeps it as written: folded into the short name, it would lose which of the two it named.

## Semantics

- **Connect the repository root by default.**
  One connection can browse different areas of work and read shared references.
  A sub-path remains a supported access boundary, not a different path notation.
- **Content paths are repository-root paths.**
  On `/gh/acme/library/marketing`, `load_skill` still takes `marketing/skills/ad-copy/SKILL.md`, and file reads retain that same prefix.
  Names and shortened directory aliases are not content identifiers.
  Paths outside the mount are rejected.
  Applicable ancestor rules are delivered only through skill-context pages, without allowing arbitrary file reads above the mount ([tools](tools.md)).
- **Pagination identifies one indexed view.**
  Cursors bind to the commit's snapshot and reading-rule version, mount and request.
  A changed snapshot or request requires restarting the page sequence.
- **Only what is the repository's own.**
  A ref name is a branch of the repository or, when it has no branch of that name, a tag of it.
  A commit hash is served only for a commit in the history of the default branch.
  A git host answers for more under a repository's name, such as the commits of its forks and the heads of pull requests made to it, and an address serves none of that: it is not found, like a ref that does not exist ([ADR-0039](../adr/addresses.md)).
  A commit elsewhere in the repository is addressed by the name of its branch or tag.
  A pinned commit is confirmed as the repository's own once and is not asked about again: after the history of the default branch is rewritten, an address pinned to a dropped commit is still served by a deployment that confirmed it before, and is not found at a deployment that never did.
- **Pinned** addresses (full commit hash) always serve the same content and may be cached indefinitely.
- **Moving** addresses resolve to a commit at request time.
  Resolution is cached briefly; a push ends it earlier where the deployment receives the git host's events ([permissions](permissions.md#events-of-the-git-host)).
- **An address is also what a person allows an AI app to read.**
  Over MCP an address is an OAuth protected resource, and an access token is good at exactly one canonical address, ref and path included ([permissions](permissions.md#tokens)).
- **A short commit hash** is accepted wherever the host resolves it to a commit of the default branch's history, when no branch or tag has that name, but it is a moving ref: a prefix that is unique today can become ambiguous later, so it is never cached as immutable.
- **Repository identity.**
  After the first resolution a repository is identified by the host's immutable numeric id.
  The `owner/repo` spelling is a lookup alias that is re-pointed after a rename or a transfer, so an index survives both and a recycled name never inherits another repository's index.
- The parser is pure and total: every input yields either a parsed address or a typed error.
  It never throws on hostile input and never touches the network.

## Served from a machine

`/local/<owner>/<name>` names a directory the `skillcdn` command serves from the machine it runs on, read as a working tree by the reading rules and served as a deployment would serve the repository, with no git host, no database and no network behind it ([ADR-0053](../adr/addresses.md)).
The `<owner>/<name>` are what the command was told to call the directory, else the name of the directory's parent and its own; a directory whose names the grammar does not allow is served under a name given to the command.
A ref is not served: a working tree is what it is, and `@<ref>` parses and is not found.
A local mount is verified: the person chose the directory, and its content is served in full under its license, with no provenance notice.

A deployment serves `local` addresses from one directory of its own, when it is configured with one ([ADR-0071](../adr/installation.md), [deploy](../../deploy/README.md#packs-from-a-directory-of-the-deployment)):
`/local/<owner>/<name>` serves the directory `<owner>/<name>` under it, read as a working tree by the reading rules and served, indexed and searched as a repository is, with the hash of its tree as its commit, which changes when a file does.
The names of the address are the names of those two folders as the directory lists them, letter for letter ([ADR-0198](../adr/installation.md)): the folder `Acme/Handbook` is the pack `/local/Acme/Handbook`, and no other spelling of it is, in another case or with a dot after a name, whatever the file system under the directory would open by it.
Such a spelling is a name that is nothing, as is a name whose folder is a link or a file.
The owner is the name of a directory: it has no page and no picture.
Such a pack is verified, its source is its page at the deployment, and the operator's lists take its address.
Without a configured directory, to MCP, the REST API and the pages a `local` address is a name that is nothing, in the same words as any other.
In `packages/core`, `GIT_HOST_KEYS` names the git hosts and `ADDRESS_HOST_KEYS` every host an address can name; `Address.host` is any of them, and what needs a git host narrows with `isGitHostAddress`.

## As a skill URI

Over the MCP skills extension, a file of a skill is named by the address without its ref: `skill://gh/<owner>/<repo>/<path>`, with the file's repository-root path, and `skill://gh/<owner>/<repo>/<name>/SKILL.md` for a root-level skill ([ADR-0024](../adr/skills.md)).
The ref stays with the connection, so the same URI names the same file at whatever commit the address serves.
The part after the scheme is an address without a ref, so this grammar decides what is a valid URI; `parseSkillUri` and `formatSkillUri` in `packages/core` implement it ([tools](tools.md#the-skills-extension)).
A pack served from a machine names its files the same way, `skill://local/<owner>/<name>/<path>`, which means something on that machine and nowhere else.

The same URI is how one pack names a file of another.
As the destination of a link in a served Markdown file it is a reference to that file ([format](skill-repo.md#markdown-references)), a skill's `SKILL.md` or any other file the pack serves, and the command reads it as written: `skillcdn skill skill://gh/<owner>/<repo>/<path>`.

## In a browser

The same URL answers people.
When the deployment serves the web UI, a `GET` or `HEAD` gets the explorer view of the address, rendered with what the address serves, unless its `Accept` header names what MCP speaks (`application/json` or `text/event-stream`); a browser asks for HTML and a link unfurler for anything or nothing, and both get the page.
Every other request on the path is MCP ([ADR-0009](../adr/web.md), [ADR-0011](../adr/web.md)).
Query parameters are not part of an address: `lang` selects the language of the UI, `skill`, `file` and `q` select a view, and none of them means anything to MCP.
Search engines may index the view of an address without a ref and the view of one of its skills; a page at a ref, a file and a search say `noindex`.

## One segment short: the page of an account

`/gh/<owner>`, without a repository, is not an address: nothing can be mounted there, and MCP answers `400`.
To a browser it is the page of that account ([ADR-0037](../adr/web.md), [REST](rest.md#get-apiv1ownersghownerpage)).
`parseOwnerPath` and `formatOwnerPath` in `packages/core` implement it with the owner rules of this grammar: a git host's key, then one owner segment that is valid for the host, lowercased where the host matches names case-insensitively, and nothing after it, not even a slash.
Only a git host has accounts.
`/local/<owner>` is no account's page and no address either: where the deployment serves packs from a directory of its own, a browser is shown the packs of that owner the request may read, and `404` where it may read none, a name that owns nothing included ([ADR-0168](../adr/installation.md), [REST](rest.md#get-apiv1packsownercursorlimit));
`localOwnerPath` and `localOwnerOfPath` in `packages/core` write and read the path.
The page is rendered on the server with what the host lists for everyone.
Search engines may index it once the account has something public to show, at its lowercased path, and the sitemap lists the pages of the accounts whose repositories it lists.

## Hosts whose namespaces nest

No such host is served yet.
The rule is written before one is, so that the addresses of `gh` and `local` can be kept as they are ([what a release keeps](stability.md)) whatever host comes next ([ADR-0206](../adr/addresses.md)).

`gh` and `local` name a pack by two segments, and nothing of that changes.
A host on which a repository lies under any number of groups, `group/subgroup/project`, gets a first segment of its own, and under it:

1. The repository is every segment from the one behind the host to the first `@`, or to the end where there is none: `/<host>/group/subgroup/project`.
2. A path stands behind a ref, so an address with a path always has the `@`: `/<host>/group/subgroup/project@main/docs`.
   The ref may be empty there, which is the default branch: `/<host>/group/subgroup/project@/docs`.
   It ends as it does everywhere ([where the ref ends](#where-the-ref-ends)).
3. A skill URI on such a host keeps the `@` with the empty ref, `skill://<host>/group/subgroup/project@/<path>`, since nothing else says where the repository ends.

Parsing still never consults the host: without the `@` no segment is a path, and the canonical form is computable offline.

## Open questions

- On a host whose namespaces nest, the page of a group and the address of a repository can be written with the same segments; which of the two a browser is shown is decided with the first adapter for such a host.

- Commit hashes longer than 40 digits (SHA-256 repositories) are treated as ref names until a host adapter supports them.
