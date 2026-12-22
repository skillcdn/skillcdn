import {
  McpServer,
  type McpServerOptions,
  ProtocolError,
  ProtocolErrorCode,
} from "@modelcontextprotocol/server";
import {
  browseTool,
  type CatalogState,
  type Clock,
  catalogDescription,
  compactSummary,
  describeLicense,
  describeSource,
  formatAddress,
  GitHostError,
  getSkillInputSchema,
  getSkillTool,
  ICON_ROUTE,
  ICON_SIZE,
  INDEXING_NOTICE,
  type IndexedFile,
  type IndexNotReady,
  MAX_OUTLINE_HEADINGS,
  MCP_BROWSE_DEFAULT_LIMIT,
  MCP_SEARCH_DEFAULT_LIMIT,
  RequestLimitedError,
  readFileTool,
  renderDiagnostics,
  renderInstructions,
  searchTool,
} from "@skillcdn/core";
import { type Reader, ReaderInputError } from "@skillcdn/reader";
import * as z from "zod";
import { PINNED_TTL_MS, type ServedMount, sourceAccess } from "./mount.js";
import {
  browseReply,
  fileReply,
  fitsReply,
  problem,
  reply,
  searchReply,
  skillReply,
  type ToolReply,
} from "./replies.js";

// The MCP surface of a mount (docs/specs/tools.md): the four tools, the prompt, and the skills
// extension, over the reader. One server instance per connection or request, bound to one
// mount; what a deployment counts of its use arrives through hooks, which the command serving
// a directory leaves out.

/** What is logged of a failure: the fields a structured logger takes, and a message. */
export interface ServeLogger {
  warn(fields: Record<string, unknown>, message: string): void;
  error(fields: Record<string, unknown>, message: string): void;
}

/** What a deployment counts of what an agent does; every hook is optional. */
export interface UsageHooks<M extends ServedMount> {
  /** A connection to the mount was opened (the earlier protocol revisions say so once). */
  readonly connection?: ((mount: M) => void) | undefined;
  /** A tool or an extension method was called. */
  readonly call?: ((mount: M, subject: string) => void) | undefined;
  /** A skill at `directory` was loaded, through a tool or the extension. */
  readonly skillLoad?: ((mount: M, directory: string) => void) | undefined;
  /** A file at `path` was read, through a tool or the extension. */
  readonly fileRead?: ((mount: M, path: string) => void) | undefined;
  /** The client named itself, or did not, from the request's address. */
  readonly client?:
    | ((mount: M, clientAddress: string | undefined, app: string | undefined) => void)
    | undefined;
}

export interface ToolDependencies<M extends ServedMount> {
  readonly reader: Reader<M>;
  readonly clock: Clock;
  readonly logger: ServeLogger;
  /** How long a read waits for an index that is being built. */
  readonly indexWaitMs: number;
  readonly hooks?: UsageHooks<M> | undefined;
  /** What the server calls itself and which version it is. */
  readonly server: { readonly name: string; readonly version: string };
  /**
   * How long a client of the current protocol revision may keep what the software offers, in
   * whole milliseconds: the lists of the tools and the prompts for that long, and
   * `server/discover` for no longer than that, nor than what it says of the commit holds
   * (docs/specs/tools.md). A deployment gives `SURFACE_TTL_MS`; left out, the three say to keep
   * nothing, which is what a server of a machine's own says.
   */
  readonly surfaceTtlMs?: number | undefined;
}

export interface ToolRequest {
  /**
   * The origin the request came to, where the server's page and icon are; left out for a
   * server with no origin, as over stdio, which then names neither.
   */
  readonly origin?: string | undefined;
  /** The client's network address, as resolved behind trusted proxies; counted, never kept. */
  readonly clientAddress?: string | undefined;
}

/**
 * What a tool says of itself beside its contract. Every tool of the server reads and changes
 * nothing, asking it twice is asking once, and it reaches nothing beyond the packs the server
 * holds. All four hints are stated, `destructiveHint` too, which the protocol reads only beside
 * a tool that writes: left out it means `true`, and the directories that list MCP servers want
 * it said of every tool. The title is said here as well: a client of the revision in which a
 * tool had no title of its own reads it among the annotations, and so may such a directory
 * (docs/specs/tools.md).
 */
