# Gotchas of apps/server

What was learned in this workspace the hard way, beside its rules in [`AGENTS.md`](AGENTS.md), which says when to read this page.
Add to it what you learn the same way.

- Integration tests in one file share a database, and the system is built to reuse what it knows: a repository is its host id, a commit is indexed once, a body is stored once per hash, a default branch is cached.
  A test that needs fresh state gives `createFixtureHost` a variant and addresses that variant's commit explicitly, and adds files of its own when it needs something to be fetched.
  What a request leaves behind outlives its test as well: the default branch of a repository stays where the last variant put it for as long as a ref is believed, a note that a name is nothing (`missing_repos`) answers the next test's question about that name, and what a fixture person made is still theirs.
  So a test that looks at a commit has a repository of its own, a test that counts questions to the host clears the notes first, and a test of what a person holds makes a person of its own.
- `snapshots.close()` aborts indexing and refuses new work; tests that only want to wait use `snapshots.idle()`.
- A write the server does not wait for lands after its response: the note that a grant or a session was used, as much as an index a request started.
  A test that reads such a thing back asks until it is there (`vi.waitFor`), never once.
  On the machine a test is written on the write usually wins the race; on CI the read came first, and the run failed.
- The crawler that draws a link's preview card sends `Accept: */*` or no `Accept` at all, never `text/html`.
  An address answers the page to any GET or HEAD that does not name what MCP speaks (`wantsHtml`); a rule that waited for `text/html` gave every unfurler the protocol's 405 and no card.
- A test of reads during indexing must hold only the indexer's tree request until the read assertions finish.
  Releasing a shared tree gate first lets the indexer race ahead and changes which read path is exercised.
- A commit is indexed once, and what its index holds is decided then.
  A change that would make an index come out differently (what is served, what is searched, how a document is summarized) needs `INDEX_VERSION` in `packages/indexer/src/build-index.ts` bumped in the same commit, with a changeset for the indexer; commits indexed under the older version are then rebuilt when next asked for.
  Without the bump, a deployment keeps serving what the old rules produced.

- The MCP SDK's handler gives the server factory a `Request` of its own making, not the object passed to `fetch`.
  Nothing can be handed to the factory by object identity: a `WeakMap` keyed by the request never matches.
  What the route resolved travels under a key the route makes up, in a header it sets itself and deletes afterwards (`http/app.ts`).
- A cache of "nothing by that name" that everyone reads is a side channel the moment a repository's own people can fill it: their visits made a stranger's first question about the name come back faster than a question about a name that is nothing, which says the repository exists and is in use.
  The memory of names that are nothing to the public is written only by requests from nobody in particular, a person's misses are kept for that person, in the process, and a no about a person is never stored in the database: the one table of names that are nothing (`missing_repos`) holds what requests from nobody found out, and nothing else.
  A request from nobody does not join a person's question that is out at the same moment either: it would not leave its note, and its next question would be slower for a name somebody uses (`#publicly` keeps the two apart).
  A test counts what the host is asked for both kinds of name (`auth.int.test.ts`, "answers an outsider after the same work").
- The authorization endpoint never answers a wrong request with a redirect to the client: registration is open to anyone, so that would make it a forwarder to any URL.
  And a redirect URI of an app's own scheme may write anything after the scheme, a well-known host included; what the consent page names as the recipient is the scheme.
  A scheme that is not `https` is not always an app's, either: some are a browser's, which opens the web page the link writes after the scheme, so the answer lands on a site while the page said an app.
  Those that are known are refused (`BROWSER_SCHEMES` in `auth/oauth/redirects.ts`), as are the schemes a web page can take the links of for itself (`WEB_HANDLER_SCHEMES` and `web+`), and the consent page shows a link of an app's own whole beside its scheme for the ones nobody listed.
- Clients do not agree on what makes a server one that wants a sign-in.
  Some wait for a `401`.
  Others look for the OAuth documents before they connect, at the well-known paths of the server's URL and then of the root of its origin, and sign in when they find one, even at a server that answers them without a credential.
  So a public address must have none of it: no challenge whatever it is sent, no protected resource metadata, and no authorization server metadata at the root of the origin, which is why the issuer has a path (`oauth.int.test.ts`, "shows no sign of signing in").
- Removing dot segments can turn a path into another site's host (`/.//host` reads as `//host`).
  A value that goes into a `Location` header is checked as it will be read, after parsing, not as it was written (`safeReturnTo`).
- Harnesses with a clock of their own share a database with harnesses on the system's time.
  A row one of them wrote "in the future" is read by the others, so whatever decides freshness by age must treat a negative age as not fresh (`Permissions.readable`, and every age `MountService` compares with a time, through `#ageOf`: of a repository, a ref or a note, whether it is fresh or stands in while the host cannot be asked); a real deployment has the same case when replicas' clocks differ.
- What the database remembers as public may no longer be: an anonymous look cannot tell a repository that went private from one that was deleted, and nobody may have looked since.
  Anything that shows repositories to everyone confirms with the host first (`MountService.publicRepository`), as the page of an account does, and compares the repository the host names with the one it holds: a name is given again to a new repository when the old one is deleted, and the row of the old one stays public in the database.
- Reading a mount starts indexing it: `SnapshotService.serving`, which every read of the reader goes through, makes and claims the commit's snapshot.
  A path that must start nothing, a crawler's look at a page (ADR-0074) or its request to the REST API (ADR-0144), marks the mount `startsIndexing: false`; skipping `startIndexing` alone still indexes.
  Such a mount is also searched by words alone: its index store is made without vectors, and the reader asks no model of one.
- The `commit` of a REST mount is the commit served, which is the one before while a ref's newest commit is not ready (ADR-0068); the newest is then in `newest`.
  A test of what an address resolves to compares `newest?.commit ?? commit`: one that compared `commit` after a push passed while the commit before was still being indexed, and failed on CI when it was not.
- Some file systems keep a file's time in whole seconds: the bind mount of a container runtime on a desktop, SMB, some NFS.
  A time set to the millisecond reads back as its second (`1797166509412` as `1797166509000`), so where times written down are compared with times read, a time read without milliseconds is compared in whole seconds (`sameFileTime` in `publish/store.ts`).
  Compared to the millisecond, no manifest was believed on such a mount, and every published pack read as one that came by other means.
- A file system may open one folder by several spellings: the ones of Windows and macOS tell no case apart, CI's does, and through Node a dot after a name is its own name on all three.
  A pack is the folder the directory lists under exactly its names ([ADR-0198](../../docs/adr/installation.md)), so nothing asks a path whether a pack is there: `packFolder` in `directory/pack-folder.ts` does.
  A test of names asserts what holds on both kinds, and where they differ asks the directory which it is on (`existsSync` of the other spelling, as `pack-names.int.test.ts` does).

- `pnpm dev` runs the compiled output.
  If types look stale across packages, the root `dev:tsc` watcher is not running.
