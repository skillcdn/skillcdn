// A published version has a tag for each package, and everything after the publishing goes by it:
// the image, the release on the git host and the links of the published READMEs (ADR-0116,
// ADR-0190, ADR-0208). The publishing makes the tags of what it published itself, so a run that
// ended between the registry and the tags leaves packages without one, and no later run would
// make it. The release workflow runs this on every push: a package that the registry has at the
// version of this commit and that has no tag is given it, at the commit its provenance names.
//
//   node scripts/tag-published.mjs [--dry-run]
//
// It reads GITHUB_REPOSITORY and GITHUB_API_URL as a job has them, and GITHUB_TOKEN, which has to
// be allowed to write the repository's contents, where a tag is to be made.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REGISTRY = "https://registry.npmjs.org";
const PROVENANCE = "https://slsa.dev/provenance/v1";

/** The packages of the version group that the registry gets: `{ name, version }` of each. */
export function publishedMembers(root = ROOT) {
  const group = JSON.parse(readFileSync(join(root, ".changeset", "config.json"), "utf8")).fixed[0];
  const members = [];
  for (const parent of ["packages", "apps"]) {
    for (const entry of readdirSync(join(root, parent), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      let manifest;
      try {
        manifest = JSON.parse(readFileSync(join(root, parent, entry.name, "package.json"), "utf8"));
      } catch {
        continue;
      }
      if (group.includes(manifest.name) && manifest.private !== true) {
        members.push({ name: manifest.name, version: manifest.version });
      }
    }
  }
  return members;
}

/**
 * The commit of `repository` a package was built from, as the attestations the registry keeps of
 * that version say, or `undefined` where they name none.
 */
export function commitOf(attestations, repository) {
  for (const { predicateType, bundle } of attestations) {
    if (predicateType !== PROVENANCE) continue;
    const statement = JSON.parse(
      Buffer.from(bundle.dsseEnvelope.payload, "base64").toString("utf8"),
    );
    const sources = statement.predicate?.buildDefinition?.resolvedDependencies ?? [];
    for (const { uri, digest } of sources) {
      const from = /^git\+https:\/\/github\.com\/([\w.-]+\/[\w.-]+)@/.exec(uri ?? "")?.[1];
      if (from === repository && /^[0-9a-f]{40}$/.test(digest?.gitCommit ?? "")) {
        return digest.gitCommit;
      }
    }
  }
  return undefined;
}

/**
 * Makes the tags that are missing. `ask(url, init)` answers `{ status, body }`; what is said of
 * each package goes to `say`. Resolves to whether every published package has its tag.
 */
export async function tagPublished({ members, repository, api, dryRun, ask, say }) {
  let whole = true;
  for (const { name, version } of members) {
    const tag = `${name}@${version}`;
    const found = await ask(`${api}/repos/${repository}/git/ref/tags/${tag}`);
    if (found.status === 200) continue;
    if (found.status !== 404) {
      throw new Error(`the git host answered ${found.status} for the tag ${tag}`);
    }
    const encoded = name.replace("/", "%2f");
    const published = await ask(`${REGISTRY}/${encoded}/${version}`);
    if (published.status === 404) {
      say(`${tag} is not published: there is nothing to tag.`);
      continue;
    }
    if (published.status !== 200) {
      throw new Error(`the registry answered ${published.status} for ${tag}`);
    }
    const kept = await ask(`${REGISTRY}/-/npm/v1/attestations/${encoded}@${version}`);
    const commit =
      kept.status === 200 ? commitOf(kept.body.attestations ?? [], repository) : undefined;
    if (commit === undefined) {
      say(
        `${tag} is published and has no tag, and its provenance names no commit: tag it by hand.`,
      );
      whole = false;
      continue;
    }
    if (dryRun) {
      say(`${tag} would be tagged at ${commit}.`);
      continue;
    }
    const made = await ask(`${api}/repos/${repository}/git/refs`, {
      method: "POST",
      body: JSON.stringify({ ref: `refs/tags/${tag}`, sha: commit }),
    });
    if (made.status !== 201) {
      throw new Error(`the git host answered ${made.status} to the tag ${tag} at ${commit}`);
    }
    say(`${tag} was published and had no tag: it is tagged at ${commit}.`);
  }
  return whole;
}

async function main(args) {
  const repository = process.env.GITHUB_REPOSITORY;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? "")) {
    throw new Error("GITHUB_REPOSITORY names the repository");
  }
  const api = process.env.GITHUB_API_URL || "https://api.github.com";
  const token = process.env.GITHUB_TOKEN;
  const ask = async (url, init = {}) => {
    const own = url.startsWith(`${api}/`);
    const response = await fetch(url, {
      ...init,
      headers: {
        accept: own ? "application/vnd.github+json" : "application/json",
        ...(own ? { "x-github-api-version": "2022-11-28" } : {}),
        // The token is the git host's alone, and the registry is asked without it.
        ...(own && token ? { authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    return { status: response.status, body: response.ok ? JSON.parse(text) : undefined };
  };
  const members = publishedMembers();
  const whole = await tagPublished({
    members,
    repository,
    api,
    dryRun: args.includes("--dry-run"),
    ask,
    say: (line) => process.stdout.write(`${line}\n`),
  });
  if (whole) {
    process.stdout.write(`${members.length} packages: every published one has its tag. ok\n`);
  }
  return whole ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
