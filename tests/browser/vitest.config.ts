import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: "src/testing/setup.ts",
    // One browser and two servers for the whole run: the files take turns at them.
    fileParallelism: false,
    // A whole check keeps the machine busy meanwhile.
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
