import {
  HEAD_SECTION,
  type IndexEntry,
  searchFieldsOf,
  searchVectorOf,
  serializeSearchVector,
} from "@skillcdn/core";
import type { MemoryIndexOptions } from "../memory-index.js";
import { blobsOf, entryOf, indexOf } from "./pack.js";

// A pack for the tests of a search: what each file says, indexed for its words as the indexer
// does it, and one vector for each file the meaning is to find.

export interface SearchedFile {
  readonly path: string;
  readonly kind: "skill" | "markdown";
  readonly name?: string;
  readonly title?: string;
  readonly description?: string;
  readonly translations?: Readonly<Record<string, { title?: string; description?: string }>>;
  readonly body: string;
  /** The directory of the skill a file belongs to. */
  readonly skillDir?: string;
  /** The vector of its one section, for the search by meaning. */
  readonly vector?: readonly [number, number];
}

const searchedEntry = (file: SearchedFile): IndexEntry =>
  entryOf({
    path: file.path,
    kind: file.kind,
    size: file.body.length,
    blobSha: file.path,
    skillDir: file.kind === "skill" ? file.path.slice(0, -"/SKILL.md".length) : file.skillDir,
    name: file.name,
    title: file.title,
    description: file.description,
    frontMatter:
      file.kind === "skill"
        ? { metadata: {}, warnings: [], translations: file.translations }
        : undefined,
    search: serializeSearchVector(searchVectorOf(searchFieldsOf(file, file.body))),
  });

/** What `createMemoryIndex` takes of the files, their vectors with them. */
export const searchedPack = (
  files: readonly SearchedFile[],
): MemoryIndexOptions & Required<Pick<MemoryIndexOptions, "vectors">> => ({
  // In byte order of path, as an index keeps its entries.
  index: indexOf(files.map(searchedEntry).sort((a, b) => (a.path < b.path ? -1 : 1))),
  blobs: blobsOf(Object.fromEntries(files.map((file) => [file.path, file.body]))),
  vectors: {
    // The one vector of each body: a skill's head, a document's first section.
    sectionsOf: (blobSha) => {
      const file = files.find((candidate) => candidate.path === blobSha);
      return file?.vector === undefined
        ? undefined
        : [
            {
              heading: [],
              offset: 0,
              length: file.body.length,
              section: file.kind === "skill" ? HEAD_SECTION : 0,
              vector: Float32Array.from(file.vector),
            },
          ];
    },
  },
});
