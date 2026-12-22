import type { IndexEntry } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { createMemoryIndex } from "./memory-index.js";
import { blobsOf, entryOf, indexOf, mountOf, readerOver, ready } from "./testing/pack.js";

// The page a manifest tells an agent to read first (ADR-0119) is told to the client of a mount
// that can read it: the nearest one a manifest at or above the mount names, inside the mount.

const manifest = (path: string, start: string | undefined): IndexEntry =>
  entryOf({
    path,
    blobSha: "m",
    kind: "manifest",
    searchable: false,
    description: "A pack.",
    frontMatter: { metadata: {}, warnings: [], ...(start === undefined ? {} : { start }) },
  });

const memory = createMemoryIndex({
  index: indexOf([
    manifest("SKILLCDN.md", "docs/start.md"),
    entryOf({ path: "docs/start.md", blobSha: "d", title: "Start" }),
    manifest("team/SKILLCDN.md", "team/docs/begin.md"),
    entryOf({ path: "team/docs/begin.md", blobSha: "d", title: "Begin" }),
    manifest("plain/SKILLCDN.md", undefined),
    entryOf({ path: "plain/docs/guide.md", blobSha: "d", title: "Guide" }),
    entryOf({ path: "other/docs/guide.md", blobSha: "d", title: "Guide" }),
  ]),
  blobs: blobsOf({ m: "---\ndescription: A pack.\n---\n", d: "# A page\n" }),
});

/** The page the mount of a folder is told to start from, read by a reader that knows no other. */
async function startAt(path: string): Promise<string | undefined> {
  const { catalog } = ready(await readerOver(memory).catalog(mountOf(`/gh/acme/skills${path}`)));
  return catalog.manifest?.start;
}

describe("the page a pack starts an agent at", () => {
  it("is the one the manifest of the mount names", async () => {
    expect(await startAt("")).toBe("docs/start.md");
    expect(await startAt("/team")).toBe("team/docs/begin.md");
  });

  it("is a manifest's above the mount where the mount can read it, and none where it cannot", async () => {
    // The root's page lies inside a mount of its folder.
    expect(await startAt("/docs")).toBe("docs/start.md");
    // A folder with a manifest that names none, and one without a manifest, are mounts the
    // root's page lies outside of: their client is not sent to a page it cannot read.
    expect(await startAt("/plain")).toBeUndefined();
    expect(await startAt("/other")).toBeUndefined();
    // Below a manifest that names one, the nearest inside the mount is told.
    expect(await startAt("/team/docs")).toBe("team/docs/begin.md");
  });
});
