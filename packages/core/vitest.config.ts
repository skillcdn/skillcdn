import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The tests of a bound on time read long texts, and those of the entry points load their
    // modules themselves: under `pnpm check`, on an empty cache and beside every other package,
    // one of them passes the default five seconds.
    testTimeout: 30_000,
    // The records of the surface (`surface/`) are written by `pnpm surface:write` and by nothing
    // else: a plain run compares, and fails where a record is missing.
    update: "none",
  },
});
