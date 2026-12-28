import {
  type Address,
  AUTH_ROUTES,
  accountPageUrl,
  CONSENT_REQUEST_PARAM,
  formatAddress,
  isLegalDocumentKind,
  isPinnedAddress,
  parseAddress,
  parseConnectCode,
  parseOwnerPath,
  REPO_TOKEN_DEFAULT_DAYS,
  REPO_TOKEN_MAX_DAYS,
  REPO_TOKEN_MAX_LABEL_LENGTH,
  REPO_TOKEN_PREFIX,
  REST_FEATURED_SKILL_NAMES,
  REST_MOUNT_LIST_LIMIT,
  REST_ROUTES,
  RETURN_TO_PARAM,
  type RestAuthorization,
  type RestAutoConnectItem,
  type RestAutoConnects,
  type RestBrowse,
  type RestBrowseEntry,
  type RestConnectClaimed,
  type RestConnectDecided,
  type RestConnectStarted,
  type RestConnectView,
  type RestFeatured,
  type RestFile,
  type RestFind,
  type RestFindItem,
  type RestGrants,
  type RestIndexNow,
  type RestMe,
  type RestMount,
  type RestMyIndex,
  type RestMyRepositories,
  type RestNewRepoToken,
  type RestOwner,
  type RestPacks,
  type RestRepositoryCard,
  type RestRepoTokens,
  type RestSearch,
  type RestSessions,
  type RestSessionsEnded,
  type RestShowcase,
  type RestSkill,
  ROOT_PATH,
  restAutoConnectChangeSchema,
  restAutoConnectIssuerRequestSchema,
  restAutoConnectRequestSchema,
  restConnectClaimSchema,
  restConnectDecisionSchema,
  restConnectRequestSchema,
  restRepoTokenRequestSchema,
  type SessionEnd,
  sectionBody,
  sectionsOf,
} from "@skillcdn/core";
import {
  FIXTURE_AUTHORIZATIONS,
  FIXTURE_AUTO_CONNECT,
  FIXTURE_AVATAR,
  FIXTURE_CONNECTIONS,
  FIXTURE_FAILURES,
  FIXTURE_FEATURED,
  FIXTURE_GRANTS,
  FIXTURE_INSTALL_URL,
  FIXTURE_LEGAL,
  FIXTURE_OWNERS,
  FIXTURE_REPOSITORIES,
  FIXTURE_SESSION_HISTORY_DAYS,
  FIXTURE_SESSION_IDLE_DAYS,
  FIXTURE_SESSIONS,
  FIXTURE_TOKENS,
  FIXTURE_USER,
  type FixtureRepository,
  type FixtureSession,
  summaryOf,
} from "./fixtures.js";

// The REST API of docs/specs/rest.md, answered from fixtures. The development server of the web
// UI mounts it, so the UI runs without a server, a database or a network. It follows the spec
// closely enough to design against; the real thing is apps/server.

export interface FixtureAnswer {
  readonly status: number;
  /** `undefined` for an answer without a body. */
  readonly body: unknown;
  /** Where the browser is sent, with a redirect status. */
  readonly location?: string;
}

/** How long `demo/slow` stays "indexing" after it was first asked for. */
const SLOW_INDEXING_MS = 5000;
const PAGE_LIMIT = 40_000;
/** How many repositories a page of an account lists here; the server's pages are the host's. */
const OWNER_PAGE_SIZE = 30;
/** Where the fixture sends a browser that has nowhere of its own to go back to. */
const STATES_PAGE = "/dev/states";

const firstAsked = new Map<string, number>();
/**
 * Whether the fixture person is signed in, and what they took back. One developer uses this
 * server, so it is one fact for the whole of it, without a cookie.
 */
let signedIn = false;
const removedGrants = new Set<string>();
/** The sessions the fixture person ended since the server started: when, and how. */
const endedSessions = new Map<string, { readonly at: number; readonly by: SessionEnd }>();
/** The tokens the fixture person made since the server started, newest first, and took back. */
const madeTokens: RestRepoTokens["items"][number][] = [];
const removedTokens = new Set<string>();
/** The fixture person's auto-connect as it stands, changed by what they did since the start. */
let autoConnects: RestAutoConnects["items"][number][] = structuredClone([...FIXTURE_AUTO_CONNECT]);
let autoConnectsMade = 0;
/** The bounds the fixture says, as the server does. */
const AUTO_CONNECT_LIMIT = 20;
const AUTO_CONNECT_ISSUER_LIMIT = 10;
/** How many tokens the fixture says a person may hold, as the server does. */
const TOKEN_LIMIT = 50;
/** The commands that asked to connect since the server started, by code, and what was decided. */
const startedConnections = new Map<
  string,
  {
    readonly secret: string;
    readonly address: string;
    readonly agent: string;
    readonly createdAt: number;
    readonly expiresAt: number;
  }
>();
const decidedConnections = new Map<string, "approved" | "denied">();
let connectionsStarted = 0;
/** The repositories the fixture person had indexed now since the server started, by key. */
const designated = new Set<string>();

/**
 * Forgets when `demo/slow` was first asked for, so that it starts indexing again, and who signed
 * in and what they removed.
 */
export function resetFixtureState(): void {
  firstAsked.clear();
  signedIn = false;
  removedGrants.clear();
  endedSessions.clear();
  madeTokens.length = 0;
  removedTokens.clear();
  autoConnects = structuredClone([...FIXTURE_AUTO_CONNECT]);
  autoConnectsMade = 0;
  startedConnections.clear();
  decidedConnections.clear();
  connectionsStarted = 0;
  designated.clear();
}

const problem = (status: number, code: string, message: string, extra = {}): FixtureAnswer => ({
  status,
  body: { error: { code, message, ...extra } },
});

/** A path of the repository as seen from the mounted directory; `undefined` outside of it. */
function below(mountPath: string, path: string): string | undefined {
  if (mountPath === "") {
    return path;
  }
  if (path === mountPath) {
    return "";
  }
  return path.startsWith(`${mountPath}/`) ? path.slice(mountPath.length + 1) : undefined;
}

function stateOf(
  key: string,
  repository: FixtureRepository,
  now: number,
): "ready" | "indexing" | "failed" {
  if (repository.state === "slow") {
    const since = firstAsked.get(key) ?? now;
    firstAsked.set(key, since);
    return now - since < SLOW_INDEXING_MS ? "indexing" : "ready";
  }
  return repository.state;
}

function resolve(
  address: Address,
): { readonly key: string; readonly repository: FixtureRepository } | FixtureAnswer {
  const key = `${address.owner}/${address.repo}`;
  const failure = FIXTURE_FAILURES[key];
  if (failure !== undefined) {
    return problem(failure.status, failure.code, failure.message);
  }
  const repository = FIXTURE_REPOSITORIES[key] ?? listedRepository(address.owner, address.repo);
  // A private repository is as missing as one that does not exist until its person signs in.
  if (repository === undefined || (repository.private === true && !signedIn)) {
    return problem(404, "mount.repo_not_found", "Nothing was found at this address.");
  }
  if (address.ref?.kind === "name" && address.ref.name.startsWith("missing")) {
    return problem(404, "mount.ref_not_found", "The ref was not found in this repository.");
  }
  return { key, repository };
}

