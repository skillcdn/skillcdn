import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { PackName } from "@skillcdn/core";

// What a pack of the deployment's directory is named (ADR-0198): the names its two folders have
// in the listings of the directories that hold them, letter for letter. An address, a setting, a
// token and a grant know a pack by those letters; a file system may open the same folders by
// other ones, in another case or with a dot after them, and tells nobody that it did. So no name
// is a pack's because a path made of it opens: whatever turns the names of a `local` address
// into a folder, to read it, to publish to it or to keep a record of it, asks here.

/** What a name of a `local` address may be (specs/address.md): the parser's rule, kept here too. */
export const PACK_NAME = /^[a-z0-9_][a-z0-9._-]{0,99}$/i;

/**
 * The folders of a directory that an address can name, as the directory's own listing spells
 * them, in order: directories, and no links to one. Nothing where the directory cannot be
 * listed, which is not a directory that holds none.
 */
export async function foldersIn(directory: string): Promise<string[] | undefined> {
  try {
    const children = await readdir(directory, { withFileTypes: true });
    return children
      .filter((child) => child.isDirectory() && PACK_NAME.test(child.name))
      .map((child) => child.name)
      .sort();
  } catch {
    return undefined;
  }
}

/**
 * The folder of a pack under `root`, which is resolved: there only where the listing of the root
 * names the owner and the listing of the owner names the pack, each as the pack is named. A
 * name in other letters, a name no address has, a file and a link are nothing, like a name the
 * directory holds nothing by.
 */
export async function packFolder(root: string, pack: PackName): Promise<string | undefined> {
  if (!(await foldersIn(root))?.includes(pack.owner)) {
    return undefined;
  }
  const owner = join(root, pack.owner);
  return (await foldersIn(owner))?.includes(pack.name) ? join(owner, pack.name) : undefined;
}
