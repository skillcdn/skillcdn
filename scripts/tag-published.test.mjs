import assert from "node:assert/strict";
import { test } from "node:test";
import { commitOf, publishedMembers, tagPublished } from "./tag-published.mjs";

const REPOSITORY = "acme/skills";
const API = "https://api.git.example";
const COMMIT = "a".repeat(40);

const attestation = (uri, gitCommit, predicateType = "https://slsa.dev/provenance/v1") => ({
  predicateType,
  bundle: {
    dsseEnvelope: {
      payload: Buffer.from(
        JSON.stringify({
          predicate: {
            buildDefinition: { resolvedDependencies: [{ uri, digest: { gitCommit } }] },
          },
        }),
      ).toString("base64"),
    },
  },
});
const FROM_HERE = attestation(`git+https://github.com/${REPOSITORY}@refs/heads/main`, COMMIT);

/** A git host and a registry that answer from `state`, and what was asked of them. */
function world({ tags = [], published = [], attestations = [FROM_HERE], answers = {} }) {
  const asked = [];
  const ask = async (url, init) => {
    asked.push({ url, ...init });
    if (answers[url] !== undefined) return { status: answers[url] };
    if (init?.method === "POST") return { status: 201, body: {} };
    const tag = url.split("/git/ref/tags/")[1];
    if (tag !== undefined) return { status: tags.includes(tag) ? 200 : 404 };
    if (url.includes("/attestations/")) return { status: 200, body: { attestations } };
    return { status: published.some((name) => url.endsWith(`/${name}/1.2.3`)) ? 200 : 404 };
  };
  return { ask, made: () => asked.filter((request) => request.method === "POST") };
}

const run = async (state, dryRun = false) => {
  const { ask, made } = world(state);
  const said = [];
  const whole = await tagPublished({
    members: [{ name: "@acme/one", version: "1.2.3" }],
    repository: REPOSITORY,
    api: API,
    dryRun,
    ask,
    say: (line) => said.push(line),
  });
  return { whole, made: made(), said };
};

test("leaves a package alone that has its tag, and one the registry does not have", async () => {
  assert.deepEqual(await run({ tags: ["@acme/one@1.2.3"] }), { whole: true, made: [], said: [] });
  const unpublished = await run({});
  assert.equal(unpublished.whole, true);
  assert.deepEqual(unpublished.made, []);
});

test("tags a published package at the commit its provenance names", async () => {
  const { whole, made } = await run({ published: ["@acme%2fone"] });
  assert.equal(whole, true);
  assert.equal(made.length, 1);
  assert.equal(made[0].url, `${API}/repos/${REPOSITORY}/git/refs`);
  assert.deepEqual(JSON.parse(made[0].body), { ref: "refs/tags/@acme/one@1.2.3", sha: COMMIT });
  assert.deepEqual((await run({ published: ["@acme%2fone"] }, true)).made, []);
});

test("tags nothing where no provenance names a commit of this repository, and says so", async () => {
  for (const attestations of [
    [],
    [attestation("git+https://github.com/other/skills@refs/heads/main", COMMIT)],
    [attestation(`git+https://github.com/${REPOSITORY}@refs/heads/main`, "main")],
    [attestation(`git+https://github.com/${REPOSITORY}@refs/heads/main`, COMMIT, "other")],
  ]) {
    assert.equal(commitOf(attestations, REPOSITORY), undefined);
    const { whole, made, said } = await run({ published: ["@acme%2fone"], attestations });
    assert.equal(whole, false);
    assert.deepEqual(made, []);
    assert.match(said[0], /tag it by hand/);
  }
});

test("takes an answer it did not expect for no answer, and stops", async () => {
  await assert.rejects(
    run({ answers: { [`${API}/repos/${REPOSITORY}/git/ref/tags/@acme/one@1.2.3`]: 502 } }),
    /502/,
  );
  await assert.rejects(
    run({
      published: ["@acme%2fone"],
      answers: { [`${API}/repos/${REPOSITORY}/git/refs`]: 403 },
    }),
    /403/,
  );
});

test("goes by the packages of the version group that are published, and not by the server", () => {
  const names = publishedMembers().map((member) => member.name);
  assert.ok(names.includes("@skillcdn/cli"));
  assert.ok(names.includes("@skillcdn/web"));
  assert.ok(!names.includes("@skillcdn/server"));
});
