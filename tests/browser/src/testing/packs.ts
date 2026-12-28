import type { Packs } from "./deployment.js";

// The packs of the deployment that keeps accounts. The first is private, and says words that are
// nowhere but in it, so that a page can be searched for what it must not show. The second says
// where it is listed, for the one test of what its page then leads with.

/** What only somebody who may read the pack is ever shown, by where it stands. */
export const SECRET = {
  title: "Ford Almanac",
  description: "When the ford below the mill can be crossed.",
  file: "The ford is passable until the first rain.",
} as const;
export const PRIVATE_PACK = "/local/valley/ford";
export const PRIVATE_FOLDER = `${PRIVATE_PACK}?path=docs`;
export const PRIVATE_FILE = `${PRIVATE_PACK}?file=docs%2Fcrossing.md`;

export const LISTED_PACK = "/local/valley/atlas";
/** Where that pack says it is listed: a page of a directory the connect guide knows, and one of none. */
export const LISTINGS = {
  claude: "https://claude.ai/directory/connectors/valley-atlas",
  unknown: "https://directory.example/packs/valley-atlas",
} as const;

export const PACKS: Packs = {
  "valley/ford": {
    "SKILLCDN.md": `---\nname: ${SECRET.title}\ndescription: ${SECRET.description}\ndocuments:\n  - docs\nlicense: MIT\n---\n`,
    "docs/README.md": `# ${SECRET.title}\n\n- crossing.md\n`,
    "docs/crossing.md": `# The crossing\n\n${SECRET.file}\n`,
  },
  "valley/atlas": {
    "SKILLCDN.md": `---\nname: Valley Atlas\ndescription: The roads of the valley and where they lead.\ndocuments:\n  - docs\nlistings:\n  - ${LISTINGS.unknown}\n  - ${LISTINGS.claude}\n---\n`,
    "docs/README.md": "# Valley Atlas\n\n- roads.md\n",
    "docs/roads.md": "# The roads\n\nThe road to the mill follows the river.\n",
  },
};
