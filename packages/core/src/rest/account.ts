// The mini build of zod, as in contracts.ts: these schemas also run in the browser.
import * as z from "zod/mini";
import { ADDRESS_HOST_KEYS, formatOwnerPath, GIT_HOST_KEYS, type OwnerPath } from "../address.js";
import { REST_ROUTES, restRepositoryCardSchema } from "./contracts.js";

// People (docs/specs/permissions.md): signing in through the git host or as an account of the
// installation, what a signed-in person has here, the page of an account, and the consent a
// client asks a person for. Contract: docs/specs/rest.md. Absent values are `null` on the wire,
// never missing keys.

/** Where a browser signs in and out. These are navigations and one form post, not the REST API. */
export const AUTH_ROUTES = {
  /** Sends the browser to the git host to sign in, and afterwards to `return_to`. */
  login: "/auth/gh/login",
  /** Where the git host sends the browser back to. */
  callback: "/auth/gh/callback",
  /** A POST from the pages that ends the session. */
  logout: "/auth/logout",
  /**
   * A POST from the sign-in dialog of an installation that keeps accounts of its own (ADR-0171):
   * an email and a password, answered with a session or with what stands in its way.
   */
  localLogin: "/auth/local/login",
  /** A POST that sets the password of such an account: its first, or another for the one it has. */
  localPassword: "/auth/local/password",
} as const;

/** The parameter of the login route naming the page to come back to: a path of this origin. */
export const RETURN_TO_PARAM = "return_to";

/**
 * The parameter by which the server asks a page to open the sign-in dialog over itself
 * (ADR-0043): any page takes it, and the page drops it from its URL once it has read it.
 */
export const SIGN_IN_PARAM = "sign_in";
/**
 * Why a sign-in did not complete: the person said no at the git host, the attempt was not
 * finished in time or in the browser that began it, or the host did not confirm it.
 */
export const SIGN_IN_FAILURES = ["denied", "expired", "failed"] as const;
export type SignInFailure = (typeof SIGN_IN_FAILURES)[number];
/** What that parameter says: only to open the dialog, or why the last attempt did not complete. */
export const SIGN_IN_REQUESTS = ["open", ...SIGN_IN_FAILURES] as const;
export type SignInRequest = (typeof SIGN_IN_REQUESTS)[number];

/**
 * How a page learns that people can sign in on this deployment: a meta tag the server writes
 * into the head, naming the git host they sign in through, or `local` where they sign in with
 * an email and a password as accounts of the installation. Without it there is no sign-in.
 */
export const AUTH_META_NAME = "skillcdn-auth";

/** The pages of whoever is signed in. */
export const ACCOUNT_PAGE_PATH = "/account";
/** The page that asks a person whether a client may read an address for them. */
export const CONSENT_PAGE_PATH = "/oauth/consent";
/** What the consent page was sent to ask about, as the authorization endpoint sealed it. */
export const CONSENT_REQUEST_PARAM = "request";
/** Why there is nothing to ask: a request the authorization endpoint could not accept. */
export const CONSENT_ERROR_PARAM = "error";

/**
 * Where a browser leaves for the git host to sign in and come back to `returnTo`, a path of this
 * origin.
 */
export function loginPath(returnTo: string): string {
  return `${AUTH_ROUTES.login}?${RETURN_TO_PARAM}=${encodeURIComponent(returnTo)}`;
}

/**
 * A page of this origin, a path with or without a query, asked to open the sign-in dialog over
 * itself: the page a sign-in was for is where it is offered, and offered again.
 */
export function signInPath(page: string, request: SignInRequest = "open"): string {
  return `${page}${page.includes("?") ? "&" : "?"}${SIGN_IN_PARAM}=${request}`;
}

/** The REST path of the page of an account. */
export function ownerRestPath(owner: OwnerPath): string {
  return `${REST_ROUTES.owners}${formatOwnerPath(owner)}`;
}

const count = z.int().check(z.nonnegative());
const accountKind = z.enum(["organization", "user"]);

