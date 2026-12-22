// A published package leads to the files of its own version (ADR-0190). Its README, its changelog
// and the pages it carries are written with links to the default branch, where a reader of the
// repository wants to land and where `pnpm check` can see that a README's lead somewhere. While
// the package is packed, every such link names the tag of the package's release in place of the
// branch, so a page that moves later moves under no version that is out; afterwards the files
// are as they were written. Run in the package's directory, by its scripts:
//
//   node ../../scripts/pack-links.mjs pin       the last step of `prepack`, after docs/ is written
//   node ../../scripts/pack-links.mjs restore   a step of `postpack`
//
// The tag is the one the release makes for the package, `<name>@<version>`, which holds a slash
// and is a ref of the git host all the same.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/** The default branch, which the links are written with. */
export const BRANCH = "main";
/** What comes before the ref in a link to a file, to a folder and to the bytes of a file. */
export const BEFORE_REF = [
  "https://github.com/skillcdn/skillcdn/blob/",
  "https://github.com/skillcdn/skillcdn/tree/",
  "https://raw.githubusercontent.com/skillcdn/skillcdn/",
];

/** The tag the release makes for a package. */
export function tagOf(name, version) {
  return `${name}@${version}`;
}

function swap(text, from, to) {
  let out = text;
  for (const before of BEFORE_REF) out = out.replaceAll(`${before}${from}/`, `${before}${to}/`);
  return out;
}

/** The text with every link to the default branch leading to the tag. */
export function pin(text, tag) {
  return swap(text, BRANCH, tag);
}

/** The text as it was written: what `pin` made of a text that named no tag. */
export function restore(text, tag) {
  return swap(text, tag, BRANCH);
}

/** Every link of a text into the repository's files: the ref and the path, or what follows where no ref is read. */
export function repositoryLinks(text) {
  const found = [];
  for (const before of BEFORE_REF) {
    let at = text.indexOf(before);
    while (at !== -1) {
      const rest = /^[^\s)"'<>#?]*/.exec(text.slice(at + before.length))?.[0] ?? "";
      const onBranch = rest.startsWith(`${BRANCH}/`);
      found.push({
        folder: before.endsWith("/tree/"),
        ref: onBranch ? BRANCH : undefined,
        path: onBranch ? rest.slice(BRANCH.length + 1) : rest,
      });
      at = text.indexOf(before, at + before.length);
    }
  }
  return found;
}

/** The Markdown files of a directory and of what is under it. */
function pages(directory) {
  if (!existsSync(directory)) return [];
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...pages(path));
    else if (entry.name.endsWith(".md")) found.push(path);
  }
  return found;
}

function main() {
  const action = process.argv[2];
  if (process.argv.length !== 3 || (action !== "pin" && action !== "restore")) {
    process.stderr.write("usage: node ../../scripts/pack-links.mjs pin|restore\n");
    process.exit(64);
  }
  const directory = process.cwd();
  const manifest = join(directory, "package.json");
  const readme = join(directory, "README.md");
  // The root of a checkout has both files as well, and its docs/ is the documentation itself.
  if (
    !existsSync(manifest) ||
    !existsSync(readme) ||
    existsSync(join(directory, "docs", "nav.json"))
  ) {
    process.stderr.write(
      `pack-links: ${directory} is no package: run this in a package's directory\n`,
    );
    process.exit(64);
  }
  const { name, version } = JSON.parse(readFileSync(manifest, "utf8"));
  const tag = tagOf(name, version);
  const written = [readme, join(directory, "CHANGELOG.md")].filter((file) => existsSync(file));
  for (const file of [...written, ...pages(join(directory, "docs"))]) {
    const text = readFileSync(file, "utf8");
    const next = action === "pin" ? pin(text, tag) : restore(text, tag);
    if (next !== text) writeFileSync(file, next);
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
