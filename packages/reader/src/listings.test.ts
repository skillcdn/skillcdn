import type { IndexEntry } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { createMemoryIndex } from "./memory-index.js";
import { blobsOf, entryOf, indexOf, mountOf, readerOver, ready } from "./testing/pack.js";

// Where a pack says it is listed (ADR-0209) is said of the repository's own address: the mount
// of its root is told what the root manifest names, and the mount of a folder, which is another
// address, is told none. Nothing of it is in what a client is told on connect.

const LISTINGS = ["https://directory.example/connectors/acme", "https://apps.example/acme"];

const manifest = (path: string, listings?: readonly string[]): IndexEntry =>
  entryOf({
    path,
    blobSha: "m",
    kind: "manifest",
    searchable: false,
    description: "A pack.",
    frontMatter: { metadata: {}, warnings: [], ...(listings === undefined ? {} : { listings }) },
  });

const packOf = (listings?: readonly string[]) =>
  createMemoryIndex({
    index: indexOf([
      manifest("SKILLCDN.md", listings),
      entryOf({ path: "docs/guide.md", blobSha: "d", title: "Guide" }),
      manifest("team/SKILLCDN.md"),
      entryOf({ path: "team/docs/guide.md", blobSha: "d", title: "Guide" }),
    ]),
    blobs: blobsOf({ m: "---\ndescription: A pack.\n---\n", d: "# A page\n" }),
  });

/** What the mount at an address of the pack is told of its listings. */
async function listingsAt(address: string, listings?: readonly string[]) {
  const answer = await readerOver(packOf(listings)).overview(mountOf(address), 10);
  return ready(answer).overview.manifest?.listings;
}

describe("where a pack says it is listed", () => {
  it("is told to the mount of the repository's root, as the root manifest names it", async () => {
    expect(await listingsAt("/gh/acme/skills", LISTINGS)).toEqual(LISTINGS);
    // The index of a ref is the index of its commit: what the manifest says there is said.
    expect(await listingsAt("/gh/acme/skills@v1", LISTINGS)).toEqual(LISTINGS);
    expect(await listingsAt("/gh/acme/skills")).toBeUndefined();
  });

  it.each(["/gh/acme/skills/docs", "/gh/acme/skills/team", "/gh/acme/skills/team/docs"])(
    "is not told to the mount of a folder, whichever manifest governs it: %s",
    async (address) => {
      expect(await listingsAt(address, LISTINGS)).toBeUndefined();
    },
  );

  it("changes nothing of what a client is told on connect", async () => {
    const told = async (listings?: readonly string[]) =>
      readerOver(packOf(listings)).catalog(mountOf("/gh/acme/skills"));
    expect(await told(LISTINGS)).toEqual(await told());
  });
});
