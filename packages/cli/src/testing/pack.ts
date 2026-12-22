import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { INDEX_LIMIT_DEFAULTS } from "@skillcdn/indexer";
import { openDirectory } from "../local.js";
import type { Pack } from "../pack.js";

/** The files of a pack, by path, with what each holds. */
export type Files = Readonly<Record<string, string | Uint8Array>>;

/** A manifest and nothing under it: what makes a directory a pack. */
export const MANIFEST =
  "---\nname: Acme skills\ndescription: The skills of Acme.\n---\nBe brief.\n";

export const skill = (name: string, description: string, body = `# ${name}\n`): string =>
  `---\nname: ${name}\ndescription: ${description}\n---\n${body}`;

/**
 * A skill of seven linked files: more than its first page resolves, so that the rest are named
 * with what lists the folder they are in.
 */
export function linkedSkill(folder: string): Files {
  const names = Array.from({ length: 7 }, (_, at) => `file-${at}`);
  const links = names.map((name) => `- [${name}](references/${name}.md)\n`).join("");
  return {
    [`${folder}/SKILL.md`]: skill("linked", "A skill of linked files.", `# Linked\n\n${links}`),
    ...Object.fromEntries(names.map((name) => [`${folder}/references/${name}.md`, `# ${name}\n`])),
  };
}

/** A new directory of the machine's temporary ones. */
export const newDirectory = (): Promise<string> => mkdtemp(join(tmpdir(), "skillcdn-cli-"));

export async function writeFiles(root: string, files: Files): Promise<void> {
  await mkdir(root, { recursive: true });
  for (const [file, contents] of Object.entries(files)) {
    const path = join(root, ...file.split("/"));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents);
  }
}

/** Writes a pack to a directory of that name, in a new directory of its own. */
export async function repository(files: Files, name = "acme"): Promise<string> {
  const root = join(await newDirectory(), name);
  await writeFiles(root, files);
  return root;
}

/** The directory opened as the command opens the one it is given. */
export async function openPack(directory: string, as?: string): Promise<Pack> {
  const pack = await openDirectory({
    directory,
    limits: INDEX_LIMIT_DEFAULTS,
    ...(as === undefined ? {} : { as }),
  });
  if ("error" in pack) throw new Error(pack.error);
  return pack;
}
