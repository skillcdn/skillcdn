// A published package carries the pages of the documentation its README names (ADR-0192), as
// the site serves their Markdown: `prepack` writes them into docs/ beside what is packed, and
// `postpack` takes the directory out again, so that the text has one source, the repository's
// own files (ADR-0049). Run in the package's directory, by its scripts:
//
//   node ../../apps/web/scripts/package-documentation.mjs copy | remove
//
// What is carried is what the README says is: every `docs/<page>.md` it names in a code span,
// where <page> is a slug of docs/nav.json. So the README can never name a file the package does
// not have. Either action takes out the docs/ that is there first, so the script refuses the one
// directory whose docs/ is no copy: the root of the repository, where the documentation is
// written. The pages are made by the module that makes them for the site (dev/docs.ts), which
// is TypeScript and is loaded here as the build loads it, through Vite; it reads
// @skillcdn/core as it is built, so the packages are built before one is packed.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** The public site, where a link to a page the package does not carry leads. */
const ORIGIN = "https://skillcdn.ai";
/** The repository's own pack: the documentation, read at the tag of a release (ADR-0190). */
const PACK = "gh/skillcdn/skillcdn";
/** Where the pages are in a package, beside its README: what its README names them under. */
const DOCS = "docs";

function fail(message, code = 1) {
  process.stderr.write(`package-documentation: ${message}\n`);
  process.exit(code);
}

const action = process.argv[2];
if (process.argv.length !== 3 || (action !== "copy" && action !== "remove")) {
  fail("usage: node ../../apps/web/scripts/package-documentation.mjs copy|remove", 64);
}
const directory = process.cwd();
if (!existsSync(join(directory, "package.json")) || !existsSync(join(directory, "README.md"))) {
  fail(`${directory} is no package: it has no package.json or no README.md`, 64);
}
// The root of a checkout has both files too, and its docs/ is what the pages are made from, not
// a copy to take out: docs/nav.json is the list of the documentation, which no package carries.
if (existsSync(join(directory, DOCS, "nav.json"))) {
  fail(
    `${directory} holds the documentation itself (${DOCS}/nav.json): run this in a package's directory`,
    64,
  );
}

/** The modules that make the pages, loaded as the build loads them. */
async function load() {
  const { createServer } = await import("vite");
  const server = await createServer({
    root: WEB,
    configFile: false,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const [docs, packaged] = await Promise.all([
      server.ssrLoadModule("/dev/docs.ts"),
      server.ssrLoadModule("/dev/package-docs.ts"),
    ]);
    return { ...docs, ...packaged };
  } finally {
    await server.close();
  }
}

const target = join(directory, DOCS);
rmSync(target, { recursive: true, force: true });
if (action === "copy") {
  const { loadDocs, packageDocs, pagesNamedIn } = await load();
  const { name, version } = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
  const pages = pagesNamedIn(readFileSync(join(directory, "README.md"), "utf8"));
  if (pages.length === 0) {
    fail(`the README of ${name} names no page it carries, as \`docs/<page>.md\``);
  }
  let files;
  try {
    files = packageDocs(loadDocs(), {
      name,
      version,
      pages,
      origin: ORIGIN,
      pack: `${ORIGIN}/${PACK}@${name}@${version}:`,
    });
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  for (const [file, text] of files) {
    const to = join(target, ...file.split("/"));
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, text);
  }
}
