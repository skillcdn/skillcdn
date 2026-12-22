# Decisions: format

The SkillCDN Format: a pack's manifest and what is added to `SKILL.md`, licenses and the operator's lists, documents with their originals and links, the addresses of a pack, and the check before a push.
How these pages are kept is in [README.md](README.md).

## ADR-0014, ADR-0016: `SKILLCDN.md` is a folder's manifest, and documents are read from `docs` unless it says otherwise

A file named exactly `SKILLCDN.md` is the manifest of its folder: front matter that names and describes the folder and says where its documents are, and a Markdown body of rules that reach an agent with every skill below it.
It is read with the parser and the limits of `SKILL.md`, and one that cannot be read is reported and closes its scope.
Without a manifest a repository serves its skills and the documents in `docs`, never every file of its tree; a manifest that names no documents gets the same default beside it (`DEFAULT_DOCUMENT_DIRECTORIES`).
Nesting, links, hidden paths and exclusions are ADR-0022 and ADR-0023.
Why: the Agent Skills layout says nothing of a repository as a whole, rules shared by its skills must travel with each, and most of a working tree is for those who maintain it.
Rejected: an ignore file in gitignore syntax, a parser of its own and a second place to look; the rules as a prompt of their own, which a client that shows prompts as commands would offer as one.
Spec: [skill-repo.md](../specs/skill-repo.md), "A repository without a manifest" and "The repository manifest: `SKILLCDN.md`".

## ADR-0018, ADR-0044: One `skillcdn` key in `SKILL.md` holds translations and the files every run needs, shared pages too

What SkillCDN adds to a `SKILL.md` sits under one key, `skillcdn`, so that the top level stays the Agent Skills specification's.
`skillcdn.include` names the files a skill needs on every run, which arrive with it: the author declares them, and the rest stay linked from the phase that needs them.
An include may name a shared page outside the skill's directory, a document under a document directory that a manifest at or above the skill declares; it is inlined like a local include on every route, counts in the skill's digest and stays a document in its own right.
Translations are the author's, beside what they translate, and agents read the original.
Why: a file every run needs costs a call on every run while it is only linked, and the skills of one tool family repeat what they share.
Rejected: a tool argument that asks for the files, since the model would have to know before it reads the instructions; letting a skill include any served document, since what a skill carries comes from its own lineage, as its rules do.
Spec: [skill-repo.md](../specs/skill-repo.md), "Front-matter" and "Shared pages".

## ADR-0119: A manifest names the page an agent reads first, told in the place of the README

`start` in a manifest names a Markdown document of the repository where the pack says how it is used.
A client is told of it on connect in the place of the README, by the nearest manifest at or above the mount whose page lies inside the mount.
The page is served as a document because it is named, and a `start` that names no page that can be served is an index diagnostic, with nothing told.
Why: what an agent needs first in a pack of many skills is how to find the skill for its task, and the README is written for the people who open the repository.
Rejected: a line beside the README's, since two files to read first are none; a reserved file name, which turns existing files into instructions after the fact; a warning alone, since a promised page that is not there is a broken link where every client reads.
Spec: [skill-repo.md](../specs/skill-repo.md), "The repository manifest: `SKILLCDN.md`".

## ADR-0026, ADR-0062: Serving follows the license and the operator's lists, and a private repository is served in full

The license a skill carries decides how a public mount serves it: permissive in full with its notice, restrictive or unrecognized described only with a link to its source, none in full with the provenance notice and never featured.
A verified repository is served in full on its default branch alone, and a private one in full on every ref, by its visibility at the request, without being verified.
The operator keeps verified, featured and blocked repositories in one table behind the admin API: a blocked one answers like one that does not exist, the deny list is the default `Entitlements`, the sitemap and the explorer follow the lists, never how much a repository is used, and `purge` removes what was indexed of a repository.
Where to ask about content is each deployment's to configure.
Why: serving a public repository passes its content on to whoever holds the address, which a license that forbids copies forbids; the people a private one is served to have it at the host already.
Rejected: serving everything and relying on takedowns, since a notice does not make passing on reserved content right; counting a private repository as verified, since nobody gave their word for it.
Spec: [skill-repo.md](../specs/skill-repo.md), "Licenses"; [deploy/README.md](../../deploy/README.md), "The admin API".

## ADR-0076: Originals travel in the pack, and the repository's visibility decides who reads them

