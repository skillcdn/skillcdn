import { readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Whether a directory may be emptied for a build: it is empty, holds a build, or holds what a
 * build that was cut short leaves, the files of the package's own `public/` and nothing beside
 * them, since those are written before the assets a build is known by.
 */
export function holdsNothingButABuild(directory, web) {
  const entries = readdirSync(directory);
  if (entries.includes("routes.json") || entries.includes("assets")) {
    return true;
  }
  const own = new Set(readdirSync(join(web, "public")));
  return entries.every((entry) => own.has(entry));
}
