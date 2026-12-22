import type { RestMount, RestSkill } from "@skillcdn/core";

type Ready<T extends { readonly status: string }> = Extract<T, { readonly status: "ready" }>;

/** An index that is there and holds nothing: what a test shows is what the test puts in. */
export const READY_INDEX: Ready<RestMount["index"]> = {
  status: "ready",
  truncated: false,
  manifest: null,
  skillCount: 0,
  documentCount: 0,
  skills: [],
  documents: [],
  diagnostics: [],
};

/** What `/gh/acme/skills` serves: a repository of the git host at its default branch. */
export const REPOSITORY_MOUNT: RestMount = {
  address: "/gh/acme/skills",
  repository: {
    host: "gh",
    owner: "Acme",
    name: "skills",
    defaultBranch: "main",
    description: "Skills for the whole team.",
    avatar: "https://avatars.example/acme.png",
  },
  ref: null,
  pinned: false,
  commit: "a".repeat(40),
  path: "",
  verified: false,
  image: null,
  index: READY_INDEX,
};

/** A skill as an index lists it, with nothing to say beside its description. */
export const listedSkill = (name: string, description: string) => ({
  name,
  directory: name,
  description,
  warnings: [],
  translations: {},
});

/** The skill `review` of that repository, with what a skill has to have and no more. */
export const REVIEW_SKILL: Ready<RestSkill> = {
  status: "ready",
  skill: {
    name: "review",
    directory: "review",
    description: "Reviews a change.",
    license: null,
    compatibility: null,
    allowedTools: null,
    metadata: {},
    body: "# Review",
    files: ["review/SKILL.md"],
    filesTruncated: false,
    included: [],
    warnings: [],
    rules: null,
    translations: {},
  },
};