The originals a document was made from travel in the pack, in `sources/` inside their document set, listed and never searched; a document names them in its front-matter `source`, and its pictures are part of it, linked with the words an agent reads them by.
Conversion keeps what the original says: what looks personal or secret is pointed out for the person to decide, and who reads a pack is decided by the visibility of its repository alone.
The index tells the author of a link that names no file, a picture without words, and a skill's reference to a file that is not text.
The format is defined in this repository; the reference pack holds the method and defines nothing.
Why: converted text cannot carry a figure or a scanned page, so "page 12 of the original" must lead somewhere; stripping at conversion guards nothing, since the original carries the material anyway.
Rejected: originals kept outside the pack, since the links point nowhere; the server converting or searching originals, since ingestion is the agent's (ADR-0063).
Spec: [skill-repo.md](../specs/skill-repo.md), "Required" and "Document packs".

## ADR-0089: The format says nothing of encryption, and an encrypted original is a file like any other

The format has no declaration of encryption: an encrypted original travels in `sources/` as its owner put it there and is sent as it is, and `check` looks into no file.
SkillCDN opens no original and is given nothing that opens one, when it is built or while it runs.
Why: the format is the least a pack needs for agents to read it; whether a file is encrypted, where what opens it is kept and who is given it are its owner's to decide.
Rejected: a manifest key that declares the originals encrypted, an organization's own policy that holds nobody to it unless files are looked into; a deployment that opens originals with a password it is told, a document parser and a secret in the server for a file its readers open themselves.
Spec: [write-documents.md](../guide/write-documents.md), "The originals".

## ADR-0081: A long original is laid out by its own numbers, in sections an agent reads at once

A chapter too long for one file is a folder with its own map, its files in the original's order, named by the sections they hold.
A heading carries the number and the name the original gives the section, and what the original sets in a fixed-width font stays a code block.
A section is what an agent reads at once, so a long table stands in sections of rows under headings that name them; `check` notes a longer one and fails nothing.
An index is a lookup table made mechanically and found by its words alone, and the format asks for no reading guide and no glossary.
Why: a specification refers to its clauses by number, so a heading without its number cannot be followed, and a table of hundreds of rows in one section is read whole for one row.
Rejected: a file per page, which cuts a section at every page break; a limit on section length enforced by the reading rules, since a section is the author's and a long code block is one thing.
Open: whether a reading guide or a glossary earns a place, once one is shown to change an answer.
Spec: [skill-repo.md](../specs/skill-repo.md), "Document packs".

## ADR-0082, ADR-0186: A link's fragment names a section, and a document's links are bounded by their number alone

The fragment of a local link names a section of the file the link points to: the heading it matches, with every section under it.
The index resolves it once, when the commit is indexed, and keeps with the reference what reads the section, so that a read lists the links of its page by file with the sections they name; a fragment that names none is a diagnostic.
The bounds on a file's links are work bounds of the parser, the same wherever a pack is read: a document's links by their number alone, those of a skill's file by the files they name as well.
Links past a bound are not inspected and the file is told the bound and the mend; the index is partial only where that can leave a file out, which is a skill's links to Markdown files.
Why: a reference by number means a clause and not its file, and resolving at read time would fetch every linked body on every call; a document is indexed whether or not a link names it, so a bound by files bounds nothing and stops a chapter's map.
Rejected: environment variables for the bounds, since `check` on an author's machine and a deployment must agree without configuration.
Spec: [skill-repo.md](../specs/skill-repo.md), "Markdown references".

## ADR-0083: A document made from the pack's documents says so, and its quotations are checked

A document made from the pack's documents, a note or a glossary, says so in its front-matter `derived`, and quotes exactly, in one form that can be checked: a block quote whose last line links to the section quoted.
The index holds each quotation against the section its link names and reports one that does not stand there; a result marks such a document, so that an agent quotes the section and never the note.
Nothing compares dates: a source changed after the note was written no longer says what the note quotes, and the quotation is reported.
Why: nothing else tells a note from the text it was made from or holds what it says against that text.
Rejected: checking the block quotes of every document, since one elsewhere is the author's own; a fuzzy match, since a quotation that is nearly the text is the defect this is for.
Spec: [skill-repo.md](../specs/skill-repo.md), "Document packs".

## ADR-0120: A link to a skill URI names a file of another pack, and the index looks nowhere else

