#!/usr/bin/env node
// Tests an installation the way its operator moves it (docs/specs/stability.md, "An
// installation"), against an image that is built already: CI runs both commands on the image of
// its run, and a developer on one built here (deploy/README.md, "Testing an installation").
//
// Usage: node deploy/test-installation.mjs <command> --image REF [--from REF]
//
//   upgrade   Moves an installation up and back. The release before runs `migrate`, `api` and
//             `worker` on an empty database, with two packs in a directory, one of them made
//             private, a token for it, and an account with a grant, a password and a session.
//             The image under test then runs its `migrate` beside those roles, as a rollout
//             does, and its own roles on the same database and directory; and the release
//             before runs again, its `migrate` first as the compose bundle runs it, on the
//             database as the image left it. After each move the packs must answer over REST
//             as they did, and what the installation held must be there.
//   install   Runs install.sh from a copy of these files, as an installer does: an installation
//             without a git host whose packs are private, read with a token; then the script
//             again with nothing but another name for the same image, which is how an
//             installation is updated. Every setting must be as it was, the roles made again,
//             and the pack read as before.
//
//   --image REF   the image under test, which this host has: skillcdn:ci in CI, or one built
//                 with `docker build -f deploy/Dockerfile -t skillcdn:local .`
//   --from REF    for upgrade, the image of the release before. Unless said: the newest release
//                 the changelog of this checkout names that the registry of the releases has an
//                 image of. On the commit that versions a release the changelog names it first
//                 and its image is not published yet, so the one before it is taken.
//
// It needs docker with its compose plugin and Node.js, and bash for `install`. Every container,
// network and volume is named for the run and removed when it ends, however it ends, and
// nothing is published beyond the loopback of this machine.
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";

const USAGE = "usage: node deploy/test-installation.mjs upgrade|install --image REF [--from REF]";
const here = dirname(fileURLToPath(import.meta.url));
const REGISTRY_IMAGE = "ghcr.io/skillcdn/skillcdn";

// Throwaway credentials of a run: they open a database and a server that live for the length of
// the test, on the loopback of this machine, and are never to be used for anything else. Each is
// one character repeated, so that nothing here reads as a secret.
const DATABASE_PASSWORD = "p".repeat(32);
const ADMIN_TOKEN = "a".repeat(32);
const AUTH_SECRET = "s".repeat(32);
const MEMBER_PASSWORD = "w".repeat(16);
const MEMBER = "dana@example.test";

// Two packs of invented content: one everyone reads, with a skill and a document, and one that
// is made private. What a release answers of them is held against these texts.
const HANDBOOK = "/local/acme/handbook";
const LEDGER = "/local/acme/ledger";
const SKILL_DESCRIPTION = "Assigns a berth to an arriving vessel by its length and its draught.";
const SKILL_BODY = [
  "# Assign a berth",
  "",
  "1. Read the length and the draught of the vessel.",
  "2. Take the first free berth of docs/berths.md that holds both.",
  "",
].join("\n");
const BERTHS = [
  "# The berths",
  "",
  "Berth A takes vessels up to 180 metres.",
  "Berth B takes vessels up to 240 metres.",
  "",
].join("\n");
const FEES = ["# The fees", "", "A berth costs 40 crowns a day.", ""].join("\n");
const manifest = (name, description) =>
  ["---", `name: ${name}`, `description: ${description}`, "documents:", "  - docs", "---", ""].join(
    "\n",
  );
const PACKS = {
  "acme/handbook/SKILLCDN.md": manifest(
    "Handbook",
    "How the harbour office of Acme assigns berths, as a skill and a document.",
  ),
  "acme/handbook/skills/assign-berth/SKILL.md": [
    "---",
    "name: assign-berth",
    `description: ${SKILL_DESCRIPTION}`,
    "---",
    SKILL_BODY,
  ].join("\n"),
  "acme/handbook/docs/berths.md": BERTHS,
  "acme/ledger/SKILLCDN.md": manifest(
    "Ledger",
    "What the harbour office of Acme charges for a berth.",
  ),
  "acme/ledger/docs/fees.md": FEES,
};
// What each pack answers with under any release: what its author wrote, and nothing a release
// works out, since a title or a summary may be worked out better by the next one
// (docs/specs/stability.md, "The SkillCDN Format").
const HANDBOOK_READ = { skill: "skills/assign-berth/SKILL.md", document: "docs/berths.md" };
const HANDBOOK_ANSWER = {
  skills: [
    { directory: "skills/assign-berth", name: "assign-berth", description: SKILL_DESCRIPTION },
  ],
  documents: ["docs/berths.md"],
  skill: SKILL_BODY,
  document: BERTHS,
};
const LEDGER_READ = { document: "docs/fees.md" };
const LEDGER_ANSWER = { skills: [], documents: ["docs/fees.md"], document: FEES };

