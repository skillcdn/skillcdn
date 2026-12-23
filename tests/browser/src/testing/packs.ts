import type { Packs } from "./deployment.js";

// The one pack of the deployment that keeps accounts. It is private, and says words that are
// nowhere but in it, so that a page can be searched for what it must not show.

/** What only somebody who may read the pack is ever shown, by where it stands. */
export const SECRET = {
  title: "Ford Almanac",
  description: "When the ford below the mill can be crossed.",
  file: "The ford is passable until the first rain.",
} as const;
export const PRIVATE_PACK = "/local/valley/ford";
export const PRIVATE_FOLDER = `${PRIVATE_PACK}?path=docs`;
export const PRIVATE_FILE = `${PRIVATE_PACK}?file=docs%2Fcrossing.md`;

export const PACKS: Packs = {
  "valley/ford": {
    "SKILLCDN.md": `---\nname: ${SECRET.title}\ndescription: ${SECRET.description}\ndocuments:\n  - docs\nlicense: MIT\n---\n`,
    "docs/README.md": `# ${SECRET.title}\n\n- crossing.md\n`,
    "docs/crossing.md": `# The crossing\n\n${SECRET.file}\n`,
  },
};
