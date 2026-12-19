import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatAddress, parseAddress } from "@skillcdn/core";
import { WHAT_MAKES_A_PACK } from "@skillcdn/indexer";
import { describe, expect, it } from "vitest";
import { EXIT_CONFIG, EXIT_USAGE, isLaterRelease, runCli } from "./cli.js";
import { documentationAddress, documentationLine } from "./documentation.js";

// What the help may cost whoever reads it (ADR-0131): the list with what holds for every
// command, and one command's page. A command or a paragraph added past them makes room first.
const HELP_MAX_BYTES = 2_750;
const COMMAND_HELP_MAX_BYTES = 1_900;
// What a pack is made of is read whole by whoever writes one with no other page at hand
// (ADR-0174): a topic of the help, held to what one read takes in.
const PACK_TOPIC_MAX_LINES = 60;
const PACK_TOPIC_MAX_BYTES = 3_500;
// Its prose is wrapped as the rest of the help is, to be read in a terminal of the usual width.
const PACK_TOPIC_MAX_COLUMNS = 95;

async function run(args: string[], environment: Record<string, string | undefined> = {}) {
  let out = "";
  let err = "";
  const code = await runCli(args, {
    environment,
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
  });
  return { code, out, err };
}

async function repository(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "skillcdn-cli-"));
  for (const [name, contents] of Object.entries(files)) {
    const parts = name.split("/");
    await mkdir(join(root, ...parts.slice(0, -1)), { recursive: true });
    await writeFile(join(root, ...parts), contents);
  }
  return root;
}

const skill = (name: string, description: string): string =>
  `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n`;

