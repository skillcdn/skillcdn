import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The tests write directories and read them back, so how long one takes depends on the disk
    // and on what runs beside it: under `pnpm check` one passes the default five seconds.
    testTimeout: 30_000,
  },
});
