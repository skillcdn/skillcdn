import {
  type Address,
  formatAddress,
  formatOwnerPath,
  type LegalDocumentKind,
  type OwnerPath,
} from "@skillcdn/core";

// One key per thing the UI loads. A page asks for a resource by key; a page rendered on the
// server hands the browser the answers by the same keys (initial-data.ts).

export const resourceKeys = {
  mount: (address: Address): string => formatAddress(address),
  browse: (address: Address, path: string = address.path): string =>
    `${formatAddress(address)} browse ${JSON.stringify(path)}`,
  find: (address: Address, query: string, path: string = address.path): string =>
    `${formatAddress(address)} find ${JSON.stringify([path, query])}`,
  skill: (address: Address, path: string): string => `${formatAddress(address)} skill ${path}`,
  file: (address: Address, path: string): string => `${formatAddress(address)} file ${path}`,
  /** The landing showcase: one for the whole site. */
  showcase: (): string => "showcase",
  /** The results of a search across the packs, by term. */
  search: (term: string): string => `search ${term}`,
  /** A page of the deployment's own: its terms or its privacy policy. */
  legal: (kind: LegalDocumentKind): string => `legal ${kind}`,
  /** The page of an account. */
  owner: (owner: OwnerPath): string => `owner ${formatOwnerPath(owner)}`,
  /** What the operator features: one list for the whole site. */
  featured: (): string => "featured",
  /** The first page of the deployment's own packs: every owner's, or one owner's (ADR-0168). */
  packs: (owner?: string): string => (owner === undefined ? "packs" : `packs ${owner}`),
  /** What is the signed-in person's: asked again whenever someone else signs in. */
  myRepositories: (login: string): string => `me ${login} repositories`,
  myGrants: (login: string): string => `me ${login} grants`,
  mySessions: (login: string): string => `me ${login} sessions`,
  myTokens: (login: string): string => `me ${login} tokens`,
  myPackTokens: (login: string): string => `me ${login} pack-tokens`,
  myAutoConnect: (login: string): string => `me ${login} auto-connect`,
  /** What the person may ask of a repository's index. */
  myIndex: (login: string, address: Address): string =>
    `me ${login} index ${formatAddress(address)}`,
  /** What the administrators' pages read, as the administrator signed in reads it (ADR-0175). */
  manage: (login: string, what: string): string => `manage ${login} ${what}`,
  /** What a client asked to be allowed, as whoever is looking sees it. */
  authorization: (request: string, login: string | undefined): string =>
    `authorization ${login ?? ""} ${request}`,
  /** What a command asked under a code, as the person signed in sees it. */
  connection: (code: string, login: string | undefined): string =>
    `connection ${login ?? ""} ${code}`,
} as const;
