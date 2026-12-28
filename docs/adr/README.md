# Decisions

What is decided about this project and why, a page for each area.
A page says what holds today: an entry is edited when its decision changes, and git history keeps what it said before.

| Page | What it covers |
|---|---|
| [repository.md](repository.md) | license and trademarks, what lives here, the toolchain, the working agreement, these pages |
| [packages.md](packages.md) | which package holds what, entry points, versions and releases |
| [format.md](format.md) | the SkillCDN Format: manifest, skills and documents, licenses, checking a repository |
| [addresses.md](addresses.md) | the address of a pack: its segments, the hosts it names, what a ref resolves to |
| [indexing.md](indexing.md) | how a commit becomes an index, what starts an indexing, which indexes are kept |
| [embedding.md](embedding.md) | how the texts of an index get their vectors |
| [search.md](search.md) | the search inside a mount: sections, words and meaning, how a match is judged |
| [search-across.md](search-across.md) | the search across every pack of a deployment |
| [serving.md](serving.md) | the MCP server, the tools, the connection's instructions, the REST API |
| [skills.md](skills.md) | the skills extension and the document a skill is served as |
| [results.md](results.md) | how a result is paged and bounded, what a search says of a result |
| [access.md](access.md) | sign-in through the git host, OAuth, repository tokens, counting clients |
| [installation.md](installation.md) | a deployment on its own: the directory, accounts, grants, the admin API, the audit record |
| [web.md](web.md) | the web UI: pages, languages, pictures, the front page |
| [docs-site.md](docs-site.md) | how the documentation is published and carried in the packages |
| [cli.md](cli.md) | the `skillcdn` command |
| [deploy.md](deploy.md) | the image and its roles, the database, the inference servers, releases of the image |

## Reading

- Before you question how something is done, read the page of its area. It is one read.
- Code and documents cite a decision by its number. `git grep -n "^## .*ADR-0118" docs/adr` finds its entry, and the heading alone says what was decided.
- `git grep -n "^## ADR" docs/adr` lists every decision.
- Until 2026-12-22 a decision was a file of its own that was never edited, with its context and its measurements. Those 194 records are in git: `git show 35342698:docs/adr/` lists them.

## What gets an entry

A decision that is expensive to undo, or that someone would reasonably propose to undo: a dependency the system is built around, a boundary between packages, a stored format or a data model, the shape of a public contract, a security rule, a rule of how we work.

Behaviour is not a decision: what a tool answers, a limit, a default, a wording.
It is written once, in the specification ([docs/README.md](../README.md) says which document that is), and the commit that changes it says why.
Where the next editor would otherwise undo it, a comment at the code says why as well.

A change of behaviour gets an entry all the same when you turned down an alternative the next person would try: the way that looks simpler, or the one a reader of the code reaches for first.
The entry is then what was chosen and its `Rejected:` line, which saves that attempt.

When in doubt, ask two things.
Would the entry have to be edited whenever the behaviour is tuned? Then it is behaviour.
Did you choose against an alternative that someone will propose again? Then it is a decision, however small the behaviour.

## Writing an entry

```markdown
## ADR-NNNN: <what is decided, as a statement under 100 characters>

<What was chosen, at the level someone would have to undo. One to three sentences.>
Why: <the reason that decided it.>
Rejected: <what was turned down and why, a clause each; only what someone would propose again.>
Open: <a question left open. Leave the line out when there is none.>
Spec: [tools.md](../specs/tools.md), "<section>".
```

- **A new decision** takes the next number, which `node scripts/check-decisions.mjs --next` prints, and goes on the page of its area.
  If two changes take the same number, the one that lands second takes the next.
- **A decision that changes** is edited where it stands, in the commit that changes the behaviour.
  The entry then says what holds, and the commit says what it replaced: no second entry, no note of what it was.
  Its number stays, so what cites it stays right.
- **A decision that is gone** is deleted, with what cites it.
- An entry holds no behaviour in detail (no field names, no values, no edge cases: name a constant, never its value), no history and no measurements.
  400 to 900 characters is usual.
  `pnpm check` warns above 1,400 and fails above 2,000, and it holds a page under 24 KiB: split the area before that.
- Records that changed one rule after another are one entry, whose heading carries every number: `## ADR-0118, ADR-0122, ADR-0123: ...`.
- One sentence per line.
  Cite another decision as plain `ADR-NNNN`, and cite the one an entry rests on even where the two stand on one page: a page is split when it grows.
  Link a specification by its path and name the section in quotes.
- From another document, link the page: `[ADR-0118](../adr/results.md)`.
  In code, the number alone, after the sentence that says what the code does: `(ADR-0118)`.
- This repository is public: no business reasoning, no operations details, no comparisons with other products.
