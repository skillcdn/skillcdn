// Each published package carries the repository's license and its notice (ADR-0046, ADR-0193)
// while each text has one source: `prepack` copies LICENSE and NOTICE next to what is packed, and
// `postpack` takes the copies out again. The brand package names TRADEMARKS.md instead, the terms
// its files are under (ADR-0048). Package scripts run in the package's directory, two levels
// below the root.
import { copyFileSync, rmSync } from "node:fs";
import { basename, resolve } from "node:path";
import process from "node:process";

const action = process.argv[2];
const named = process.argv[3];
const files = named === undefined ? ["LICENSE", "NOTICE"] : [named];
if (files.some((file) => basename(file) !== file) || (action !== "copy" && action !== "remove")) {
  process.stderr.write(
    "usage: node ../../scripts/pack-license.mjs copy|remove [a file at the repository root]\n",
  );
  process.exit(64);
}
for (const file of files) {
  if (action === "copy") {
    copyFileSync(resolve("..", "..", file), file);
  } else {
    rmSync(file, { force: true });
  }
}
