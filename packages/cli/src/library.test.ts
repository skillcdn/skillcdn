import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INDEX_LIMIT_DEFAULTS } from "@skillcdn/indexer";
import { describe, expect, it } from "vitest";
import { runCli } from "./cli.js";
import * as library from "./index.js";
import {
  COMMAND_WORDS,
  type Pack,
  PackError,
  ReadMisuse,
  readNumber,
  readPack,
  shellLine,
  shellWord,
  wroteLine,
} from "./index.js";
import * as line from "./line.js";
import { openDirectory } from "./local.js";

// The reads as a library (ADR-0110): what another program with commands of its own prints of a
// pack, in its own words, the same text the command prints in its words.

async function directoryPack(): Promise<{ root: string; pack: Pack }> {
  const parent = await mkdtemp(join(tmpdir(), "skillcdn-library-"));
  const root = join(parent, "acme-skills");
  const files: Record<string, string> = {
    "SKILLCDN.md": "---\nname: Acme skills\ndescription: The skills of Acme.\n---\nBe brief.\n",
    "marketing/ads/SKILL.md":
      "---\nname: ads\ndescription: Writes ad copy for a product page.\n---\n# Ads\n\nWrite three variants.\n",
    "docs/codes.md":
      "# Codes\n\n| Code | Meaning |\n|---|---|\n| A1 | Open |\n| B2 | Closed |\n\n```sh\necho codes\n```\n",
  };
  for (const [file, text] of Object.entries(files)) {
    const parts = file.split("/");
    await mkdir(join(root, ...parts.slice(0, -1)), { recursive: true });
    await writeFile(join(root, ...parts), text);
  }
  const pack = await openDirectory({ directory: root, limits: INDEX_LIMIT_DEFAULTS });
  if ("error" in pack) throw new Error("the directory is a pack");
  return { root, pack };
}

async function printed(args: string[]): Promise<string> {
  let out = "";
  const code = await runCli(args, {
    environment: {},
    stdout: (text) => {
      out += text;
    },
    stderr: () => {},
  });
  expect(code).toBe(0);
  return out;
}

const CONSOLE_WORDS = {
  browse: "console skills",
  search: "console skills --search",
  load: "console skill",
  read: "console skill --file",
};

