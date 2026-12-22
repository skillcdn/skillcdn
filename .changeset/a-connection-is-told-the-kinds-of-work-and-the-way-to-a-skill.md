---
"@skillcdn/core": minor
"@skillcdn/serve": minor
"@skillcdn/cli": minor
"@skillcdn/indexer": patch
"@skillcdn/reader": patch
"@skillcdn/client": patch
---

Breaking: the instructions a connection is given changed, for every mount and most for a pack whose folders of skills say what they are for.

The first line of every mount's instructions now begins with what the pack is, `<name>: <description>`, where it has a description, and then says where it is from, `Skills and documents from ...`; it began with where the pack is from. A host that shows its model only the beginning of the instructions then shows what the pack makes, so a description that names the pack's jobs in its first 200 characters is what such a model goes by.

A mount in which a folder of skills describes itself (a `SKILLCDN.md` or a README with a description, beside its skills) is now told its kinds of work in the place of a row for each folder. After the first line come the page to start at, a line for each kind with the first sentence of its folder's description, how a job of one of the kinds goes on (`search_repo` kept to the kind's folder, then `load_skill`), the folders that hold documents with their counts, and one line on the four tools. The line that named the mount's manifest is not said in this layout. Where 2,000 characters do not hold it, the kinds say less first, each cut to one length, then the line of the documents is left out, then the last kinds are counted in a line, then the page to start at is left out, and last the first line is cut at its end. The instructions are the same whether `skills/list` names the mount's skills or not, so a model is told the kinds and the way to a skill either way.

Every other mount keeps its rows. Two more changes hold for all instructions. No line names the prefix of the skills extension any more: no model can use it, and a host that implements the extension has the addresses from it. And a long skill is described as a page of `load_skill` shows it, to be continued as each page says until one says the skill is complete, where the text named a `nextCursor` field that a text result does not have. The description of the `load_skill` tool says it the same way.

What to do about it: a pack that wants its kinds said gives each folder of skills a description whose first sentence says the jobs its skills do, and `skillcdn check` prints the instructions as a client gets them, with what the bound cost. A program that read the instructions for the `skill://` prefix takes it from `skills/list`, `skills/get` or the REST listing, and one that matched their beginning looks for `Skills and documents from` after the description.

- `@skillcdn/core`: `renderInstructions` and `fitInstructions` write the instructions so; `InstructionsFit` says which layout it is (`kinds`), and its `rows`, `listed` and `shortened` count the kinds there. `fitKinds` takes the line its lines begin with as a fourth argument.
- `@skillcdn/serve`: `createMountServer` gives a connection these instructions.
- `@skillcdn/cli`: `skillcdn mcp` and `skillcdn serve` serve them; `skillcdn skills <pack>` prints them above its listing, with the search of a kind's folder and the load as lines to type; `skillcdn check` says what the bound cost the kinds where those are said.
- `@skillcdn/indexer`, `@skillcdn/reader` and `@skillcdn/client` carry the pages that say so.