/** What an account of the installation is there (ADR-0172): an administrator, or a member. */
export const ACCOUNT_ROLES = ["admin", "member"] as const;
export type AccountRole = (typeof ACCOUNT_ROLES)[number];

/** A person who signed in, as the pages show them. Nothing here is a secret. */
export const restUserSchema = z.object({
  /** The git host the person signed in through, or `local` for an account of the installation. */
  host: z.enum(ADDRESS_HOST_KEYS),
  /** The login at the git host; the email of an account of the installation. */
  login: z.string(),
  /** The name the account goes by, or `null`. */
  name: z.nullable(z.string()),
  /**
   * The account's picture as the git host serves it: an https URL, loaded by the browser. Empty
   * for an account of the installation, which has none.
   */
  avatar: z.string(),
  /** What an account of the installation is there; `null` for a person of a git host. */
  role: z.nullable(z.enum(ACCOUNT_ROLES)),
});
export type RestUser = z.infer<typeof restUserSchema>;

/**
 * The bounds of a password of an account of the installation (ADR-0171), counted in characters:
 * there is no rule about which characters.
 */
export const ACCOUNT_PASSWORD_MIN_LENGTH = 10;
export const ACCOUNT_PASSWORD_MAX_LENGTH = 256;

/** The body of `POST /auth/local/login`. */
export const restLocalSignInRequestSchema = z.object({ email: z.string(), password: z.string() });
export type RestLocalSignInRequest = z.infer<typeof restLocalSignInRequestSchema>;

/**
 * The answer to `POST /auth/local/login`: the browser is signed in, or the password is one the
 * server made and the account sets its own first (`POST /auth/local/password`), until when no
 * session begins.
 */
export const restLocalSignInSchema = z.object({
  status: z.enum(["signed_in", "password_change_required"]),
});
export type RestLocalSignIn = z.infer<typeof restLocalSignInSchema>;

/**
 * The body of `POST /auth/local/password`. A signed-in account changes its password and sends no
 * email. An account that has to set its first sends its email, with the password it was given as
 * `current`.
 */
export const restLocalPasswordRequestSchema = z.object({
  email: z.optional(z.string()),
  current: z.string(),
  password: z.string(),
});
export type RestLocalPasswordRequest = z.infer<typeof restLocalPasswordRequestSchema>;

/** The answer to `POST /auth/local/password`: how many other sessions of the account ended. */
export const restLocalPasswordSchema = z.object({ ended: count });
export type RestLocalPassword = z.infer<typeof restLocalPasswordSchema>;

/** `GET /api/v1/me`: who is signed in, or nobody. */
export const restMeSchema = z.object({ user: z.nullable(restUserSchema) });
export type RestMe = z.infer<typeof restMeSchema>;

/**
 * Where a client was when the server saw it: its address, and the place the proxy or CDN in front
 * of the deployment named for it. Each is `null` when it is not known; a deployment with nothing
 * in front that names places knows the address alone.
 */
export const restClientPlaceSchema = z.object({
  address: z.nullable(z.string()),
  /** ISO 3166-1 alpha-2 (`DE`), or with a subdivision (`US-CA`). */
  country: z.nullable(z.string()),
  region: z.nullable(z.string()),
  city: z.nullable(z.string()),
});
export type RestClientPlace = z.infer<typeof restClientPlaceSchema>;

/** The kinds of device a browser may say it runs on. */
export const SESSION_DEVICES = ["desktop", "phone", "tablet"] as const;
export type SessionDevice = (typeof SESSION_DEVICES)[number];

/**
 * How a session ended (ADR-0166): the person signed out there (`sign_out`), ended it from
 * another session of theirs (`ended`), which changing the password of an account of the
 * installation does to every other one, did not use it for the idle time (`expired`), or lost
 * what it stood on (`access`): the git host stopped vouching for them, or an administrator
 * disabled the account or reset its password, which ends every session they had.
 */
export const SESSION_ENDS = ["sign_out", "ended", "expired", "access"] as const;
export type SessionEnd = (typeof SESSION_ENDS)[number];