describe("the reads of a pack as a library", () => {
  it("prints what the command prints, in the words of the command that asks", async () => {
    const { root, pack } = await directoryPack();
    for (const [args, read] of [
      [["skills", root], { read: "skills" }],
      [["find", root, "ad", "copy"], { read: "find", words: "ad copy" }],
      [
        ["skill", root, "marketing/ads/SKILL.md"],
        { read: "skill", path: "marketing/ads/SKILL.md" },
      ],
      [["file", root, "docs/codes.md"], { read: "file", path: "docs/codes.md" }],
      [["browse", root, "docs"], { read: "browse", path: "docs" }],
      [["skills", root, "--kinds"], { read: "kinds" }],
    ] as const) {
      // The command names a file by the line that reads it in the pack it was given, and the
      // pack in the line that loads a skill a search found and in the one that searches a
      // kind's folder, which are the caller's to make; a program says its own line, or is
      // given the one that names no pack (ADR-0136).
      const output = await readPack(pack, read, {
        words: COMMAND_WORDS,
        readFile: (path) => shellLine(["skillcdn", "file", root, path]) ?? "",
        loadFound: `${shellLine(["skillcdn", "skill", root])} <its path>`,
        searchKind: `${shellLine(["skillcdn", "find", root])} <words> --path <the kind's folder>`,
      });
      expect(`${output.text}\n`).toBe(await printed([...args]));
    }
    // Without the line a file is named by the word for the read and its path, which names no
    // pack, the path spelled for every shell.
    const plain = await readPack(pack, { read: "skills" }, { words: COMMAND_WORDS });
    expect(plain.text).toContain(
      "\nManifest: skillcdn file SKILLCDN.md for the pack's metadata and rules.\n",
    );
    const found = await readPack(
      pack,
      { read: "find", words: "ad copy" },
      { words: CONSOLE_WORDS },
    );
    expect(found.text).toContain(
      "Load the one that fits, or go on without one where none does: console skill <its path>",
    );
    // Everything the search knows of a result where the read asks for it, and the program's own
    // line that loads a skill.
    const long = "Writes ad copy for a product page.";
    const everything = await readPack(
      pack,
      { read: "find", words: "ad copy", full: true },
      { words: CONSOLE_WORDS, loadFound: "console skill <its path>, its rules first" },
    );
    expect(everything.text).toContain(
      `1. skill: ads (marketing/ads/SKILL.md); a close match by words\n   ${long}\n`,
    );
    expect(everything.text).toContain("none does: console skill <its path>, its rules first");
    // The kinds end with the search of a kind's folder as the program's own line to type, with
    // its own flag for the folder and whatever else it asks a search with, and with its line
    // that loads a skill; a folder is taken as the kinds name it, with its closing slash.
    const kinds = await readPack(
      pack,
      { read: "kinds" },
      {
        words: CONSOLE_WORDS,
        searchKind: 'console skills --search "<words>" --path <the kind\'s folder> --limit 5',
        loadFound: "console skill <its path>",
      },
    );
    expect(kinds.text.split("\n").slice(1)).toEqual([
      "marketing/ads/SKILL.md: Writes ad copy for a product page",
      "A job of one of these kinds begins with its skill. Find it by two or three nouns of the job, kept to the kind's folder: console skills --search \"<words>\" --path <the kind's folder> --limit 5",
      "Load it by the path of its SKILL.md: console skill <its path>",
      "A job of none of these kinds needs no search.",
    ]);
    const inFolder = await readPack(
      pack,
      { read: "find", words: "ad copy", path: "marketing/" },
      { words: CONSOLE_WORDS },
    );
    expect(inFolder.text).toMatch(/^1 result for "ad copy" under marketing\/ in /);
    // Without the line the search and the load are named by their words, in one sentence, as
    // a program that gives none has printed them.
    const named = await readPack(pack, { read: "kinds" }, { words: CONSOLE_WORDS });
    expect(named.text.split("\n").at(-1)).toBe(
      "A job of one of these kinds begins with its skill: console skills --search finds it by two or three nouns of the job, kept to the kind's folder, and console skill loads it by the path of its SKILL.md. A job of none of them needs no search.",
    );
    // Another command's words, wherever the text names a read.
    const listed = await readPack(pack, { read: "skills" }, { words: CONSOLE_WORDS });
    expect(listed.text).toContain("console skills");
    expect(listed.text).not.toContain("skillcdn browse");
  });

  it("gives the data of a document, and what it holds for the line that says it was written", async () => {
    const { pack } = await directoryPack();
    const rows = await readPack(pack, { read: "rows", path: "docs/codes.md" });
    expect(rows.text).toContain("A1");
    expect(rows.holds).toBe("2 rows of 1 table");
    expect(wroteLine(rows.holds ?? "", "codes.csv")).toBe("Wrote 2 rows of 1 table to codes.csv.");
    const code = await readPack(pack, { read: "code", path: "docs/codes.md", grep: "echo" });
    expect(code.holds).toBe("1 code block");
    expect(code.text).toContain("--- docs/codes.md > Codes (sh) ---\necho codes\n");
  });

  it("names a skill's folder by the line the caller makes for it", async () => {
    const parent = await mkdtemp(join(tmpdir(), "skillcdn-library-folder-"));
    const root = join(parent, "acme-skills");
    // Seven linked files: more than a skill's first page resolves, so the rest are named with
    // what lists the folder they are in.
    const linked = Array.from({ length: 7 }, (_, at) => `file-${at}`);
    const files: Record<string, string> = {
      "marketing/linked/SKILL.md": `---\nname: linked\ndescription: A skill of linked files.\n---\n# Linked\n\n${linked.map((name) => `- [${name}](references/${name}.md)`).join("\n")}\n`,
      ...Object.fromEntries(
        linked.map((name) => [`marketing/linked/references/${name}.md`, `# ${name}\n`]),
      ),
    };
    for (const [file, text] of Object.entries(files)) {
      const parts = file.split("/");
      await mkdir(join(root, ...parts.slice(0, -1)), { recursive: true });
      await writeFile(join(root, ...parts), text);
    }
    const pack = await openDirectory({ directory: root, limits: INDEX_LIMIT_DEFAULTS });
    if ("error" in pack) throw new Error("the directory is a pack");
    const read = { read: "skill", path: "marketing/linked/SKILL.md" } as const;
    // A program with commands of its own says the line in them: a line to run, where the call of
    // a tool stood, which a reader of a command cannot run.
    const own = await readPack(pack, read, {
      words: { ...COMMAND_WORDS, browse: "console skills <folder>" },
      browseFolder: (path) => `console skills ${path}`,
    });
    expect(own.text).toContain("; console skills marketing/linked lists the skill's own files.");
    // Without one it is the word for the read and the folder, which names no pack.
    const plain = await readPack(pack, read);
    expect(plain.text).toContain("; skillcdn browse marketing/linked lists the skill's own files.");
    for (const { text } of [own, plain]) {
      expect(text).not.toContain('{"path"');
    }
  });

  it("spells the lines it makes itself, and says what to run where a line has no spelling (ADR-0135)", async () => {
    const parent = await mkdtemp(join(tmpdir(), "skillcdn-library-spelled-"));
    const root = join(parent, "acme-skills");
    const linked = Array.from({ length: 7 }, (_, at) => `file-${at}`);
    const skill = (name: string, body: string): string =>
      `---\nname: ${name}\ndescription: A skill.\n---\n# ${name}\n\n${body}`;
    const files: Record<string, string> = {};
    // A folder a shell takes in double quotes, and one no spelling serves every shell with.
    for (const folder of ["marketing/it's linked", "marketing/it's $(linked)"]) {
      files[`${folder}/SKILL.md`] = skill(
        "linked",
        `${linked.map((name) => `- [${name}](references/${name}.md)`).join("\n")}\n`,
      );
      for (const name of linked) {
        files[`${folder}/references/${name}.md`] = `# ${name}\n`;
      }
    }
    for (const folder of ["marketing/it's long", "marketing/it's $(long)"]) {
      files[`${folder}/SKILL.md`] = skill(
        "long",
        "A paragraph of the long skill, read on every run.\n\n".repeat(900),
      );
    }
    for (const [file, text] of Object.entries(files)) {
      const parts = file.split("/");
      await mkdir(join(root, ...parts.slice(0, -1)), { recursive: true });
      await writeFile(join(root, ...parts), text);
    }
    const pack = await openDirectory({ directory: root, limits: INDEX_LIMIT_DEFAULTS });
    if ("error" in pack) throw new Error("the directory is a pack");
    const why = "a word of it has no one spelling that bash, zsh and PowerShell all take whole";

    const folder = await readPack(pack, { read: "skill", path: "marketing/it's linked/SKILL.md" });
    expect(folder.text).toContain(
      `; skillcdn browse "marketing/it's linked" lists the skill's own files.`,
    );
    const unnamed = await readPack(pack, {
      read: "skill",
      path: "marketing/it's $(linked)/SKILL.md",
    });
    expect(unnamed.text).toContain(
      `; skillcdn browse with this skill's folder, quoted for your shell (no line is printed to run: ${why}) lists the skill's own files.`,
    );

    const part = await readPack(pack, { read: "skill", path: "marketing/it's long/SKILL.md" });
    expect(part.next).toBeDefined();
    expect(
      part.text.endsWith(
        `\nskillcdn skill "marketing/it's long/SKILL.md" --cursor ${part.next?.cursor}`,
      ),
    ).toBe(true);
    const unspelled = await readPack(pack, {
      read: "skill",
      path: "marketing/it's $(long)/SKILL.md",
    });
    expect(unspelled.next).toBeDefined();
    expect(
      unspelled.text.endsWith(
        `\nthe command you ran, with --cursor ${unspelled.next?.cursor} in place of any it had, each word quoted for your shell. No line is printed to run: ${why}.`,
      ),
    ).toBe(true);
    expect(unspelled.text).not.toContain("skillcdn skill '");
  });

  it("names a file by a line it spells itself where the caller makes none (ADR-0135)", async () => {
    const why = "a word of it has no one spelling that bash, zsh and PowerShell all take whole";
    // The page a pack says to start from is a path the pack chose: one a shell would read as
    // more than its letters, and one no spelling serves every shell with.
    for (const [start, line] of [
      ["docs/t;x$(y)(z)`w`&v.md", "skillcdn file 'docs/t;x$(y)(z)`w`&v.md'"],
      [
        "docs/it's $x.md",
        `skillcdn file with "docs/it's $x.md", quoted for your shell (no line is printed to run: ${why})`,
      ],
    ] as const) {
      const parent = await mkdtemp(join(tmpdir(), "skillcdn-library-start-"));
      const root = join(parent, "acme-skills");
      const files: Record<string, string> = {
        "SKILLCDN.md": `---\nname: Acme skills\ndescription: The skills of Acme.\nstart: ${JSON.stringify(start)}\n---\nBe brief.\n`,
        [start]: "# Start\n\nRead this first.\n",
      };
      for (const [file, text] of Object.entries(files)) {
        const parts = file.split("/");
        await mkdir(join(root, ...parts.slice(0, -1)), { recursive: true });
        await writeFile(join(root, ...parts), text);
      }
      const pack = await openDirectory({ directory: root, limits: INDEX_LIMIT_DEFAULTS });
      if ("error" in pack) throw new Error("the directory is a pack");
      // A line ends its sentence with no full stop, which a shell would take for part of it.
      const plain = await readPack(pack, { read: "skills" });
      expect(plain.text).toContain(`\nStart here, before a task: ${line}\n`);
      // In the caller's words, the caller's word for the read.
      const worded = await readPack(pack, { read: "skills" }, { words: CONSOLE_WORDS });
      expect(worded.text).toContain(
        `\nStart here, before a task: ${line.replace("skillcdn file", "console skill --file")}\n`,
      );
    }
  });

  it("answers on every page of a long skill how many pages are left (ADR-0123)", async () => {
    const parent = await mkdtemp(join(tmpdir(), "skillcdn-library-pages-"));
    const root = join(parent, "acme-skills");
    const files: Record<string, string> = {
      // Fifty-one bytes a paragraph: nine hundred are a little under three pages of 16 KiB.
      "marketing/long/SKILL.md": `---\nname: long\ndescription: A long skill.\n---\n# Long\n\n${"A paragraph of the long skill, read on every run.\n\n".repeat(900)}`,
      "marketing/short/SKILL.md": "---\nname: short\ndescription: A short one.\n---\n# Short\n",
    };
    for (const [file, text] of Object.entries(files)) {
      const parts = file.split("/");
      await mkdir(join(root, ...parts.slice(0, -1)), { recursive: true });
      await writeFile(join(root, ...parts), text);
    }
    const pack = await openDirectory({ directory: root, limits: INDEX_LIMIT_DEFAULTS });
    if ("error" in pack) throw new Error("the directory is a pack");
    const left: (number | undefined)[] = [];
    let cursor: string | undefined;
    for (let read = 0; read < 10; read += 1) {
      const body = await pack.skill("marketing/long/SKILL.md", cursor);
      if (body.status !== "ready") throw new Error("the skill is there");
      left.push(body.skill.pagesLeft);
      if (body.skill.complete || body.skill.nextCursor === undefined) break;
      cursor = body.skill.nextCursor ?? undefined;
    }
    // Each page counts the pages after it, and the last says that there is none.
    expect(left).toEqual([2, 1, 0]);
    const short = await pack.skill("marketing/short/SKILL.md");
    if (short.status !== "ready") throw new Error("the skill is there");
    // A skill read in one page is not one read in pages.
    expect(short.skill.pagesLeft).toBeUndefined();
    // Read whole, as the command reads one, it has no page left to count either.
    const whole = await readPack(
      pack,
      { read: "skill", path: "marketing/long/SKILL.md" },
      {
        json: true,
      },
    );
    expect(JSON.parse(whole.text).skill.pagesLeft).toBeUndefined();
    // A read says where it goes on, for a program that acts on it and reads no text for it
    // (ADR-0124): the cursor of the next part, and the pages still to read.
    const read = { read: "skill", path: "marketing/long/SKILL.md" } as const;
    const lines: string[] = [];
    const nextPart = (next: string): string => {
      lines.push(next);
      return `console skill long --cursor ${next}`;
    };
    const facts: (number | undefined)[] = [];
    let part = await readPack(pack, read, { nextPart });
    for (let parts = 0; part.next !== undefined && parts < 10; parts += 1) {
      facts.push(part.next.pagesLeft);
      // The part ends with the line the caller made for the cursor it answers.
      expect(part.text.endsWith(`\nconsole skill long --cursor ${part.next.cursor}`)).toBe(true);
      part = await readPack(pack, { ...read, cursor: part.next.cursor }, { nextPart });
    }
    expect(facts.length).toBeGreaterThan(0);
    expect(facts.at(-1)).toBe(1);
    expect(part.next).toBeUndefined();
    expect(part.text.endsWith("Skill context is complete: this was its last part.")).toBe(true);
    // The line is made for parts the read tries and does not print as well: it only makes it.
    expect(lines.length).toBeGreaterThan(facts.length);
    // A skill printed whole goes on nowhere, and neither does a short file or folder.
    const single = await readPack(pack, { read: "skill", path: "marketing/short/SKILL.md" });
    expect(single.next).toBeUndefined();
    expect(single.text).not.toContain("part");
    const page = await readPack(pack, { read: "file", path: "marketing/long/SKILL.md" });
    expect(page.next?.offset).toBeGreaterThan(0);
    expect(page.text).toContain(
      `More follows: call skillcdn file with offset ${page.next?.offset}.`,
    );
    const folder = await readPack(pack, { read: "browse", path: "marketing", limit: 1 });
    expect(folder.next?.cursor).toBeDefined();
    expect(folder.text).toContain(`nextCursor: "${folder.next?.cursor}"`);
  });

  it("lists a long pack in pages only for a caller that says how to read on (ADR-0124)", async () => {
    const parent = await mkdtemp(join(tmpdir(), "skillcdn-library-listing-"));
    const root = join(parent, "acme-skills");
    // Descriptions are listed at most some 360 characters each: ninety of them pass one read.
    for (let at = 0; at < 90; at += 1) {
      const name = `job-${String(at).padStart(2, "0")}`;
      await mkdir(join(root, "skills", name), { recursive: true });
      await writeFile(
        join(root, "skills", name, "SKILL.md"),
        `---\nname: ${name}\ndescription: ${"Does one job from its start to its end. ".repeat(20)}\n---\n# Job\n`,
      );
    }
    const pack = await openDirectory({ directory: root, limits: INDEX_LIMIT_DEFAULTS });
    if ("error" in pack) throw new Error("the directory is a pack");
    // No way on from a page: the listing whole, as before.
    const whole = await readPack(pack, { read: "skills" });
    expect(whole.next).toBeUndefined();
    expect(Buffer.byteLength(whole.text)).toBeGreaterThan(28_000);
    // A way on: a page within one read, ending with the caller's command.
    const first = await readPack(
      pack,
      { read: "skills" },
      { nextPart: (cursor) => `console skills --cursor ${cursor}` },
    );
    expect(Buffer.byteLength(first.text)).toBeLessThanOrEqual(28_000);
    expect(
      first.text.endsWith(`The listing goes on: console skills --cursor ${first.next?.cursor}`),
    ).toBe(true);
    // A caller that prints lines of its own beside the text keeps room for them.
    const roomy = await readPack(
      pack,
      { read: "skills" },
      { nextPart: (cursor) => `console skills --cursor ${cursor}`, room: 8_000 },
    );
    expect(Buffer.byteLength(roomy.text)).toBeLessThanOrEqual(20_000);
    expect(Buffer.byteLength(roomy.text)).toBeLessThan(Buffer.byteLength(first.text));
  });

  it("stops reading a pack that pages without end, or answers the same page again", async () => {
    const { pack } = await directoryPack();
    let asked = 0;
    const wrapped = (over: Partial<Pack>): Pack => ({
      address: pack.address,
      source: pack.source,
      mount: () => pack.mount(),
      browse: (query) => pack.browse(query),
      find: (query) => pack.find(query),
      skill: (path, cursor) => pack.skill(path, cursor),
      file: (query) => pack.file(query),
      rows: (query) => pack.rows(query),
      code: (query) => pack.code(query),
      ...over,
    });
    const skillThat = (cursorOf: () => string): Pack =>
      wrapped({
        skill: async (path) => {
          asked += 1;
          const body = await pack.skill(path);
          if (body.status !== "ready") throw new Error("the skill is there");
          return { ...body, skill: { ...body.skill, complete: false, nextCursor: cursorOf() } };
        },
      });
    const read = { read: "skill", path: "marketing/ads/SKILL.md" } as const;
    // Every page names a new one: the read gives up at the bound, far above what a skill holds.
    await expect(
      readPack(
        skillThat(() => `page-${asked}`),
        read,
        { json: true },
      ),
    ).rejects.toThrow("The skill did not complete within the pages one read takes.");
    expect(asked).toBe(256);
    // The page asked for comes back naming itself: the read does not ask a third time.
    asked = 0;
    const same = await readPack(
      skillThat(() => "again"),
      read,
      { json: true },
    ).catch((error: unknown) => error);
    expect(same).toBeInstanceOf(PackError);
    expect((same as PackError).code).toBe("invalid_response");
    expect(asked).toBe(2);
    // The listing of the pack is read the same way.
    asked = 0;
    const listing = wrapped({
      find: async (query) => {
        asked += 1;
        const body = await pack.find({ ...query, cursor: undefined });
        if (body.status !== "ready") throw new Error("the listing is there");
        // A page of skills alone: the listing ends at the first document (ADR-0131).
        return {
          ...body,
          items: body.items.filter((item) => item.kind === "skill"),
          nextCursor: "again",
        };
      },
    });
    await expect(readPack(listing, { read: "skills" })).rejects.toThrow(
      "The pack answers more pages of its listing than one read takes.",
    );
    expect(asked).toBe(2);
  });

  // The spellings below were run through bash 3.2, 5.2 and 5.3, zsh 5.9, Windows PowerShell 5.1
  // and PowerShell 7.6, a program that prints its arguments behind each: every one came out as
  // the one word it spells, with nothing in it expanded and the word after it still its own.
  describe("a line printed to run (ADR-0135)", () => {
    it("leaves a word as it is where no shell reads anything of it", () => {
      for (const word of [
        "marketing/ads/SKILL.md",
        "--cursor",
        "./packs/acme",
        "C:/packs/acme",
        "gh/acme/skills@v1.2/docs",
        "https://skillcdn.test:8443/x",
        "a.b/c_d-e+f=g:h@i",
        "bm90LWEtY3Vyc29y",
        "1.50",
        "-",
      ]) {
        expect(shellLine([word]), word).toBe(word);
      }
    });

    it("puts a word in single quotes where a shell would expand, split or drop it", () => {
      // A tilde is a home to bash, zsh and PowerShell 7, first or after `=`; an `@` first is a
      // variable PowerShell spreads, and the word is gone; an `=` first is the path of a command
      // to zsh; PowerShell cuts a word that begins with `-` in two at its first `.`.
      expect(shellLine(["~/packs/acme"])).toBe("'~/packs/acme'");
      expect(shellLine(["a=~/b"])).toBe("'a=~/b'");
      expect(shellLine(["@team/ads/SKILL.md"])).toBe("'@team/ads/SKILL.md'");
      expect(shellLine(["=ls"])).toBe("'=ls'");
      expect(shellLine(["-v1.2"])).toBe("'-v1.2'");
      expect(shellLine(["notes for sales/SKILL.md"])).toBe("'notes for sales/SKILL.md'");
      expect(shellLine(["C:\\my packs\\acme"])).toBe("'C:\\my packs\\acme'");
      // What a shell runs, chains, comments out or makes a list or a pattern of.
      expect(shellLine(["skills/$(x)/`y`/SKILL.md"])).toBe("'skills/$(x)/`y`/SKILL.md'");
      for (const word of ["a;b", "a|b", "a&b", "a<b", "a>b", "#a", "a,b", "a*b", "a?b", "a{b}c"]) {
        expect(shellLine([word]), word).toBe(`'${word}'`);
      }
      for (const word of ["50%", "a^b", "(draft)", "a\\b!c", "$HOME"]) {
        expect(shellLine([word]), word).toBe(`'${word}'`);
      }
      // A letter outside ASCII is nothing to a shell, and is quoted all the same: the plain
      // words are the ones that were run.
      const hangul = String.fromCodePoint(0xb9c8, 0xcf00, 0xd305);
      expect(shellLine([`${hangul}/SKILL.md`])).toBe(`'${hangul}/SKILL.md'`);
    });

    it("puts a word that holds a single quote in double quotes, where nothing is read inside them", () => {
      // No spelling of a single quote inside single quotes serves both: bash ends the word at
      // it, and PowerShell does not parse the `'\''` bash is given in its place.
      expect(shellLine(["it's"])).toBe(`"it's"`);
      expect(shellLine(["skills/it's (draft) a b/SKILL.md"])).toBe(
        `"skills/it's (draft) a b/SKILL.md"`,
      );
      expect(shellLine(["it's 50%, ~/x @y #z; a|b"])).toBe(`"it's 50%, ~/x @y #z; a|b"`);
      // A curly single quote ends a single-quoted word in PowerShell as a straight one does.
      const curly = `it${String.fromCodePoint(0x2019)}s`;
      expect(shellLine([curly])).toBe(`"${curly}"`);
    });

    it("is not made where a word has no spelling that every shell takes whole", () => {
      for (const word of [
        // A single quote beside what a shell reads inside double quotes.
        "skills/it's $(x)/SKILL.md",
        "it's `x`",
        "it's a\\b",
        "it's!",
        `it's ${String.fromCodePoint(0x201c)}x`,
        `it${String.fromCodePoint(0x2019)}s $x`,
        // A double quote, and a backslash that ends a word with a space in it: Windows
        // PowerShell hands a program its words on one line, and writes neither so that the
        // program reads it back.
        'a"b',
        'say "x" twice',
        "C:\\my packs\\",
        // An empty word, which Windows PowerShell drops, and a character that does not show.
        "",
        "a\nb",
        "a\tb",
        `a${String.fromCodePoint(0x200b)}b`,
        `a${String.fromCodePoint(0x202e)}b`,
        `a${String.fromCodePoint(0xd800)}b`,
      ]) {
        expect(shellLine([word]), JSON.stringify(word)).toBeUndefined();
        expect(shellLine(["skillcdn", "skill", word, "--cursor", "c"])).toBeUndefined();
      }
    });

    it("joins the words of a line, each spelled on its own", () => {
      expect(
        shellLine(["skillcdn", "find", "~/packs/acme", "it's", "card news", "--cursor", "c"]),
      ).toBe(`skillcdn find '~/packs/acme' "it's" 'card news' --cursor c`);
      expect(shellLine([])).toBe("");
    });

    it("keeps a word for a program that asks for one, in the spelling of the line where it has one", () => {
      expect(shellWord("marketing/ads/SKILL.md")).toBe("marketing/ads/SKILL.md");
      expect(shellWord("notes for sales/SKILL.md")).toBe("'notes for sales/SKILL.md'");
      expect(shellWord("~/packs/acme")).toBe("'~/packs/acme'");
      expect(shellWord("@team")).toBe("'@team'");
      expect(shellWord("it's")).toBe(`"it's"`);
      // Where the line has none, the word as bash and zsh take it, as before.
      expect(shellWord("it's $x")).toBe(`'it'\\''s $x'`);
    });

    it("is what `@skillcdn/cli/line` exports, as the same values (ADR-0142)", () => {
      const main: Readonly<Record<string, unknown>> = library;
      expect(Object.keys(line).sort()).toEqual([
        "lineWithout",
        "readOnWithoutLine",
        "shellLine",
        "shellWord",
        "shownAtTerminal",
      ]);
      for (const [name, value] of Object.entries(line)) {
        expect(main[name], name).toBe(value);
      }
    });
  });

  it("throws what the pack does not have, and what was not asked right, for the caller to say", async () => {
    const { pack } = await directoryPack();
    const missing = await readPack(
      pack,
      { read: "skill", path: "nowhere/SKILL.md" },
      {
        words: CONSOLE_WORDS,
      },
    ).catch((error: unknown) => error);
    expect(missing).toBeInstanceOf(PackError);
    expect((missing as PackError).code).toBe("skill.not_found");
    expect((missing as PackError).message).toContain(
      "Use console skills or console skills --search",
    );
    expect((missing as PackError).message).toContain("Available: marketing/ads/SKILL.md");
    await expect(readPack(pack, { read: "browse", limit: "0" })).rejects.toThrow(ReadMisuse);
    await expect(readPack(pack, { read: "find", words: "  " })).rejects.toThrow(
      "Say the words to find.",
    );
    expect(() => readNumber("201", "limit", 200)).toThrow(
      "--limit takes an integer between 1 and 200",
    );
    expect(readNumber(undefined, "limit", 200)).toBeUndefined();
    expect(readNumber(7, "offset", 100)).toBe(7);
  });
});
