import type { FindResult } from "@skillcdn/core";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadRetrievalSet, memorySearch, RETRIEVAL_PAGE } from "./retrieval/evaluate.js";
import { createHarness } from "./testing/harness.js";
import { addressOf, mountService, readerOf, readyOf } from "./testing/mounts.js";
import { call } from "./testing/tool-text.js";

// A document pack is searched the same way wherever its index is kept (ADR-0063): the index a
// deployment keeps in PostgreSQL answers every question of the retrieval evaluation set with the
// documents and the sections the command's index in memory answers, and what an MCP client is
// told of them is the sections with what reads them, and the outline of a file.

let database: TestDatabase;
beforeAll(async () => {
  database = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});
afterAll(async () => {
  await database?.drop();
});

/** The sections of each document on a page, by path, as the two indexes name them. */
const sectionsByPath = (result: FindResult) =>
  Object.fromEntries(
    result.items.flatMap((item) =>
      item.kind === "document" ? [[item.path, item.sections ?? []] as const] : [],
    ),
  );

describe("the document pack from a deployment's index", () => {
  it("answers the evaluation set as the index in memory does, sections included", async () => {
    const h = createHarness(database);
    const mount = await mountService(database.database, h.host).resolve(
      addressOf("/gh/acme/document-pack"),
    );
    const stored = readerOf(database.database, h);
    const memory = await memorySearch();
    for (const { id, query } of loadRetrievalSet().questions) {
      const page = { query, limit: RETRIEVAL_PAGE };
      const inStore = readyOf(await stored.find(mount, page, 20_000)).result;
      const inMemory = await memory(query);
      const paths = (result: FindResult) => result.items.map((item) => item.path);
      expect(paths(inStore), id).toEqual(paths(inMemory));
      expect(sectionsByPath(inStore), id).toEqual(sectionsByPath(inMemory));
    }
  });

  it("tells an MCP client the sections that matched and the outline of a file", async () => {
    const { connect } = createHarness(database);
    const client = await connect("/gh/acme/document-pack");

    const search = (await call(client, "search_repo", { query: "waive a late fee" })).text;
    expect(search).toContain("1. document: docs/invoicing.md - Invoicing");
    expect(search).toMatch(/ {3}- Invoicing > Late fees \(offset \d+, limit \d+\): .*late fee/);
    expect(search).toContain(
      "A section is read with read_repo_file: the path, its offset and its limit.",
    );

    // The section is read with what the result said, and starts at its heading.
    const match = / {3}- Invoicing > Late fees \(offset (\d+), limit (\d+)\)/.exec(search);
    const { text: page } = await call(client, "read_repo_file", {
      path: "docs/invoicing.md",
      offset: Number(match?.[1]),
      limit: Number(match?.[2]),
    });
    expect(page).toContain("--- content ---\n## Late fees");
    expect(page).toContain("a bookkeeper can waive a fee");

    // A Korean question finds its section through the pairs of its characters.
    const korean = loadRetrievalSet().questions.find((question) => question.id === "ko-13");
    if (korean === undefined) throw new Error("the Korean question is missing");
    const found = (await call(client, "search_repo", { query: korean.query })).text;
    expect(found).toContain("1. document: ko/docs/expenses.md");
    expect(found).toContain(korean.answers[0]?.heading.join(" > ") ?? "");

    const outline = (await call(client, "browse_repo", { path: "docs/invoicing.md" })).text;
    expect(outline).toMatch(/^File: docs\/invoicing\.md \(\d+ characters; 8 headings\)/);
    expect(outline).toContain("- # Invoicing (offset ");
    expect(outline).toContain("  - ## Late fees (offset ");
    expect(outline).toContain("Outline; a section is read with read_repo_file");

    const data = (await call(client, "browse_repo", { path: "ko/SKILLCDN.md" })).text;
    expect(data).toContain("File: ko/SKILLCDN.md");
    expect(data).toContain("- # Rules for reading the office handbook");
    await client.close();
  });
});
