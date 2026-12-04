# ADR-0140: The address scheme and the REST contracts have entry points that load only what they need

- Status: Accepted; `@skillcdn/core/address` (point 1) also exports the check of the characters no part of an address may hold, by [ADR-0142](0142-the-line-an-agent-is-given-to-run-has-an-entry-point-of-its-own.md)
- Date: 2026-12-01
- Builds on [ADR-0056](0056-the-rest-api-has-a-client-and-the-command-reads-a-deployment-through-it.md) (the REST API has a client) and [ADR-0110](0110-the-reads-of-the-command-are-a-library-for-other-commands.md) (the reads of the command are a library). Concerns [ADR-0047](0047-the-console-is-a-separate-repository-built-on-the-published-packages.md) (the console is built on the published packages).

## Context

Importing `@skillcdn/core` takes about a quarter of a second, and a command that starts once per step of an agent pays it on every run, though it may only parse addresses and check answers of the REST API. A CPU profile of the import puts the time in loading modules, not in running them: 241 modules are resolved, read and compiled, 104 of zod (64 of them its locales, which the full and the mini build both load), 72 of yaml (CommonJS, each file looked up on its own) and 63 of the package. Building the schemas at the top of their modules comes to about 15 ms. The cost is what one entry point imports, not what its modules do.

## Decision

1. **`@skillcdn/core/address` is the address scheme alone:** addresses and the page of an account, repository paths, git refs, skill URIs and `Result`. It loads neither zod nor yaml.
2. **`@skillcdn/core/rest` is the contracts of the REST API:** its routes, the schemas of what it answers and is sent (`rest/contracts.ts`, `rest/account.ts`, `rest/legal.ts`, `rest/showcase.ts`) and their types. It loads the mini build of zod, which the schemas are made of, and neither the full build nor yaml. The bodies made from a reader's answers, the results read back from them and the paths of the pages stay in the main entry point.
3. **Both are parts of the main entry point**, which exports everything as before: the same names from the same modules, so a value from either is the same value and a program may import from both. A public name of a module they stand for is exported by them too. Tests hold both rules, and that each loads only what point 1 or 2 says.
4. **The workspace uses them where its start gains:** `@skillcdn/client` imports from them, and `skillcdn --version` prints the version before the command is loaded.

## Consequences

- **Measured** on Windows 11, median of 21 runs, the import alone on Node.js 22.11 and 24.22: `@skillcdn/core` 270 and 186 ms; `@skillcdn/core/address` 15 and 10 ms; `@skillcdn/core/rest` 106 and 103 ms; `@skillcdn/client` 294 and 184 ms before, 114 and 104 ms after. `skillcdn --version`, the whole process, 559 and 415 ms before, 72 and 65 ms after, where an empty process takes about 50 ms. The main entry point, the command's other commands and the library of `@skillcdn/cli` take what they took.
- **A program that starts often imports the narrow entry points**, and what else it needs of the main one only on the way that needs it: the reads of `@skillcdn/cli` and the renderers load the whole package, yaml with it.
- **The modules of the address scheme import nothing that loads zod or yaml**, and those of the REST contracts nothing that loads yaml or the full build of zod. A change that needs more belongs to the main entry point alone.
- **Rejected:**
  - building the schemas on first use: about 15 ms of the time, and a schema made on use is a function where a program holds a value;
  - an entry point for every module: deep imports by another name, every move of a file a break;
  - a bundle of the package with its dependencies: a build step of its own, and the code of zod and yaml shipped as ours;
  - loading yaml when front-matter is first parsed: the parse is synchronous, and a browser loads no module synchronously.