describe("the skillcdn command", () => {
  it("checks a directory and reports what an agent would get", async () => {
    const root = await repository({
      "skills/greeting/SKILL.md": skill("greeting", "Says hello."),
      "docs/guide.md": "# Guide\n",
    });
    const { code, out, err } = await run(["check", root]);
    expect(code).toBe(0);
    expect(err).toBe("");
    // The report says what wrote it: the command's version beside the rules it applied.
    expect(out).toMatch(
      /as SkillCDN would index it \(skillcdn \d+\.\d+\.\d+\S*, reading rules version \d+\): 2 files/,
    );
    expect(out).toContain("Skills: 1");
    expect(out).toContain("- greeting (skills/greeting)");
    expect(out).toContain("Documents outside the skills: 1\n- docs/guide.md");
    expect(out).toContain("What a client is told on connect");
    expect(out).toContain("ok: no index diagnostics");
  });

  it("exits with 1 when the indexer has something to report", async () => {
    const root = await repository({
      "skills/broken/SKILL.md": skill("broken", "Says: hello."),
    });
    const { code, out } = await run(["check", root]);
    expect(code).toBe(1);
    expect(out).toContain("skills/broken/SKILL.md (invalid_front_matter)");
    expect(out).toContain("1 index issue(s) found");
  });

  it("exits with 2 for a directory that cannot be read", async () => {
    const root = await repository({});
    const { code, out } = await run(["check", join(root, "missing")]);
    expect(code).toBe(2);
    expect(out).toContain("not a directory that can be read");
  });

  it("applies the limits from the environment", async () => {
    const root = await repository({
      "skills/first/SKILL.md": skill("first", "The first."),
      "skills/second/SKILL.md": skill("second", "The second."),
    });
    const whole = await run(["check", root]);
    expect(whole.out).toContain("Skills: 2");
    const partial = await run(["check", root], { INDEX_MAX_FILES: "1" });
    expect(partial.out).toContain("over the indexing limits, so the index is partial");
  });

  it("refuses limits it cannot read, naming the variable and never the value", async () => {
    const root = await repository({});
    const { code, out, err } = await run(["check", root], {
      INDEX_MAX_FILES: "many",
      READ_MAX_FILE_BYTES: "1",
    });
    expect(code).toBe(EXIT_CONFIG);
    expect(out).toBe("");
    expect(err).toBe(
      "invalid configuration:\n" +
        "  - INDEX_MAX_FILES: must be an integer between 1 and 100000\n" +
        "  - READ_MAX_FILE_BYTES: must be an integer between 1024 and 16777216\n",
    );
    expect(err).not.toContain("many");
  });

  it("answers a word that is no command with the names, and a misuse with the usage lines alone", async () => {
    // Nothing at all prints the list, as an error: the name was typed alone.
    const bare = await run([]);
    expect(bare.code).toBe(EXIT_USAGE);
    expect(bare.out).toBe("");
    expect(bare.err).toContain("usage: skillcdn <command> [arguments]");
    // A word that is no command is answered with the names, and not with the list and its lines:
    // an agent that mistypes one pays for a sentence.
    for (const args of [["--bogus"], ["lint", "."], ["help", "lint"], ["pack"]]) {
      const { code, out, err } = await run(args);
      expect(code).toBe(EXIT_USAGE);
      expect(out).toBe("");
      // After help, the word is neither a command nor a topic; the topics are named either way.
      expect(err).toMatch(
        new RegExp(
          `^Not a command${args[0] === "help" ? " or a topic" : ""}: \\S+\\. The commands are status, skills, find, .+; skillcdn help says what each is for, and skillcdn help pack what a pack is made of\\.\\n$`,
        ),
      );
      expect(Buffer.byteLength(err)).toBeLessThan(400);
    }
    // A name every object has is no topic either.
    expect((await run(["help", "constructor"])).code).toBe(EXIT_USAGE);
    // A misuse says what was wrong, how the command is written and where the rest is: the usage
    // lines of its page, and not the page.
    const misuse = await run(["check", "a", "b"]);
    expect(misuse.code).toBe(EXIT_USAGE);
    expect(misuse.err).toBe(
      "check takes one directory at most.\n\nusage: skillcdn check [<directory>] [--references [--url <origin>]] [--offline]\n\nskillcdn help check says the rest.\n",
    );
    // An option another command takes is refused, where it was read and dropped: browse does not
    // keep to a folder with --path as find does.
    const stray = await run(["browse", ".", "--path", "docs"]);
    expect(stray.code).toBe(EXIT_USAGE);
    expect(stray.out).toBe("");
    expect(stray.err).toContain("skillcdn browse takes no --path.");
    expect(stray.err).toContain("usage: skillcdn browse [<pack>] [<folder>]");
    // Whatever the parser refuses is a misuse as well: a word where none is taken, an option
    // without its value, an option nobody takes.
    for (const args of [
      ["status", "extra"],
      ["skill", ".", "SKILL.md", "--cursor"],
      ["logins", "--nope"],
    ]) {
      const refused = await run(args);
      expect(refused.code).toBe(EXIT_USAGE);
      expect(refused.err).toContain(`skillcdn help ${args[0]} says the rest.`);
    }
  });

  it("keeps its help short, lists every command once, and names no option a command refuses (ADR-0131)", async () => {
    const help = (await run(["help"])).out;
    expect(Buffer.byteLength(help)).toBeLessThanOrEqual(HELP_MAX_BYTES);
    const names =
      /The commands are (.+); skillcdn help/.exec((await run(["nope"])).err)?.[1]?.split(", ") ??
      [];
    expect(names.length).toBeGreaterThan(10);
    // Each under one of the headings, on a line of its own.
    const listed = [...help.matchAll(/^ {2}([a-z]+)(?: |$)/gm)].map((match) => match[1]);
    expect(listed).toEqual(names);
    // A heading is a line that ends with a colon over the rows of its group.
    expect([...help.matchAll(/^(\S[^\n]*):\n {2}/gm)].map((match) => match[1])).toEqual([
      "Read a pack",
      "Write a pack",
      "Publish a pack",
      "Serve a directory",
      "Connect",
      "Operate a deployment",
    ]);
    for (const name of names) {
      const page = (await run(["help", name])).out;
      expect(page.startsWith(`usage: skillcdn ${name}`)).toBe(true);
      expect(Buffer.byteLength(page)).toBeLessThanOrEqual(COMMAND_HELP_MAX_BYTES);
      // Every option its usage lines name is one it takes: asked for with --help beside it, the
      // command prints its page, where an option it refuses would be a misuse.
      const usage = page.split("\n\n", 1)[0] ?? "";
      for (const [, option, value] of usage.matchAll(/--([a-z-]+)(?: ([<a-z]\S*))?/g)) {
        const given = [`--${option}`, ...(value === undefined ? [] : ["x"])];
        const asked = await run([name, ...given, "--help"]);
        expect({ name, option, code: asked.code }).toEqual({ name, option, code: 0 });
      }
    }
  });

  it("says what a pack is made of in a topic of its help, true to the commands, pages and format it names (ADR-0174)", async () => {
    const { code, out, err } = await run(["help", "pack"]);
    expect(code).toBe(0);
    expect(err).toBe("");
    expect(out.split("\n").length).toBeLessThanOrEqual(PACK_TOPIC_MAX_LINES);
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(PACK_TOPIC_MAX_BYTES);
    expect(out.split("\n").filter((line) => line.length > PACK_TOPIC_MAX_COLUMNS)).toEqual([]);
    // The list names it, and it begins with what a directory that holds no pack is told.
    expect((await run(["help"])).out).toContain("skillcdn help <command>|pack");
    expect(out).toContain(WHAT_MAKES_A_PACK.join("\n"));
    // A topic shares the words of help with the commands, and takes none of their names.
    const names =
      /The commands are (.+); skillcdn help/.exec((await run(["nope"])).err)?.[1]?.split(", ") ??
      [];
    expect(names).not.toContain("pack");
    for (const [, word] of out.matchAll(/skillcdn ([a-z]+)/g)) {
      expect([...names, "help"]).toContain(word);
    }
    // Every page it names is one the documentation publishes.
    const nav: unknown = JSON.parse(
      await readFile(new URL("../../../docs/nav.json", import.meta.url), "utf8"),
    );
    const slugs = JSON.stringify(nav).match(/"slug":\s*"[^"]+"/g) ?? [];
    const named = [...out.matchAll(/\/docs\/([a-z-]+)/g)].map((match) => match[1]);
    expect(named.length).toBeGreaterThanOrEqual(5);
    for (const slug of named) {
      expect(slugs).toContain(`"slug":"${slug}"`);
    }
    // The first manifest it shows is one the reading rules take, beside a document under docs/.
    const example = /\n {2}---\n([\s\S]+?\n) {2}---\n([\s\S]+?)\n\n(?! )/.exec(out);
    const unindented = (text: string) => text.replaceAll(/^ {2}/gm, "");
    const root = await repository({
      "SKILLCDN.md": `---\n${unindented(example?.[1] ?? "")}---\n${unindented(example?.[2] ?? "")}\n`,
      "docs/berths.md": "# Berths\n\nBerth nine takes the deepest draught.\n",
    });
    const checked = await run(["check", root, "--offline"]);
    expect(checked.out).toContain("  name: Harbour office\n");
    expect(checked.out).toContain("  rules: ");
    expect(checked.out).not.toContain("  rules: none");
    expect(checked.out).toContain("warnings: none");
    expect(checked.code).toBe(0);
  });

  it("fails check on a directory that holds no pack, and sends it to the topic (ADR-0174)", async () => {
    const root = await repository({ "kiln log.md": "# Kiln log\n", "glazes.txt": "Celadon.\n" });
    const { code, out } = await run(["check", root, "--offline"]);
    expect(code).toBe(1);
    expect(out).toContain(
      `${root} holds no pack: no SKILLCDN.md at its root, no skill and no document.\n${WHAT_MAKES_A_PACK.join("\n")}\nskillcdn help pack says what a pack is made of.\nno pack: nothing would be served\n`,
    );
    expect(out).toContain(
      '- Markdown or JSON outside the directories documents are read from (docs/ here: no SKILLCDN.md above them names others in "documents"): 1 file (kiln log.md)\n',
    );
  });

  it("says beside the report of check that a later version is published, and asks nothing when told not to", async () => {
    const root = await repository({ "skills/greeting/SKILL.md": skill("greeting", "Says hello.") });
    const asked: string[] = [];
    const checked = async (
      answer: () => Promise<Response>,
      args: string[] = [],
      environment: Record<string, string | undefined> = {},
    ) => {
      let out = "";
      let err = "";
      const code = await runCli(["check", root, ...args], {
        environment,
        stdout: (text) => {
          out += text;
        },
        stderr: (text) => {
          err += text;
        },
        fetch: (input) => {
          asked.push(input);
          return answer();
        },
      });
      return { code, out, err };
    };
    const latest = (version: string) => async () => Response.json({ latest: version });
    const plain = await run(["check", root]);

    const stale = await checked(latest("999.0.0"));
    expect(stale.code).toBe(0);
    // The report is the same with or without the answer: the line stands beside it.
    expect(stale.out).toBe(plain.out);
    expect(stale.err).toMatch(
      /^skillcdn 999\.0\.0 is published, and this is \d+\.\d+\.\d+\S*: a later version may read a pack by later rules\. Run npx @skillcdn\/cli@latest check, or update the command that is installed\. --offline asks nothing\.\n$/,
    );
    expect(asked).toEqual(["https://registry.npmjs.org/-/package/@skillcdn%2Fcli/dist-tags"]);

    // Nothing is said of the same version, an older one, or the placeholder a publish leaves.
    for (const version of ["0.0.1", "0.0.0-stage", "not a version"]) {
      expect((await checked(latest(version))).err).toBe("");
    }
    // No network, or a registry that does not answer as one, is not the check's affair.
    const failures: (() => Promise<Response>)[] = [
      async () => {
        throw new TypeError("fetch failed");
      },
      async () => new Response("gone", { status: 503 }),
      async () => new Response("<html>", { status: 200 }),
      async () => Response.json(["latest"]),
    ];
    for (const failure of failures) {
      const answered = await checked(failure);
      expect(answered.code).toBe(0);
      expect(answered.err).toBe("");
      expect(answered.out).toBe(plain.out);
    }

    asked.length = 0;
    expect((await checked(latest("999.0.0"), ["--offline"])).err).toBe("");
    expect((await checked(latest("999.0.0"), [], { SKILLCDN_OFFLINE: "1" })).err).toBe("");
    expect(asked).toEqual([]);
  });

  it("tells a later release from one that is not", () => {
    expect(isLaterRelease("0.6.0", "0.5.3")).toBe(true);
    expect(isLaterRelease("0.5.10", "0.5.9")).toBe(true);
    expect(isLaterRelease("1.0.0", "0.99.99")).toBe(true);
    expect(isLaterRelease("0.5.3", "0.5.3")).toBe(false);
    expect(isLaterRelease("0.5.2", "0.5.3")).toBe(false);
    expect(isLaterRelease("0.0.0-stage", "0.5.3")).toBe(false);
    expect(isLaterRelease("0.6.0", "unknown")).toBe(false);
  });

  it("prints its help and its version", async () => {
    const help = await run(["--help"]);
    expect(help.code).toBe(0);
    expect(help.out).toContain("usage: skillcdn <command> [arguments]");
    expect(help.out).toContain("Exit codes:");
    const one = await run(["check", "--help"]);
    expect(one.out).toContain("usage: skillcdn check [<directory>]");
    const version = await run(["-v"]);
    expect(version.code).toBe(0);
    expect(version.out).toMatch(/^\d+\.\d+\.\d+\S*\n$/);
  });

  it("says where the documentation of its version is, under the list and beside the version (ADR-0190)", async () => {
    const version = (await run(["--version"])).out.trim();
    const address = `https://skillcdn.ai/gh/skillcdn/skillcdn@@skillcdn/cli@${version}:`;
    expect(documentationAddress(version)).toBe(address);
    // The address is one the command reads: the repository at the tag of the release, whose ref
    // holds a slash and so ends with a colon.
    const parsed = parseAddress(new URL(address).pathname);
    expect(parsed.ok && parsed.value.ref).toEqual({
      kind: "name",
      name: `@skillcdn/cli@${version}`,
    });
    expect(parsed.ok && formatAddress(parsed.value)).toBe(new URL(address).pathname);
    expect(parsed.ok && parsed.value.path).toBe("");
    // Under the list, as its last lines, where the command is asked for its help or for nothing.
    const line = `The documentation of this version is a pack, for skillcdn find or an MCP client:\n${address}\n`;
    expect((await run(["help"])).out.endsWith(`\n\n${line}`)).toBe(true);
    expect((await run(["--help"])).out.endsWith(line)).toBe(true);
    const bare = await run([]);
    expect(bare.out).toBe("");
    expect(bare.err.endsWith(line)).toBe(true);
    // Beside the version on standard error, so that what reads the version reads it alone.
    for (const flag of ["--version", "-v"]) {
      const asked = await run([flag]);
      expect(asked.out).toBe(`${version}\n`);
      expect(asked.err).toBe(line);
    }
    // A page of one command, and a topic, stay their own.
    expect((await run(["help", "find"])).out).not.toContain(address);
    // A version that is no release's has no tag to name: the documentation as it is now.
    expect(documentationAddress(undefined)).toBe("https://skillcdn.ai/gh/skillcdn/skillcdn");
    expect(documentationAddress("unknown")).toBe("https://skillcdn.ai/gh/skillcdn/skillcdn");
    expect(documentationAddress("1.2.3-next.1")).toBe("https://skillcdn.ai/gh/skillcdn/skillcdn");
    expect(documentationAddress("1.2.3: x")).toBe("https://skillcdn.ai/gh/skillcdn/skillcdn");
    expect(documentationLine("1.2.3")).toContain("skillcdn@@skillcdn/cli@1.2.3:\n");
  });
});