/**
 * What is known of a session, living or past. What the browser is comes from what it said of
 * itself when it signed in, its low-entropy client hints or else its user agent, and each fact
 * is `null` when the browser did not state it: nothing is guessed.
 */
const sessionFacts = {
  id: z.string(),
  /** ISO 8601 instants: when it signed in, and when it was last noted as used (hourly at most). */
  createdAt: z.string(),
  lastSeenAt: z.string(),
  device: z.nullable(z.enum(SESSION_DEVICES)),
  /** The browser's family (`Chrome`, `Safari`) and its major version. */
  browser: z.nullable(z.string()),
  browserVersion: z.nullable(z.string()),
  /** The operating system's family (`Windows`, `iOS`), and its version where the browser states a true one. */
  platform: z.nullable(z.string()),
  platformVersion: z.nullable(z.string()),
  /** The device's model, where the browser states one. */
  model: z.nullable(z.string()),
  /** The git host the person signed in through, or `local` for an email and a password. */
  signedInWith: z.nullable(z.enum(ADDRESS_HOST_KEYS)),
  signedInFrom: restClientPlaceSchema,
  lastSeenFrom: restClientPlaceSchema,
};

/**
 * `GET /api/v1/me/sessions`: the browsers the person is signed in on, the one that asks first
 * and then the most recently used, and their past sign-ins, newest first (ADR-0166). Never a
 * token, its hash or a user agent as it was sent.
 */
export const restSessionsSchema = z.object({
  items: z.array(
    z.object({
      ...sessionFacts,
      /** True for the session of the browser that asks. */
      current: z.boolean(),
      /** When it ends unless it is used before. */
      expiresAt: z.string(),
    }),
  ),
  past: z.array(z.object({ ...sessionFacts, endedAt: z.string(), endedBy: z.enum(SESSION_ENDS) })),
  /** How many days a session lasts without being used. */
  idleDays: count,
  /** How many days a past sign-in is kept; 0 where none is. */
  historyDays: count,
});
export type RestSessions = z.infer<typeof restSessionsSchema>;

/** The answer to `DELETE /api/v1/me/sessions/others`: how many sessions ended. */
export const restSessionsEndedSchema = z.object({ ended: count });
export type RestSessionsEnded = z.infer<typeof restSessionsEndedSchema>;

/**
 * `GET /api/v1/me/repositories`: the repositories the person can reach through the git host's
 * app, by where it is installed, and where to install it on more.
 */
export const restMyRepositoriesSchema = z.object({
  /** Where the app is added to an account or to repositories, at the host; `null` when unknown. */
  installUrl: z.nullable(z.string()),
  installations: z.array(
    z.object({
      account: z.object({ login: z.string(), kind: accountKind, avatar: z.string() }),
      /** Where the person changes which repositories the app may read, at the host. */
      manageUrl: z.nullable(z.string()),
      selection: z.enum(["all", "selected"]),
      repositories: z.array(
        z.object({
          address: z.string(),
          /** As the host spells them, for display. */
          owner: z.string(),
          name: z.string(),
          description: z.nullable(z.string()),
          visibility: z.enum(["public", "private"]),
        }),
      ),
      /** True when the account has more repositories than are listed. */
      truncated: z.boolean(),
    }),
  ),
  /** True when the person can reach more installations than are listed. */
  truncated: z.boolean(),
});
export type RestMyRepositories = z.infer<typeof restMyRepositoriesSchema>;

/**
 * `GET /api/v1/me/index/<address>`: what the person may ask of the repository's index (ADR-0064):
 * whether they administer the repository at the git host, which is what asking takes.
 */
export const restMyIndexSchema = z.object({ administers: z.boolean() });
export type RestMyIndex = z.infer<typeof restMyIndexSchema>;

/** `POST /api/v1/me/index/<address>`: the repository was queued to be indexed now, or waits in the queue already. */
export const restIndexNowSchema = z.object({ queued: z.boolean() });
export type RestIndexNow = z.infer<typeof restIndexNowSchema>;