A link whose destination is a skill URI is a reference to a file of another pack, in any served Markdown file; it carries no ref and names the file at whatever commit its reader's connection to that pack serves.
The index keeps the link with the file that holds it and looks nowhere: nothing of the other pack is fetched, included, searched or digested, and its rules travel with its own skills.
A read says what it links to in other packs and how each is read there, and `check` asks a deployment whether the files are there only when told to.
Why: a base skill named in prose breaks silently when its pack renames it, and an index that depended on another repository would change without a push to its own.
Rejected: a ref in the reference, since a pointer pinned to a commit of another pack is a copy by another name; fetching the other pack's file when the commit is indexed, since one pack would serve another's content under its own license and rules.
Spec: [skill-repo.md](../specs/skill-repo.md), "Markdown references".

## ADR-0039: An address serves only what is the repository's own

A ref name is a branch of the repository or, where it has no branch of that name, a tag of it, and nothing else the host keeps refs for; a commit hash is served only from the history of the default branch.
A commit that is nowhere and one that is somebody else's get one answer, not found.
A full hash is confirmed once and remembered; the first digits of one are resolved every time, as a moving ref is.
The rule is the port's (`GitHost.resolveRef`), so every host adapter owes the same.
Why: an address says whose words an agent is about to follow, and a git host answers under a repository's name for the commits of its forks and the heads of pull requests, which anyone can make.
Rejected: serving such a commit with a notice, since an agent follows what it reads; accepting a commit that heads some branch, true today and false after the next push; comparing with every branch and tag, a number of requests the repository's owner decides.
Spec: [address.md](../specs/address.md), "Semantics".

## ADR-0053: `local` is a host of the address grammar: a pack read from a directory, with no git host

`/local/<owner>/<name>[/<path>]` names a pack read from a directory as a working tree: by the `skillcdn` command on a machine, or from a deployment's own directory (ADR-0071).
It keeps the three segments of every address, so that every parser, path and skill URI treats it as one; the key is reserved, what needs a git host narrows with `isGitHostAddress`, and a ref is not served.
A local mount is verified, served in full with no provenance notice, and answered as a deployment would answer the same files in a repository, by the same reading rules and in the same words.
Why: a pack is a directory on a disk and the reading rules run anywhere, yet every result, cursor and skill URI names an address.
Rejected: a one-segment `local/<name>`, a second shape for every parser, path and URI; an unverified local mount, since the notice is for what someone else wrote and the person chose the directory.
Spec: [address.md](../specs/address.md), "Served from a machine".

## ADR-0020: `check` reads a working tree with the indexer itself, and the indexer never drops in silence

`check` reads a directory as the indexer reads a commit, through the indexer's own code, limits and served set, and prints what an agent would get.
It needs no database and no git host, executes nothing from the directory, and its exit code can gate a push; the command and the image's `check` role are the same code (ADR-0045).
Whatever the indexer skips goes into the diagnostics of the index, and every surface an agent or an author looks at shows them.
Why: a skill lost to a colon in its description is served as no skill with nothing saying why, and a checking script of a repository's own drifts from the reading rules it copies.
Rejected: an HTTP endpoint that validates a posted manifest, which sees one file at a time, no served set, and makes CI depend on the network.
Spec: [skill-repo.md](../specs/skill-repo.md), "Reading rules" and "Checking a repository before pushing".

## ADR-0174: The command's help says what a pack is made of, and check and publish judge a pack alike

`skillcdn help pack` is a topic of the help, bounded to one read, that says what a pack is made of for whoever writes one with nothing else at hand.
Whether a directory holds a pack is judged in one place: it does when it has a `SKILLCDN.md` at its root, a skill or a document.
The check computes it and fails without one, and the command's `publish` and a deployment read that judgement and refuse in the same words (`NO_PACK`, `WHAT_MAKES_A_PACK`).
The report says why each file it does not serve is not served and notes, without failing, a document with no heading or no title; a publish names the other files it changes, within `PUBLISH_OTHERS_NAMED`, and says when it is the first.
Why: an agent with the command alone has to guess what a pack is, and a judgement kept in three places lets `check` pass a directory that a publish refuses.
Rejected: a command for the format, since a command does something; a diagnostic for a document without headings, since it would refuse the publish of a pack that agents can read.
Spec: [packages/cli/README.md](../../packages/cli/README.md), "Checking a pack"; [rest.md](../specs/rest.md), "`PUT /api/v1/packs/local/<owner>/<name>`".
