import { describe, expect, it } from "vitest";
import * as cli from "./cli.js";
import { expectRecorded } from "./testing/surface.js";

// The command as its own table declares it (ADR-0131), compared with its record in `surface/`:
// part of the surface a release may not break without saying so (docs/specs/stability.md).
// Nothing here is a list kept by hand: the table is what parses a command and refuses an option.

const { ADMIN_VERBS, OPTIONS, TABLE, TOPICS } = cli;

/** An option as it is written on a line, with what follows it. */
function written(name: string): string {
  const option: { readonly type: string; readonly short?: string; readonly multiple?: boolean } =
    OPTIONS[name as keyof typeof OPTIONS];
  return [
    `--${name}`,
    ...(option.short === undefined ? [] : [`-${option.short}`]),
    ...(option.type === "boolean" ? [] : [option.multiple === true ? "<text>..." : "<text>"]),
  ].join(" ");
}

describe("the surface of the command", () => {
  it("takes the commands, the options and the verbs that are recorded, and exits as recorded", async () => {
    // By name, whatever the order of the list: a command's own line, then its options.
    const byName = <Row>(table: Readonly<Record<string, Row>>): [string, Row][] =>
      Object.entries(table).sort(([a], [b]) => (a < b ? -1 : 1));
    const commands = byName<(typeof TABLE)[keyof typeof TABLE]>(TABLE).flatMap(([name, row]) => [
      `skillcdn ${name} ${row.takes}`.trimEnd(),
      ...row.options.map((option) => `skillcdn ${name} ${written(option)}`).sort(),
    ]);
    const verbs = byName<(typeof ADMIN_VERBS)[keyof typeof ADMIN_VERBS]>(ADMIN_VERBS).flatMap(
      ([name, verb]) => [
        `skillcdn admin ${name} (at most ${verb.words} ${verb.words === 1 ? "word" : "words"} after the verb)`,
        ...verb.options.map((option) => `skillcdn admin ${name} ${written(option)}`).sort(),
      ],
    );
    const constants = (prefix: string): string[] =>
      Object.entries<unknown>(cli)
        .filter(([name]) => name.startsWith(prefix))
        .map(([name, value]) => `${name} = ${JSON.stringify(value)}`)
        .sort();
    // An option no command takes would be parsed and refused by every one of them.
    const taken = new Set<string>(Object.values(TABLE).flatMap((row) => row.options));
    expect(Object.keys(OPTIONS).filter((name) => name !== "help" && !taken.has(name))).toEqual([]);
    await expectRecorded(
      "command",
      [
        "The skillcdn command as its table declares it (src/cli.ts): every command with what",
        "follows its name and each option it takes, the verbs of `admin` with theirs, the",
        "topics of the help, what a run exits with beside 0, and where it reads and serves",
        "when nothing says otherwise. Every command takes --help; an option not listed for a",
        "command is refused by it.",
      ],
      [
        ...commands,
        "",
        ...verbs,
        "",
        `skillcdn <command> ${written("help")}`,
        ...Object.keys(TOPICS)
          .map((topic) => `skillcdn help ${topic}`)
          .sort(),
        "",
        ...constants("EXIT_"),
        "",
        ...constants("DEFAULT_"),
      ],
    );
  });
});