/** `GET /api/v1/me/grants`: the clients the person let read an address for them. */
export const restGrantsSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      client: z.object({
        name: z.string(),
        /** The client's own page, when it names one; shown as text, never followed for it. */
        uri: z.nullable(z.string()),
      }),
      /** The address the client may read: canonical, as the grammar prints it. */
      address: z.string(),
      /** ISO 8601 instants. */
      createdAt: z.string(),
      lastUsedAt: z.nullable(z.string()),
    }),
  ),
});
export type RestGrants = z.infer<typeof restGrantsSchema>;

/** What a repository token begins with, so that whoever finds one knows what it found. */
export const REPO_TOKEN_PREFIX = "scdn_repo_";
/**
 * The longest lifetime a repository token may be given, in days, and the lifetimes the pages
 * offer. A token may also be made without an end (`expiresInDays: null`, ADR-0060): it then
 * lasts until its maker removes it or the git host stops vouching for them.
 */
export const REPO_TOKEN_MAX_DAYS = 366;
export const REPO_TOKEN_LIFETIMES_DAYS = [7, 30, 90, 365] as const;
export const REPO_TOKEN_DEFAULT_DAYS = 90;
/** How long the name a person gives a token may be. */
export const REPO_TOKEN_MAX_LABEL_LENGTH = 60;

/** A repository token as its maker sees it afterwards: everything but the secret. */
const restRepoTokenSchema = z.object({
  id: z.string(),
  /** The repository it reads: canonical, an address without a ref or a path. */
  address: z.string(),
  /** What its maker called it. */
  label: z.string(),
  /** ISO 8601 instants. */
  createdAt: z.string(),
  /** `null` for a token without an end. */
  expiresAt: z.nullable(z.string()),
  lastUsedAt: z.nullable(z.string()),
});

/**
 * `GET /api/v1/me/tokens`: the tokens the person made for agents that have nobody to sign in,
 * newest first, and how many they may hold at once.
 */
export const restRepoTokensSchema = z.object({
  items: z.array(restRepoTokenSchema),
  limit: count,
});
export type RestRepoTokens = z.infer<typeof restRepoTokensSchema>;

/** What `POST /api/v1/me/tokens` is sent: the repository, a name for the token, and its lifetime. */
export const restRepoTokenRequestSchema = z.object({
  /** An address without a ref or a path: `/gh/owner/repo`. */
  address: z.string(),
  label: z.string(),
  /** From a day to a year, or `null` for a token without an end. */
  expiresInDays: z.nullable(z.int()),
});
export type RestRepoTokenRequest = z.infer<typeof restRepoTokenRequestSchema>;

/** The answer to `POST /api/v1/me/tokens`: the secret, this once, and what was stored about it. */
export const restNewRepoTokenSchema = z.object({
  token: z.string(),
  item: restRepoTokenSchema,
});
export type RestNewRepoToken = z.infer<typeof restNewRepoTokenSchema>;

// Auto-connect (docs/specs/permissions.md#auto-connect, ADR-0153): an administrator of a
// repository at the git host lets the members an issuer of identity assertions vouches for read
// it through apps, as them.

/**
 * The scope an app asks for to set auto-connect up from its own pages (express setup): granted
 * to that app's client alone, and never with another scope.
 */
export const AUTO_CONNECT_SETUP_SCOPE = "ema_issuer:manage";

/** An auto-connect grant as its maker sees it. */
const restAutoConnectSchema = z.object({
  id: z.string(),
  /** The repository it opens: canonical, an address without a ref or a path. */
  address: z.string(),
  /** The opaque id an assertion names the grant by, as `aud_tenant`. */
  tenant: z.string(),
  enabled: z.boolean(),
  /** ISO 8601 instants; `lastUsedAt` is when a token was last issued under it. */
  createdAt: z.string(),
  lastUsedAt: z.nullable(z.string()),
  /**
   * The issuers it trusts, oldest first, each compared as a whole string, and the tenant of each
   * that an assertion must name, or `null` for an issuer trusted for none.
   */
  issuers: z.array(
    z.object({
      id: z.string(),
      issuer: z.string(),
      tenant: z.nullable(z.string()),
      createdAt: z.string(),
    }),
  ),
});