function mountBody(
  address: Address,
  key: string,
  repository: FixtureRepository,
  now: number,
): RestMount {
  const state = stateOf(key, repository, now);
  const skills = repository.skills.flatMap((detail) => {
    const directory = below(address.path, detail.directory);
    return directory === undefined ? [] : [summaryOf(detail)];
  });
  const documents = repository.documents.flatMap((document) => {
    const path = below(address.path, document.path);
    return path === undefined ||
      path === "" ||
      skillOwning(address, repository, document.path) !== null
      ? []
      : [document];
  });
  const ref = address.ref;
  return {
    address: formatAddress(address),
    repository: {
      host: address.host,
      owner: repository.owner,
      name: repository.name,
      defaultBranch: repository.defaultBranch,
      description: repository.description ?? null,
      avatar: repository.avatar ?? FIXTURE_AVATAR,
      visibility: repository.private === true ? "private" : "public",
    },
    ref: ref === undefined ? null : ref.kind === "commit" ? ref.hash : ref.name,
    pinned: isPinnedAddress(address),
    commit: ref?.kind === "commit" ? ref.hash : repository.commit,
    path: address.path,
    verified: repository.verified === true,
    // The manifest's picture is known once the index is; the operator's would show before.
    image: state === "ready" ? (repository.image ?? null) : null,
    index:
      state === "indexing"
        ? { status: "indexing" }
        : state === "failed"
          ? { status: "failed", errorCode: "git_host.transient" }
          : {
              status: "ready",
              truncated: repository.truncated === true,
              search: repository.search ?? { meaning: false, embedding: null },
              manifest:
                repository.manifest === undefined
                  ? null
                  : {
                      // Above the mount when a sub-path is mounted, as the server would say.
                      path: repository.manifest.path,
                      name: repository.manifest.name,
                      description: repository.manifest.description,
                      language: repository.manifest.language ?? null,
                      // A listing is of the repository's own address: a folder's mount has none.
                      ...(address.path === ROOT_PATH &&
                      repository.manifest.listings !== undefined &&
                      repository.manifest.listings.length > 0
                        ? { listings: [...repository.manifest.listings] }
                        : {}),
                      translations: repository.manifest.translations ?? {},
                    },
              groups: browseEntries(address, repository, address.path).filter(
                (entry) => entry.kind === "directory",
              ),
              skillCount: skills.length,
              documentCount: documents.length,
              skills: skills.slice(0, REST_MOUNT_LIST_LIMIT),
              documents: documents.slice(0, REST_MOUNT_LIST_LIMIT),
              diagnostics: [...repository.diagnostics],
            },
  };
}

/** The repository-root directory of the skill a file belongs to; `null` when none does. */
function skillOwning(address: Address, repository: FixtureRepository, path: string): string | null {
  const owner = repository.skills.find(
    (detail) => detail.directory !== "" && path.startsWith(`${detail.directory}/`),
  );
  const directory = owner === undefined ? undefined : below(address.path, owner.directory);
  return directory === undefined ? null : (owner?.directory ?? null);
}

function findBody(
  address: Address,
  repository: FixtureRepository,
  params: URLSearchParams,
): RestFind {
  const query = params.get("query")?.trim() ?? "";
  const limit = Number(params.get("limit") ?? "10");
  const scope = params.get("path") ?? address.path;
  const offset = Number(params.get("cursor") ?? "0");
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  const matches = (text: string) =>
    words.length === 0 || words.some((word) => text.toLowerCase().includes(word));

  type SkillItem = Extract<RestFindItem, { kind: "skill" }>;
  const skills: SkillItem[] = [];
  for (const detail of repository.skills) {
    const directory = below(scope, detail.directory);
    if (directory !== undefined && matches(`${detail.name} ${detail.description} ${detail.body}`)) {
      skills.push({
        kind: "skill",
        name: detail.name,
        directory: detail.directory,
        description: detail.description,
        translations: detail.translations,
        files: [],
        moreFiles: 0,
      });
    }
  }
  const documents: RestFindItem[] = [];
  for (const document of repository.documents) {
    const path = below(scope, document.path);
    const text = `${document.path} ${document.title ?? ""} ${document.summary ?? ""}`;
    const owner = skillOwning(address, repository, document.path);
    // A listing leaves a skill's own files to the skill; a search folds them under the skill.
    if (path === undefined || path === "" || !matches(text)) {
      continue;
    }
    const skill = owner === null ? undefined : skills.find((item) => item.directory === owner);
    if (skill !== undefined && words.length > 0) {
      skills[skills.indexOf(skill)] = {
        ...skill,
        files: [
          ...skill.files,
          { path: document.path, title: document.title, summary: document.summary },
        ],
      };
    } else if (words.length > 0 || owner === null) {
      // With words, the sections of the file whose text holds one, at most two, as the server
      // names them (ADR-0063): the heading path, what reads the section, and a glimpse of it.
      const file = repository.files[document.path];
      const sections =
        words.length === 0 || file === undefined
          ? undefined
          : sectionsOf(file)
              .filter((section) => matches(sectionBody(file, section)))
              .slice(0, 2)
              .map((section) => ({
                heading: [...section.heading],
                offset: section.offset,
                length: section.length,
                excerpt:
                  sectionBody(file, section).replaceAll(/\s+/g, " ").trim().slice(0, 200) || null,
              }));
      documents.push({
        kind: "document",
        path: document.path,
        title: document.title,
        summary: document.summary,
        skillDirectory: owner,
        ...(sections === undefined ? {} : { sections }),
      });
    }
  }
  const items = [...skills, ...documents];
  return {
    status: "ready",
    commit: repository.commit,
    path: scope,
    query: query === "" ? null : query,
    items: items.slice(offset, offset + limit),
    nextCursor: offset + limit < items.length ? String(offset + limit) : null,
    totals: words.length === 0 ? { skills: skills.length, documents: documents.length } : null,
    // A repository searched by meaning says so of a search with words, as the server does.
    ...(words.length > 0 && repository.search?.meaning === true
      ? { ranking: { meaning: true, reranked: false } }
      : {}),
  };
}

