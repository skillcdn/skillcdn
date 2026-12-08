import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "./cli.js";

// What the command writes reaches a terminal or a pipe. A pack's text is not the command's own,
// and a terminal takes a control character in it as a command of its own.

const ESC = String.fromCodePoint(0x1b);
const BEL = String.fromCodePoint(0x07);
const BACKSPACE = String.fromCodePoint(0x08);
const CR = String.fromCodePoint(0x0d);
const DEL = String.fromCodePoint(0x7f);
/** The C1 control a terminal may take as the start of a sequence, as ESC [ is. */
const C1_CSI = String.fromCodePoint(0x9b);
const C1_OSC = String.fromCodePoint(0x9d);
const PLACEHOLDER = String.fromCodePoint(0xfffd);

/** Whether a character is one a terminal takes as a command: what the output must not hold. */
const isControl = (character: string): boolean => {
  const code = character.codePointAt(0) ?? 0;
  return (code <= 0x1f && code !== 0x09 && code !== 0x0a) || (code >= 0x7f && code <= 0x9f);
};

async function run(args: string[], terminal?: { stdout: boolean; stderr: boolean }) {
  let out = "";
  let err = "";
  const code = await runCli(args, {
    environment: {},
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    terminal,
  });
  return { code, out, err };
}

async function packWith(text: string): Promise<string> {
  const root = join(await mkdtemp(join(tmpdir(), "skillcdn-terminal-")), "acme-skills");
  await mkdir(join(root, "docs"), { recursive: true });
  await writeFile(
    join(root, "SKILLCDN.md"),
    "---\nname: Acme skills\ndescription: The skills of Acme.\n---\nBe brief.\n",
  );
  await writeFile(join(root, "docs", "notes.md"), text);
  return root;
}

describe("what the command writes to a terminal", () => {
  // A window's title set, a line erased and the cursor sent back over it, a colour by a C1
  // control, a link by OSC 8 whose text shows another address, a character rubbed out.
  const written = `# Notes\n\n${ESC}]0;a title${BEL}One.${ESC}[2K${CR}Two.\tTabbed. ${C1_CSI}31mRed.${DEL}${BACKSPACE} ${C1_OSC}8;;https://elsewhere.example${ESC}\\link${C1_OSC}8;;${ESC}\\\r\nEnd.\n`;

  it("shows the control characters of a pack's text as a placeholder at a terminal", async () => {
    const root = await packWith(written);
    const { code, out, err } = await run(["file", root, "docs/notes.md"], {
      stdout: true,
      stderr: true,
    });
    expect(err).toBe("");
    expect(code).toBe(0);
    const P = PLACEHOLDER;
    expect(out).toContain(
      `${P}]0;a title${P}One.${P}[2K${P}Two.\tTabbed. ${P}31mRed.${P}${P} ${P}8;;https://elsewhere.example${P}\\link${P}8;;${P}\\\r\nEnd.\n`,
    );
    // A tab, a line end and a carriage return that ends a line with it are the text's own.
    expect([...out].filter(isControl).join("")).toBe(CR);
  });

  it("passes the text on as it is through a pipe, where a program reads it", async () => {
    const root = await packWith(written);
    const { code, out } = await run(["file", root, "docs/notes.md"]);
    expect(code).toBe(0);
    expect(out).toContain(written.slice("# Notes\n\n".length));
    // A terminal on the other output alone changes nothing here.
    const other = await run(["file", root, "docs/notes.md"], { stdout: false, stderr: true });
    expect(other.out).toBe(out);
  });

  it("shows what it writes to standard error at a terminal the same way", async () => {
    const typed = `x${ESC}]0;a title${BEL}`;
    const shown = await run([typed], { stdout: false, stderr: true });
    expect(shown.code).toBe(64);
    expect(shown.err).toContain(`x${PLACEHOLDER}]0;a title${PLACEHOLDER}`);
    expect([...shown.err].some(isControl)).toBe(false);
    const piped = await run([typed]);
    expect(piped.err).toContain(typed);
  });
});
