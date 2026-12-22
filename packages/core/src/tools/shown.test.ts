import { describe, expect, it } from "vitest";
import { mount } from "../testing/mounts.js";
import { path } from "../testing/parsed.js";
import type { FileResult } from "./results.js";
import { fileShown } from "./shown.js";

// What a tool result and a command show of a skill is held where both are written, in
// packages/serve/src/replies.test.ts.

describe("what one answer shows of a page of a file", () => {
  const linking = (count: number): FileResult => ({
    mount,
    path: path("docs/guide.md"),
    content: "# Guide\n",
    offset: 0,
    nextOffset: undefined,
    totalLength: 8,
    // Each file is linked to twice, as a page that names it in two places does.
    references: Array.from({ length: count * 2 }, (_, index) => {
      const name = `${Math.floor(index / 2)}.md`;
      return { href: `./${name}`, path: `docs/${name}`, status: "available" as const };
    }),
  });

  it("lists up to twelve of its links, each once, and counts the others", () => {
    const most = fileShown(linking(12));
    expect(most.references?.map((reference) => reference.path)).toEqual(
      Array.from({ length: 12 }, (_, index) => `docs/${index}.md`),
    );
    expect(most).toMatchObject({ content: "# Guide\n", referencesTruncated: false });
    expect(most).not.toHaveProperty("referencesMore");

    const over = fileShown(linking(15));
    expect(over.references).toEqual(most.references);
    expect(over).toMatchObject({ referencesTruncated: true, referencesMore: 3 });
  });
});