function browseEntries(
  address: Address,
  repository: FixtureRepository,
  path: string,
): RestBrowseEntry[] {
  const entries = new Map<string, RestBrowseEntry>();
  const prefix = path === "" ? "" : `${path}/`;
  const files = new Set([
    ...Object.keys(repository.files),
    ...repository.documents.map((document) => document.path),
    ...repository.skills.map(
      (detail) =>
        detail.path ?? (detail.directory === "" ? "SKILL.md" : `${detail.directory}/SKILL.md`),
    ),
  ]);
  for (const file of files) {
    if (!file.startsWith(prefix) || below(address.path, file) === undefined) continue;
    if (repository.overviews?.[path]?.path === file) continue;
    const relative = file.slice(prefix.length);
    const slash = relative.indexOf("/");
    const childPath = slash < 0 ? file : `${prefix}${relative.slice(0, slash)}`;
    const detail = repository.skills.find(
      (skill) => `${skill.directory === "" ? "" : `${skill.directory}/`}SKILL.md` === file,
    );
    const directSkill = repository.skills.find((skill) => skill.directory === childPath);
    const skill = slash < 0 ? detail : directSkill;
    const entryPath =
      skill === undefined
        ? childPath
        : `${skill.directory === "" ? "" : `${skill.directory}/`}SKILL.md`;
    const group = repository.groups?.[childPath];
    const document = repository.documents.find((item) => item.path === file);
    entries.set(entryPath, {
      kind: skill !== undefined ? "skill" : slash < 0 ? "file" : "directory",
      path: entryPath,
      name: skill?.name ?? group?.name ?? (slash < 0 ? document?.title : null) ?? null,
      description:
        skill?.description ?? group?.description ?? (slash < 0 ? document?.summary : null) ?? null,
      skillCount:
        skill !== undefined
          ? 1
          : repository.skills.filter((item) => below(childPath, item.directory) !== undefined)
              .length,
      documentCount:
        slash < 0
          ? 0
          : repository.documents.filter(
              (item) =>
                below(childPath, item.path) !== undefined &&
                skillOwning(address, repository, item.path) === null,
            ).length,
      size: slash < 0 ? (repository.files[file]?.length ?? null) : null,
      manifestPath: group === undefined ? null : `${childPath}/SKILLCDN.md`,
      language: group?.language ?? repository.manifest?.language ?? null,
      overviewPath: repository.overviews?.[skill?.directory ?? childPath]?.path,
    });
  }
  return [...entries.values()].sort(
    (a, b) =>
      Number(a.kind !== "directory") - Number(b.kind !== "directory") ||
      a.path.localeCompare(b.path),
  );
}

function browseBody(
  address: Address,
  repository: FixtureRepository,
  params: URLSearchParams,
): RestBrowse {
  const path = params.get("path") ?? address.path;
  const offset = Number(params.get("cursor") ?? "0");
  const limit = Number(params.get("limit") ?? "40");
  const entries = browseEntries(address, repository, path);
  return {
    status: "ready",
    commit: repository.commit,
    path,
    overview: repository.overviews?.[path],
    entries: entries.slice(offset, offset + limit),
    nextCursor: offset + limit < entries.length ? String(offset + limit) : null,
  };
}

function skillAnswer(
  address: Address,
  repository: FixtureRepository,
  wanted: string,
  cursor: string | null = null,
): FixtureAnswer {
  const inMount = repository.skills.flatMap((detail) => {
    const directory = below(address.path, detail.directory);
    return directory === undefined ? [] : [{ detail, directory: detail.directory }];
  });
  const byDirectory = inMount.filter(
    (entry) => entry.directory === wanted || entry.detail.path === wanted,
  );
  const matches =
    byDirectory.length > 0 ? byDirectory : inMount.filter((entry) => entry.detail.name === wanted);
  const [match, ...others] = matches;
  if (match === undefined) {
    return problem(404, "skill.not_found", "No skill by that name in this mount.");
  }
  if (others.length > 0) {
    return problem(409, "skill.ambiguous", "Several skills share that name. Ask for a directory.", {
      directories: matches.map((entry) => entry.directory),
    });
  }
  const body: RestSkill = {
    status: "ready",
    skill: {
      ...match.detail,
      directory: match.directory,
      files: match.detail.files.filter((file) => below(address.path, file) !== undefined),
      included: match.detail.included.filter((file) => below(address.path, file) !== undefined),
      ruleChain: [
        ...(repository.manifest === undefined
          ? []
          : [
              { path: repository.manifest.path, body: repository.manifest.rules, truncated: false },
            ]),
        ...Object.entries(repository.groups ?? {})
          .filter(([path]) => below(path, match.directory) !== undefined)
          .map(([path, group]) => ({
            path: `${path}/SKILLCDN.md`,
            body: group.rules,
            truncated: false,
          })),
      ],
      includedContents: match.detail.included.map((path) => ({
        path,
        content: repository.files[path] ?? null,
        truncated: false,
      })),
      rules:
        repository.manifest === undefined || repository.manifest.rules.length === 0
          ? null
          : {
              path: repository.manifest.path,
              body: repository.manifest.rules,
              truncated: false,
            },
    },
  };
  const offset = Number(cursor ?? "0");
  let position = 0;
  const take = (text: string): string => {
    const start = Math.max(0, offset - position);
    const end = Math.max(0, offset + PAGE_LIMIT - position);
    position += text.length;
    return text.slice(start, end);
  };
  const ruleChain = (body.skill.ruleChain ?? []).flatMap((rule) => {
    const fragment = take(rule.body);
    return fragment === ""
      ? []
      : [{ ...rule, body: fragment, truncated: fragment.length < rule.body.length }];
  });
  const instructions = take(body.skill.body);
  const includedContents = (body.skill.includedContents ?? []).flatMap((file) => {
    if (file.content === null) return [file];
    const fragment = take(file.content);
    return fragment === ""
      ? []
      : [{ ...file, content: fragment, truncated: fragment.length < file.content.length }];
  });
  const complete = offset + PAGE_LIMIT >= position;
  return {
    status: 200,
    body: {
      ...body,
      skill: {
        ...body.skill,
        ruleChain,
        body: instructions,
        includedContents,
        complete,
        nextCursor: complete ? null : String(offset + PAGE_LIMIT),
      },
    },
  };
}

function fileAnswer(
  address: Address,
  repository: FixtureRepository,
  params: URLSearchParams,
): FixtureAnswer {
  const path = params.get("path");
  if (path === null || path === "" || path.split("/").includes("..")) {
    return problem(400, "request.invalid", "Missing or malformed query parameters: path.");
  }
  const isRoot = path === "." || path === "/";
  const absolute = isRoot ? address.path : path;
  if (below(address.path, absolute) === undefined)
    return problem(404, "file.not_found", "No file at that path in this mount.");
  const unreadable = repository.unreadable?.[absolute];
  if (unreadable === "file.too_large") {
    return problem(
      413,
      unreadable,
      "The file is too large to read (5242880 bytes; the limit is 1048576).",
    );
  }
  if (unreadable === "file.not_text") {
    return problem(415, unreadable, "The file is not UTF-8 text.");
  }
  const content = isRoot ? undefined : repository.files[absolute];
  if (content === undefined) {
    // A directory answers with what it contains, subdirectories first.
    const prefix = absolute === "" ? "" : `${absolute}/`;
    const children = new Map<string, { kind: "file" | "directory"; size: number | null }>();
    for (const [file, text] of Object.entries(repository.files)) {
      if (!file.startsWith(prefix)) {
        continue;
      }
      const rest = file.slice(prefix.length);
      const slash = rest.indexOf("/");
      const name = slash < 0 ? rest : rest.slice(0, slash);
      if (!children.has(name)) {
        children.set(name, {
          kind: slash < 0 ? "file" : "directory",
          size: slash < 0 ? text.length : null,
        });
      }
    }
    if (children.size === 0) {
      return problem(404, "file.not_found", "No file at that path in this mount.");
    }
    const entries = [...children]
      .sort(
        ([a, x], [b, y]) =>
          Number(x.kind === "file") - Number(y.kind === "file") || (a < b ? -1 : 1),
      )
      .map(([name, child]) => ({
        path: isRoot ? name : `${path}/${name}`,
        kind: child.kind,
        size: child.size,
      }));
    const body: RestFile = {
      kind: "directory",
      path: isRoot ? "" : path,
      entries,
      truncated: false,
    };
    return { status: 200, body };
  }
  const offset = Number(params.get("offset") ?? "0");
  const end = Math.min(offset + PAGE_LIMIT, content.length);
  const body: RestFile = {
    kind: "file",
    path,
    references: [],
    content: content.slice(offset, end),
    offset,
    nextOffset: end < content.length ? end : null,
    totalLength: content.length,
  };
  return { status: 200, body };
}