/** What went wrong, in a sentence for whoever reads the log of the run. */
class Failure extends Error {}

function say(line) {
  process.stdout.write(`${line}\n`);
}

function expect(condition, message) {
  if (!condition) {
    throw new Failure(message);
  }
}

function expectSame(actual, expected, what) {
  expect(
    isDeepStrictEqual(actual, expected),
    `${what} is not what it was:\n  expected ${JSON.stringify(expected)}\n  found    ${JSON.stringify(actual)}`,
  );
}

function lastLines(text, count = 3) {
  return text.trim().split("\n").slice(-count).join("\n").trim();
}

/** Runs docker and gives back how it went; what it printed is kept, not shown. */
function docker(args, options = {}) {
  const ran = spawnSync("docker", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: options.timeoutMs,
    cwd: options.cwd,
    env: options.env,
  });
  if (ran.error?.code === "ENOENT") {
    throw new Failure("docker is not installed, and the test runs everything in containers");
  }
  return {
    status: ran.status,
    timedOut: ran.error?.code === "ETIMEDOUT",
    stdout: ran.stdout ?? "",
    stderr: ran.stderr ?? "",
  };
}

/** Runs docker, and fails with `what` and docker's last words when it did not succeed. */
function mustDocker(args, what, options = {}) {
  const ran = docker(args, options);
  const why = ran.timedOut ? "it took too long" : lastLines(ran.stderr || ran.stdout);
  expect(ran.status === 0, `${what}: ${why || "docker said nothing"}`);
  return ran.stdout.trim();
}

// Everything a run makes is named after it and removed when it ends. A name is noted before the
// thing is made, so that a run that stops half-way leaves nothing either.
const run = `skillcdn-test-${Date.now().toString(36)}-${process.pid}`;
const made = {
  containers: [],
  volumes: [],
  networks: [],
  images: [],
  directories: [],
  projects: [],
};

