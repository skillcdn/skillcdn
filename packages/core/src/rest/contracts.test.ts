import { describe, expect, it } from "vitest";
import { restBrowseSchema, restFeaturedSchema, restPacksSchema } from "./contracts.js";

describe("folder overview REST metadata", () => {
  const browse = {
    status: "ready",
    commit: "a".repeat(40),
    path: "",
    entries: [],
    nextCursor: null,
  };

  it("keeps existing results valid and preserves an optional overview without its body", () => {
    expect(restBrowseSchema.parse(browse)).toEqual(browse);
    const overview = { path: "README.md", title: "Library", description: null };
    expect(restBrowseSchema.parse({ ...browse, overview })).toEqual({ ...browse, overview });
    expect(
      restBrowseSchema.safeParse({ ...browse, overview: { path: "README.md", title: 12 } }).success,
    ).toBe(false);
  });
});

describe("the listing of the deployment's own packs", () => {
  const card = {
    address: "/local/handbook/people",
    repository: {
      host: "local",
      owner: "handbook",
      name: "people",
      defaultBranch: "main",
      description: null,
      avatar: "",
      visibility: "public",
    },
    manifest: { name: "People handbook", description: "Leave and expenses.", translations: {} },
    verified: true,
    image: null,
    status: "ready",
    skillCount: 1,
    skills: ["leave-request"],
  };

  it("is a page of cards and the cursor of the next, with the documents counted or not", () => {
    const page = { items: [{ ...card, documentCount: 4 }], nextCursor: "aGFuZGJvb2svcGVvcGxl" };
    expect(restPacksSchema.parse(page)).toEqual(page);
    // A card of a deployment older than the count of documents is the same card.
    expect(restFeaturedSchema.parse({ items: [card] })).toEqual({ items: [card] });
    expect(restPacksSchema.parse({ items: [], nextCursor: null })).toEqual({
      items: [],
      nextCursor: null,
    });
    expect(restPacksSchema.safeParse({ items: [] }).success).toBe(false);
  });
});