/**
 * `GET /api/v1/me/auto-connect`: the person's grants, newest first, how many a person may hold
 * and how many issuers a grant may trust.
 */
export const restAutoConnectsSchema = z.object({
  items: z.array(restAutoConnectSchema),
  limit: count,
  issuerLimit: count,
});
export type RestAutoConnects = z.infer<typeof restAutoConnectsSchema>;

/** What a change of a grant answers: the grant as it is now. */
export const restAutoConnectItemSchema = z.object({ item: restAutoConnectSchema });
export type RestAutoConnectItem = z.infer<typeof restAutoConnectItemSchema>;

/** What `POST /api/v1/me/auto-connect` is sent: an address without a ref or a path. */
export const restAutoConnectRequestSchema = z.object({ address: z.string() });
export type RestAutoConnectRequest = z.infer<typeof restAutoConnectRequestSchema>;

/** What `PATCH /api/v1/me/auto-connect/<id>` is sent. */
export const restAutoConnectChangeSchema = z.object({ enabled: z.boolean() });
export type RestAutoConnectChange = z.infer<typeof restAutoConnectChangeSchema>;

/**
 * What `POST /api/v1/me/auto-connect/<id>/issuers` is sent: an https URL, as it is to be
 * compared, and for an issuer several tenants share the tenant whose assertions it takes.
 */
export const restAutoConnectIssuerRequestSchema = z.object({
  issuer: z.string(),
  tenant: z.optional(z.string()),
});
export type RestAutoConnectIssuerRequest = z.infer<typeof restAutoConnectIssuerRequestSchema>;

/**
 * `GET /api/v1/owners/gh/<owner>`: an account of the git host as everyone sees it, the public
 * repositories of it that this deployment has indexed and found skills in, and a page of its
 * other public repositories as the host lists them. Listing indexes nothing.
 */
export const restOwnerSchema = z.object({
  owner: z.object({
    host: z.enum(GIT_HOST_KEYS),
    /** As the host spells it, for display. */
    login: z.string(),
    name: z.nullable(z.string()),
    kind: accountKind,
    avatar: z.string(),
    bio: z.nullable(z.string()),
    /** The account's page at the host. */
    url: z.string(),
    publicRepositories: count,
  }),
  /** On the first page only: what is already indexed and has skills, most skills first. */
  indexed: z.array(restRepositoryCardSchema),
  /** The rest, most recently pushed first, without what `indexed` already shows. */
  repositories: z.array(
    z.object({
      address: z.string(),
      name: z.string(),
      description: z.nullable(z.string()),
      fork: z.boolean(),
      archived: z.boolean(),
      stars: count,
      /** An ISO 8601 instant, or `null` when the host does not say. */
      pushedAt: z.nullable(z.string()),
    }),
  ),
  /** The page to ask for next, or `null` when this is the last. */
  nextPage: z.nullable(z.int()),
});
export type RestOwner = z.infer<typeof restOwnerSchema>;

/**
 * `GET /api/v1/oauth/request`: what a client asked to be authorized for, for the consent page to
 * show before anyone agrees to it.
 */
