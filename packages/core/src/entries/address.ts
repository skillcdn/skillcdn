// `@skillcdn/core/address` (ADR-0140): the address scheme alone, with the check of the characters
// it refuses in a name (ADR-0142), for a program that starts often and reads addresses, a
// command run once per step of an agent. It loads neither zod nor yaml,
// which are most of what importing `@skillcdn/core` costs. Every name here is also exported by
// the main entry point, from the same module, so a value from either is the same value.

export {
  ADDRESS_HOST_KEYS,
  type Address,
  type AddressError,
  type AddressErrorCode,
  type AddressHost,
  type AddressRef,
  formatAddress,
  formatOwnerPath,
  GIT_HOST_KEYS,
  type GitHostAddress,
  type GitHostKey,
  isGitHostAddress,
  isGitHostKey,
  isPinnedAddress,
  LOCAL_HOST_KEY,
  localOwnerOfPath,
  localOwnerPath,
  MAX_ADDRESS_LENGTH,
  type OwnerPath,
  parseAddress,
  parseOwnerPath,
} from "../address.js";
export { isFullCommitHash, isValidRefName, MAX_REF_LENGTH } from "../git-ref.js";
export {
  isWithinRepoPath,
  joinRepoPath,
  MAX_REPO_PATH_LENGTH,
  parseRepoPath,
  type RepoPath,
  type RepoPathError,
  type RepoPathErrorCode,
  ROOT_PATH,
  relativeRepoPath,
  resolveRepoPath,
} from "../repo-path.js";
export { err, ok, type Result } from "../result.js";
// The line a person or an agent is given to run, which names an address and a path (ADR-0152).
export { shellLine } from "../shell-line.js";
export {
  formatSkillUri,
  type ParsedSkillUri,
  parseSkillUri,
  SKILL_URI_SCHEME,
  type SkillUriAddress,
  skillUriPrefix,
} from "../skill-uri.js";
// What no part of an address may hold: a control character, or one that does not show.
export { hasForbiddenCodePoint } from "../text-safety.js";
