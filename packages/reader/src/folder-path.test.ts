import {
  type IndexEntry,
  type IndexLimits,
  NO_LICENSE,
  parseAddress,
  type SnapshotIndex,
} from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { ReaderInputError } from "./continuation.js";
import { createMemoryIndex } from "./memory-index.js";
import type { MountContext } from "./mount.js";
import { Reader } from "./reader.js";

// A folder is named with a closing slash wherever a pack is introduced: by the instructions of
// a connection, the kinds of work, the first line of a search and the listing a file read makes
// of a folder. A read that takes a folder takes it as it was named (ADR-0148).

const entry = (patch: Partial<IndexEntry> & Pick<IndexEntry, "path" | "blobSha">): IndexEntry => ({
  kind: "markdown",
  size: 10,
  skillDir: undefined,
  name: undefined,
  title: undefined,
  description: undefined,
  frontMatter: undefined,
  searchable: true,
  visible: true,
  ...patch,
});

const index: SnapshotIndex = {
  entries: [
    entry({ path: "docs/guide.md", blobSha: "g", title: "Guide" }),
    entry({ path: "docs/tables/prices.md", blobSha: "t", title: "Prices" }),
    entry({
      path: "marketing/ads/SKILL.md",
      blobSha: "s",
      kind: "skill",
      skillDir: "marketing/ads",
      name: "ads",
      description: "Writes ad copy.",
      frontMatter: { metadata: {}, warnings: [] },
    }),
    entry({ path: "marketing/notes.md", blobSha: "g", title: "Notes" }),
  ],
  truncated: false,
  indexedBytes: 0,
  diagnostics: [],
  license: NO_LICENSE,
  version: 21,
};

const BODIES: Readonly<Record<string, string>> = {
  g: "# A page\n\nSome words.\n",
  t: "# Prices\n\n| Plan | Seats |\n|---|---|\n| Team | 5 |\n",
  s: "---\nname: ads\ndescription: Writes ad copy.\n---\n# Ads\n",
};

const LIMITS: IndexLimits = {
  maxTreeEntries: 1000,
  maxIndexedFiles: 1000,
  maxIndexedFileBytes: 1_000_000,
  maxIndexedTotalBytes: 10_000_000,
  maxReadableFileBytes: 1_000_000,
  maxArchiveBytes: 100_000_000,
};

function mountAt(path: string): MountContext {
  const parsed = parseAddress(`/gh/acme/skills${path}`);
  if (!parsed.ok) throw new Error("bad address");
  return {
    address: parsed.value,
    commit: "0".repeat(40),
    verified: true,
    visibility: "public",
    limits: {},
    repository: "acme/skills",
    description: undefined,
    sourceUrl: () => "https://host.example/blob",
    rawUrl: () => "https://host.example/raw",
  };
}

function readerOf(): Reader<MountContext> {
  const memory = createMemoryIndex({
    index,
    blobs: {
      read: async (hash: string) => BODIES[hash],
      readBytes: async (hash: string) => new TextEncoder().encode(BODIES[hash] ?? ""),
    },
  });
  return new Reader<MountContext>({
    limits: LIMITS,
    index: async () => ({ status: "ready", index: memory }),
  });
}

describe("a folder named with its closing slash", () => {
  it("is browsed as the folder it names", async () => {
    const reader = readerOf();
    const mount = mountAt("");
    const named = await reader.browse(mount, { path: "marketing/" }, 0);
    const bare = await reader.browse(mount, { path: "marketing" }, 0);
    if (named.status !== "ready" || bare.status !== "ready") throw new Error("not ready");
    expect(named.result.path).toBe("marketing");
    expect(named.result.entries.map((item) => item.path)).toEqual([
      "marketing/ads/SKILL.md",
      "marketing/notes.md",
    ]);
    expect(named.result).toEqual(bare.result);
  });

  it("keeps a search and a listing to the folder it names", async () => {
    const reader = readerOf();
    const mount = mountAt("");
    const named = await reader.find(mount, { path: "marketing/" }, 0);
    const bare = await reader.find(mount, { path: "marketing" }, 0);
    if (named.status !== "ready" || bare.status !== "ready") throw new Error("not ready");
    expect(named.result.path).toBe("marketing");
    expect(named.result.items.map((item) => item.path)).toEqual([
      "marketing/ads/SKILL.md",
      "marketing/notes.md",
    ]);
    expect(named.result).toEqual(bare.result);
  });

  it("is listed by the read of a file, and holds the tables a data read asks for", async () => {
    const reader = readerOf();
    const mount = mountAt("");
    const listed = await reader.file(mount, { path: "docs/" });
    if (listed.kind !== "directory") throw new Error(`answered ${listed.kind}`);
    expect(listed.directory.path).toBe("docs");
    expect(listed.directory.entries.map((item) => item.path)).toEqual([
      "docs/tables",
      "docs/guide.md",
    ]);
    expect(listed).toEqual(await reader.file(mount, { path: "docs" }));
    const rows = await reader.rows(mount, { path: "docs/tables/" });
    if (rows.kind !== "found") throw new Error(`answered ${rows.kind}`);
    expect(rows.result.tables.map((table) => table.path)).toEqual(["docs/tables/prices.md"]);
  });

  it("stays inside the mount", async () => {
    const reader = readerOf();
    const mount = mountAt("/marketing");
    const inside = await reader.browse(mount, { path: "marketing/ads/" }, 0);
    if (inside.status !== "ready") throw new Error("not ready");
    expect(inside.result.path).toBe("marketing/ads");
    await expect(reader.browse(mount, { path: "docs/" }, 0)).rejects.toBeInstanceOf(
      ReaderInputError,
    );
    expect((await reader.file(mount, { path: "docs/" })).kind).toBe("not_found");
  });

  it("is the one slash and no other: what is no path is refused as it was", async () => {
    const reader = readerOf();
    const mount = mountAt("");
    for (const path of ["marketing//", "/", "/marketing/", "marketing/../docs/", "./"]) {
      await expect(reader.browse(mount, { path }, 0)).rejects.toBeInstanceOf(ReaderInputError);
      await expect(reader.find(mount, { path }, 0)).rejects.toBeInstanceOf(ReaderInputError);
    }
    for (const path of ["marketing//", "/marketing/", "marketing/../docs/"]) {
      expect((await reader.file(mount, { path })).kind).toBe("invalid_path");
    }
    // A file is served by its path alone: the slash is a folder's.
    expect((await reader.rawFile(mount, "docs/guide.md/")).kind).toBe("invalid_path");
  });
});
