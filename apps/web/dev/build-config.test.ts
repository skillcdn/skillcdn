import { afterEach, describe, expect, it, vi } from "vitest";
import config from "../vite.config.js";

// What a build of the pages writes besides them: a source map lays the sources of the pages out
// under /assets for anyone to read, an installation's own pages among them (ADR-0099), so a
// build writes none unless asked to (`skillcdn-web build --source-maps`).

async function buildOf(isSsrBuild: boolean) {
  if (typeof config !== "function") {
    throw new Error("the configuration is not a function of the build");
  }
  return config({ command: "build", mode: "production", isSsrBuild, isPreview: false });
}

describe("a build of the pages", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("writes no source maps unless asked, and then for the pages the browser loads alone", async () => {
    expect((await buildOf(false)).build?.sourcemap).toBe(false);
    expect((await buildOf(true)).build?.sourcemap).toBe(false);
    vi.stubEnv("SKILLCDN_WEB_SOURCE_MAPS", "true");
    expect((await buildOf(false)).build?.sourcemap).toBe(true);
    expect((await buildOf(true)).build?.sourcemap).toBe(false);
  });
});