let cleaned = false;
function cleanUp() {
  if (cleaned) {
    return;
  }
  cleaned = true;
  for (const project of made.projects) {
    docker(["compose", "down", "--volumes", "--remove-orphans"], project);
    // What compose could not take down, where the script stopped before its settings were whole:
    // found by the label compose gives everything of a project, which here is this run's alone.
    const label = `label=com.docker.compose.project=${project.name}`;
    const left = (list) =>
      docker([...list, "--filter", label])
        .stdout.split("\n")
        .filter(Boolean);
    const containers = left(["ps", "-aq"]);
    if (containers.length > 0) docker(["rm", "-f", "-v", ...containers]);
    const volumes = left(["volume", "ls", "-q"]);
    if (volumes.length > 0) docker(["volume", "rm", "-f", ...volumes]);
    const networks = left(["network", "ls", "-q"]);
    if (networks.length > 0) docker(["network", "rm", ...networks]);
  }
  if (made.containers.length > 0) docker(["rm", "-f", "-v", ...made.containers]);
  if (made.volumes.length > 0) docker(["volume", "rm", "-f", ...made.volumes]);
  if (made.networks.length > 0) docker(["network", "rm", ...made.networks]);
  // A name this run gave an image. The image stays, under the name it came with.
  if (made.images.length > 0) docker(["rmi", ...made.images]);
  for (const directory of made.directories) {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** The end of what the containers of this run logged, for whoever reads why it failed. */
function showLogs() {
  for (const project of made.projects) {
    const roles = ["migrate", "api", "worker"];
    const logs = docker(["compose", "logs", "--no-color", "--tail", "15", ...roles], project);
    say(`--- the bundle ${project.name}\n${lastLines(logs.stdout + logs.stderr, 45)}`);
  }
  for (const container of made.containers) {
    const logs = docker(["logs", "--tail", "25", container]);
    if (logs.status === 0) {
      say(`--- ${container}\n${lastLines(logs.stdout + logs.stderr, 25)}`);
    }
  }
}

/** A port of the loopback that nothing listens on right now. */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** Asks `attempt` until it answers something, for `seconds` at most. A `Failure` ends it at once. */
async function until(what, seconds, attempt) {
  const deadline = Date.now() + seconds * 1000;
  let last = "";
  for (;;) {
    try {
      const value = await attempt();
      if (value !== undefined) {
        return value;
      }
    } catch (error) {
      if (error instanceof Failure) {
        throw error;
      }
      last = `: ${error.cause?.message ?? error.message}`;
    }
    expect(Date.now() < deadline, `${what} did not happen within ${seconds} seconds${last}`);
    await sleep(500);
  }
}

/** One request, JSON both ways. `as` is who asks: a `token`, a `cookie`, or nobody. */
async function ask(url, { method = "GET", as = {}, origin, body, seconds = 15 } = {}) {
  const headers = { accept: "application/json" };
  if (as.token !== undefined) headers.authorization = `Bearer ${as.token}`;
  if (as.cookie !== undefined) headers.cookie = as.cookie;
  if (origin !== undefined) headers.origin = origin;
  if (body !== undefined) headers["content-type"] = "application/json";
  // A timer of the request's own ends a request nothing answers. It also keeps this process
  // waiting for the answer: a connection to a port whose container is still starting can go
  // nowhere and hold nothing, and a process that waits on nothing else ends where it stands.
  const patience = new AbortController();
  const timer = setTimeout(
    () => patience.abort(new Error(`no answer within ${seconds} seconds`)),
    seconds * 1000,
  );
  let response;
  let text;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
      signal: patience.signal,
    });
    text = await response.text();
  } finally {
    clearTimeout(timer);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  return {
    status: response.status,
    body: parsed,
    cookie: response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; "),
    // Never the text of an answer: one may hold a token or a password the server made.
    said: `${method} ${new URL(url).pathname} answered ${response.status} ${parsed?.error?.code ?? ""}`,
  };
}

async function ready(base, who) {
  await until(`GET /readyz of ${who} answering`, 60, async () => {
    const answer = await ask(`${base}/readyz`, { seconds: 3 });
    return answer.status === 200 ? true : undefined;
  });
}

/**
 * A mount once its own index is ready, with the first answer it gave: while a release with
 * newer reading rules writes an index again it answers from the one before, and says so in
 * `newest` (ADR-0068).
 */
async function mounted(base, address, as) {
  let first;
  const mount = await until(`the index of ${address} becoming ready`, 120, async () => {
    const answer = await ask(`${base}/api/v1/mounts${address}`, { as });
    expect(answer.status === 200, `${address} is not answered: ${answer.said}`);
    first ??= answer.body;
    const { index } = answer.body;
    expect(index.status !== "failed", `${address} could not be indexed: ${index.errorCode}`);
    return index.status === "ready" && (answer.body.newest ?? null) === null
      ? answer.body
      : undefined;
  });
  return { mount, first };
}

/**
 * What a pack answers with over REST: its skills and its documents as the listing names them,
 * and the text of the skill and of the document named.
 */
async function answerOf(base, address, { skill, document }, as) {
  const listing = await ask(`${base}/api/v1/find${address}?limit=25`, { as });
  expect(listing.status === 200 && listing.body?.status === "ready", `no listing: ${listing.said}`);
  const answer = {
    skills: listing.body.items
      .filter((item) => item.kind === "skill")
      .map(({ directory, name, description }) => ({ directory, name, description })),
    documents: listing.body.items
      .filter((item) => item.kind === "document")
      .map(({ path }) => path),
  };
  if (skill !== undefined) {
    const path = encodeURIComponent(skill);
    const loaded = await ask(`${base}/api/v1/skills${address}?path=${path}`, { as });
    expect(loaded.status === 200 && loaded.body?.status === "ready", `no skill: ${loaded.said}`);
    answer.skill = loaded.body.skill.body;
  }
  if (document !== undefined) {
    const path = encodeURIComponent(document);
    const read = await ask(`${base}/api/v1/files${address}?path=${path}`, { as });
    expect(read.status === 200, `no document: ${read.said}`);
    answer.document = read.body.content;
  }
  return answer;
}

