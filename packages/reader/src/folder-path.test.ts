import { describe, expect, it } from "vitest";
import { ReaderInputError } from "./continuation.js";
import { createMemoryIndex } from "./memory-index.js";
import { blobsOf, entryOf, findIn, indexOf, mountOf, readerOver, ready } from "./testing/pack.js";

// A folder is named with a closing slash wherever a pack is introduced: by the instructions of
// a connection, the kinds of work, the first line of a search and the listing a file read makes
// of a folder. A read that takes a folder takes it as it was named (ADR-0148).

const reader = readerOver(
  createMemoryIndex({
    index: indexOf([
      entryOf({ path: "docs/guide.md", blobSha: "g", title: "Guide" }),
      entryOf({ path: "docs/tables/prices.md", blobSha: "t", title: "Prices" }),
      entryOf({
        path: "marketing/ads/SKILL.md",
        blobSha: "s",
        kind: "skill",
        skillDir: "marketing/ads",
        name: "ads",
        description: "Writes ad copy.",
        frontMatter: { metadata: {}, warnings: [] },
      }),
      entryOf({ path: "marketing/notes.md", blobSha: "g", title: "Notes" }),
    ]),
    blobs: blobsOf({
      g: "# A page\n\nSome words.\n",
      t: "# Prices\n\n| Plan | Seats |\n|---|---|\n| Team | 5 |\n",
      s: "---\nname: ads\ndescription: Writes ad copy.\n---\n# Ads\n",
    }),
  }),
);
const mount = mountOf("/gh/acme/skills");

describe("a folder named with its closing slash", () => {
  it("is browsed as the folder it names", async () => {
    const { result } = ready(await reader.browse(mount, { path: "marketing/" }, 0));
    expect(result.path).toBe("marketing");
    expect(result.entries.map((item) => item.path)).toEqual([
      "marketing/ads/SKILL.md",
      "marketing/notes.md",
    ]);
    const bare = ready(await reader.browse(mount, { path: "marketing" }, 0));
    expect(result).toEqual(bare.result);
  });

  it("keeps a search and a listing to the folder it names", async () => {
    const named = await findIn(reader, mount, { path: "marketing/" });
    expect(named.path).toBe("marketing");
    expect(named.items.map((item) => item.path)).toEqual([
      "marketing/ads/SKILL.md",
      "marketing/notes.md",
    ]);
    expect(named).toEqual(await findIn(reader, mount, { path: "marketing" }));
  });

  it("is listed by the read of a file, and holds the tables a data read asks for", async () => {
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
    const mount = mountOf("/gh/acme/skills/marketing");
    const inside = ready(await reader.browse(mount, { path: "marketing/ads/" }, 0));
    expect(inside.result.path).toBe("marketing/ads");
    await expect(reader.browse(mount, { path: "docs/" }, 0)).rejects.toBeInstanceOf(
      ReaderInputError,
    );
    expect((await reader.file(mount, { path: "docs/" })).kind).toBe("not_found");
  });

  it("is the one slash and no other: what is no path is refused as it was", async () => {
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
