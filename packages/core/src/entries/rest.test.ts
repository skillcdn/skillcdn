import { describe, expect, it, vi } from "vitest";

// `@skillcdn/core/rest` loads the mini build of zod and neither the full build nor yaml
// (ADR-0140): a module that imports either, directly or through another, fails to load here.
vi.mock("zod", () => {
  throw new Error("zod was loaded");
});
vi.mock("yaml", () => {
  throw new Error("yaml was loaded");
});

describe("@skillcdn/core/rest", () => {
  it("loads neither the full build of zod nor yaml", async () => {
    const entry = await import("./rest.js");
    const body = { error: { code: "mount.not_found", message: "Not found." } };
    expect(entry.restErrorSchema.safeParse(body).success).toBe(true);
  });

  it("would notice a module that loads them", async () => {
    await expect(import("../front-matter.js")).rejects.toThrow();
    await expect(import("../tools/contracts.js")).rejects.toThrow();
  });
});
