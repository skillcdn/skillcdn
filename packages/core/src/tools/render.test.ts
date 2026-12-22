import { describe, expect, it } from "vitest";
import { mount as acme } from "../testing/mounts.js";
import { path } from "../testing/parsed.js";
import { describeMount } from "./render.js";
import type { MountSummary } from "./results.js";

const mount: MountSummary = { ...acme, ref: undefined };

describe("the source a result names", () => {
  it("names the repository, the ref, the commit and the mounted path", () => {
    expect(describeMount(mount)).toBe("acme/skills (commit 0123456)");
    expect(describeMount({ ...mount, ref: "main", path: path("docs") })).toBe(
      "acme/skills@main (commit 0123456, under docs)",
    );
  });

  it("adds one clause while another commit's index is served, and nothing else (ADR-0068)", () => {
    const newest = "b".repeat(40);
    expect(describeMount({ ...mount, newest: { commit: newest, status: "indexing" } })).toBe(
      "acme/skills (commit 0123456; newest bbbbbbb indexing)",
    );
    expect(
      describeMount({
        ...mount,
        newest: { commit: newest, status: "failed", errorCode: "indexer.failed" },
      }),
    ).toBe("acme/skills (commit 0123456; newest bbbbbbb failed (indexer.failed))");
    // The same commit: its index is being rebuilt under newer reading rules.
    expect(describeMount({ ...mount, newest: { commit: mount.commit, status: "indexing" } })).toBe(
      "acme/skills (commit 0123456; being reindexed)",
    );
    expect(
      describeMount({
        ...mount,
        path: path("docs"),
        newest: { commit: mount.commit, status: "failed", errorCode: "indexer.failed" },
      }),
    ).toBe("acme/skills (commit 0123456; reindexing failed (indexer.failed), under docs)");
  });
});
