import type { IndexOutcome } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { createMemoryIndex } from "./memory-index.js";
import type { MountContext } from "./mount.js";
import { Reader } from "./reader.js";
import { blobsOf, entryOf, findIn, indexOf, LIMITS, mountOf, ready } from "./testing/pack.js";

// A reader handed an index served in place of the mount's own commit's (ADR-0068) names the
// commit that index was built from in everything it answers, with the newest commit beside it,
// and the mount's own commit alone when it is handed no substitute.

const index = createMemoryIndex({
  index: indexOf([
    entryOf({ path: "docs/a.md", blobSha: "a", title: "Fees" }),
    entryOf({ path: "docs/b.md", blobSha: "b", title: "Guide" }),
  ]),
  blobs: blobsOf({
    a: "# Fees\n\nA late fee is a fixed amount.\n",
    b: "# Guide\n\nHow to write ad copy.\n",
  }),
});

const SERVED = "1".repeat(40);
const NEWEST = "2".repeat(40);

const mount = mountOf("/gh/acme/docs", { commit: NEWEST });

const readerOf = (outcome: IndexOutcome) =>
  new Reader<MountContext>({ limits: LIMITS, index: async () => outcome });

describe("a reader handed an index served in place of the mount's own", () => {
  it("names the commit the index was built from in every answer, with the newest beside it", async () => {
    const newest = { commit: NEWEST, status: "failed", errorCode: "indexer.failed" } as const;
    const reader = readerOf({ status: "ready", index, substitute: { commit: SERVED, newest } });
    const answers = {
      catalog: ready(await reader.catalog(mount)).catalog,
      browse: ready(await reader.browse(mount, {}, 0)).result,
      find: await findIn(reader, mount, { query: "guide" }),
      overview: ready(await reader.overview(mount, 10)).overview,
      listSkills: ready(await reader.listSkills(mount, {}, 0)).result,
    };
    for (const [read, answer] of Object.entries(answers)) {
      expect(answer.mount, read).toMatchObject({ commit: SERVED, newest });
    }
    // The mount handed in is left as it was: the caller's, at the commit it resolved.
    expect(mount.commit).toBe(NEWEST);
    expect(mount.newest).toBeUndefined();
  });

  it("names the mount's own commit and nothing more without a substitute", async () => {
    const reader = readerOf({ status: "ready", index });
    const { catalog } = ready(await reader.catalog(mount));
    expect(catalog.mount.commit).toBe(NEWEST);
    expect(catalog.mount.newest).toBeUndefined();
    const page = ready(await reader.listSkills(mount, {}, 0));
    expect(page.result.mount.newest).toBeUndefined();
  });
});
