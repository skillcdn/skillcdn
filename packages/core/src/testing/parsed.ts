import { type Address, parseAddress } from "../address.js";
import { parseRepoPath, type RepoPath } from "../repo-path.js";

// What a test writes as text and the code takes parsed. A text that does not parse is a mistake
// of the test, so it throws and names it.

/** A path of a repository. */
export function path(text: string): RepoPath {
  const result = parseRepoPath(text);
  if (!result.ok) {
    throw new Error(`invalid test path ${JSON.stringify(text)}: ${result.error.code}`);
  }
  return result.value;
}

/** An address of a pack. */
export function address(text: string): Address {
  const result = parseAddress(text);
  if (!result.ok) {
    throw new Error(`invalid test address ${JSON.stringify(text)}: ${result.error.code}`);
  }
  return result.value;
}
