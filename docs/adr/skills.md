# Decisions: skills

How a skill reaches an agent: the skills extension of MCP, the document a skill is served as, and what that document leaves out.
The tools, the connection and the REST API are in [serving.md](serving.md).
How these pages are kept is in [README.md](README.md).

## ADR-0024: Skills travel through the MCP skills extension, and the tools discover

A mount declares the extension `io.modelcontextprotocol/skills` and serves its skills through it, from the same index and under the same publication policy and limits as the tools.
A file's URI mirrors the address without its ref: the URI names the file, the address names the commit, and the digest in the listing binds the two.
The tools stay, as discovery and as the whole surface for a host without the extension, under names that say what they act on.
Identical copies of a skill are listed once, and skills under hidden directories only when the repository has no visible skill; every declared skill stays loadable by its exact path.
The names, schemas and URIs of this surface change by addition unless a decision defines a breaking transition.
Why: to a host that implements the extension, a server that offers skills only through tools of its own offers none; such a host verifies each file against its digest and binds the user's approval to that content.
Rejected: a URI that carries the commit, since a host that keys identity on the URI sees a new skill at every push; dropping the tools, since search and browsing are what a partial listing cannot give.
Spec: [tools.md](../specs/tools.md), "The skills extension"; [address.md](../specs/address.md), "As a skill URI"; [skill-repo.md](../specs/skill-repo.md), "What the skills extension serves".

## ADR-0025: A skill is served as a plain Agent Skills document, assembled from its sources, digested as served

`load_skill` and the extension serve one text: the source's front matter without the `skillcdn` key, a line that names the sources, the rules of the manifests above the skill, its body and the files it includes; any other file is served as the repository has it.
Digests and sizes are computed over what is served, when the commit is indexed, and the index keeps those bytes, so that a read never differs from the listing.
The extension lists a skill only when a host can hold it as one, by its directory's name and the extension's bounds (`SKILL_LISTING_MAX_FILES`, `SKILL_LISTING_MAX_BYTES`); any other stays with the tools and says why.
The specifications in `docs/specs` are licensed apart from the code, and the trademark policy allows everyone the format's file name and key.
Why: a host compares the bytes it reads with the front matter it listed, other readers of the layout refuse keys they do not know, and the rules and includes that make a skill work live outside its `SKILL.md`.
Rejected: serving the git blob as it is, a skill without its rules under a front matter other readers refuse.
Open: whether includes and translations move into the manifest, so that the source passes a reader that refuses unknown keys.
Spec: [skill-repo.md](../specs/skill-repo.md), "What the skills extension serves"; [tools.md](../specs/tools.md), "Loading a skill".

## ADR-0117: Nothing in the document a skill is served as moves with the commit

The document a skill is served as (ADR-0025) names the files it was assembled from and no commit, and names a file left out for its size by the address of the file's git object at the host, which no commit moves; a pack read from a directory names the file itself.
A tool and the REST API, whose results are not digested and already name their commit, name the same file in the commit read.
An index written while the document named its commit is served as it was digested.
Why: the digest is computed over the document's bytes, so a line that names the commit gives every skill of a repository a new digest at every push, and a host that verifies skills asks its user again for each of them.
Rejected: the git object hash of every source in the line, a line of hashes at the top of every skill; the raw address at the default branch for a left-out file, which sends a mount at a tag or another branch to the wrong file without a word.
Spec: [skill-repo.md](../specs/skill-repo.md), "What the skills extension serves".

## ADR-0033: A file over the read limit is left out of its skill and named with where its bytes are

A skill is served without its files over the read limit (`READ_MAX_FILE_BYTES`, configuration): the extension lists it without them, and its document (ADR-0025) names each with its size and where its bytes are.
A refused read of such a file, by a tool or over REST, says where the bytes are.
What is left out is decided and recorded when the commit is indexed, so that a read matches the listed digest whatever the limit is later.
Neither per-file limit makes an index partial: a file over the indexing limit stays listed and readable, and is not searched.
Why: one large data file otherwise keeps a whole skill from a host that would never have read the file, and the bytes are at the git host, at an address the server can compute.
Rejected: a stub in the file's place, bytes a host would install that are not the file's; listing the file with its digest and passing its bytes on from the host at a read, since the index would declare bytes it does not hold.
Spec: [skill-repo.md](../specs/skill-repo.md), "What the skills extension serves" and "Reading rules"; [tools.md](../specs/tools.md), "Raw files".

## ADR-0196: `skills/list` names a mount's skills only while their names and descriptions fit a bound

`skills/list` names the skills the extension serves inside a mount while their names and descriptions fit `SKILL_LISTING_MAX_LENGTH`, a constant of `core`, and none over it.
Each stays answered by its URI and through the tools, the REST listing names them all, and a folder that fits is listed when it is mounted by itself.
Why: a host gives its model a name and a description for every listed skill in every request, within a budget its other skills share.
Rejected: a folder's index listed in place of its skills, a second route beside the instructions' own, which a model seldom takes; the first skills up to the bound, since a part reads as the whole; a shorter description in the listing than in the document, since a host compares the two; a bound an operator sets, since a pack would behave otherwise at each deployment.
Open: whether a pack over the bound names the skills it wants listed.
Spec: [tools.md](../specs/tools.md), "What a listing names".

## ADR-0125, ADR-0143: The served document stays whole, the listing in path order, and no host's limit is named

The document the extension serves carries the rules, the instructions and every included file whole, however long, and is neither bounded nor read in pages.
The listing stays in path order, the order of the tools, the REST API and the command, and names a mount's skills all or not at all (ADR-0196); the address of a folder narrows a mount.
`skillcdn check` compares a document with this server's own bound, `MCP_RESULT_MAX_BYTES`, in a note that fails nothing.
No host's limit or command is in the code, the report or the connection's instructions; the specification records what hosts were seen to do.
Why: a host that implements the extension takes the document whole; a bounded document would name by path what a host may never read, and differ from what the tools carry; a host's limit changes with its version and its model.
Rejected: an order of the listing set in the manifest, a second order for one host's limit; a table of hosts' bounds in `check`, which would go on reporting what was so when it was built.
Open: whether the document is bounded is decided again on a run with a host that cuts a long one.
Spec: [skill-repo.md](../specs/skill-repo.md), "What the skills extension serves" and "Checking a repository before pushing"; [tools.md](../specs/tools.md), "What one host does with it".
