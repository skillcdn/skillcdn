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

/** What says which names a server of a machine's own answers at (ADR-0151, ADR-0164). */
export interface LocalNameOptions {
  /**
   * The host the app is listened on, as `listenOn` is given it: a name it answers at, and what
   * says whether it listens beyond the loopback. Left out, it is taken to listen on the loopback.
   */
  readonly host?: string | undefined;
  /** The other names the app is reached by: a proxy's, an alias of the machine. */
  readonly names?: readonly string[] | undefined;
  /**
   * This machine's own name, `os.hostname()`: answered at where `host` is beyond the loopback,
   * with its first label and that label under `.local`. Left out, no such name is answered.
   */
  readonly machine?: string | undefined;
}

/**
 * A request is answered when the host it is addressed to is `localhost`, an IP address or one of
 * `localNames` of these options.
 */
export interface LocalAppOptions<M extends ServedMount>
  extends LocalServerOptions<M>,
    LocalNameOptions {}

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
 * Whether a server that answers at `names` answers a request addressed to `authority`, a host or
 * `host:port` as a URL or a `Host` header writes it: at `localhost`, at an IP address, which
 * resolves to nothing else, and at each of the names, written as `localNames` writes them
 * (ADR-0151). An authority that is anything more, such as credentials or a path, is answered
 * nowhere. For an app that keeps a page whose host name was made to resolve to the server from
 * being answered as a page of the server's own.
 */
export function answersAt(names: ReadonlySet<string>, authority: string): boolean {
  const name = hostNameOf(authority);
  return name !== undefined && (name === "localhost" || isAddress(name) || names.has(name));
}

/** A host as an authority writes it: an IPv6 address given bare is put in its brackets. */
const bracketed = (host: string): string =>
  host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;

/**
 * `localhost` and the addresses of the loopback, as a URL writes them: 127.0.0.0/8, `::1`, and
 * the first of the two as IPv6 maps it.
 */
const LOOPBACK =
  /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]|\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\])$/;

/**
 * Whether a server listening on `host` listens beyond the loopback: on anything but `localhost`
 * and a loopback address (ADR-0164). A name is taken as beyond it, since what it resolves to is
 * not asked; no host at all is the loopback.
 */
export function listensBeyondLoopback(host: string | undefined): boolean {
  if (host === undefined) {
    return false;
  }
  let written: string;
  try {
    // However the address is spelled, `127.1` or `0:0:0:0:0:0:0:1`, a URL writes it one way.
    written = new URL(`http://${bracketed(host)}`).hostname;
  } catch {
    written = host.toLowerCase();
  }
  return !LOOPBACK.test(written);
}

/**
 * The names a server of a machine's own answers at beside `localhost` and an IP address, as a
 * URL writes them, each once (ADR-0151, ADR-0164): the host it listens on, the names it was
 * given, and, where it listens beyond the loopback, this machine's own name, its first label
 * and that label under `.local`. On the loopback alone the machine's name is not among them:
 * nothing reaches the server by it there. What is no host name alone, one with a port or a
 * path beside it, is left out, and a name with letters outside ASCII is written as DNS spells
 * it, which is how a browser asks for it.
 */
export function localNames(options: LocalNameOptions): readonly string[] {
  const names = new Set<string>();
  const add = (name: string): void => {
    if (/[\s/:@?#\\]/.test(name)) {
      return;
    }
    let written: string;
    try {
      written = new URL(`http://${name}`).hostname;
    } catch {
      return;
    }
    if (written !== "" && written !== "localhost" && !isAddress(written)) {
      names.add(written);
    }
  };
  if (options.host !== undefined) {
    add(options.host);
  }
  if (options.machine !== undefined && listensBeyondLoopback(options.host)) {
    const [label] = options.machine.split(".");
    add(options.machine);
    if (label !== undefined && label.length > 0) {
      add(label);
      add(`${label}.local`);
    }
  }
  for (const name of options.names ?? []) {
    add(name);
  }
  return [...names];
}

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
  // request for a host name other than localhost and the names the server is known by is
  // refused, and so is a request a page of another origin sent. A request with no origin, a
  // command's or an MCP client's, is answered. An IP address resolves to nothing else, so a
  // request for one is too. The origin a request may carry is the one it was addressed to,
  // scheme, name and port: a page of the server's own, under whichever of its names.
  const names = new Set(localNames(options));
  app.use(async (c, next) => {
    const url = new URL(c.req.url);
    const host = c.req.header("host");
    if (!answersAt(names, url.host) || (host !== undefined && !answersAt(names, host))) {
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
          JSON.stringify(errorBody("mount.repo_not_found", "Nothing was found at this address.")),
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
