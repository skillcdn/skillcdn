import { describe, expect, it } from "vitest";
import { isAnonymouslyReadable } from "./access.js";
import type { HostRepository } from "./ports/git-host.js";

const repository = (visibility: string): HostRepository => ({
  hostRepoId: "1",
  owner: { login: "acme", hostAccountId: "2", kind: "organization" },
  name: "skills",
  defaultBranch: "main",
  description: undefined,
  visibility: visibility as HostRepository["visibility"],
});

describe("isAnonymouslyReadable", () => {
  it("holds for a repository the host reports as public, and for nothing else", () => {
    expect(isAnonymouslyReadable(repository("public"))).toBe(true);
    // A visibility nobody has heard of, as a stored row may hold one, is closed like a private one.
    for (const visibility of ["private", "internal", "PUBLIC", ""]) {
      expect(isAnonymouslyReadable(repository(visibility)), visibility).toBe(false);
    }
  });
});
