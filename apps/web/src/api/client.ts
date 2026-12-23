import { ApiError, createClient } from "@skillcdn/client";
import type { Address, LegalDocumentKind, OwnerPath } from "@skillcdn/core";

// The only module that talks to the server: the client of @skillcdn/client at the page's own
// origin, so that the session cookie goes with every request as the browser sends it.
// Contract: docs/specs/rest.md; every response is parsed with the schemas the server is tested
// against.

export { ApiError };

/** What the server answers to a question that is not, or no longer, the asker's to ask. */
const REFUSALS: ReadonlySet<number> = new Set([401, 403, 404]);
const toldOfRefusals = new Set<(status: number) => void>();

/**
 * Tells `refused` whenever the server refuses something these pages asked for, and with which
 * status: a session that ended elsewhere shows here as a refusal, and nothing else tells the
 * page. Returns the way to stop listening.
 */
export function onRefusal(refused: (status: number) => void): () => void {
  toldOfRefusals.add(refused);
  return () => {
    toldOfRefusals.delete(refused);
  };
}

const client = createClient({
  baseUrl: "",
  fetch: async (input, init) => {
    const response = await fetch(input, init);
    if (REFUSALS.has(response.status)) {
      for (const refused of toldOfRefusals) {
        refused(response.status);
      }
    }
    return response;
  },
});

/** Asks who is signed in, which is what a refusal leads to: its own tells nobody. */
const sessionClient = createClient({ baseUrl: "" });

/** The client whole, for a page of an installation's own, which reads what it likes (ADR-0099). */
export const restClient = client;

/**
 * What an administrator of the installation does, under `/api/v1/manage` by their session
 * (ADR-0175). Only the administrators' pages ask it, and they are loaded apart.
 */
export const manageApi = client.manage;

export const api = {
  /** Whoever is signed in on this browser, or nobody. */
  me: (signal: AbortSignal) => sessionClient.me(signal),
  myRepositories: (signal: AbortSignal) => client.myRepositories(signal),
  myGrants: (signal: AbortSignal) => client.myGrants(signal),
  removeGrant: (id: string) => client.removeGrant(id),
  /** The browsers the person is signed in on, and their past sign-ins (ADR-0166). */
  mySessions: (signal: AbortSignal) => client.mySessions(signal),
  endSession: (id: string) => client.endSession(id),
  endOtherSessions: () => client.endOtherSessions(),
  myTokens: (signal: AbortSignal) => client.myTokens(signal),
  /** Makes a token and answers with its secret, which the server shows this once. */
  makeToken: (request: Parameters<typeof client.makeToken>[0]) => client.makeToken(request),
  removeToken: (id: string) => client.removeToken(id),
  /** The tokens an account of the installation made for its agents, and what it may make them for (ADR-0178). */
  myPackTokens: (signal: AbortSignal) => client.myPackTokens(signal),
  /** Makes a token for the account's agents and answers with its secret, which the server shows this once. */
  makeMyPackToken: (request: Parameters<typeof client.makeMyPackToken>[0]) =>
    client.makeMyPackToken(request),
  endMyPackToken: (id: string) => client.endMyPackToken(id),
  // Auto-connect (ADR-0153): each change answers with the grant as it is now.
  myAutoConnect: (signal: AbortSignal) => client.myAutoConnect(signal),
  makeAutoConnect: (address: string) => client.makeAutoConnect({ address }),
  changeAutoConnect: (id: string, enabled: boolean) => client.changeAutoConnect(id, { enabled }),
  removeAutoConnect: (id: string) => client.removeAutoConnect(id),
  addAutoConnectIssuer: (id: string, issuer: string, tenant: string) =>
    client.addAutoConnectIssuer(id, tenant === "" ? { issuer } : { issuer, tenant }),
  removeAutoConnectIssuer: (id: string, issuerId: string) =>
    client.removeAutoConnectIssuer(id, issuerId),
  /** Whether the person signed in administers the repository at the host, and so may have it indexed now. */
  myIndex: (address: Address, signal: AbortSignal) => client.myIndex(address, signal),
  /** Asks, as an administrator, that the repository be indexed now; answers whether it was queued. */
  indexNow: (address: Address) => client.indexNow(address),
  signOut: () => client.signOut(),
  /** Signs an account of the installation in with its email and password (ADR-0171). */
  signInWithPassword: (request: Parameters<typeof client.signInWithPassword>[0]) =>
    client.signInWithPassword(request),
  /** Sets the password of an account of the installation: its first, or another. */
  setPassword: (request: Parameters<typeof client.setPassword>[0]) => client.setPassword(request),
  owner: (owner: OwnerPath, page: number, signal: AbortSignal) => client.owner(owner, page, signal),
  /** What a client asked a person to allow, for the consent page. */
  authorization: (request: string, signal: AbortSignal) => client.authorization(request, signal),
  /** The person's answer; the reply says where their browser goes with it. */
  decide: (request: string, approve: boolean) => client.decide(request, approve),
  /** What a command asked under a code, for the connect page, as the person signed in. */
  connection: (code: string, signal: AbortSignal) => client.connection(code, signal),
  /** The person's answer to a command that asked to connect. */
  decideConnection: (code: string, decision: Parameters<typeof client.decideConnection>[1]) =>
    client.decideConnection(code, decision),
  mount: (address: Address, signal: AbortSignal) => client.mount(address, signal),
  browse: (address: Address, path: string, signal: AbortSignal, cursor?: string) =>
    client.browse(address, { path, cursor, limit: 40 }, signal),
  find: (address: Address, query: string, path: string, signal: AbortSignal, cursor?: string) =>
    client.find(address, { query, path, cursor, limit: 25 }, signal),
  skill: (address: Address, path: string, signal: AbortSignal, cursor?: string) =>
    client.skill(address, { path, cursor }, signal),
  file: (address: Address, path: string, offset: number, signal: AbortSignal) =>
    client.file(address, { path, offset: offset === 0 ? undefined : offset }, signal),
  featured: (signal: AbortSignal) => client.featured(signal),
  /** A page of the deployment's own packs that this browser may read (ADR-0168). */
  packs: (query: { readonly owner?: string; readonly cursor?: string }, signal: AbortSignal) =>
    client.packs(query, signal),
  /** The search across every pack (ADR-0070), for the page of a term. */
  search: (query: string, limit: number, signal: AbortSignal) =>
    client.search(query, limit, signal),
  showcase: (signal: AbortSignal) => client.showcase(signal),
  legal: (kind: LegalDocumentKind, signal: AbortSignal) => client.legal(kind, signal),
};