/** A repository as a card shows it: on the explorer's front page and on the page of an account. */
function cardOf(key: string, repository: FixtureRepository, now: number): RestRepositoryCard {
  const status = stateOf(key, repository, now);
  return {
    address: `/gh/${key}`,
    repository: {
      host: "gh" as const,
      owner: repository.owner,
      name: repository.name,
      defaultBranch: repository.defaultBranch,
      description: repository.description ?? null,
      avatar: repository.avatar ?? FIXTURE_AVATAR,
    },
    manifest:
      status === "ready" && repository.manifest !== undefined
        ? {
            name: repository.manifest.name,
            description: repository.manifest.description,
            translations: repository.manifest.translations ?? {},
          }
        : null,
    verified: repository.verified === true,
    image: status === "ready" ? (repository.image ?? null) : null,
    status,
    skillCount: status === "ready" ? repository.skills.length : null,
    skills:
      status === "ready"
        ? repository.skills.slice(0, REST_FEATURED_SKILL_NAMES).map((detail) => detail.name)
        : [],
  };
}

/**
 * The search across every pack (ADR-0070), over the public fixture repositories that are
 * ready: what each one's own search finds, named with the pack it is in and what that pack is.
 */
function searchAnswer(params: URLSearchParams, now: number): FixtureAnswer {
  const query = params.get("query")?.trim() ?? "";
  const limit = Number(params.get("limit") ?? "10");
  if (query === "" || query.length > 500 || !Number.isInteger(limit) || limit < 1 || limit > 20) {
    return problem(400, "request.invalid", "Missing or malformed query parameters: query.");
  }
  const packs = Object.entries(FIXTURE_REPOSITORIES).filter(
    ([key, repository]) =>
      repository.private !== true &&
      FIXTURE_FAILURES[key] === undefined &&
      stateOf(key, repository, now) === "ready",
  );
  const items: RestSearch["items"] = [];
  for (const [key, repository] of packs) {
    const parsed = parseAddress(`/gh/${key}`);
    if (!parsed.ok) continue;
    const found = findBody(parsed.value, repository, new URLSearchParams({ query, limit: "20" }));
    if (found.status !== "ready") continue;
    const pack: RestSearch["items"][number]["pack"] = {
      kind:
        repository.manifest === undefined
          ? "repository"
          : repository.skills.length > 0
            ? "skills"
            : "documents",
      verified: repository.verified === true,
      skills: repository.skills.length,
      avatar: repository.avatar ?? FIXTURE_AVATAR,
    };
    for (const item of found.items) {
      items.push({
        address: formatAddress(parsed.value),
        repository: `${repository.owner}/${repository.name}`,
        pack,
        item,
      });
    }
  }
  // A skill before a document, as the server boosts them, the rest in the order found.
  items.sort((a, b) => (a.item.kind === b.item.kind ? 0 : a.item.kind === "skill" ? -1 : 1));
  const body: RestSearch = {
    status: "ready",
    query,
    packs: packs.length,
    items: items.slice(0, limit),
    ranking: { meaning: true, reranked: false },
  };
  return { status: 200, body };
}

function featuredBody(now: number): RestFeatured {
  return {
    items: FIXTURE_FEATURED.flatMap((key) => {
      const repository = FIXTURE_REPOSITORIES[key];
      return repository === undefined ? [] : [cardOf(key, repository, now)];
    }),
  };
}

/** The name of the made-up repositories an account's page lists besides the fixture ones. */
const LISTED_NAME = /^project-([1-9]\d*)$/;

/**
 * One of the made-up repositories the page of an account lists. Opening it is what opening most
 * repositories of an account is: it gets indexed, and holds nothing to serve.
 */
function listedRepository(owner: string, name: string): FixtureRepository | undefined {
  const profile = FIXTURE_OWNERS[owner];
  const number = Number(LISTED_NAME.exec(name)?.[1] ?? "0");
  return profile === undefined || number < 1 || number > profile.listed
    ? undefined
    : {
        owner: profile.login,
        name,
        defaultBranch: "main",
        commit: "0000000000000000000000000000000000000006",
        state: "ready",
        skills: [],
        documents: [],
        diagnostics: [],
        files: {},
      };
}

/** The page of an account (ADR-0037): what is indexed and holds skills first, then the rest. */
function ownerAnswer(path: string, params: URLSearchParams, now: number): FixtureAnswer {
  const owner = parseOwnerPath(path);
  if (owner === undefined) {
    return problem(400, "owner.invalid", "Write an account as gh/<owner>.");
  }
  const page = Number(params.get("page") ?? "1");
  if (!Number.isInteger(page) || page < 1 || page > 100) {
    return problem(400, "request.invalid", "Missing or malformed query parameters: page.");
  }
  const profile = FIXTURE_OWNERS[owner.owner];
  if (profile === undefined) {
    return problem(404, "owner.not_found", "The account was not found.");
  }
  // Only what everyone can see: a private repository is on nobody's page.
  const own = Object.entries(FIXTURE_REPOSITORIES).filter(
    ([key, repository]) => key.startsWith(`${owner.owner}/`) && repository.private !== true,
  );
  const leads = (key: string, repository: FixtureRepository): boolean =>
    stateOf(key, repository, now) === "ready" && repository.skills.length > 0;
  const listed: RestOwner["repositories"] = [
    ...own
      .filter(([key, repository]) => !leads(key, repository))
      .map(([key, repository], index) => ({
        address: `/gh/${key}`,
        name: repository.name,
        description: repository.description ?? null,
        fork: false,
        archived: false,
        stars: index * 7,
        pushedAt: `2026-09-${String(28 - index).padStart(2, "0")}T08:00:00.000Z`,
      })),
    ...Array.from({ length: profile.listed }, (_, index) => ({
      address: `/gh/${owner.owner}/project-${index + 1}`,
      name: `project-${index + 1}`,
      description:
        index % 3 === 0 ? null : `Project ${index + 1}: one of many repositories without skills.`,
      fork: index % 5 === 4,
      archived: index % 11 === 10,
      stars: index % 4 === 0 ? 0 : (index * 37) % 500,
      pushedAt:
        index % 9 === 8
          ? null
          : `2026-0${8 - (index % 8)}-${String(27 - (index % 27)).padStart(2, "0")}T12:00:00.000Z`,
    })),
  ];
  const start = (page - 1) * OWNER_PAGE_SIZE;
  const body: RestOwner = {
    owner: {
      host: owner.host,
      login: profile.login,
      name: profile.name,
      kind: profile.kind,
      avatar: FIXTURE_AVATAR,
      bio: profile.bio,
      url: accountPageUrl(owner.host, profile.login),
      publicRepositories: own.length + profile.listed,
    },
    indexed:
      page === 1
        ? own
            .filter(([key, repository]) => leads(key, repository))
            .sort(([, a], [, b]) => b.skills.length - a.skills.length)
            .map(([key, repository]) => cardOf(key, repository, now))
        : [],
    repositories: listed.slice(start, start + OWNER_PAGE_SIZE),
    nextPage: start + OWNER_PAGE_SIZE < listed.length ? page + 1 : null,
  };
  return { status: 200, body };
}

