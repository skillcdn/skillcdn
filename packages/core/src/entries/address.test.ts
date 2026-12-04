import { describe, expect, it, vi } from "vitest";

// `@skillcdn/core/address` loads neither zod nor yaml (ADR-0140): a module that imports either,
// directly or through another, fails to load in this file.
vi.mock("zod", () => {
  throw new Error("zod was loaded");
});
vi.mock("zod/mini", () => {
  throw new Error("zod/mini was loaded");
});
vi.mock("yaml", () => {
  throw new Error("yaml was loaded");
});

describe("@skillcdn/core/address", () => {
  it("loads neither zod nor yaml", async () => {
    const entry = await import("./address.js");
    expect(entry.parseAddress("/gh/acme/skills@v1/marketing").ok).toBe(true);
    expect(entry.parseSkillUri("skill://gh/acme/skills/marketing/ads/SKILL.md")?.path).toBe(
      "marketing/ads/SKILL.md",
    );
    expect(entry.hasForbiddenCodePoint(`a${String.fromCodePoint(0x200b)}b`)).toBe(true);
    expect(entry.hasForbiddenCodePoint("marketing/ads")).toBe(false);
  });

  it("would notice a module that loads them", async () => {
    await expect(import("../front-matter.js")).rejects.toThrow();
    await expect(import("../rest/contracts.js")).rejects.toThrow();
    await expect(import("../tools/contracts.js")).rejects.toThrow();
  });
});