export function annotationsOf(tool: { readonly title: string }) {
  return {
    title: tool.title,
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  };
}

/** The MCP skills extension this server implements (ADR-0024). */
export const SKILLS_EXTENSION = "io.modelcontextprotocol/skills";
/** How long a client may keep an answer given while the commit is still being indexed. */
const INDEXING_TTL_MS = 5_000;

function notReady(outcome: IndexNotReady): ToolReply {
  return outcome.status === "indexing"
    ? reply(INDEXING_NOTICE)
    : problem(`This commit could not be indexed (${outcome.errorCode}). Try again later.`);
}

/** The cache fields every list and read result of the current protocol revision carries. */
function cacheHint(
  mount: ServedMount,
  now: Date,
): { ttlMs: number; cacheScope: "public" | "private" } {
  const ttlMs =
    mount.trustedUntil === undefined
      ? PINNED_TTL_MS
      : Math.max(0, mount.trustedUntil.getTime() - now.getTime());
  return { ttlMs, cacheScope: mount.visibility === "public" ? "public" : "private" };
}

/**
 * The cache fields of the three answers the SDK builds itself (ADR-0127). The lists of the
 * tools and the prompts are the same for every mount and change only with the software, so they
 * are kept for `surfaceTtlMs`. `server/discover` says what the software offers and introduces
 * the commit as well, so it is kept no longer than the lists nor than a list of the extension,
 * and as briefly as an empty one while the commit is not indexed or another index answers in
 * its place (ADR-0068): what it says is about to change. Whose the answers are follows the
 * repository in all three: that a private address answered at all is one person's to know.
 */
function surfaceHints(
  mount: ServedMount,
  catalog: CatalogState,
  now: Date,
  surfaceTtlMs: number,
): NonNullable<McpServerOptions["cacheHints"]> {
  const { ttlMs, cacheScope } = cacheHint(mount, now);
  const settled = catalog.status === "ready" && catalog.catalog.mount.newest === undefined;
  const commitTtlMs = settled ? ttlMs : Math.min(ttlMs, INDEXING_TTL_MS);
  const lists = { ttlMs: surfaceTtlMs, cacheScope };
  return {
    "tools/list": lists,
    "prompts/list": lists,
    "server/discover": { ttlMs: Math.min(commitTtlMs, surfaceTtlMs), cacheScope },
  };
}

/**
 * What was read, for the statistics: a skill's document counts as a load of the skill
 * whichever way it was asked for, and any other file as a read of its path.
 */
export function recordRead<M extends ServedMount>(
  hooks: UsageHooks<M>,
  mount: M,
  indexed: IndexedFile,
): void {
  if (indexed.kind === "skill") {
    hooks.skillLoad?.(mount, indexed.skillDir ?? "");
  } else {
    hooks.fileRead?.(mount, indexed.path);
  }
}