export const restAuthorizationSchema = z.object({
  client: z.object({
    /** What the client calls itself. It is the client's word: shown as text, vouched for by nobody. */
    name: z.string(),
    uri: z.nullable(z.string()),
    /**
     * Who the person is sent back to with the answer, which is what actually receives the
     * access: the host of a web address, or the scheme of an app's own (`cursor:`). Never a
     * host that an app's own scheme merely writes after itself.
     */
    redirectHost: z.string(),
    /**
     * The link of an app's own the answer is sent with, whole, as a browser reads it: the
     * scheme names the app, and where the app goes with the rest of the link the scheme does not
     * say, so the person is shown it beside the scheme, as text. Left out for a web address,
     * whose host is what receives the answer.
     */
    redirectUri: z.optional(z.string()),
    /**
     * True when that is an app on the person's own computer rather than a site: one of the
     * computer's own addresses, or a link scheme an installed app answers to.
     */
    loopback: z.boolean(),
  }),
  /** The address the client asks to read: canonical, as the grammar prints it. */
  address: z.string(),
  scope: z.array(z.string()),
  /** Who is signed in and would be agreeing; `null` when nobody is. */
  user: z.nullable(restUserSchema),
  /**
   * Whether that person can see the repository right now; `null` while nobody is signed in. A
   * repository that does not exist and one they may not see are the same `false`.
   */
  visible: z.nullable(z.boolean()),
  /** Where the app is added to repositories at the host, for when `visible` is false. */
  installUrl: z.nullable(z.string()),
});
export type RestAuthorization = z.infer<typeof restAuthorizationSchema>;

/** The answer to `POST /api/v1/oauth/decision`: where the browser goes with the person's answer. */
export const restAuthorizationDecisionSchema = z.object({ redirect: z.string() });
export type RestAuthorizationDecision = z.infer<typeof restAuthorizationDecisionSchema>;

// A command connects with a code a person approves (docs/specs/permissions.md, ADR-0059): the
// command asks as nobody and is given a code for the person and a secret for itself; the person
// approves on the deployment's own pages, signed in; the command claims a repository token with
// its secret, made then and handed over once. Nobody sees the token.

/** The page where a person approves a command: `/connect`, and `/connect/<code>` for one code. */
export const CONNECT_PAGE_PATH = "/connect";
/**
 * The letters a code is spelled from: no `0`, `O`, `1` or `I`, so that a code read aloud, typed
 * or relayed through a chat is the code. Eight of them, shown as two groups of four.
 */
export const CONNECT_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CONNECT_CODE_LENGTH = 8;
/** How long what a command calls itself may be. */
export const CONNECT_AGENT_MAX_LENGTH = 80;
/** What the secret a command holds while it waits begins with. */
export const CONNECT_SECRET_PREFIX = "scdn_cx_";

/**
 * A code as a person may have typed it, read back as the code: letters of the alphabet in either
 * case, with or without the hyphen or a space between the groups. `undefined` for anything else.
 */
export function parseConnectCode(text: string): string | undefined {
  const letters = text.trim().toUpperCase().replace(/[-\s]/g, "");
  if (letters.length !== CONNECT_CODE_LENGTH) {
    return undefined;
  }
  for (const letter of letters) {
    if (!CONNECT_CODE_ALPHABET.includes(letter)) {
      return undefined;
    }
  }
  return `${letters.slice(0, CONNECT_CODE_LENGTH / 2)}-${letters.slice(CONNECT_CODE_LENGTH / 2)}`;
}

/** The page of one code. */
export function connectPagePath(code: string): string {
  return `${CONNECT_PAGE_PATH}/${code}`;
}

/**
 * What `POST /api/v1/connect` is sent: what the command wants to read, what it calls itself,
 * and, at a pack of the deployment's own directory, whether it is to publish (ADR-0179).
 */
export const restConnectRequestSchema = z.object({
  /**
   * A repository, as an address without a ref or a path (`/gh/owner/repo`); where the
   * installation keeps accounts of its own, the packs of its directory: `/local/<owner>/<name>`,
   * `/local/<owner>` or `/local`.
   */
  address: z.string(),
  /** What the command calls itself and where it runs, for the person to recognize: `Claude Code on a laptop`. */
  agent: z.string(),
  /** Read when left out; `publish` asks for a token that publishes, which only a pack of the directory takes. */
  may: z.optional(z.enum(["read", "publish"])),
});
export type RestConnectRequest = z.infer<typeof restConnectRequestSchema>;

