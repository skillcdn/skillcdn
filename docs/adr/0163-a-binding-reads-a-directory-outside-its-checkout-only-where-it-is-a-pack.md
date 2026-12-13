# ADR-0163: A binding reads a directory outside its checkout only where it is a pack

- Status: Accepted
- Date: 2026-12-13
- Builds on [ADR-0056](0056-the-rest-api-has-a-client-and-the-command-reads-a-deployment-through-it.md) (point 5: a directory may be bound to a pack) and [ADR-0055](0055-the-command-reads-a-pack-as-a-deployment-serves-it.md) (a directory on this machine is read as a pack).

## Context

`.skillcdn.json` binds a working directory to a pack. It is found in the working directory or one above it and is meant to be committed, so that every clone, and every agent run in it, reads the same pack (ADR-0056). For a pack on this machine it names a directory, as a path relative to the file, and nothing limited where that path led: `../../somewhere`, a path from the root of the machine and a link in the checkout that leads elsewhere were all read.

Whoever wrote the checkout wrote the file, and a read that names no pack (`skillcdn find`, `skillcdn file`) follows it without anyone having typed the directory. A person or an agent working in a clone of somebody else's repository so reads a folder of their own machine that the repository chose. The host an agent runs under asks before a command reaches outside the project, and does not ask again about a command it was told to let run. A binding to a pack beside the checkout is ordinary all the same: the guide's own example binds a project to the checkout of a pack next to it.

## Decision

1. **A bound directory in the directory that holds the file, or below it, is read as before**, whatever it holds.
2. **A bound directory outside it is read only where it is a pack: a `SKILLCDN.md` at its root, as a regular file.** The manifest is what says that a folder was written to be read by agents, and nothing a checkout carries can put one into a folder outside it.
3. **The two directories are compared with every link resolved** (`realpath`), so a link inside the checkout that leads outside is outside. The manifest is looked at without following a link (`lstat`).
4. **A read through a binding that is refused ends with `2`,** the code of a pack that cannot be read, and says which file binds the directory, where the binding leads, why it is not read and how it is: by naming the directory to the command, or by giving it a manifest. It prints no line to run.
5. **A directory named on the command line is read as before.** The person or the agent typed it, and a host that asks about what a command reaches sees it.
6. **`skillcdn use <directory>` writes no binding a read would refuse,** and gives the reason the read gives. **`skillcdn status` says of such a binding that it is not read**, with the reason, and names `skillcdn skills <pack>` as the next read.
7. **A read that is not refused says nothing of any of this.**

## Consequences

- A checkout bound to a folder outside it that has no `SKILLCDN.md` stops reading it: the folder gets a manifest, or the reads name it. A binding that worked is refused, so the change is a breaking one of `@skillcdn/cli`.
- A pack without a manifest stays a pack to a read that names it and to a binding inside the checkout ([ADR-0016](0016-without-a-manifest-a-repository-serves-its-skills-and-docs.md)); only a binding from outside asks for the manifest.
- What a repository can make a read without a pack reach is its own files and the packs on the machine. A pack is content written for agents; that a checkout names one the person did not choose is accepted.
- `status` looks at the bound directory, where it leads and whether a manifest is at its root. It still reads nothing of the pack.
- **Rejected:**
  - never reading outside the checkout: a pack that is not pushed is used from the project it serves through the checkout beside it, as the guide shows;
  - asking at a terminal: the command runs under agents, where nobody answers;
  - a list of allowed directories in the person's configuration: a second file to keep for what the manifest already says;
  - a line on every read that says where the pack is read from: every read would pay for a rare condition, and the source line of a read names the directory already.
