// Every published package says where the documentation of its own version is (ADR-0190): its
// README names the repository at the tag of the release, `...skillcdn@@skillcdn/<name>@<version>:`,
// which is the documentation pack as it was when that version was made. The version is written
// here, when the packages are versioned, so that the README a registry shows is the one of the
// version it shows it for.
//
//   node scripts/stamp-documentation-version.mjs           write each README's version
//   node scripts/stamp-documentation-version.mjs --check   fail where one is stale (pnpm check)
//
// The check also holds what the rest of the decision asks of a package: the changelog is among
// the files it publishes, its homepage is a page of the documentation, and the repository's own
// pack serves its directory, where its README and its changelog are. And it holds the links of a
// README into the repository's files: each is written to the default branch and leads to
// something that is there, and the package is packed with them at the tag of its release
// (scripts/pack-links.mjs).
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { BRANCH, pin, repositoryLinks, restore, tagOf } from "./pack-links.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const check = process.argv.includes("--check");

/** The repository's own pack, as an address at the public service. */
const PACK = "gh/skillcdn/skillcdn";
const DOCS = "https://skillcdn.ai/docs";
const VERSION = /^\d+\.\d+\.\d+$/;

/**
 * The members of the version group: the packages the registry has, and the server, which is
 * versioned with them and never published (ADR-0208).
 */
const versioned = new Set(
  JSON.parse(readFileSync(join(ROOT, ".changeset", "config.json"), "utf8")).fixed.flat(),
);

/** Every workspace directory with its manifest. */
function workspaces() {
  const found = [];
  for (const parent of ["packages", "apps"]) {
    for (const entry of readdirSync(join(ROOT, parent), { withFileTypes: true })) {
      const file = join(ROOT, parent, entry.name, "package.json");
      if (entry.isDirectory() && existsSync(file)) {
        found.push({
          directory: `${parent}/${entry.name}`,
          manifest: JSON.parse(readFileSync(file, "utf8")),
        });
      }
    }
  }
  return found;
}

/** The document roots of the repository's own pack: the list under `documents:` of its manifest. */
const served = new Set(
  (
    /^documents:\r?\n((?: {2}- .+\r?\n)+)/m.exec(
      readFileSync(join(ROOT, "SKILLCDN.md"), "utf8"),
    )?.[1] ?? ""
  )
    .split("\n")
    .map((line) => line.replace(/^ {2}- /, "").trim())
    .filter((line) => line !== ""),
);

const problems = [];
let written = 0;
const seen = new Set();
for (const { directory, manifest } of workspaces()) {
  const { name, version } = manifest;
  if (!versioned.has(name)) continue;
  seen.add(name);
  // The server has the version and no page on a registry: nothing below is asked of it.
  if (manifest.private === true && name === "@skillcdn/server") continue;
  if (manifest.private === true || typeof version !== "string" || !VERSION.test(version)) {
    problems.push(`${directory}/package.json: a published package has a version of three numbers`);
    continue;
  }
  if (!Array.isArray(manifest.files) || !manifest.files.includes("CHANGELOG.md")) {
    problems.push(`${directory}/package.json: "files" does not list CHANGELOG.md`);
  }
  if (typeof manifest.homepage !== "string" || !manifest.homepage.startsWith(DOCS)) {
    problems.push(`${directory}/package.json: "homepage" is not a page under ${DOCS}`);
  }
  if (!served.has(directory)) {
    problems.push(`SKILLCDN.md does not serve ${directory}: name it under "documents"`);
  }
  const file = join(ROOT, directory, "README.md");
  const text = readFileSync(file, "utf8");
  const links = repositoryLinks(text);
  const elsewhere = links.filter((link) => link.ref !== BRANCH);
  if (elsewhere.length > 0) {
    problems.push(
      `${directory}/README.md links into the repository at another ref than ${BRANCH}, ${elsewhere.length} times (the first: ${elsewhere[0].path}): a pack that stopped leaves the tag there, and \`pnpm --filter ${name} run postpack\` takes it out`,
    );
  }
  for (const link of links) {
    if (
      link.ref === BRANCH &&
      !existsSync(join(ROOT, ...decodeURIComponent(link.path).split("/")))
    ) {
      problems.push(`${directory}/README.md links to ${link.path}, which is not in the repository`);
    }
  }
  // The changelog is packed the same way; what an old entry links to is not held to be there.
  const tag = tagOf(name, version);
  for (const packed of ["README.md", "CHANGELOG.md"]) {
    const path = join(ROOT, directory, packed);
    if (!existsSync(path)) continue;
    const as = readFileSync(path, "utf8");
    if (restore(pin(as, tag), tag) !== as) {
      problems.push(
        `${directory}/${packed} names ${tag} in a link into the repository, so it would not come back as written from being packed: \`pnpm --filter ${name} run postpack\` where a pack stopped, other words where it is written so`,
      );
    }
  }
  // A package that carries pages carries their links too, so it is held to the same.
  const prepack = String(manifest.scripts?.prepack ?? "");
  const postpack = String(manifest.scripts?.postpack ?? "");
  const pages = prepack.indexOf("package-documentation.mjs copy");
  if (links.length > 0 || pages !== -1) {
    const step = prepack.indexOf("pack-links.mjs pin");
    if (step === -1 || step < pages || !postpack.includes("pack-links.mjs restore")) {
      problems.push(
        `${directory}/package.json: "prepack" ends with \`node ../../scripts/pack-links.mjs pin\` and "postpack" runs \`node ../../scripts/pack-links.mjs restore\`, so that what is packed links to the files of its version`,
      );
    }
  }
  // The ref is the release's tag, which holds a slash, so it ends with a colon.
  const pinned = new RegExp(
    `(${PACK}@${name.replace(/[/@.-]/g, "\\$&")}@)(\\d+\\.\\d+\\.\\d+)(:)`,
    "g",
  );
  const stamps = [...text.matchAll(pinned)].map((match) => match[2]);
  if (stamps.length === 0) {
    problems.push(
      `${directory}/README.md does not name the documentation of its version: https://skillcdn.ai/${PACK}@${name}@${version}:`,
    );
    continue;
  }
  if (stamps.every((stamp) => stamp === version)) continue;
  if (check) {
    problems.push(
      `${directory}/README.md names the documentation of ${[...new Set(stamps)].join(", ")}, and the package is ${version}: run node scripts/stamp-documentation-version.mjs`,
    );
    continue;
  }
  writeFileSync(file, text.replace(pinned, `$1${version}$3`));
  written += 1;
}
for (const name of versioned) {
  if (!seen.has(name))
    problems.push(`${name} is versioned and is no workspace of packages/ or apps/`);
}

if (problems.length > 0) {
  process.stderr.write(
    `The packages do not all lead to their documentation:\n- ${problems.join("\n- ")}\n`,
  );
  process.exit(1);
}
process.stdout.write(
  check
    ? "ok: every published package names the documentation of its own version, and its links are packed at its tag\n"
    : `Wrote the version into ${written} README${written === 1 ? "" : "s"}.\n`,
);
