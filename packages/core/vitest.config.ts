import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The tests of a bound on time read long texts, and those of the entry points load their
    // modules themselves: under `pnpm check`, on an empty cache and beside every other package,
    // one of them passes the default five seconds.
    testTimeout: 30_000,
  },
});
