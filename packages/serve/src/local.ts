import type { Readable, Writable } from "node:stream";
import { serve as listen } from "@hono/node-server";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import {
  type Address,
  type Clock,
  formatAddress,
  type IndexNotReady,
  type MountOverview,
  mountBody,
  parseAddress,
  REST_ROUTES,
  type RepoPath,
  type RestMount,
  restPath,
} from "@skillcdn/core";
import type { Reader } from "@skillcdn/reader";
import { type Context, Hono } from "hono";
import type { ServedMount } from "./mount.js";
import { errorBody, type RawFile, registerAddressRoutes } from "./rest.js";
import { createMountServer, type ServeLogger, type ToolDependencies } from "./tools.js";

// A server of a machine's own (ADR-0053, ADR-0057): the mounts it was given, served as a
// deployment serves an address, over stdio to one client or over HTTP to any, with no
// authorization, since everything it serves is the person's own, and no page but a listing.

export interface LocalServerOptions<M extends ServedMount> {
  /** The mounts served, each at its address. */
  readonly mounts: readonly M[];
  readonly reader: Reader<M>;
  readonly clock: Clock;
  readonly logger: ServeLogger;
  readonly server: ToolDependencies<M>["server"];
  /**
   * The bytes of a file of a mount, as they are, for the `raw` route (ADR-0077): over HTTP a
   * file of this machine is sent from here, since its path means nothing to a client elsewhere.
   */
  readonly rawFile?: ((mount: M, path: RepoPath) => Promise<RawFile | undefined>) | undefined;
}

export interface LocalAppOptions<M extends ServedMount> extends LocalServerOptions<M> {
  /**
   * The host the app is listened on, as `listenOn` is given it. A request is answered when the
   * host it is addressed to is `localhost`, an IP address or this one; left out, the first two.
   */
  readonly host?: string | undefined;
}

/**
 * The name of the host an authority (`host` or `host:port`) addresses, as a URL writes it; nothing
 * when the authority is anything more, such as credentials or a path, or no host at all.
 */
function hostNameOf(authority: string): string | undefined {
  try {
    const url = new URL(`http://${authority}`);
    const written = authority.toLowerCase();
    return url.host === written || `${url.host}:80` === written ? url.hostname : undefined;
  } catch {
    return undefined;
  }
}

/** An IP address, as a URL writes one: four numbers, or anything in brackets. */
const isAddress = (name: string): boolean =>
  name.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(name);

/**
 * A mount as it is served over HTTP at `origin` (ADR-0077): where a result sends a reader for
 * the bytes of a file is this server's own route, which sends them as they are, in place of a
 * path on this machine, which only a client on this machine could open.
 */
export function mountServedAt<M extends ServedMount>(mount: M, origin: string): M {
  const raw = (path: RepoPath): string =>
    `${origin}${REST_ROUTES.raw}${formatAddress(mount.address)}?path=${encodeURIComponent(path)}`;
  const data = (kind: "rows" | "code", path: RepoPath): string =>
    `${origin}${restPath(kind, mount.address)}?path=${encodeURIComponent(path)}`;
  return { ...mount, sourceUrl: raw, rawUrl: raw, dataUrl: data };
}

/** The `mounts` body of a mount served from a machine: what names it, and no picture. */
export function localMountBody<M extends ServedMount>(
  mount: M,
  answer: IndexNotReady | { readonly status: "ready"; readonly overview: MountOverview },
): RestMount {
  const { address } = mount;
  return mountBody(
    {
      address,
      repository: {
        host: address.host,
        owner: address.owner,
        name: address.repo,
        defaultBranch: "",
        description: mount.description ?? null,
        avatar: "",
        visibility: mount.visibility,
      },
      commit: mount.commit,
      verified: mount.verified,
      image: () => null,
    },
    answer,
  );
}

/** The served mount an address names, or nothing: a ref or a path it does not have is nothing. */
export function mountOf<M extends ServedMount>(
  mounts: readonly M[],
  address: Address,
): M | undefined {
  return mounts.find(
    (mount) =>
      mount.address.host === address.host &&
      mount.address.owner === address.owner &&
      mount.address.repo === address.repo &&
      address.ref === undefined &&
      address.path === mount.address.path,
  );
}

const toolDependencies = <M extends ServedMount>(
  options: LocalServerOptions<M>,
): ToolDependencies<M> => ({
  reader: options.reader,
  clock: options.clock,
  logger: options.logger,
  indexWaitMs: 0,
  server: options.server,
});

/**
 * The HTTP app of a server of a machine's own: MCP at every mount's address, the REST routes of
 * the address, and a listing of the mounts at the root for whoever looks, at the app's own
 * address and to no page of another origin.
 */
