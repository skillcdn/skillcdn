// Fails when a decision that something cites cannot be found, or when the pages of decisions
// have grown past what they are for (ADR-0195). A decision is an entry of a page of docs/adr/,
// under a heading that carries its numbers: `## ADR-0118, ADR-0122: <what is decided>`. Code and
// documents cite a decision by its number, so every number cited must stand in exactly one
// heading, and `git grep -n "^## .*ADR-0118" docs/adr` finds it. There is no index to keep: the
// headings are the index.
//
// `node scripts/check-decisions.mjs --next` prints the number a new decision takes.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const FOLDER = "docs/adr/";
const README = `${FOLDER}README.md`;
// A page is read whole when work in its area begins, so it stays the size of one read.
const PAGE_WARN_BYTES = 16 * 1024;
const PAGE_FAIL_BYTES = 24 * 1024;
// An entry says what is decided, why, and what was turned down. One that grows past this is
// carrying behaviour, which belongs in the specification the entry names.
const ENTRY_WARN_CHARS = 1400;
const ENTRY_FAIL_CHARS = 2000;

const HEADING = /^#{2,3} (ADR-\d{4}(?:, ADR-\d{4})*): \S.*$/;
const NUMBER = /ADR-(\d{4})/g;
// What a release wrote stays as it was written, and a fixture is data.
const NOT_READ = /(^|\/)CHANGELOG\.md$|\/fixtures\/|^pnpm-lock\.yaml$|^\.changeset\/README\.md$/;
const TEXT = /\.(md|mdx|ts|tsx|mts|cts|js|mjs|cjs|json|jsonc|yaml|yml|sql|css|html|sh|txt|toml)$/;
// The form of a number where a document explains the form.
const PLACEHOLDERS = new Set(["0000"]);

const tracked = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
)
  .split("\0")
  .filter((file) => file.length > 0 && existsSync(file))
  .sort();

const failures = [];
const warnings = [];

// The pages, and the numbers each heading carries.
const pages = tracked.filter(
  (file) => file.startsWith(FOLDER) && file.endsWith(".md") && file !== README,
);
const home = new Map();
let entries = 0;
for (const page of pages) {
  const content = readFileSync(page, "utf8");
  const bytes = Buffer.byteLength(content, "utf8");
  if (bytes > PAGE_FAIL_BYTES)
    failures.push(`${page}: ${bytes} bytes, over the ${PAGE_FAIL_BYTES} a page may hold`);
  else if (bytes > PAGE_WARN_BYTES)
    warnings.push(`${page}: ${bytes} bytes, over the ${PAGE_WARN_BYTES} it should stay under`);
  const lines = content.split("\n");
  let open;
  const close = (end) => {
    if (open === undefined) return;
    const chars = lines
      .slice(open.at + 1, end)
      .join("\n")
      .trim().length;
    const where = `${page}:${open.at + 1}: ${open.numbers}`;
    if (chars > ENTRY_FAIL_CHARS)
      failures.push(
        `${where}: ${chars} characters, over the ${ENTRY_FAIL_CHARS} an entry may hold`,
      );
    else if (chars > ENTRY_WARN_CHARS)
      warnings.push(
        `${where}: ${chars} characters, over the ${ENTRY_WARN_CHARS} it should stay under`,
      );
    open = undefined;
  };
  lines.forEach((line, at) => {
    if (!/^#{1,3} /.test(line)) return;
    close(at);
    if (!/^#{2,3} .*ADR-\d/.test(line)) return;
    const heading = HEADING.exec(line);
    if (heading === null) {
      failures.push(
        `${page}:${at + 1}: a heading of a decision is written "## ADR-NNNN, ADR-NNNN: what is decided"`,
      );
      return;
    }
    entries += 1;
    open = { at, numbers: heading[1] };
    for (const [, number] of heading[1].matchAll(NUMBER)) {
      const other = home.get(number);
      if (other !== undefined)
        failures.push(`${page}:${at + 1}: ADR-${number} already stands in a heading of ${other}`);
      else home.set(number, page);
    }
  });
  close(lines.length);
}

if (process.argv.includes("--next")) {
  const last = Math.max(0, ...[...home.keys()].map(Number));
  process.stdout.write(`ADR-${String(last + 1).padStart(4, "0")}\n`);
  process.exit(0);
}

// The README names every page, and nothing that is not one.
if (existsSync(README)) {
  const readme = readFileSync(README, "utf8");
  const named = new Set([...readme.matchAll(/\]\(([a-z0-9-]+\.md)\)/g)].map((link) => link[1]));
  for (const page of pages) {
    const name = page.slice(FOLDER.length);
    if (!named.has(name)) failures.push(`${README}: does not name the page ${name}`);
    named.delete(name);
  }
  for (const name of named) failures.push(`${README}: names ${name}, which is no page`);
} else {
  failures.push(`${README}: is missing`);
}

// Every number cited, and every link to a page of decisions.
const OLD_FILE = /adr\/\d{4}-[a-z0-9-]+\.md/;
const LINK = /\[ADR-(\d{4})\]\(([^)\s]*\/)?adr\/([a-z0-9-]+)\.md[^)]*\)/g;
const unknown = [];
for (const file of tracked) {
  if (!TEXT.test(file) || NOT_READ.test(file) || file === "scripts/check-decisions.mjs") continue;
  const content = readFileSync(file, "utf8");
  if (!content.includes("ADR-") && !content.includes("adr/")) continue;
  content.split("\n").forEach((line, at) => {
    for (const [, number] of line.matchAll(NUMBER)) {
      if (!home.has(number) && !PLACEHOLDERS.has(number))
        unknown.push(`${file}:${at + 1}: ADR-${number}`);
    }
    // A test writes documents of its own, with files of its own.
    if (OLD_FILE.test(line) && !/\.test\.tsx?$/.test(file))
      failures.push(`${file}:${at + 1}: links a file of one decision; link the page of its area`);
    for (const [, number, , page] of line.matchAll(LINK)) {
      const held = home.get(number);
      if (held !== undefined && held !== `${FOLDER}${page}.md`)
        failures.push(
          `${file}:${at + 1}: ADR-${number} is linked to ${page}.md and stands in ${held.slice(FOLDER.length)}`,
        );
    }
  });
}
if (unknown.length > 0)
  failures.push(
    `${unknown.length} citations of a number that stands in no heading of ${FOLDER}:\n  ${unknown.join("\n  ")}`,
  );

const HOW =
  "what an entry holds and how a decision is cited is in docs/adr/README.md; behaviour belongs in the specification";
if (warnings.length > 0)
  process.stderr.write(`decisions: growing long; ${HOW}:\n  ${warnings.join("\n  ")}\n`);
if (failures.length > 0) {
  process.stderr.write(`decisions: ${HOW}:\n  ${failures.join("\n  ")}\n`);
  process.exit(1);
}
process.stdout.write(
  `ok: ${entries} decisions under ${home.size} numbers on ${pages.length} pages of ${FOLDER}\n`,
);
