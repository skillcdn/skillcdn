import { restSearchSchema } from "@skillcdn/core";
import { findSnapshotOfCommit } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { vectorKeyOf } from "./adapters/meaning.js";
import { HUB_DEFAULTS } from "./config/config.js";
import { embedSnapshotSlice } from "./jobs/embed-snapshot.js";
import { bagOfWords } from "./testing/embedders.js";
import { createFixtureHost } from "./testing/fixture-host.js";
import { createHarness, type Harness, type HarnessOptions } from "./testing/harness.js";
import { sliceDeps } from "./testing/jobs.js";
import { indexed, repoOf } from "./testing/mounts.js";
import { call } from "./testing/tool-text.js";

// The search across every pack goes by the license of the place a file stands in, as a read of
// the pack does (ADR-0026): a file the pack does not hand out is named with its title and its
// summary, and no sentence of its text is in the answer, whatever license the repository has.

let testDatabase: TestDatabase;
beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});
afterAll(async () => {
  await testDatabase?.drop();
});

const PACK = "/gh/acme/licensed";
const QUERY = "berthing ledger";

/** A document whose first paragraph says what it is, and whose section holds a sentence of its own. */
const ledger = (title: string, watch: string): string =>
  `# ${title}\n\nWho signs for a ship, by the ${title.toLowerCase()}.\n\n## Berthing ledger\n\nThe berthing ledger is signed by the clerk of the ${watch} watch.\n`;
const skill = (name: string, front: string): string =>
  `---\nname: ${name}\ndescription: Keeps the ${name} ledger of the harbour.\n${front}---\n# ${name}\n\nRead [the ledger](references/ledger.md).\n`;
const manifest = (license: string): string =>
  `---\ndescription: What the harbour office writes down.\ndocuments: [.]\nlicense: ${license}\n---\n`;

/**
 * The files the repository holds beside the fixture's, whose own license is MIT: each ledger
 * with the watch only its text names, and whether its place hands the text out.
 */
const PLACES: readonly (readonly [path: string, watch: string, handedOut: boolean])[] = [
  // A skill that keeps its content by the license file of its directory, and one by its field.
  ["skills/reserved/references/ledger.md", "forenoon", false],
  ["skills/declared/references/ledger.md", "afternoon", false],
  // A skill under the repository's license, and a document outside the skills.
  ["skills/open/references/ledger.md", "morning", true],
  ["docs/ledger.md", "evening", true],
  // A folder whose manifest keeps it, and a folder inside it whose own manifest does not.
  ["handbook/ledger.md", "middle", false],
  ["handbook/public/ledger.md", "first", true],
];

const embed = bagOfWords();
/** The search by meaning of a deployment that has said from where a section is near. */
const meaning = {
  embedder: embed.embedder,
  key: vectorKeyOf(embed.embedder),
  reranker: undefined,
  rerankCandidates: 0,
  scales: { near: 0.1 },
};

/** Embeds the commit the pack is served from, as the worker does. */
async function embedPack(commit: string): Promise<void> {
  const { accountId, id: repoId } = await repoOf(testDatabase.database, "licensed");
  const repo = { accountId, repoId };
  const snapshot = await findSnapshotOfCommit(testDatabase.database, repo, commit);
  if (snapshot === undefined) throw new Error("the commit was not indexed");
  const embedded = await embedSnapshotSlice(sliceDeps(testDatabase.database, embed.embedder), {
    ...repo,
    snapshotId: snapshot.id,
    commitSha: commit,
    key: meaning.key,
    reason: "indexed",
  });
  expect(embedded).toMatchObject({ status: "embedded", next: undefined });
}

function harbour(options: Pick<HarnessOptions, "meaning"> = {}): Harness {
  const host = createFixtureHost("hub-licenses");
  host.addFile("skills/reserved/SKILL.md", skill("reserved", ""));
  host.addFile("skills/declared/SKILL.md", skill("declared", "license: CC-BY-NC-4.0\n"));
  host.addFile("skills/open/SKILL.md", skill("open", ""));
  host.addFile("handbook/SKILLCDN.md", manifest("Proprietary"));
  host.addFile("handbook/public/SKILLCDN.md", manifest("CC-BY-4.0"));
  for (const [path, watch] of PLACES) {
    const title = path.replace(/\/(?:references\/)?ledger\.md$/, "").replaceAll("/", " ");
    host.addFile(path, ledger(`${title} ledger`, watch));
  }
  return createHarness(testDatabase, { host, hub: { ...HUB_DEFAULTS, cacheMs: 0 }, ...options });
}

describe("the search across every pack, of a pack whose places differ in license", () => {
  it("answers over REST with the sections of a file the pack hands out, and of no other", async () => {
    const h = harbour({ meaning });
    await embedPack((await indexed(h, PACK)).commit);
    const response = await h.request(
      `/api/v1/search?${new URLSearchParams({ query: QUERY, limit: "20" })}`,
    );
    expect(response.status).toBe(200);
    const answer = await response.text();
    const found = restSearchSchema.parse(JSON.parse(answer));
    for (const [path, watch, handedOut] of PLACES) {
      const result = found.items.find(
        ({ address, item }) => address === PACK && item.kind === "document" && item.path === path,
      );
      const item = result?.item.kind === "document" ? result.item : undefined;
      // Each is found, by its title and its summary.
      expect(item, path).toMatchObject({ title: expect.stringMatching(/ ledger$/) });
      expect(item?.summary, path).toContain("Who signs for a ship");
      // What the search says of the file is what a read of the pack does with it.
      const read = await h.request(`/api/v1/files${PACK}?${new URLSearchParams({ path })}`);
      expect(read.status, path).toBe(handedOut ? 200 : 403);
      expect(item?.sections !== undefined, path).toBe(handedOut);
      expect(answer.includes(`${watch} watch`), path).toBe(handedOut);
      // Of a file that is not read neither the words say how it matches, nor how near it is.
      if (handedOut) {
        expect(item?.match, path).toMatchObject({
          by: expect.arrayContaining(["words", "meaning"]),
          words: expect.any(Number),
          similarity: expect.any(Number),
        });
      } else {
        expect(item, path).not.toHaveProperty("match");
      }
    }
    expect(found.ranking).toMatchObject({ meaning: true });
  });

  it("answers the MCP tool the same, and names no section of a file a read of the pack refuses", async () => {
    const h = harbour();
    await indexed(h, PACK);
    const root = await h.connect("/");
    const { text } = await call(root, "search_packs", { query: QUERY, limit: 20 });
    await root.close();
    // Every result is a few lines under the address of its pack.
    const results = text.split(/\n(?=\d+\. \/)/);
    const pack = await h.connect(PACK);
    for (const [path, watch, handedOut] of PLACES) {
      const result = results.find((lines) => lines.includes(`document: ${path} - `));
      expect(result, path).toContain("Who signs for a ship");
      const read = await call(pack, "read_repo_file", { path });
      expect(read.isError, path).toBe(!handedOut);
      expect(result?.includes("Sections:"), path).toBe(handedOut);
      expect(text.includes(`${watch} watch`), path).toBe(handedOut);
    }
    await pack.close();
  });
});
