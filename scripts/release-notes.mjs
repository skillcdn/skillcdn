// One changelog for a release (ADR-0208). The packages and the image share a version, and
// `changeset version` writes what changed into a changelog for each of them, the same entry into
// every one it names. This gathers the entries of a version into `CHANGELOG.md` at the root, each
// once with what it is of, what takes something away first: the page the documentation publishes
// and the text of the one release the git host shows.
//
//   node scripts/release-notes.mjs                  write the section of the current version
//   node scripts/release-notes.mjs --check          fail where that section is stale (pnpm check)
//   node scripts/release-notes.mjs --print 0.9.0    print the section of a version, for a release
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILE = "CHANGELOG.md";
const VERSION = /^\d+\.\d+\.\d+$/;

/** What stands above the releases. */
export const HEAD = `# Changelog

What each release of SkillCDN changed, newest first: the packages on npm and the image, which share one version.
An entry that begins with \`Breaking:\` takes something away or changes what it means, and one that begins with \`Deprecated:\` says that a later release will ([what a release keeps](docs/specs/stability.md)).
Each entry names what it is of: a package by its name, and \`image\` for what an installation runs.
The releases before 0.8.0 are in the changelog of each package.
`;

/** The kinds an entry is of, in the order a section shows them, by what its text begins with. */
const KINDS = [
  { title: "Breaking", begins: /^Breaking:/ },
  { title: "Deprecated", begins: /^Deprecated:/ },
  { title: "Changes", begins: /^/ },
];

