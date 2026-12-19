// Where the documentation of the command is, as a pack an agent connects or the command itself
// reads (ADR-0190). It imports nothing, so that the entry of the command says it with the
// version before the command is loaded.

/** The address of the repository the command is built from, at the public service. */
const DOCUMENTATION_PACK = "https://skillcdn.ai/gh/skillcdn/skillcdn";

/** A version as a release is numbered: the tag of one is `@skillcdn/cli@<version>`. */
const RELEASED = /^\d+\.\d+\.\d+$/;

/**
 * The address of the documentation as it was when this version was released: the repository at
 * the tag of the release, which holds a `/`, so the ref ends with `:` (the address scheme). A
 * version that is no release's, or none, gets the address without a ref, which is the
 * documentation as it is now.
 */
export function documentationAddress(version: string | undefined): string {
  return version !== undefined && RELEASED.test(version)
    ? `${DOCUMENTATION_PACK}@@skillcdn/cli@${version}:`
    : DOCUMENTATION_PACK;
}

/** The line that says so: under the list of the commands, and beside the version. */
export function documentationLine(version: string | undefined): string {
  return `The documentation of this version is a pack, for skillcdn find or an MCP client:\n${documentationAddress(version)}\n`;
}
