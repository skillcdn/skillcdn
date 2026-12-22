import { fileURLToPath } from "node:url";
import type { SkillResult } from "@skillcdn/core";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { INDEX_LIMIT_DEFAULTS, readDirectory } from "@skillcdn/indexer";
import { createMemoryIndex, type MountContext, Reader } from "@skillcdn/reader";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHarness } from "./testing/harness.js";
import { addressOf, mountService, readerOf, readyOf } from "./testing/mounts.js";

// What the command answers from a directory is what a deployment answers from the same commit
// (ADR-0053, ADR-0054): the same reader over an index in memory and over the index the
// database keeps, read from the same fixture repository, answer the same results.

const FIXTURES = fileURLToPath(new URL("../fixtures/.repositories/", import.meta.url));

let database: TestDatabase;
beforeAll(async () => {
  database = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});
afterAll(async () => {
  await database?.drop();
});

/** The same results from both sides, for one fixture repository. */
async function both(name: string) {
  const h = createHarness(database);
  const address = addressOf(`/gh/acme/${name}`);
  const mount = await mountService(database.database, h.host, {
    isVerified: async () => true,
  }).resolve(address);
  const stored = readerOf(database.database, h);
  const read = await readDirectory({
    directory: `${FIXTURES}${name}`,
    limits: INDEX_LIMIT_DEFAULTS,
    repository: { owner: "acme", name },
  });
  const local: MountContext = {
    address,
    commit: mount.commit,
    verified: true,
    visibility: mount.visibility,
    limits: {},
    repository: mount.repository,
    description: mount.description,
    sourceUrl: mount.sourceUrl,
    rawUrl: mount.rawUrl,
  };
  const memory = new Reader<MountContext>({
    limits: INDEX_LIMIT_DEFAULTS,
    index: async () => ({
      status: "ready",
      index: createMemoryIndex({ index: read.index, blobs: read.blobs }),
    }),
  });
  return { mount, local, stored, memory };
}

/** Every page of a skill, joined by the reader's own cursor, from either side. */
async function skillOf(reader: Reader<MountContext>, mount: MountContext, path: string) {
  const pages: SkillResult[] = [];
  let cursor: string | undefined;
  for (;;) {
    const answer = readyOf(await reader.skill(mount, path, 20_000, cursor, true));
    if (answer.lookup.kind !== "found") throw new Error(`skill ${path}: ${answer.lookup.kind}`);
    pages.push(answer.lookup.skill);
    cursor = answer.lookup.skill.nextCursor;
    if (answer.lookup.skill.complete || cursor === undefined) return pages;
  }
}

describe.each(["multi-skill", "with-manifest", "licensed"])("the fixture %s", (name) => {
  it("browses, lists, loads and reads the same from memory as from the database", async () => {
    const { mount, local, stored, memory } = await both(name);
    const browsed = readyOf(await stored.browse(mount, {}, 20_000)).result;
    expect(readyOf(await memory.browse(local, {}, 0)).result).toEqual(browsed);

    const listed = readyOf(await stored.find(mount, { limit: 25 }, 20_000)).result;
    expect(readyOf(await memory.find(local, { limit: 25 }, 0)).result).toEqual(listed);

    const { overview } = readyOf(await stored.overview(mount, 200));
    expect(readyOf(await memory.overview(local, 200)).overview).toEqual(overview);

    for (const item of listed.items) {
      if (item.kind !== "skill" || item.path === undefined) continue;
      expect(await skillOf(memory, local, item.path)).toEqual(
        await skillOf(stored, mount, item.path),
      );
    }

    const document = listed.items.find((item) => item.kind === "document");
    if (document !== undefined) {
      const file = await stored.file(mount, { path: document.path });
      expect(await memory.file(local, { path: document.path })).toEqual(file);
      expect(file.kind === "found" ? file.file.content.length : 1).toBeGreaterThan(0);
    }
  });

  it("finds the same results for a search, in the same order", async () => {
    const { mount, local, stored, memory } = await both(name);
    for (const query of ["release", "skill", "guide notes", "incident review timeline"]) {
      const fromStore = readyOf(await stored.find(mount, { query, limit: 25 }, 20_000)).result;
      const fromMemory = readyOf(await memory.find(local, { query, limit: 25 }, 0)).result;
      expect(fromMemory.items, query).toEqual(fromStore.items);
    }
  });
});