/** What a member of the version group is called in an entry: the image for the server. */
export function labelOf(name) {
  const short = name.replace(/^@[^/]+\//, "");
  return short === "server" ? "image" : short;
}

/**
 * The lines `changeset version` puts in front of an entry's text: a pull request, the commit and
 * whom it thanks. Kept apart from the text, which alone says that two entries are one.
 */
const PREFIX =
  /^(?:\[#\d+\]\([^)]*\) )?(?:\[`[0-9a-f]+`\]\([^)]*\) )?(?:Thanks (?:\[@[^\]]+\]\([^)]*\)(?:, | and )?)+! )?- /;

/**
 * The entries of one version in a package's changelog, each as its text without the prefix and
 * with the commit the prefix linked, where it did. The lines that only say which dependencies
 * moved are no entries.
 */
export function entriesOf(changelog, version) {
  const lines = changelog.replaceAll("\r\n", "\n").split("\n");
  const from = lines.indexOf(`## ${version}`);
  if (from < 0) {
    return [];
  }
  const entries = [];
  let open;
  const close = () => {
    if (open !== undefined) {
      while (open.at(-1)?.trim() === "") open.pop();
      entries.push(open);
      open = undefined;
    }
  };
  for (const line of lines.slice(from + 1)) {
    if (line.startsWith("## ")) break;
    if (line.startsWith("#")) {
      close();
    } else if (line.startsWith("- ")) {
      close();
      open = [line.slice(2)];
    } else if (open !== undefined) {
      open.push(line.startsWith("  ") ? line.slice(2) : line.trimEnd());
    }
  }
  close();
  return entries
    .map(([first, ...rest]) => {
      const prefix = PREFIX.exec(first)?.[0] ?? "";
      const commit = /\[`[0-9a-f]+`\]\([^)]*\)/.exec(prefix)?.[0];
      return { text: [first.slice(prefix.length), ...rest].join("\n"), commit };
    })
    .filter((entry) => !entry.text.startsWith("Updated dependencies"));
}

/**
 * The section of a version, without its heading: every entry once, under its kind, with the
 * members it is of in their order. An entry of every member is about the release itself: it
 * stands first, as the words the release opens with, and names nobody. `members` are
 * `{ name, changelog }` in the order of the group.
 */
export function sectionOf(members, version) {
  const gathered = new Map();
  for (const { name, changelog } of members) {
    for (const { text, commit } of entriesOf(changelog, version)) {
      const entry = gathered.get(text) ?? { text, commit, of: [] };
      entry.commit ??= commit;
      entry.of.push(labelOf(name));
      gathered.set(text, entry);
    }
  }
  const all = [...gathered.values()];
  const ofTheRelease = all.filter(
    (entry) => members.length > 1 && entry.of.length === members.length,
  );
  const left = all.filter((entry) => !ofTheRelease.includes(entry));
  const parts = ofTheRelease.map((entry) => `${entry.text}\n`);
  for (const { title, begins } of KINDS) {
    const mine = left.filter((entry) => begins.test(entry.text));
    for (const entry of mine) left.splice(left.indexOf(entry), 1);
    if (mine.length === 0) continue;
    const items = mine.map(({ text, commit, of }) => {
      const [first, ...rest] = text.split("\n");
      const head = `- **${of.join(", ")}**${commit ? ` (${commit})` : ""} · ${first}`;
      return [head, ...rest.map((line) => (line === "" ? "" : `  ${line}`))].join("\n");
    });
    parts.push(`### ${title}\n\n${items.join("\n\n")}\n`);
  }
  return parts.length === 0 ? "No changes in this release.\n" : parts.join("\n");
}

/** The sections of a changelog file by version, in the order they stand, and what is above them. */
export function sectionsIn(text) {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  const sections = [];
  let head = [];
  for (const line of lines) {
    const version = /^## (\d+\.\d+\.\d+)$/.exec(line)?.[1];
    if (version !== undefined) {
      sections.push({ version, lines: [] });
    } else if (sections.length === 0) {
      head.push(line);
    } else {
      sections.at(-1).lines.push(line);
    }
  }
  const trimmed = (body) => `${body.join("\n").trim()}\n`;
  head = trimmed(head);
  return {
    head,
    sections: sections.map(({ version, lines: body }) => ({ version, body: trimmed(body) })),
  };
}

/** The file with the section of `version` written, in the place of the one it had or on top. */
export function withSection(text, version, body) {
  const { sections } = sectionsIn(text);
  const others = sections.filter((section) => section.version !== version);
  const all = [{ version, body }, ...others].sort((a, b) => compareVersions(b.version, a.version));
  return `${HEAD}\n${all.map((section) => `## ${section.version}\n\n${section.body}`).join("\n")}`;
}

function compareVersions(a, b) {
  const [x, y] = [a, b].map((version) => version.split(".").map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** The members of the version group with their changelogs, in the group's order. */
function readMembers() {
  const group = JSON.parse(readFileSync(join(ROOT, ".changeset", "config.json"), "utf8")).fixed[0];
  const directories = new Map();
  for (const parent of ["packages", "apps"]) {
    for (const entry of readdirSync(join(ROOT, parent), { withFileTypes: true })) {
      const manifest = join(ROOT, parent, entry.name, "package.json");
      if (entry.isDirectory() && existsSync(manifest)) {
        const { name, version } = JSON.parse(readFileSync(manifest, "utf8"));
        directories.set(name, { directory: join(ROOT, parent, entry.name), version });
      }
    }
  }
  return group.map((name) => {
    const found = directories.get(name);
    if (found === undefined) {
      throw new Error(`${name} is in the version group and is no workspace`);
    }
    const file = join(found.directory, "CHANGELOG.md");
    return {
      name,
      version: found.version,
      changelog: existsSync(file) ? readFileSync(file, "utf8") : "",
    };
  });
}

function main(args) {
  const members = readMembers();
  const versions = new Set(members.map((member) => member.version));
  const [current] = versions;
  if (versions.size !== 1 || !VERSION.test(current ?? "")) {
    process.stderr.write(
      `The members of the version group share one version: ${[...versions].join(", ")}\n`,
    );
    return 1;
  }
  const file = join(ROOT, FILE);
  const written = existsSync(file) ? readFileSync(file, "utf8").replaceAll("\r\n", "\n") : "";
  if (args[0] === "--print") {
    const version = args[1] ?? current;
    const found = sectionsIn(written).sections.find((section) => section.version === version);
    if (found === undefined) {
      process.stderr.write(`${FILE} has no section of ${version}\n`);
      return 1;
    }
    process.stdout.write(found.body);
    return 0;
  }
  const next = withSection(written, current, sectionOf(members, current));
  if (args[0] === "--check") {
    if (next !== written) {
      process.stderr.write(
        `${FILE} is not what the changelogs of ${current} give: run \`node scripts/release-notes.mjs\` and commit it.\n`,
      );
      return 1;
    }
    process.stdout.write(`${FILE}: the section of ${current} is what the changelogs give. ok\n`);
    return 0;
  }
  if (next !== written) {
    writeFileSync(file, next);
    process.stdout.write(`${FILE}: wrote the section of ${current}\n`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = main(process.argv.slice(2));
}