const signInRequired = (): FixtureAnswer => problem(401, "auth.required", "Sign in to continue.");

/** What the fixture person can reach through the git host's app, by where it is installed. */
function myRepositoriesBody(): RestMyRepositories {
  return {
    installUrl: FIXTURE_INSTALL_URL,
    installations: [
      {
        account: { login: "Acme", kind: "organization", avatar: FIXTURE_AVATAR },
        manageUrl: FIXTURE_INSTALL_URL,
        selection: "selected",
        repositories: Object.entries(FIXTURE_REPOSITORIES)
          .filter(([key]) => key === "acme/private-skills" || key === "acme/skills")
          .map(([key, repository]) => ({
            address: `/gh/${key}`,
            owner: repository.owner,
            name: repository.name,
            description: repository.description ?? null,
            visibility: repository.private === true ? ("private" as const) : ("public" as const),
          })),
        truncated: false,
      },
      {
        account: { login: FIXTURE_USER.login, kind: "user", avatar: FIXTURE_AVATAR },
        manageUrl: FIXTURE_INSTALL_URL,
        selection: "all",
        repositories: [],
        truncated: false,
      },
    ],
    truncated: false,
  };
}

/** What a client asked the fixture person to allow, for the consent page. */
function authorizationAnswer(params: URLSearchParams): FixtureAnswer {
  const asked = FIXTURE_AUTHORIZATIONS[params.get(CONSENT_REQUEST_PARAM) ?? ""];
  const address = asked === undefined ? undefined : parseAddress(asked.address);
  if (asked === undefined || address === undefined || !address.ok) {
    return problem(400, "oauth.invalid_request", "The request is not valid or has expired.");
  }
  const key = `${address.value.owner}/${address.value.repo}`;
  const body: RestAuthorization = {
    client: asked.client,
    address: asked.address,
    scope: [...(asked.scope ?? ["read"])],
    user: signedIn ? FIXTURE_USER : null,
    visible: signedIn && asked.unknown !== true ? FIXTURE_REPOSITORIES[key] !== undefined : null,
    installUrl: signedIn ? FIXTURE_INSTALL_URL : null,
  };
  return { status: 200, body };
}

/**
 * Signing in and out, and what belongs to whoever is signed in (docs/specs/permissions.md).
 * `undefined` when the request is about none of that.
 */
/** The tokens of the fixture person: listing them, making one from `body`, taking one back. */
function tokensAnswer(
  url: URL,
  method: string,
  now: number,
  body: unknown,
): FixtureAnswer | undefined {
  const tokens = `${REST_ROUTES.me}/tokens`;
  const held = () =>
    [...madeTokens, ...FIXTURE_TOKENS].filter((token) => !removedTokens.has(token.id));
  if (url.pathname === tokens && method === "GET") {
    const listed: RestRepoTokens = { items: held(), limit: TOKEN_LIMIT };
    return signedIn ? { status: 200, body: listed } : signInRequired();
  }
  if (url.pathname === tokens && method === "POST") {
    if (!signedIn) {
      return signInRequired();
    }
    const request = restRepoTokenRequestSchema.safeParse(body);
    const label = request.success ? request.data.label.trim() : "";
    if (
      !request.success ||
      label.length === 0 ||
      label.length > REPO_TOKEN_MAX_LABEL_LENGTH ||
      (request.data.expiresInDays !== null &&
        (request.data.expiresInDays < 1 || request.data.expiresInDays > REPO_TOKEN_MAX_DAYS))
    ) {
      return problem(400, "token.invalid", "A token needs a repository, a name and a lifetime.");
    }
    const repository = myRepositoriesBody()
      .installations.flatMap((installation) => installation.repositories)
      .find((candidate) => candidate.address === request.data.address);
    if (repository === undefined) {
      return problem(404, "mount.repo_not_found", "Nothing was found at this address.");
    }
    if (repository.visibility === "public") {
      return problem(400, "token.public_repository", "A public repository needs no token.");
    }
    if (held().length >= TOKEN_LIMIT) {
      return problem(409, "token.limit", "An account holds a limited number of tokens.");
    }
    const number = String(madeTokens.length + 1).padStart(12, "0");
    const item = {
      id: `55555555-5555-4555-8555-${number}`,
      address: repository.address,
      label,
      createdAt: new Date(now).toISOString(),
      expiresAt:
        request.data.expiresInDays === null
          ? null
          : new Date(now + request.data.expiresInDays * 86_400_000).toISOString(),
      lastUsedAt: null,
    };
    madeTokens.unshift(item);
    // Not a secret: the fixture server reads nothing with it.
    const made: RestNewRepoToken = { token: `${REPO_TOKEN_PREFIX}fixture-${number}`, item };
    return { status: 201, body: made };
  }
  if (url.pathname.startsWith(`${tokens}/`) && method === "DELETE") {
    if (!signedIn) {
      return signInRequired();
    }
    const id = decodeURIComponent(url.pathname.slice(tokens.length + 1));
    if (!held().some((token) => token.id === id)) {
      return problem(404, "token.not_found", "No such token.");
    }
    removedTokens.add(id);
    return { status: 200, body: { id, removed: true } };
  }
  return undefined;
}

/**
 * The fixture person's auto-connect (ADR-0153): listing, making, turning on and off, removing,
 * and the issuers each trusts. An issuer whose URL says `unreadable` cannot be read, so the
 * page's refusal can be seen.
 */
