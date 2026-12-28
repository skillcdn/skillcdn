import { parseSearchVector } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import { gitBlobHash } from "./git-hash.js";
import { index, PNG } from "./testing/pack.js";

// A pack that carries its originals and its pictures (ADR-0076, ADR-0077): what the reading
// rules say of a document's links, pictures and sources, how the headings of a document weigh,
// and how the bodies are fetched when the pack is mostly bytes the index never reads.

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
const MANIFEST = "---\nname: The manual\ndescription: A manual.\ndocuments:\n  - docs\n---\n";

describe("what the reading rules say of a document's links, pictures and originals", () => {
  it("reports a dead link, a picture without words and a missing picture, once per file and kind", async () => {
    const result = await index({
      "SKILLCDN.md": MANIFEST,
      "docs/README.md": "# The manual\n\n- [Chapter 3](ch3.md)\n",
      "docs/ch3.md": [
        "---",
        "title: Chapter 3",
        "source: sources/manual.pdf",
        "---",
        "# Chapter 3",
        "",
        "![Block diagram of the interface](images/interface.png)",
        "![](images/placeholder.png) ![](images/other.png)",
        "![A missing figure](images/missing.png)",
        "See [the next chapter](ch4.md) and [the original](sources/manual.pdf).",
      ].join("\n"),
      "docs/images/interface.png": PNG,
      "docs/images/placeholder.png": PNG,
      "docs/images/other.png": PNG,
      "docs/sources/manual.pdf": PDF,
    });
    expect(result.diagnostics).toEqual([
      {
        path: "docs/ch3.md",
        code: "link_missing",
        message: "a link names no file of the repository (ch4.md)",
      },
      {
        path: "docs/ch3.md",
        code: "image_missing",
        message: "an image names no file of the repository (images/missing.png)",
      },
      {
        path: "docs/ch3.md",
        code: "image_without_alt",
        message:
          "2 images have no alternative text (images/placeholder.png, images/other.png): an agent reads a picture by the words the document gives it",
      },
    ]);
    // The originals and the pictures are files of the pack, listed and never searched.
    expect(result.byPath.get("docs/sources/manual.pdf")).toMatchObject({
      kind: "other",
      visible: true,
      searchable: false,
    });
    expect(result.byPath.get("docs/images/interface.png")?.visible).toBe(true);
  });

  it("reports an original that is not there, and takes a title or a URL for text", async () => {
    const result = await index({
      "SKILLCDN.md": MANIFEST,
      "docs/ch3.md":
        "---\nsource:\n  - sources/gone.pdf\n  - Vendor manual, rev. 3\n  - https://example.com/spec\n---\n# Chapter 3\n",
    });
    expect(result.diagnostics).toEqual([
      {
        path: "docs/ch3.md",
        code: "source_missing",
        message: "source names sources/gone.pdf, which is not a file of the repository",
      },
    ]);
  });

  it("tells a skill, and not a document, of a reference to a file that is not text", async () => {
    const result = await index({
      "SKILLCDN.md": MANIFEST,
      "skills/draw/SKILL.md":
        "---\nname: draw\ndescription: Draws.\n---\n# Draw\n\nUse [the model](assets/model.bin) and [the notes](references/notes.md).\n",
      "skills/draw/assets/model.bin": new Uint8Array([0, 1, 2, 3]),
      "skills/draw/references/notes.md": "# Notes\n\nSee [the weights](../assets/model.bin).\n",
      "docs/ch3.md": "# Chapter 3\n\nThe [original](sources/manual.pdf) is beside this chapter.\n",
      "docs/sources/manual.pdf": PDF,
    });
    expect(result.diagnostics).toEqual([
      {
        path: "skills/draw/SKILL.md",
        code: "reference_not_text",
        message:
          "a reference is not to a text file (assets/model.bin): a skill works from Markdown and small JSON, and an agent can only fetch such a file from its source",
      },
      {
        path: "skills/draw/references/notes.md",
        code: "reference_not_text",
        message:
          "a reference is not to a text file (../assets/model.bin): a skill works from Markdown and small JSON, and an agent can only fetch such a file from its source",
      },
    ]);
  });

  it("weighs the headings of a document with the words of its path, above its body", async () => {
    const result = await index({
      "SKILLCDN.md": MANIFEST,
      "docs/faults.md":
        "# Faults\n\nAn introduction.\n\n## Fault code E214/070\n\nThe heater stays cold.\n",
    });
    const vector = parseSearchVector(result.byPath.get("docs/faults.md")?.search ?? "");
    const code = vector.get("e214/070");
    expect(code?.map((position) => position.weight)).toEqual(["C", "D"]);
    expect(vector.get("cold")?.map((position) => position.weight)).toEqual(["D"]);
  });
});

describe("how the bodies are fetched for a pack that carries its originals (ADR-0077)", () => {
  const pages = Object.fromEntries(
    Array.from({ length: 12 }, (_, index) => [
      `docs/page-${index}.md`,
      `# Page ${index}\n\nThe text of page ${index}.\n`,
    ]),
  );

  it("takes one archive for a pack of many small files, before any round", async () => {
    const result = await index({ "SKILLCDN.md": MANIFEST, ...pages }, { archive: true });
    expect(result.archives).toBe(1);
    expect(result.fetched).toEqual([]);
    expect(result.entries.filter((entry) => entry.searchable).length).toBe(12);
  });

  it("fetches file by file when the archive would mostly be originals the index never reads", async () => {
    const original = new Uint8Array(40 * 1024 * 1024);
    const result = await index(
      { "SKILLCDN.md": MANIFEST, ...pages, "docs/sources/manual.pdf": original },
      { archive: true },
    );
    expect(result.archives).toBe(0);
    // The manifest and the twelve pages, each once; the original never.
    expect(result.fetched).toHaveLength(13);
    expect(result.stored.has(gitBlobHash(original))).toBe(false);
    expect(result.byPath.get("docs/sources/manual.pdf")?.visible).toBe(true);
  });

  it("fetches file by file what an archive that broke off did not bring", async () => {
    const files = { "SKILLCDN.md": MANIFEST, ...pages };
    const result = await index(files, { archive: true, archiveBreaks: "transient" });
    expect(result.archives).toBe(1);
    expect(result.fetched).toHaveLength(12);
    expect(result.entries).toEqual((await index(files)).entries);
  });

  it("asks a host that limits its answers for no file after the archive it refused", async () => {
    await expect(
      index(
        { "SKILLCDN.md": MANIFEST, ...pages },
        { archive: true, archiveBreaks: "rate_limited" },
      ),
    ).rejects.toMatchObject({ kind: "rate_limited" });
  });

  it("fetches nothing twice: what the store holds is not asked for again", async () => {
    const files = { "SKILLCDN.md": MANIFEST, ...pages };
    const first = await index(files, { archive: true });
    const second = await index(files, { archive: true, stored: first.stored });
    expect(second.archives).toBe(0);
    expect(second.fetched).toEqual([]);
  });

  it("fetches a body the store said it held and no longer has when it is read", async () => {
    const files = { "SKILLCDN.md": MANIFEST, ...pages };
    const removed = ["SKILLCDN.md", "docs/page-3.md"];
    const result = await index(files, { removed });
    expect(result.fetched).toHaveLength(13);
    expect(result.stored.size).toBe(13);
    expect(result.entries).toEqual((await index(files)).entries);
  });
});