export function createLocalApp<M extends ServedMount>(options: LocalAppOptions<M>): Hono {
  const app = new Hono();
  const { mounts, logger } = options;

  // What is served is the person's own, and any page open in a browser on the machine can send
  // a request to the port. A browser lets a page read only its own origin's answers, but a page
  // whose host name is made to resolve to this machine has the port as its own origin: so a
  // request for a host name other than localhost or the one listened on is refused, and so is a
  // request a page of another origin sent. A request with no origin, a command's or an MCP
  // client's, is answered. An IP address resolves to nothing else, so a request for one is too.
  const listened =
    options.host === undefined
      ? undefined
      : hostNameOf(
          options.host.includes(":") && !options.host.startsWith("[")
            ? `[${options.host}]`
            : options.host,
        );
  const addressedHere = (authority: string): boolean => {
    const name = hostNameOf(authority);
    return name !== undefined && (name === "localhost" || name === listened || isAddress(name));
  };
  app.use(async (c, next) => {
    const url = new URL(c.req.url);
    const host = c.req.header("host");
    if (!addressedHere(url.host) || (host !== undefined && !addressedHere(host))) {
      return c.text("This server answers only at its own address.\n", 403);
    }
    const origin = c.req.header("origin");
    if (origin !== undefined && origin !== url.origin) {
      return c.text("This server answers no page of another origin.\n", 403);
    }
    await next();
  });

  const resolve = (url: URL, prefix: string): M | Response => {
    const parsed = parseAddress(url.pathname.slice(prefix.length));
    if (!parsed.ok) {
      return new Response(
        JSON.stringify(errorBody(`address.${parsed.error.code}`, parsed.error.message)),
        {
          status: 400,
          headers: { "content-type": "application/json" },
        },
      );
    }
    const mount = mountOf(mounts, parsed.value);
    return mount === undefined
      ? new Response(
          JSON.stringify(errorBody("mount.repo_not_found", "The repository was not found.")),
          { status: 404, headers: { "content-type": "application/json" } },
        )
      : mountServedAt(mount, url.origin);
  };
  const mountAt = async (c: Context, prefix: string): Promise<M | Response> =>
    resolve(new URL(c.req.url), prefix);

  registerAddressRoutes(app, {
    reader: options.reader,
    logger,
    mountAt,
    mountBody: localMountBody,
    rawFile: options.rawFile,
    cors: false,
  });

  app.get("/", (c) =>
    c.text(
      [
        `${options.server.name} ${options.server.version}: ${mounts.length === 1 ? "one pack" : `${mounts.length} packs`} served from this machine.`,
        ...mounts.map((mount) => `${formatAddress(mount.address)}  ${mount.repository}`),
        "",
        "Connect an MCP client to the address, or read it through the REST API under /api/v1/.",
        "",
      ].join("\n"),
    ),
  );

  const mcp = createMcpHandler(
    async (context) => {
      const request = context.requestInfo;
      const url = request === undefined ? undefined : new URL(request.url);
      const mount = url === undefined ? undefined : resolve(url, "");
      if (mount === undefined || mount instanceof Response) {
        throw new Error("no mount was resolved for this request");
      }
      return await createMountServer(mount, toolDependencies(options), { origin: url?.origin });
    },
    { onerror: (error) => logger.warn({ err: error }, "mcp handler error") },
  );
  for (const mount of mounts) {
    app.all(formatAddress(mount.address), async (c) => {
      const response = await mcp.fetch(c.req.raw);
      response.headers.set("cache-control", "no-store");
      return response;
    });
  }
  return app;
}

export interface StdioServer {
  /** Resolves when the connection ended: the client closed its end, or `close` was called. */
  readonly closed: Promise<void>;
  close(): Promise<void>;
}

/**
 * Serves one mount to the client at the other end of the streams given: the process's standard
 * input and output when a client started the command. The transport closes itself when the input
 * ends, as the stdio binding asks of a server, and `closed` resolves then; nothing but the
 * protocol is written to the output.
 */
export async function serveOverStdio<M extends ServedMount>(
  mount: M,
  options: Omit<LocalServerOptions<M>, "mounts"> & {
    readonly stdin: Readable;
    readonly stdout: Writable;
  },
): Promise<StdioServer> {
  const server = await createMountServer(mount, toolDependencies({ ...options, mounts: [mount] }));
  const closed = new Promise<void>((resolve) => {
    server.server.onclose = () => resolve();
  });
  await server.connect(new StdioServerTransport(options.stdin, options.stdout));
  return { closed, close: () => server.close() };
}

export interface Listening {
  /** Where the server answers: `http://<host>:<port>`. */
  readonly url: string;
  close(): Promise<void>;
}

/** Listens on `host` and `port`; `0` takes any free port. */
export async function listenOn(
  app: Hono,
  options: { readonly host: string; readonly port: number },
): Promise<Listening> {
  const server = listen({ fetch: app.fetch, hostname: options.host, port: options.port });
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const bound = server.address();
  const port = typeof bound === "object" && bound !== null ? bound.port : options.port;
  const host = options.host.includes(":") ? `[${options.host}]` : options.host;
  return {
    url: `http://${host}:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      }),
  };
}
