import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The tests read directories, serve them and run the command, so how long one takes depends
    // on the machine and on what runs beside it: under `pnpm check`, beside the integration
    // tests, the first test of a file comes close to the default five seconds.
    testTimeout: 30_000,
    // The record of the surface (`surface/`) is written by `pnpm surface:write` and by nothing
    // else: a plain run compares, and fails where the record is missing.
    update: "none",
  },
});
