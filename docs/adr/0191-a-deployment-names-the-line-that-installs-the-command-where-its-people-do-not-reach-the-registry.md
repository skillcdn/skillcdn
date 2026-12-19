# ADR-0191: A deployment names the line that installs the command, where its people do not reach the registry

- Status: Accepted
- Date: 2026-12-19
- Adds to [ADR-0075](0075-a-search-across-the-packs-has-a-page-per-term-that-search-engines-may-list.md) (what the pages are told of a deployment) and to [ADR-0115](0115-a-bundle-carries-what-its-maker-adds-under-the-same-digests.md) (an installation without internet)

## Context

The pages tell an agent how to get the `skillcdn` command in four places: the connect guide of a pack, where an agent sets a project up by itself, and the token pages of an account, in the message for the agent and in the commands to run by hand. Each says `npm install -g @skillcdn/cli`.

That line reaches the public registry. An installation in a closed network does not: its people carry the command in as a folder, or install it from a registry inside the network ([the self-hosting guide](../../deploy/README.md#an-installation-without-internet)). There a person who passes the page's message on gives their agent a first command that fails, and the agent spends its turn looking for another way.

Reading a pack over MCP needs no command, and the pages offer that way first. The command is needed for what only it does: `skillcdn use`, `skillcdn login` and `skillcdn publish`.

## Decision

1. **`CLI_INSTALL` is the line that installs the command in a deployment.** One line of at most 200 characters, with no control character and no space around it. Unset, the pages say `npm install -g @skillcdn/cli`, as before.
2. **The pages say that line wherever they said the registry's**: in the message of the connect guide, in the messages of the token pages, and in the commands by hand. The sentences around it are unchanged; the line stands where the registry's stood.
3. **It reaches the pages as the other facts of a deployment do** (ADR-0075): a tag in the head of every page, `skillcdn-cli-install`, which `FEATURE_META_NAMES` of `@skillcdn/core` names, and a field of what the render module is given, so that the browser hydrates what the server rendered. A deployment that names a line has its pages rendered per request, as with any other of those facts.
4. **The line is the operator's, and is said as text.** It is configuration, written by whoever runs the deployment, and the pages show it escaped, in a sentence and in a block to copy. The pages take a line that is not one line within the bound for nothing and say the registry's.

## Consequences

- An installation without the registry says what works there: the line of its own registry (`npm install -g @skillcdn/cli --registry https://npm.intra.example`), a line that installs from where the folder was carried to, or, where every machine has the command already, a line that only shows it is there (`skillcdn --version`).
- The setting replaces the line and cannot leave the step out: the sentences count on a first command. A deployment whose machines all have the command names a line that does no harm.
- What the command itself prints is unchanged: the sentence of `skillcdn use` and the guides of the documentation still name the public registry where they name a way to run the command without installing it.
- **Rejected:**
  - serving the command from the deployment, as an archive under its own address: the command is seven packages and what they depend on, so an archive a machine without a registry can install is a bundle to build and keep for every release, which the guide's folder already is without the server's part;
  - leaving the line out with a setting: every sentence that names it would need a second form in each language, for a case a harmless line covers;
  - a list of ways the page offers side by side: the person passing a message on does not know which their network admits; whoever runs the deployment does.
