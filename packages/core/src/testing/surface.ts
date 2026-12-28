import { expect } from "vitest";

// A record of the public surface (docs/specs/stability.md): a text file under `surface/` of the
// workspace, one entry a line, that a test compares with what the code declares. A plain run
// writes nothing, since the workspace's Vitest configuration says `update: "none"`;
// `pnpm surface:write` writes every record again.

/** What a comparison that fails says before the difference. */
const RULE =
  "The public surface no longer matches its record. If the change is meant, write the record " +
  "again with `pnpm surface:write` and commit it with the change. Where a line is removed, " +
  "renamed or narrowed the change is breaking: it carries a `Breaking:` changeset and is " +
  "announced as docs/specs/stability.md says";

/**
 * Compares a part of the surface with `surface/<part>.txt`: what the record is of, then its
 * lines. The path is taken from the test file, which stands in `src/`.
 */
export async function expectRecorded(
  part: string,
  about: readonly string[],
  lines: readonly string[],
): Promise<void> {
  const text = [...about.map((line) => `# ${line}`), "", ...lines, ""].join("\n");
  await expect(text, RULE).toMatchFileSnapshot(`../surface/${part}.txt`);
}

/** The exports of a module that are constants a record can print: numbers, texts and lists of texts. */
export function constantLines(module: Readonly<Record<string, unknown>>): string[] {
  return Object.keys(module)
    .sort()
    .flatMap((name) => {
      const value = module[name];
      if (typeof value === "number" || typeof value === "string") {
        return [`${name} = ${JSON.stringify(value)}`];
      }
      if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
        return [`${name} = ${value.map((item) => JSON.stringify(item)).join(", ")}`];
      }
      return [];
    });
}
