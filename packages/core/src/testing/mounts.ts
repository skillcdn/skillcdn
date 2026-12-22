import type { MountCatalog } from "../tools/catalog.js";
import type { MountSummary } from "../tools/results.js";
import { path } from "./parsed.js";

/** A public repository somebody vouched for, mounted whole at the head of a branch. */
export const mount: MountSummary = {
  repository: "acme/skills",
  ref: "main",
  commit: "0123456789abcdef0123456789abcdef01234567",
  path: path(""),
  verified: true,
  truncated: false,
  skillUri: "skill://gh/acme/skills",
};

/** The catalog of that mount before anything is said of what it holds. */
export const emptyCatalog: MountCatalog = {
  mount,
  manifest: undefined,
  skills: [],
  skillCount: 0,
  documentCount: 0,
  diagnostics: [],
};
