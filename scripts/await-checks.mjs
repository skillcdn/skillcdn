// A release is published only from a commit whose checks passed (ADR-0207). The release workflow
// starts on the same push as the checks do, so before it packs anything it runs this: it asks
// the git host for the run of the checks' workflow on this commit until that run has ended, and
// succeeds only when the run did.
//
//   node scripts/await-checks.mjs [--workflow ci.yml] [--minutes 45] [--seconds 20]
//
// It reads GITHUB_REPOSITORY, GITHUB_SHA and GITHUB_API_URL as a job has them, and GITHUB_TOKEN
// where one is given; the runs of a public repository are read without one.
import process from "node:process";
import { pathToFileURL } from "node:url";

/**
 * What the runs of the checks on one commit say: `passed`, `failed` with the run that did, or
 * `waiting` while none has ended. The newest run is the one that counts: a run started again
 * keeps its id and is told by its attempt, and a second run on the same commit is a later one.
 */
export function verdictOf(runs) {
  const newest = [...runs].sort(
    (a, b) => b.run_number - a.run_number || (b.run_attempt ?? 1) - (a.run_attempt ?? 1),
  )[0];
  if (newest === undefined) {
    return { state: "waiting", why: "no run of the checks on this commit yet" };
  }
  if (newest.status !== "completed") {
    return { state: "waiting", why: `the checks are ${newest.status}`, run: newest.html_url };
  }
  return newest.conclusion === "success"
    ? { state: "passed", run: newest.html_url }
    : { state: "failed", why: `the checks ended as ${newest.conclusion}`, run: newest.html_url };
}

/** The value of `--name value` among the arguments, as a whole number within its bounds. */
function numberOf(args, name, fallback, [least, most]) {
  const at = args.indexOf(name);
  if (at < 0) {
    return fallback;
  }
  const value = Number(args[at + 1]);
  if (!Number.isInteger(value) || value < least || value > most) {
    throw new Error(`${name} takes a whole number from ${least} to ${most}`);
  }
  return value;
}

async function runsOf({ api, repository, workflow, commit, token }) {
  const url = `${api}/repos/${repository}/actions/workflows/${encodeURIComponent(workflow)}/runs?head_sha=${commit}&event=push&per_page=20`;
  const response = await fetch(url, {
    headers: {
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`the git host answered ${response.status} for the runs of ${workflow}`);
  }
  const body = await response.json();
  return Array.isArray(body.workflow_runs) ? body.workflow_runs : [];
}

async function main(args) {
  const at = args.indexOf("--workflow");
  const workflow = at < 0 ? "ci.yml" : args[at + 1];
  const minutes = numberOf(args, "--minutes", 45, [1, 180]);
  const seconds = numberOf(args, "--seconds", 20, [1, 600]);
  const repository = process.env.GITHUB_REPOSITORY;
  const commit = process.env.GITHUB_SHA;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? "") || !/^[0-9a-f]{40}$/.test(commit ?? "")) {
    throw new Error("GITHUB_REPOSITORY and GITHUB_SHA name the repository and the commit");
  }
  if (!/^[\w.-]+\.ya?ml$/.test(workflow ?? "")) {
    throw new Error("--workflow takes the file name of a workflow");
  }
  const asked = {
    api: process.env.GITHUB_API_URL || "https://api.github.com",
    repository,
    workflow,
    commit,
    token: process.env.GITHUB_TOKEN,
  };
  const until = Date.now() + minutes * 60_000;
  let said;
  for (;;) {
    let verdict;
    try {
      verdict = verdictOf(await runsOf(asked));
    } catch (error) {
      // An answer that did not come is asked for again: the run goes on meanwhile.
      verdict = { state: "waiting", why: error instanceof Error ? error.message : String(error) };
    }
    if (verdict.state === "passed") {
      process.stdout.write(`The checks of ${commit} passed: ${verdict.run}\n`);
      return 0;
    }
    if (verdict.state === "failed") {
      process.stderr.write(
        `Nothing is published from ${commit}: ${verdict.why} (${verdict.run}).\n`,
      );
      return 1;
    }
    if (verdict.why !== said) {
      process.stdout.write(`Waiting: ${verdict.why}${verdict.run ? ` (${verdict.run})` : ""}\n`);
      said = verdict.why;
    }
    if (Date.now() + seconds * 1000 > until) {
      process.stderr.write(
        `Nothing is published from ${commit}: its checks did not end within ${minutes} minutes.\n`,
      );
      return 1;
    }
    await new Promise((done) => setTimeout(done, seconds * 1000));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 64;
  }
}
