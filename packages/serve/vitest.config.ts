import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The records of the surface (`surface/`) are written by `pnpm surface:write` and by nothing
    // else: a plain run compares, and fails where a record is missing.
    update: "none",
  },
});
