# ADR-0148: A read takes a folder as it is written, with its closing slash

- Status: Accepted
- Date: 2026-12-06
- Builds on [ADR-0112](0112-the-folders-a-client-is-told-of-share-the-room-and-none-is-left-out-while-its-path-fits.md) and [ADR-0137](0137-a-pack-says-the-kinds-of-work-it-has-skills-for-in-one-read-made-from-the-answer-that-introduces-it.md), which write a folder with a closing slash, and makes true what point 2 of ADR-0137 says of it, that it is the path as a read takes it. The path of an [address](../specs/address.md) is not changed.

## Context

A pack is introduced with its folders written `design/`: by the instructions of a connection (ADR-0112), by the kinds of work (ADR-0137), by the first line of a search kept to a folder, `under design/`, and by the listing a file read makes of a folder. No read took that spelling. The path of a tool, of a REST query and of a command goes to the parser of repository paths, which refuses an empty segment instead of repairing it, and a closing slash leaves one. The refusal said `Use a repository-root path inside the mounted folder.`, which a model that passed the folder as it was named to it reads as the folder lying outside the mount.

The command's search was the one exception: the kinds end with a line that is typed with a kind's folder in it, so `skillcdn find --path` dropped the slash before it asked. The other commands, both REST routes that take a folder and every tool refused it.

## Decision

1. **A read that takes a folder takes the one closing slash a folder is written with, and reads the path without it**: the `path` of `browse_repo` and `search_repo`, of the REST routes `browse`, `find`, `files`, `rows` and `code`, and of the command's reads of the same names. The read of a file is among them because it answers for a folder as well, with its listing or with where a folder is listed.
2. **It is taken in the reader**, where the path of every route is parsed, so that a tool, a route and a command cannot differ. A result names the path without the slash, as it did.
3. **Nothing else of a path is repaired.** `design//`, a leading slash, a `.` or `..` segment and a backslash are refused as they were. The parser of repository paths is unchanged, and so is everything else it reads: the paths of a manifest, an include, a link, a path the index stored.
4. **An address keeps its one spelling.** Its path still refuses a closing slash: an address names a mount, and a second spelling of one mount is a second page, a second cache entry and a second audience of a token.
5. **A read that takes a file alone refuses the slash as before**: `load_skill`, and the bytes of a file.

## Consequences

- A model that passes a folder as the instructions, the kinds or a search named it is answered with the folder, where it was told that the path was outside the mount.
- The command still drops the slash before it sends a search: the line the kinds end with is typed at whichever deployment the pack is read at, and one of an earlier release refuses the slash.
- A path with a closing slash that names a file is read as the file: `docs/guide.md/` is outlined as `docs/guide.md`. Telling the two apart needs the index before the path is known to be one, and refusing it helps nobody.
- **Rejected:**
  - writing a folder without the slash: the slash is what tells a folder from a file in a line of text, four texts and two decisions would change, and a model writes a folder with a slash of its own accord;
  - keeping the refusal and naming the slash in it: a second call for what the first one said plainly;
  - repairing in the parser of repository paths: it parses addresses, manifests and stored paths too, where one spelling is the point;
  - dropping the slash at each surface: three places to keep alike, as the command's search and the others already were not.