/** The answer to `POST /api/v1/connect`: what the command shows the person, and what it keeps. */
export const restConnectStartedSchema = z.object({
  /** For the person: `ABCD-EFGH`. */
  code: z.string(),
  /** The page of the code at this deployment, for the person to open signed in. */
  url: z.string(),
  /** For the command alone: what it claims the token with. Shown to nobody. */
  secret: z.string(),
  /** An ISO 8601 instant: until when the person may approve. */
  expiresAt: z.string(),
  /** How many seconds the command waits between claims. */
  intervalSeconds: z.int(),
});
export type RestConnectStarted = z.infer<typeof restConnectStartedSchema>;

/** `GET /api/v1/connect/<code>`: what asks to connect, for the person who is signed in. */
export const restConnectViewSchema = z.object({
  code: z.string(),
  /** What the command calls itself. It is the command's word: shown as text, vouched for by nobody. */
  agent: z.string(),
  /**
   * What it asks to read: a repository, canonical, an address without a ref or a path; or the
   * packs of the deployment's directory, `/local/<owner>/<name>`, `/local/<owner>` or `/local`.
   */
  address: z.string(),
  /** What the token is to do there: read, or publish, which reads too (ADR-0179). */
  may: z.enum(["read", "publish"]),
  /** ISO 8601 instants: when the command asked, and until when a person may approve. */
  createdAt: z.string(),
  expiresAt: z.string(),
  /** Where the request came from (ADR-0167), as the server saw it arrive. */
  from: restClientPlaceSchema,
  /**
   * The `skillcdn` command as the request named itself: its version, and the system it runs on,
   * each `null` when it named none. `null` for anything else that asked. It is the request's
   * own word, vouched for by nobody.
   */
  command: z.nullable(
    z.object({ version: z.nullable(z.string()), platform: z.nullable(z.string()) }),
  ),
  /**
   * Whether the request came from the address this browser is at now: `null` when either is
   * not known.
   */
  sameAddress: z.nullable(z.boolean()),
  /** True once a person approved and the command has not claimed its token yet. */
  approved: z.boolean(),
  /** Who is signed in and would be approving. */
  user: restUserSchema,
  /**
   * Whether that person may give what is asked right now: can see the repository, `null` when
   * the git host could not be asked, a repository that does not exist and one they may not see
   * being the same `false`; for the packs of the directory, whether a grant of theirs covers
   * them, for publishing where publishing is asked (ADR-0179).
   */
  visible: z.nullable(z.boolean()),
  /** Where the app is added to repositories at the host, for when `visible` is false. */
  installUrl: z.nullable(z.string()),
});
export type RestConnectView = z.infer<typeof restConnectViewSchema>;

/**
 * What `POST /api/v1/connect/<code>/decision` is sent: yes, with what to call the token and how
 * long it is good for, or no. For the packs of the directory the token is named after the
 * command and given the default lifetime (ADR-0179), and these two are not read.
 */
export const restConnectDecisionSchema = z.object({
  approve: z.boolean(),
  /** The name the token is listed under; what the command calls itself when left out. */
  label: z.optional(z.string()),
  /** From a day to a year, or `null` for no end; the pages' default when left out. */
  expiresInDays: z.optional(z.nullable(z.int())),
});
export type RestConnectDecision = z.infer<typeof restConnectDecisionSchema>;

export const restConnectDecidedSchema = z.object({ status: z.enum(["approved", "denied"]) });
export type RestConnectDecided = z.infer<typeof restConnectDecidedSchema>;

/** What `POST /api/v1/connect/claim` is sent: the secret the command was given. */
export const restConnectClaimSchema = z.object({ secret: z.string() });
export type RestConnectClaim = z.infer<typeof restConnectClaimSchema>;

/**
 * The answer to a claim: wait, until the person approved; or the token, this once, with what the
 * person's token list says about it. For the packs of the directory `address` is what the
 * token reaches.
 */
export const restConnectClaimedSchema = z.union([
  z.object({ status: z.literal("pending"), expiresAt: z.string() }),
  z.object({ status: z.literal("connected"), token: z.string(), item: restRepoTokenSchema }),
]);
export type RestConnectClaimed = z.infer<typeof restConnectClaimedSchema>;
