# Working in apps/server

For whoever changes this workspace: read the root [`AGENTS.md`](../../AGENTS.md) first. This workspace is the composition root: it wires ports to adapters and exposes the product over HTTP.

## Rules

- **Wiring here, logic elsewhere.** Domain rules belong in `@skillcdn/core`, SQL in `@skillcdn/db`, GitHub calls in `@skillcdn/github`. If a handler grows domain logic, move it down.
- **`src/config/` is the only reader of `process.env`** (lint enforces it). A new variable means: schema in the config module, an entry in `.env.example`, and a row in the table in `deploy/README.md`, all in the same change. Every tunable has a safe generic default; production values are never committed.
- **`api` is stateless.** No in-memory state that affects correctness, no sticky sessions, MCP transport in stateless mode. Sessions, grants and the git host's answers about people live in the database. An in-process cache is an optimization only, bounded, and keyed per repo and commit, never per user. The one thing remembered per person is a refusal: that a name was nothing to everyone and to them, for as long as an answer is believed. Nothing a person may see is ever held per person.
- **Every handler runs in this order:** validate input with a schema, check permission, then do the work. Responses for private content are `Cache-Control: private, no-store`. Unknown and forbidden repos produce the same response, after the same work, whoever else uses the name (`MountService.resolve`): ask the git host as the person before reading anything private, and never let a request read state that another caller's request wrote about a name, except that the name is a public repository, which is what the host tells everyone. A route that names repositories to everyone (a list, a card, a picture) resolves without a viewer, and shows nothing it cannot confirm is public now.
- **Tokens stop at the edge.** A session cookie or an access token is turned into a user by the route that received it, and nothing further in gets the credential. The git host's token of a person is read in `auth/credentials.ts` only, and handed only to the host adapter, only to ask.
- **An event of the git host ends what is remembered and establishes nothing** (ADR-0038). Never write down what a delivery says as a fact: make the fact due, forget the answer, and let the next request ask the host. Closing is the one exception: a repository said to be private or gone, a person said to have revoked the app. Whatever an event ends must end in the database, where every replica reads it.
- **A request that changes something for a person** checks that it comes from the deployment's own pages (`origin`), in addition to the session.
- **Errors are mapped at the edge.** Never forward an upstream error body, a stack trace or a token-bearing URL to a client.
- **Indexing is idempotent and interruptible.** A commit is claimed through its snapshot row and indexed once (ADR-0007); a claim that is interrupted is handed back, and the next request claims it again. Nothing assumes it runs exactly once.
- **Roles load their own weight.** Import role-specific heavy dependencies inside the role module so `migrate` does not pay for the HTTP stack.
- **Shutdown is part of the feature.** Anything long-running registers with the shutdown path, and tests cover it.
- **Logging:** structured logger only. Include the request id where there is a request, and the repository, commit and account id where the work is about a mount. Never log tokens, authorization headers or file content.
- **No business logic.** Limits and capabilities come from the `Entitlements` port and usage goes to `UsageSink`; never branch on plan names.

## Gotchas

What was learned here the hard way is in [`gotchas.md`](gotchas.md). Read it before you write an integration test, and when a test, a client or a redirect behaves as the code does not explain; add to it what you learn the same way.