function autoConnectAnswer(
  url: URL,
  method: string,
  now: number,
  body: unknown,
): FixtureAnswer | undefined {
  const route = `${REST_ROUTES.me}/auto-connect`;
  if (url.pathname !== route && !url.pathname.startsWith(`${route}/`)) {
    return undefined;
  }
  if (!signedIn) {
    return signInRequired();
  }
  const at = new Date(now).toISOString();
  const answer = (item: RestAutoConnects["items"][number], status = 200): FixtureAnswer => {
    const value: RestAutoConnectItem = { item };
    return { status, body: value };
  };
  if (url.pathname === route && method === "GET") {
    const listed: RestAutoConnects = {
      items: autoConnects,
      limit: AUTO_CONNECT_LIMIT,
      issuerLimit: AUTO_CONNECT_ISSUER_LIMIT,
    };
    return { status: 200, body: listed };
  }
  if (url.pathname === route && method === "POST") {
    const request = restAutoConnectRequestSchema.safeParse(body);
    const address = request.success ? parseAddress(request.data.address) : undefined;
    if (address === undefined || !address.ok) {
      return problem(400, "auto_connect.invalid", "Auto-connect needs a repository.");
    }
    if (address.value.ref !== undefined || address.value.path !== ROOT_PATH) {
      return problem(400, "auto_connect.not_a_repository", "Name the repository alone.");
    }
    const repository = myRepositoriesBody()
      .installations.flatMap((installation) => installation.repositories)
      .find((candidate) => candidate.address === formatAddress(address.value));
    if (repository === undefined) {
      return problem(404, "mount.repo_not_found", "Nothing was found at this address.");
    }
    if (repository.visibility === "public") {
      return problem(400, "auto_connect.public_repository", "A public repository needs none.");
    }
    const existing = autoConnects.find((grant) => grant.address === repository.address);
    if (existing !== undefined) {
      return answer(existing);
    }
    if (autoConnects.length >= AUTO_CONNECT_LIMIT) {
      return problem(409, "auto_connect.limit", "An account allows a limited number.");
    }
    autoConnectsMade += 1;
    const number = String(autoConnectsMade).padStart(12, "0");
    const item = {
      id: `99999999-9999-4999-8999-${number}`,
      address: repository.address,
      tenant: `aaaaaaaa-aaaa-4aaa-8aaa-${number}`,
      enabled: false,
      createdAt: at,
      lastUsedAt: null,
      issuers: [],
    };
    autoConnects.unshift(item);
    return answer(item, 201);
  }
  const [id, part, issuerId, ...rest] = url.pathname
    .slice(route.length + 1)
    .split("/")
    .map((segment) => decodeURIComponent(segment));
  const index = autoConnects.findIndex((grant) => grant.id === id);
  const grant = autoConnects[index];
  if (grant === undefined || rest.length > 0) {
    return problem(404, "auto_connect.not_found", "No such auto-connect.");
  }
  if (part === undefined && method === "PATCH") {
    const change = restAutoConnectChangeSchema.safeParse(body);
    if (!change.success) {
      return problem(400, "auto_connect.invalid", "Say whether it is enabled.");
    }
    const changed = { ...grant, enabled: change.data.enabled };
    autoConnects[index] = changed;
    return answer(changed);
  }
  if (part === undefined && method === "DELETE") {
    autoConnects.splice(index, 1);
    return { status: 200, body: { id: grant.id, removed: true } };
  }
  if (part === "issuers" && issuerId === undefined && method === "POST") {
    const request = restAutoConnectIssuerRequestSchema.safeParse(body);
    const issuer = request.success ? request.data.issuer.trim() : "";
    const tenant = request.success ? (request.data.tenant?.trim() ?? "") : "";
    if (!issuer.startsWith("https://") || issuer.includes("?") || issuer.includes("#")) {
      return problem(400, "auto_connect.invalid_issuer", "An issuer is an https URL.");
    }
    if (issuer.includes("unreadable")) {
      return problem(400, "auto_connect.issuer_unreadable", "The issuer cannot be used.");
    }
    if (grant.issuers.some((trusted) => trusted.issuer === issuer)) {
      return answer(grant);
    }
    if (grant.issuers.length >= AUTO_CONNECT_ISSUER_LIMIT) {
      return problem(409, "auto_connect.issuer_limit", "No room for another issuer.");
    }
    const added = {
      ...grant,
      issuers: [
        ...grant.issuers,
        {
          id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(grant.issuers.length + 1).padStart(12, "0")}`,
          issuer,
          tenant: tenant === "" ? null : tenant,
          createdAt: at,
        },
      ],
    };
    autoConnects[index] = added;
    return answer(added, 201);
  }
  if (part === "issuers" && issuerId !== undefined && method === "DELETE") {
    if (!grant.issuers.some((trusted) => trusted.id === issuerId)) {
      return problem(404, "auto_connect.issuer_not_found", "No such issuer.");
    }
    const removed = {
      ...grant,
      issuers: grant.issuers.filter((trusted) => trusted.id !== issuerId),
    };
    autoConnects[index] = removed;
    return answer(removed);
  }
  return problem(404, "auto_connect.not_found", "No such auto-connect.");
}

/** How long a fixture connection waits for the person, as the server's does. */
const CONNECT_TTL_MS = 15 * 60_000;
/** How long ago a command of the fixtures asked, so that its page reads as one still waiting. */
const CONNECT_ASKED_AGO_MS = 2 * 60_000;
/** A request of which nothing is known but that it was made. */
const UNKNOWN_ORIGIN: Pick<RestConnectView, "from" | "command" | "sameAddress"> = {
  from: { address: null, country: null, region: null, city: null },
  command: null,
  sameAddress: null,
};
/** The letters a fixture code is spelled from, as the server spells one. */
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** What asks under a code the fixture knows, or one a command began here; nothing once declined or expired. */
function connectionOf(code: string, now: number) {
  if (decidedConnections.get(code) === "denied") {
    return undefined;
  }
  const started = startedConnections.get(code);
  if (started !== undefined) {
    return started.expiresAt > now
      ? {
          ...started,
          origin: UNKNOWN_ORIGIN,
          unknown: false,
          approved: decidedConnections.get(code) === "approved",
        }
      : undefined;
  }
  const fixture = FIXTURE_CONNECTIONS[code];
  return fixture === undefined
    ? undefined
    : {
        agent: fixture.agent,
        address: fixture.address,
        createdAt: now - CONNECT_ASKED_AGO_MS,
        expiresAt: now - CONNECT_ASKED_AGO_MS + CONNECT_TTL_MS,
        origin: fixture.origin ?? UNKNOWN_ORIGIN,
        unknown: fixture.unknown === true,
        approved: fixture.approved === true || decidedConnections.get(code) === "approved",
      };
}

/** A command connecting with a code the fixture person approves (ADR-0059). */
function connectAnswer(
  url: URL,
  method: string,
  now: number,
  body: unknown,
): FixtureAnswer | undefined {
  const base = REST_ROUTES.connect;
  const notFound = () =>
    problem(404, "connect.not_found", "No command is waiting under this code, or its time is up.");
  if (url.pathname === base && method === "POST") {
    const request = restConnectRequestSchema.safeParse(body);
    const address = request.success ? parseAddress(request.data.address) : undefined;
    const agent = request.success ? request.data.agent.trim() : "";
    if (!request.success || address === undefined || !address.ok || agent.length === 0) {
      return problem(
        400,
        "connect.invalid",
        "A connection names a repository and what the command calls itself.",
      );
    }
    connectionsStarted += 1;
    // Spelled from the alphabet, so that the page reads it back as a code.
    const letters = String(connectionsStarted)
      .padStart(4, "0")
      .split("")
      .map((digit) => CODE_LETTERS[Number(digit)] ?? "A")
      .join("");
    const code = `FXTR-${letters}`;
    const secret = `scdn_cx_fixture-${connectionsStarted}`;
    const expiresAt = now + CONNECT_TTL_MS;
    startedConnections.set(code, {
      secret,
      address: formatAddress(address.value),
      agent,
      createdAt: now,
      expiresAt,
    });
    const started: RestConnectStarted = {
      code,
      url: `${url.origin}/connect/${code}`,
      secret,
      expiresAt: new Date(expiresAt).toISOString(),
      intervalSeconds: 5,
    };
    return { status: 201, body: started };
  }
  if (url.pathname === `${base}/claim` && method === "POST") {
    const claim = restConnectClaimSchema.safeParse(body);
    if (!claim.success) {
      return problem(400, "connect.invalid", "A claim carries the secret the command was given.");
    }
    const entry = [...startedConnections.entries()].find(
      ([, started]) => started.secret === claim.data.secret,
    );
    const live = entry === undefined ? undefined : connectionOf(entry[0], now);
    if (entry === undefined || live === undefined) {
      return notFound();
    }
    const [code, started] = entry;
    if (!live.approved) {
      const pending: RestConnectClaimed = {
        status: "pending",
        expiresAt: new Date(started.expiresAt).toISOString(),
      };
      return { status: 200, body: pending };
    }
    startedConnections.delete(code);
    decidedConnections.delete(code);
    const number = String(madeTokens.length + 1).padStart(12, "0");
    const item = {
      id: `66666666-6666-4666-8666-${number}`,
      address: started.address,
      label: started.agent,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + REPO_TOKEN_DEFAULT_DAYS * 86_400_000).toISOString(),
      lastUsedAt: null,
    };
    madeTokens.unshift(item);
    // Not a secret: the fixture server reads nothing with it.
    const connected: RestConnectClaimed = {
      status: "connected",
      token: `${REPO_TOKEN_PREFIX}fixture-connected-${number}`,
      item,
    };
    return { status: 200, body: connected };
  }
  if (!url.pathname.startsWith(`${base}/`)) {
    return undefined;
  }
  const segments = url.pathname.slice(base.length + 1).split("/");
  const code = parseConnectCode(decodeURIComponent(segments[0] ?? ""));
  const asked = code === undefined ? undefined : connectionOf(code, now);
  if (segments.length === 1 && method === "GET") {
    if (!signedIn) {
      return signInRequired();
    }
    if (code === undefined || asked === undefined) {
      return notFound();
    }
    const address = parseAddress(asked.address);
    const key = address.ok ? `${address.value.owner}/${address.value.repo}` : "";
    const view: RestConnectView = {
      code,
      agent: asked.agent,
      address: asked.address,
      may: "read",
      createdAt: new Date(asked.createdAt).toISOString(),
      expiresAt: new Date(asked.expiresAt).toISOString(),
      ...asked.origin,
      approved: asked.approved,
      user: FIXTURE_USER,
      visible: asked.unknown ? null : FIXTURE_REPOSITORIES[key] !== undefined,
      installUrl: FIXTURE_INSTALL_URL,
    };
    return { status: 200, body: view };
  }
  if (segments.length === 2 && segments[1] === "decision" && method === "POST") {
    if (!signedIn) {
      return signInRequired();
    }
    const decision = restConnectDecisionSchema.safeParse(body);
    if (!decision.success) {
      return problem(400, "connect.invalid", "The answer is not readable.");
    }
    if (code === undefined || asked === undefined || asked.approved) {
      return notFound();
    }
    if (!decision.data.approve) {
      decidedConnections.set(code, "denied");
      const denied: RestConnectDecided = { status: "denied" };
      return { status: 200, body: denied };
    }
    if (asked.unknown) {
      return problem(
        503,
        "mount.unavailable",
        "The git host could not be asked. Try again in a moment.",
      );
    }
    const address = parseAddress(asked.address);
    const repository = address.ok
      ? FIXTURE_REPOSITORIES[`${address.value.owner}/${address.value.repo}`]
      : undefined;
    if (repository === undefined) {
      return problem(404, "mount.repo_not_found", "Nothing was found at this address.");
    }
    if (repository.private !== true) {
      decidedConnections.set(code, "denied");
      return problem(400, "token.public_repository", "A public repository needs no token.");
    }
    decidedConnections.set(code, "approved");
    const approved: RestConnectDecided = { status: "approved" };
    return { status: 200, body: approved };
  }
  return undefined;
}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** What the list says of a fixture session, with its times counted back from now. */
function sessionFacts(session: FixtureSession, now: number) {
  const { signedInAgo, lastSeenAgo, ended: _ended, ...facts } = session;
  return {
    ...facts,
    createdAt: new Date(now - signedInAgo * MINUTE_MS).toISOString(),
    lastSeenAt: new Date(now - lastSeenAgo * MINUTE_MS).toISOString(),
  };
}

/** The fixture person's sessions as they stand: the first that lives is the one that asks. */
function sessionsBody(now: number): RestSessions {
  const live = FIXTURE_SESSIONS.filter(
    (session) => session.ended === undefined && !endedSessions.has(session.id),
  );
  const past = FIXTURE_SESSIONS.flatMap((session) => {
    const since = endedSessions.get(session.id);
    const ended =
      since ??
      (session.ended === undefined
        ? undefined
        : { at: now - session.ended.ago * MINUTE_MS, by: session.ended.by });
    return ended === undefined ? [] : [{ session, ended }];
  }).sort((one, other) => other.ended.at - one.ended.at);
  return {
    items: live.map((session, index) => ({
      ...sessionFacts(session, now),
      current: index === 0,
      expiresAt: new Date(
        now - session.lastSeenAgo * MINUTE_MS + FIXTURE_SESSION_IDLE_DAYS * DAY_MS,
      ).toISOString(),
    })),
    past: past.map(({ session, ended }) => ({
      ...sessionFacts(session, now),
      endedAt: new Date(ended.at).toISOString(),
      endedBy: ended.by,
    })),
    idleDays: FIXTURE_SESSION_IDLE_DAYS,
    historyDays: FIXTURE_SESSION_HISTORY_DAYS,
  };
}

/** The fixture person's sessions (ADR-0166): listed, ended one at a time, or all but this one. */
function sessionsAnswer(url: URL, method: string, now: number): FixtureAnswer | undefined {
  const base = `${REST_ROUTES.me}/sessions`;
  if (url.pathname !== base && !url.pathname.startsWith(`${base}/`)) {
    return undefined;
  }
  if (!signedIn) {
    return signInRequired();
  }
  if (url.pathname === base) {
    return { status: 200, body: sessionsBody(now) };
  }
  if (method !== "DELETE") {
    return undefined;
  }
  const { items } = sessionsBody(now);
  const id = decodeURIComponent(url.pathname.slice(base.length + 1));
  if (id === "others") {
    const others = items.filter((item) => !item.current);
    for (const other of others) {
      endedSessions.set(other.id, { at: now, by: "ended" });
    }
    const body: RestSessionsEnded = { ended: others.length };
    return { status: 200, body };
  }
  const found = items.find((item) => item.id === id);
  if (found === undefined) {
    return problem(404, "session.not_found", "No such session.");
  }
  endedSessions.set(id, { at: now, by: "ended" });
  if (found.current) {
    // The browser that asked ended its own session: nobody is signed in here any more.
    signedIn = false;
  }
  return { status: 200, body: { id, ended: true } };
}

function accountAnswer(
  url: URL,
  method: string,
  now: number,
  body: unknown,
): FixtureAnswer | undefined {
  if (url.pathname === AUTH_ROUTES.login) {
    // No git host to ask: the fixture person is signed in, and goes back to where they were.
    signedIn = true;
    const wanted = url.searchParams.get(RETURN_TO_PARAM) ?? "/";
    const local = wanted.startsWith("/") && !wanted.startsWith("//") && !wanted.includes("\\");
    return { status: 302, body: undefined, location: local ? wanted : "/" };
  }
  if (url.pathname === AUTH_ROUTES.logout && method === "POST") {
    signedIn = false;
    return { status: 204, body: undefined };
  }
  if (url.pathname === REST_ROUTES.me) {
    const body: RestMe = { user: signedIn ? FIXTURE_USER : null };
    return { status: 200, body };
  }
  if (url.pathname === `${REST_ROUTES.me}/repositories`) {
    return signedIn ? { status: 200, body: myRepositoriesBody() } : signInRequired();
  }
  const sessions = sessionsAnswer(url, method, now);
  if (sessions !== undefined) {
    return sessions;
  }
  const grants = `${REST_ROUTES.me}/grants`;
  if (url.pathname === grants) {
    const body: RestGrants = {
      items: FIXTURE_GRANTS.filter((grant) => !removedGrants.has(grant.id)),
    };
    return signedIn ? { status: 200, body } : signInRequired();
  }
  if (url.pathname.startsWith(`${grants}/`) && method === "DELETE") {
    if (!signedIn) {
      return signInRequired();
    }
    const id = decodeURIComponent(url.pathname.slice(grants.length + 1));
    if (removedGrants.has(id) || !FIXTURE_GRANTS.some((grant) => grant.id === id)) {
      return problem(404, "grant.not_found", "No such grant.");
    }
    removedGrants.add(id);
    return { status: 200, body: { id, removed: true } };
  }
  // What the person may ask of a repository's index: the fixture person administers Acme's
  // repositories and nobody else's, as the server would learn from the host.
  const index = `${REST_ROUTES.me}/index`;
  if (url.pathname.startsWith(`${index}/`)) {
    if (!signedIn) {
      return signInRequired();
    }
    const parsed = parseAddress(url.pathname.slice(index.length));
    if (!parsed.ok) {
      return problem(400, `address.${parsed.error.code}`, parsed.error.message);
    }
    if (parsed.value.path !== "") {
      return problem(400, "index.not_a_repository", "A repository is indexed whole.");
    }
    const resolved = resolve(parsed.value);
    if ("status" in resolved) {
      return resolved;
    }
    const administers = resolved.repository.owner.toLowerCase() === "acme";
    if (method === "GET") {
      const answer: RestMyIndex = { administers };
      return { status: 200, body: answer };
    }
    if (method === "POST") {
      if (!administers) {
        return problem(403, "index.not_administrator", "Only an administrator may ask.");
      }
      const queued = !designated.has(resolved.key);
      designated.add(resolved.key);
      const answer: RestIndexNow = { queued };
      return { status: 202, body: answer };
    }
  }
  const tokens = tokensAnswer(url, method, now, body);
  if (tokens !== undefined) {
    return tokens;
  }
  const autoConnect = autoConnectAnswer(url, method, now, body);
  if (autoConnect !== undefined) {
    return autoConnect;
  }
  if (url.pathname === REST_ROUTES.authorization) {
    return authorizationAnswer(url.searchParams);
  }
  if (url.pathname === REST_ROUTES.decision && method === "POST") {
    // There is no app to go back to, so either answer comes back to the list of states.
    return signedIn ? { status: 200, body: { redirect: STATES_PAGE } } : signInRequired();
  }
  return connectAnswer(url, method, now, body);
}

/**
 * Answers a REST request from fixtures, and the fixture sign-in. `body` is what the request
 * carried, parsed, for the few that carry something. `undefined` when the URL is neither.
 */
export function handleFixtureRequest(
  url: URL,
  now: number = Date.now(),
  method = "GET",
  body?: unknown,
): FixtureAnswer | undefined {
  const account = accountAnswer(url, method, now, body);
  if (account !== undefined) {
    return account;
  }
  if (url.pathname === REST_ROUTES.featured) {
    return { status: 200, body: featuredBody(now) };
  }
  if (url.pathname === REST_ROUTES.packs) {
    // No directory of packs here: what a deployment without one answers everyone (ADR-0168).
    const body: RestPacks = { items: [], nextCursor: null };
    return { status: 200, body };
  }
  if (url.pathname.startsWith(`${REST_ROUTES.owners}/`)) {
    return ownerAnswer(url.pathname.slice(REST_ROUTES.owners.length), url.searchParams, now);
  }
  if (url.pathname === REST_ROUTES.showcase) {
    // No operator's showcase: the pages show the build's own, which is what is designed here.
    const body: RestShowcase = { items: [], organizations: [] };
    return { status: 200, body };
  }
  if (url.pathname === REST_ROUTES.search) {
    return searchAnswer(url.searchParams, now);
  }
  if (url.pathname.startsWith(`${REST_ROUTES.legal}/`)) {
    const kind = url.pathname.slice(REST_ROUTES.legal.length + 1);
    const document = isLegalDocumentKind(kind) ? FIXTURE_LEGAL[kind] : undefined;
    return document === undefined
      ? problem(404, "legal.not_found", "This page has not been written.")
      : { status: 200, body: document };
  }
  const operation = (["mounts", "browse", "find", "skills", "files"] as const).find((name) =>
    url.pathname.startsWith(`${REST_ROUTES[name]}/`),
  );
  if (operation === undefined) {
    return url.pathname.startsWith("/api/")
      ? problem(404, "not_found", "There is nothing at this path.")
      : undefined;
  }

  const parsed = parseAddress(url.pathname.slice(REST_ROUTES[operation].length));
  if (!parsed.ok) {
    return problem(400, `address.${parsed.error.code}`, parsed.error.message);
  }
  const address = parsed.value;
  const resolved = resolve(address);
  if ("status" in resolved) {
    return resolved;
  }
  const { key, repository } = resolved;

  if (operation === "mounts") {
    return { status: 200, body: mountBody(address, key, repository, now) };
  }
  if (operation === "files") {
    const state = stateOf(key, repository, now);
    if (state !== "ready") {
      return problem(
        503,
        `index.${state}`,
        "The publication policy is not ready. Try again later.",
      );
    }
    return fileAnswer(address, repository, url.searchParams);
  }
  const state = stateOf(key, repository, now);
  if (state !== "ready") {
    return {
      status: 200,
      body:
        state === "indexing"
          ? { status: "indexing" }
          : { status: "failed", errorCode: "git_host.transient" },
    };
  }
  if (operation === "browse") {
    return { status: 200, body: browseBody(address, repository, url.searchParams) };
  }
  if (operation === "find") {
    return { status: 200, body: findBody(address, repository, url.searchParams) };
  }
  const name = url.searchParams.get("path") ?? url.searchParams.get("name");
  return name === null || name === ""
    ? problem(400, "request.invalid", "Missing or malformed query parameters: name.")
    : skillAnswer(address, repository, name, url.searchParams.get("cursor"));
}