/** One fixed, stateless tool surface for every mount, independent of its skill count. */
export async function createMountServer<M extends ServedMount>(
  mount: M,
  dependencies: ToolDependencies<M>,
  request: ToolRequest = {},
): Promise<McpServer> {
  const { reader, clock, indexWaitMs, logger } = dependencies;
  const hooks = dependencies.hooks ?? {};
  // A client past what it may ask in a time (a deployment's limit) still gets a server: it
  // describes the mount as one not indexed yet, and its tools say when to ask again.
  const catalog = await reader.catalog(mount).catch((error: unknown): CatalogState => {
    if (!(error instanceof RequestLimitedError)) {
      throw error;
    }
    return {
      status: "indexing",
      mount: reader.summary(mount, undefined),
      ...(mount.description === undefined ? {} : { description: mount.description }),
    };
  });
  const manifest = catalog.status === "ready" ? catalog.catalog.manifest : undefined;
  const address = formatAddress(mount.address);
  const server = new McpServer(
    {
      name: dependencies.server.name,
      version: dependencies.server.version,
      title:
        manifest?.name ??
        `${mount.repository}${mount.address.path ? `/${mount.address.path}` : ""}`,
      description: compactSummary(
        (catalog.status === "ready" ? catalogDescription(catalog.catalog) : undefined) ??
          mount.description ??
          `Skills and documents from ${mount.repository}.`,
        360,
      ),
      ...(request.origin === undefined
        ? {}
        : {
            websiteUrl: `${request.origin}${address}`,
            // The owner's picture, served from this origin at `ICON_ROUTE` (specs/tools.md): a
            // client fetches a server's icon from the server's own origin and from nowhere else.
            icons: [
              {
                src: `${request.origin}${ICON_ROUTE}${address}`,
                sizes: [`${ICON_SIZE}x${ICON_SIZE}`],
              },
            ],
          }),
    },
    {
      // The surface of a mount never changes within a connection, so no client needs to
      // subscribe to list changes; the SDK would advertise them otherwise.
      capabilities: {
        prompts: { listChanged: false },
        tools: { listChanged: false },
        resources: { listChanged: false },
        extensions: { [SKILLS_EXTENSION]: { directoryRead: true } },
      },
      instructions: renderInstructions(catalog),
      cacheHints: surfaceHints(mount, catalog, clock.now(), dependencies.surfaceTtlMs ?? 0),
    },
  );
  // Who used the repository: the client at the request's address, through the app it names in
  // its handshake (the earlier revisions) or in every request (the current one). The SDK gives
  // the name either way; what it gives for a request of the earlier revisions after the
  // handshake is nothing, which the recorder takes as "not said".
  const noteClient = (): void =>
    hooks.client?.(mount, request.clientAddress, server.server.getClientVersion()?.name);
  server.server.oninitialized = () => {
    hooks.connection?.(mount);
    noteClient();
  };
  const record = (subject: string): void => {
    hooks.call?.(mount, subject);
    noteClient();
  };
  const countRead = (indexed: IndexedFile): void => recordRead(hooks, mount, indexed);
  const guarded =
    <Input>(tool: string, handler: (input: Input) => Promise<ToolReply>) =>
    async (input: Input): Promise<ToolReply> => {
      record(tool);
      try {
        const result = await handler(input);
        return fitsReply(result)
          ? result
          : problem(
              "This result exceeds the context budget. Use a narrower folder or read an exact source file.",
            );
      } catch (error) {
        if (error instanceof ReaderInputError) return problem(error.message);
        if (error instanceof RequestLimitedError) return problem(error.message);
        if (error instanceof GitHostError && error.kind === "rate_limited")
          return problem("The git host is rate limiting requests. Try again later.");
        logger.error({ err: error, tool }, "tool call failed");
        return problem("The tool failed on the server side. Try again later.");
      }
    };
  server.registerTool(
    browseTool.name,
    { ...browseTool, annotations: annotationsOf(browseTool) },
    guarded(browseTool.name, async (input) => {
      const answer = await reader.browse(
        mount,
        {
          ...input,
          limit: input.limit ?? MCP_BROWSE_DEFAULT_LIMIT,
          // An outline page holds as many headings as the response budget takes, unless the call
          // names a limit: a model gets the headings of a file in one call, or a few.
          headings: input.limit ?? MAX_OUTLINE_HEADINGS,
        },
        indexWaitMs,
        (result) => fitsReply(browseReply(result)),
      );
      return answer.status === "ready" ? browseReply(answer.result) : notReady(answer);
    }),
  );
  server.registerTool(
    searchTool.name,
    { ...searchTool, annotations: annotationsOf(searchTool) },
    guarded(searchTool.name, async (input) => {
      const answer = await reader.find(
        mount,
        { ...input, limit: input.limit ?? MCP_SEARCH_DEFAULT_LIMIT },
        indexWaitMs,
        (result) => fitsReply(searchReply(result)),
      );
      return answer.status === "ready" ? searchReply(answer.result) : notReady(answer);
    }),
  );
  const loadSkill = guarded<{ path: string; cursor?: string }>(getSkillTool.name, async (input) => {
    const continuation = input.cursor !== undefined;
    const answer = await reader.skill(
      mount,
      input.path,
      indexWaitMs,
      input.cursor,
      true,
      (result) => fitsReply(skillReply(result, continuation)),
    );
    if (answer.status !== "ready") return notReady(answer);
    const { lookup } = answer;
    switch (lookup.kind) {
      case "found": {
        if (input.cursor === undefined) hooks.skillLoad?.(mount, lookup.skill.directory);
        return skillReply(lookup.skill, continuation);
      }
      case "not_found":
        return problem(
          `No skill at ${JSON.stringify(input.path)}. Use browse_repo or search_repo for its exact SKILL.md path.${lookup.available.length === 0 ? "" : ` Available: ${lookup.available.join(", ")}.`}\n${renderDiagnostics(lookup.diagnostics, true) ?? ""}`,
        );
      case "ambiguous":
        return problem("Use the exact SKILL.md path returned by browse_repo or search_repo.");
      case "unavailable":
        return problem("The skill's content is unavailable. Try again later.");
    }
  });
  server.registerTool(
    getSkillTool.name,
    { ...getSkillTool, annotations: annotationsOf(getSkillTool) },
    loadSkill,
  );
  server.registerTool(
    readFileTool.name,
    { ...readFileTool, annotations: annotationsOf(readFileTool) },
    guarded(readFileTool.name, async (input) => {
      const lookup = await reader.file(mount, input, (result) => fitsReply(fileReply(result)));
      switch (lookup.kind) {
        case "not_ready":
          return notReady(lookup.outcome);
        case "found":
          if (input.offset === undefined || input.offset === 0) countRead(lookup.indexed);
          return fileReply(lookup.file);
        case "directory":
          return problem(
            `This path is a folder. Call browse_repo with path ${JSON.stringify(lookup.directory.path)}.`,
          );
        case "invalid_path":
          return problem(
            `Invalid repository-root path: ${lookup.reason}. Use a path returned by browse_repo or search_repo.`,
          );
        case "not_found":
          return problem(
            `No readable file at ${lookup.path} in this mount. Use browse_repo, or load_skill for resolved references.${lookup.suggestions?.length ? ` Candidates: ${lookup.suggestions.join(", ")}.` : ""}`,
          );
        case "too_large":
          return problem(
            `${lookup.path} is too large to read here (${lookup.size} bytes; the limit is ${lookup.limit}). ${describeSource(sourceAccess(mount), lookup.sourceUrl)}`,
          );
        case "not_text":
          return problem(
            lookup.lfs === undefined
              ? `${lookup.path} is not a UTF-8 text file, which is all this tool carries. ${describeSource(sourceAccess(mount), lookup.sourceUrl)}`
              : `${lookup.path} is not readable here. ${describeSource(sourceAccess(mount), lookup.sourceUrl, lookup.lfs)}`,
          );
        case "not_served":
          return problem(
            `${lookup.path} is described, not served: its license (${describeLicense(lookup.license)}) allows SkillCDN to say that it exists, not to pass its content on. Read it at its source: ${lookup.sourceUrl}`,
          );
      }
    }),
  );
  server.registerPrompt(
    "use_skill",
    {
      title: "Use a skill",
      description:
        "Load one skill by its repository-root SKILL.md path. Continue load_skill if the context is paged.",
      argsSchema: { path: getSkillInputSchema.shape.path },
    },
    async ({ path }) => {
      const answer = await loadSkill({ path });
      return {
        messages: [
          {
            role: "user",
            content: { type: "text", text: answer.content[0]?.text ?? INDEXING_NOTICE },
          },
        ],
      };
    },
  );

  // The skills extension: the same index, served as skills and resources (ADR-0024). Every
  // answer carries the cache fields of the current revision; while the commit is being indexed,
  // the listing is empty and short-lived, and a read is a transient failure.
  const invalid = (message: string): ProtocolError =>
    new ProtocolError(ProtocolErrorCode.InvalidParams, message);
  const notIndexed = (outcome: IndexNotReady): ProtocolError =>
    new ProtocolError(
      ProtocolErrorCode.InternalError,
      outcome.status === "indexing"
        ? "The commit is being indexed; retry shortly."
        : `This commit could not be indexed (${outcome.errorCode}).`,
    );
  const served = async <Output>(method: string, work: () => Promise<Output>): Promise<Output> => {
    record(method);
    try {
      return await work();
    } catch (error) {
      if (error instanceof ReaderInputError) throw invalid(error.message);
      if (error instanceof ProtocolError) throw error;
      if (error instanceof RequestLimitedError)
        throw new ProtocolError(ProtocolErrorCode.InternalError, error.message);
      logger.error({ err: error, method }, "extension request failed");
      throw new ProtocolError(
        ProtocolErrorCode.InternalError,
        "The request failed on the server side.",
      );
    }
  };
  const cursor = z.string().max(4096).optional();
  const uri = z.string().min(1).max(2048);
  const listSkills = async (input: { cursor?: string | undefined }) => {
    // As the extension names them: every skill of the mount, or none where their names and
    // descriptions are more than a listing holds (ADR-0196). Each is answered by its URI below
    // either way, and the REST listing, which is for a program, names them all.
    const answer = await reader.listSkills(
      mount,
      { cursor: input.cursor, bounded: true },
      indexWaitMs,
    );
    if (answer.status !== "ready") {
      return { skills: [], nextCursor: undefined, ttlMs: INDEXING_TTL_MS };
    }
    // A page read from another commit's index while the newest is indexed (ADR-0068) is kept
    // as briefly as an empty one, so that the client asks again soon.
    return {
      skills: answer.result.skills,
      nextCursor: answer.result.nextCursor,
      ttlMs: answer.result.mount.newest === undefined ? undefined : INDEXING_TTL_MS,
    };
  };

  server.server.setRequestHandler(
    "skills/list",
    { params: z.object({ cursor }) },
    (params: { cursor?: string | undefined }) =>
      served("skills/list", async () => {
        const page = await listSkills(params);
        return {
          skills: page.skills,
          ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
          ...cacheHint(mount, clock.now()),
          ...(page.ttlMs === undefined ? {} : { ttlMs: page.ttlMs }),
        };
      }),
  );
  server.server.setRequestHandler(
    "skills/get",
    { params: z.object({ uri }) },
    (params: { uri: string }) =>
      served("skills/get", async () => {
        const answer = await reader.getSkill(mount, params.uri, indexWaitMs);
        if (answer.status !== "ready") throw notIndexed(answer);
        if (answer.skill === undefined) throw invalid(`No listed skill at ${params.uri}.`);
        hooks.skillLoad?.(mount, answer.directory ?? "");
        return { skill: answer.skill, ...cacheHint(mount, clock.now()) };
      }),
  );
  server.server.setRequestHandler(
    "resources/directory/read",
    { params: z.object({ uri, cursor }) },
    (params: { uri: string }) =>
      served("resources/directory/read", async () => {
        const answer = await reader.readDirectory(mount, params.uri, indexWaitMs);
        if (answer.status !== "ready") throw notIndexed(answer);
        if (answer.entries === undefined) throw invalid(`No directory at ${params.uri}.`);
        return {
          resources: answer.entries,
          ...cacheHint(mount, clock.now()),
        };
      }),
  );
  server.server.setRequestHandler("resources/list", (request) =>
    served("resources/list", async () => {
      const page = await listSkills({ cursor: request.params?.cursor });
      return {
        resources: page.skills.map((skill) => ({
          uri: skill.uri,
          name: typeof skill.frontmatter.name === "string" ? skill.frontmatter.name : skill.uri,
          mimeType: "text/markdown",
          ...(typeof skill.frontmatter.description === "string"
            ? { description: skill.frontmatter.description }
            : {}),
        })),
        ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
        ...cacheHint(mount, clock.now()),
        ...(page.ttlMs === undefined ? {} : { ttlMs: page.ttlMs }),
      };
    }),
  );
  server.server.setRequestHandler("resources/templates/list", async () => ({
    resourceTemplates: [],
    ...cacheHint(mount, clock.now()),
  }));
  server.server.setRequestHandler("resources/read", (request) =>
    served("resources/read", async () => {
      const answer = await reader.readResource(mount, request.params.uri, indexWaitMs);
      if (answer.status !== "ready") throw notIndexed(answer);
      if (answer.resource === undefined) throw invalid(`No served file at ${request.params.uri}.`);
      if (answer.indexed !== undefined) countRead(answer.indexed);
      const { uri: found, mimeType, text, blob } = answer.resource;
      const content =
        text !== undefined
          ? { uri: found, mimeType, text }
          : { uri: found, mimeType, blob: blob ?? "" };
      return { contents: [content], ...cacheHint(mount, clock.now()) };
    }),
  );
  return server;
}