/** A token that reads the pack at `address`, made by the operator. */
async function makeToken(admin, operator, address, label) {
  const answer = await ask(`${admin}/admin/v1/pack-tokens`, {
    method: "POST",
    as: operator,
    body: { address, label, expiresInDays: 1 },
  });
  expect(answer.status === 201, `no token was made: ${answer.said}`);
  return { token: answer.body.token, label };
}

/** Writes the packs under `root`, readable by the user of the image whatever the umask here. */
function writePacks(root) {
  mkdirSync(root, { recursive: true });
  chmodSync(root, 0o755);
  for (const [path, text] of Object.entries(PACKS)) {
    let directory = root;
    for (const segment of path.split("/").slice(0, -1)) {
      directory = join(directory, segment);
      mkdirSync(directory, { recursive: true });
      chmodSync(directory, 0o755);
    }
    writeFileSync(join(root, path), text);
    chmodSync(join(root, path), 0o644);
  }
}

// --- upgrade ---------------------------------------------------------------------------------

/** The image to move up from, on this host: the one named, or the newest release there is one of. */
function releaseBefore(from) {
  if (from !== undefined) {
    if (docker(["image", "inspect", from]).status !== 0) {
      mustDocker(
        ["pull", from],
        `the image to move up from, ${from}, is not on this host and could not be pulled`,
        { timeoutMs: 15 * 60_000 },
      );
    }
    return { image: from, name: `the release before (${from})` };
  }
  const changelog = readFileSync(join(here, "..", "packages", "cli", "CHANGELOG.md"), "utf8");
  const versions = [...changelog.matchAll(/^## (\d+\.\d+\.\d+)\s*$/gmu)].map((match) => match[1]);
  expect(versions.length > 0, "packages/cli/CHANGELOG.md names no release to move up from");
  for (const version of versions) {
    const image = `${REGISTRY_IMAGE}:${version}`;
    const asked = docker(["manifest", "inspect", image], { timeoutMs: 60_000 });
    if (asked.status === 0) {
      say(`pulling ${image}`);
      mustDocker(["pull", image], `the image of the release before, ${image}, was not pulled`, {
        timeoutMs: 15 * 60_000,
      });
      return { image, name: `the release before (${version})` };
    }
    if (!asked.timedOut && /manifest unknown|no such manifest/iu.test(asked.stderr)) {
      say(`the registry has no image of ${version}, which this commit versions or follows closely`);
      continue;
    }
    const why = asked.timedOut ? "it did not answer within a minute" : lastLines(asked.stderr, 1);
    throw new Failure(
      `the registry of the releases did not say whether it has ${image}, so there is no release to move up from: ${why}. The test pulls the image of the release before, which is public, so it runs where that registry is reached; or name an image this host has with --from`,
    );
  }
  throw new Failure(
    `the registry of the releases has no image of any release the changelog names: ${versions.join(", ")}`,
  );
}

/** PostgreSQL as the bundle runs it, the packs in a volume, and a network for the roles. */
function startInstallation(fillWith) {
  const compose = readFileSync(join(here, "compose.yaml"), "utf8");
  const image = /\$\{POSTGRES_IMAGE:-([^}\s]+)\}/u.exec(compose)?.[1];
  expect(image !== undefined, "deploy/compose.yaml names no image for the database");
  made.networks.push(run);
  mustDocker(["network", "create", run], "no network was made for the run");
  const database = `${run}-database`;
  const packs = `${run}-packs`;
  made.volumes.push(database, packs);
  made.containers.push(database);
  mustDocker(
    [
      "run",
      "-d",
      ...["--name", database, "--network", run, "-v", `${database}:/var/lib/postgresql`],
      ...["-e", "POSTGRES_USER=skillcdn", "-e", "POSTGRES_DB=skillcdn"],
      ...["-e", `POSTGRES_PASSWORD=${DATABASE_PASSWORD}`],
      image,
    ],
    `the database ${image} did not start`,
    { timeoutMs: 15 * 60_000 },
  );
  // The packs go into a volume through a container that never runs, so that no path of this
  // machine is mounted and the same directory is there for every role of both releases.
  const source = mkdtempSync(join(tmpdir(), `${run}-packs-`));
  made.directories.push(source);
  writePacks(source);
  const filler = `${run}-fill`;
  made.containers.push(filler);
  mustDocker(
    ["create", "--name", filler, "-v", `${packs}:/packs`, "--entrypoint", "true", fillWith],
    "no container was made to copy the packs through",
  );
  mustDocker(["cp", `${source}${sep}.`, `${filler}:/packs/`], "the packs were not copied");
  return until("the database accepting connections", 60, async () => {
    // Asked over TCP: while the image sets the database up it answers on its socket alone.
    const asked = docker(["exec", database, "pg_isready", "-h", "127.0.0.1", "-U", "skillcdn"]);
    return asked.status === 0 ? true : undefined;
  });
}

const DATABASE_URL = `postgres://skillcdn:${DATABASE_PASSWORD}@${run}-database:5432/skillcdn`;

function migrate(release, when) {
  const ran = docker([
    "run",
    "--rm",
    ...["--network", run, "-e", `DATABASE_URL=${DATABASE_URL}`],
    ...[release.image, "migrate"],
  ]);
  expect(
    ran.status === 0,
    `migrate of ${release.name} ${when} failed with exit code ${ran.status}:\n${lastLines(ran.stdout + ran.stderr, 12)}`,
  );
  say(`   migrate of ${release.name} ${when}: done`);
}

/** A role of a release, `api` or `worker`, on the database and the packs of the run. */
function startRole(step, release, role, at) {
  const settings = {
    DATABASE_URL,
    GIT_HOSTS: "none",
    PACKS_DIR: "/packs",
    ADMIN_TOKEN,
    ADMIN_PORT: "11187",
    LOCAL_ACCOUNTS: "true",
    AUTH_SECRET,
    PUBLIC_URL: at.base,
  };
  const container = `${run}-${step}-${role}`;
  made.containers.push(container);
  mustDocker(
    [
      ...["run", "-d", "--name", container, "--network", run, "-v", `${run}-packs:/packs:ro`],
      ...Object.entries(settings).flatMap(([name, value]) => ["-e", `${name}=${value}`]),
      ...(role === "api"
        ? ["-p", `127.0.0.1:${at.ports.server}:11188`, "-p", `127.0.0.1:${at.ports.admin}:11187`]
        : []),
      ...[release.image, role],
    ],
    `the ${role} of ${release.name} did not start`,
  );
  return { container, what: `the ${role} of ${release.name}`, startedAt: Date.now() };
}

/** Stops a role as a rollout does, and holds it to having run until then and to a clean exit. */
async function stopRole({ container, what, startedAt }) {
  // A role that cannot start on what it finds has stopped by itself well within this time.
  await sleep(Math.max(0, startedAt + 10_000 - Date.now()));
  const state = (format) => mustDocker(["inspect", "--format", format, container], what);
  expect(state("{{.State.Running}}") === "true", `${what} stopped by itself`);
  mustDocker(["stop", "-t", "30", container], `${what} was not stopped`);
  const code = state("{{.State.ExitCode}}");
  expect(code === "0", `${what} did not shut down cleanly: exit code ${code}`);
}

/**
 * The roles of a release: its `api`, the pack read from it, and then its `worker`. The pack is
 * read before the worker starts, so that what the answer says of the index is what the `api`
 * found and did, and not what a worker did first.
 */
async function serve(step, release, at) {
  const api = startRole(step, release, "api", at);
  await ready(at.base, release.name);
  const read = await handbook(at, release.name);
  const worker = startRole(step, release, "worker", at);
  return {
    read,
    stop: async () => {
      await stopRole(worker);
      await stopRole(api);
    },
  };
}

/** The pack everyone reads, as a release answers it, and how its index came to be ready. */
async function handbook(at, who) {
  const { mount, first } = await mounted(at.base, HANDBOOK);
  expectSame(
    await answerOf(at.base, HANDBOOK, HANDBOOK_READ),
    HANDBOOK_ANSWER,
    `what ${who} answers of ${HANDBOOK}`,
  );
  return {
    commit: mount.commit,
    // Whether this release had to write the index before it answered from it.
    wrote: first.index.status !== "ready" || (first.newest ?? null) !== null,
  };
}

/** Puts into the installation what its people would miss, and gives back what proves it is there. */
async function settle(at) {
  const operator = { token: ADMIN_TOKEN };
  const visibility = await ask(`${at.admin}/admin/v1/packs${LEDGER}/visibility`, {
    method: "PUT",
    as: operator,
    body: { visibility: "private" },
  });
  expect(visibility.status === 200, `the pack was not made private: ${visibility.said}`);
  const token = await makeToken(at.admin, operator, LEDGER, "made under the release before");
  const account = await ask(`${at.admin}/admin/v1/accounts`, {
    method: "POST",
    as: operator,
    body: { email: MEMBER, role: "member", grants: [{ address: LEDGER }] },
  });
  expect(account.status === 201, `no account was made: ${account.said}`);
  // The member sets a password of their own with the one the server made, which signs them in.
  const signedIn = await ask(`${at.base}/auth/local/password`, {
    method: "POST",
    origin: at.base,
    body: { email: MEMBER, current: account.body.password, password: MEMBER_PASSWORD },
  });
  expect(
    signedIn.status === 200 && signedIn.cookie !== "",
    `the member was not signed in: ${signedIn.said}`,
  );
  return { tokens: [token], session: { cookie: signedIn.cookie }, events: [] };
}

/**
 * Holds a release to what the installation held: who reads the private pack, the tokens, the
 * member's session, password and grant, and every event of the audit record seen so far.
 */
async function holds(at, held, who) {
  const operator = { token: ADMIN_TOKEN };
  const anonymous = await ask(`${at.base}/api/v1/mounts${LEDGER}`);
  expect(anonymous.status === 404, `${who} answers a private pack to anyone: ${anonymous.said}`);
  for (const reader of [...held.tokens, held.session]) {
    const by = reader.label === undefined ? "the member's session" : `the token ${reader.label}`;
    const { mount } = await mounted(at.base, LEDGER, reader);
    expect(mount.repository.visibility === "private", `${LEDGER} is not private under ${who}`);
    expectSame(
      await answerOf(at.base, LEDGER, LEDGER_READ, reader),
      LEDGER_ANSWER,
      `what ${who} answers of ${LEDGER} to ${by}`,
    );
  }
  const me = await ask(`${at.base}/api/v1/me`, { as: held.session });
  expect(me.body?.user?.login === MEMBER, `the member's session is gone under ${who}: ${me.said}`);
  const signIn = await ask(`${at.base}/auth/local/login`, {
    method: "POST",
    origin: at.base,
    body: { email: MEMBER, password: MEMBER_PASSWORD },
  });
  expect(
    signIn.body?.status === "signed_in",
    `the member's password does not sign in under ${who}: ${signIn.said}`,
  );

  const packs = await ask(`${at.admin}/admin/v1/packs?address=${LEDGER}`, { as: operator });
  expectSame(
    packs.body?.items?.map((item) => [
      item.address,
      item.visibility.own,
      item.visibility.effective,
    ]),
    [[LEDGER, "private", "private"]],
    `who reads ${LEDGER}, as ${who} tells its operator`,
  );
  const accounts = await ask(`${at.admin}/admin/v1/accounts`, { as: operator });
  expectSame(
    accounts.body?.items?.map((item) => [
      item.email,
      item.role,
      item.grants.map((grant) => [grant.address, grant.may]),
    ]),
    [[MEMBER, "member", [[LEDGER, "read"]]]],
    `the accounts and their grants under ${who}`,
  );
  const tokens = await ask(`${at.admin}/admin/v1/pack-tokens`, { as: operator });
  expectSame(
    tokens.body?.items?.map((item) => item.label).sort(),
    held.tokens.map((token) => token.label).sort(),
    `the tokens ${who} lists`,
  );
  const audit = await ask(`${at.admin}/admin/v1/audit?limit=200`, { as: operator });
  const events = audit.body?.items?.map((item) => item.id) ?? [];
  const lost = held.events.filter((id) => !events.includes(id));
  expect(
    audit.status === 200 && events.length > 0 && lost.length === 0,
    `${lost.length} events of the audit record are gone under ${who}: ${audit.said}`,
  );
  held.events = events;
}

async function upgrade(image, from) {
  const before = releaseBefore(from);
  const under = { image, name: `the image under test (${image})` };
  const ports = { server: await freePort(), admin: await freePort() };
  const at = {
    base: `http://127.0.0.1:${ports.server}`,
    admin: `http://127.0.0.1:${ports.admin}`,
    ports,
  };
  await startInstallation(before.image);

  say(`1. An installation under ${before.name}`);
  migrate(before, "on an empty database");
  const first = await serve("before", before, at);
  const { commit } = first.read;
  const held = await settle(at);
  await holds(at, held, before.name);
  say("   two packs are served, one of them private, with a token, a member and the record");

  say(`2. Moving up to ${under.name}`);
  // A rollout migrates first and rolls the roles after: those of the release before keep
  // serving on the migrated database meanwhile (deploy/README.md, "Rollout contract").
  migrate(under, "beside the running roles");
  await ready(at.base, before.name);
  await handbook(at, `${before.name}, on the migrated database,`);
  await first.stop();
  const up = await serve("up", under, at);
  expect(
    up.read.commit === commit,
    `${HANDBOOK} is the commit ${up.read.commit} under ${under.name} and was ${commit}: an address pinned to the commit of a pack no longer names it`,
  );
  say(
    up.read.wrote
      ? "   the image reads by newer rules: it answered from the index of the release before, and wrote it again"
      : "   the image reads by the rules of the release before: the index is the one that release wrote",
  );
  held.tokens.push(
    await makeToken(at.admin, { token: ADMIN_TOKEN }, LEDGER, "made after moving up"),
  );
  await holds(at, held, under.name);
  say("   the packs answer as before, and everything the installation held is there");
  await up.stop();

  say(`3. Moving back to ${before.name}`);
  // The bundle runs `migrate` of the image it is told before its roles, so moving back runs the
  // one of the release before on a schema that may be newer than it knows.
  migrate(before, "on the database as the image left it");
  const back = await serve("back", before, at);
  expect(
    back.read.commit === commit,
    `${HANDBOOK} is the commit ${back.read.commit} after moving back and was ${commit}`,
  );
  if (up.read.wrote) {
    say(
      back.read.wrote
        ? "   the release before wrote the index again, over the one the image wrote under newer rules"
        : "   the release before answers from the index the image wrote under newer rules, as it is",
    );
  }
  await holds(at, held, `${before.name}, moved back to,`);
  say("   the packs answer as before, and everything is there, what was made after moving up too");
  await back.stop();
}

// --- install ---------------------------------------------------------------------------------

async function install(image) {
  // The files an installer has: this directory without the settings, the models and the packs a
  // checkout may hold, and the file the script reads its release from. A copy, so that the
  // settings of this checkout's own installation are never touched.
  const work = mkdtempSync(join(tmpdir(), `${run}-install-`));
  made.directories.push(work);
  const bundle = join(work, "deploy");
  const left = new Set(["models", "packs"]);
  cpSync(here, bundle, {
    recursive: true,
    filter: (source) => {
      const top = relative(here, source).split(sep)[0];
      return !left.has(top) && !top.startsWith(".env");
    },
  });
  const release = join("packages", "cli", "package.json");
  mkdirSync(dirname(join(work, release)), { recursive: true });
  cpSync(join(here, "..", release), join(work, release));
  writePacks(join(work, "packs"));

  const ports = { server: await freePort(), admin: await freePort() };
  const base = `http://127.0.0.1:${ports.server}`;
  const admin = `http://127.0.0.1:${ports.admin}`;
  // A compose project of the run's own, published on the loopback alone: the variables win over
  // the name the bundle gives its project and over the settings, for the script and for compose.
  const project = {
    name: run,
    cwd: bundle,
    env: {
      ...process.env,
      COMPOSE_PROJECT_NAME: run,
      SKILLCDN_BIND: "127.0.0.1",
      SKILLCDN_PORT: String(ports.server),
      SKILLCDN_ADMIN_PORT: String(ports.admin),
    },
  };
  made.projects.push(project);
  const script = (...options) => {
    say(`$ ./install.sh ${options.join(" ")}`);
    const ran = spawnSync("bash", ["./install.sh", ...options], { ...project, stdio: "inherit" });
    expect(ran.error === undefined, `bash did not run install.sh: ${ran.error?.message}`);
    expect(ran.status === 0, `install.sh ${options.join(" ")} failed with exit code ${ran.status}`);
  };
  // The settings the script wrote. They hold the secrets it made for this installation, which
  // lives for the length of the run: none of them is printed.
  const settings = () =>
    Object.fromEntries(
      readFileSync(join(bundle, ".env"), "utf8")
        .split("\n")
        .filter((line) => line.includes("="))
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
    );
  const api = () => mustDocker(["compose", "ps", "-q", "api"], "compose names no api", project);
  const reads = async (reader, when) => {
    const anonymous = await ask(`${base}/api/v1/mounts${HANDBOOK}`);
    expect(anonymous.status === 404, `a private pack is answered to anyone ${when}`);
    await mounted(base, HANDBOOK, reader);
    expectSame(
      await answerOf(base, HANDBOOK, HANDBOOK_READ, reader),
      HANDBOOK_ANSWER,
      `what the installation answers of ${HANDBOOK} ${when}`,
    );
  };

  say("1. Installing with the script");
  const port = String(ports.server);
  script("--image", image, "--no-git-host", "--private", "--packs", "../packs", "--port", port);
  await ready(base, "the installation");
  const first = settings();
  const firstApi = api();
  const reader = await makeToken(admin, { token: first.ADMIN_TOKEN }, HANDBOOK, "the install test");
  await reads(reader, "after the installation");
  say("   the server is ready, and the private pack is read with a token made at the admin API");

  say("2. Running the script again, as an update does");
  // An update names another image and nothing else. The same image under a second name stands
  // in for the one of a newer release: the roles are made again on the database that is there.
  const renamed = `${run}:again`;
  made.images.push(renamed);
  mustDocker(["tag", image, renamed], `${image} was not given a second name`);
  script("--image", renamed);
  await ready(base, "the installation");
  const second = settings();
  expect(second.SKILLCDN_IMAGE === renamed, "the settings do not name the image of the second run");
  // Compared by their names when they differ: a value may be a secret.
  const changed = Object.keys({ ...first, ...second }).filter(
    (name) => name !== "SKILLCDN_IMAGE" && first[name] !== second[name],
  );
  expect(changed.length === 0, `the second run changed settings: ${changed.join(", ")}`);
  expect(api() !== firstApi, "the api was not made again on the image the second run named");
  await reads(reader, "after the script ran again");
  say("   every setting is as it was, the roles were made again, and the pack is read as before");
}

// --- the run ---------------------------------------------------------------------------------

const commands = { upgrade, install };
let args;
try {
  args = parseArgs({
    options: { image: { type: "string" }, from: { type: "string" } },
    allowPositionals: true,
  });
} catch (error) {
  args = { error };
}
const command = args.positionals?.length === 1 ? commands[args.positionals[0]] : undefined;
if (command === undefined || args.values.image === undefined) {
  process.stderr.write(`${args.error === undefined ? "" : `${args.error.message}\n`}${USAGE}\n`);
  process.exit(64);
}

// Whatever ends the run, what it made is removed on the way out: the end of the test, a failure,
// a signal, or a process that ends where nobody expected it to.
process.on("exit", cleanUp);
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => process.exit(130));
}

const { image, from } = args.values;
try {
  expect(
    docker(["image", "inspect", image]).status === 0,
    `this host has no image ${image}: build it first, docker build -f deploy/Dockerfile -t ${image} .`,
  );
  await command(image, from);
  say(`passed: ${args.positionals[0]} of ${image}`);
} catch (error) {
  process.exitCode = 1;
  showLogs();
  // A failure of the test says what it found; anything else is a fault of this script.
  const why = error instanceof Failure ? error.message : (error.stack ?? String(error));
  process.stderr.write(`test-installation: ${args.positionals[0]} failed: ${why}\n`);
}
