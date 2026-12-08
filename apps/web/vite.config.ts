import process from "node:process";
import { FEATURE_META_NAMES } from "@skillcdn/core";
import react from "@vitejs/plugin-react";
import { defineConfig, type HtmlTagDescriptor, loadEnv, type Plugin } from "vite";
import { brandFiles } from "./dev/brand-files.js";
import { docsPages } from "./dev/docs.js";
import { handleFixtureRequest } from "./dev/fixture-api.js";
import { bundleLicenses } from "./dev/licenses.js";
import { siteConfig } from "./dev/site-config.js";

/** Long enough to see loading states, short enough not to be in the way. */
const FIXTURE_LATENCY_MS = 350;
/** More than any request to the fixtures carries. */
const FIXTURE_BODY_BYTES = 64 * 1024;

/**
 * Where analytics ask before they run, as the server lists them by default
 * (`apps/server/src/http/consent-regions.ts`): the European Economic Area, the United Kingdom
 * and Switzerland.
 */
const CONSENT_REGIONS = new Set([
  ...["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE"],
  ...["IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"],
  ...["IS", "LI", "NO", "GB", "CH"],
]);

/**
 * What the server's bootstrap leaves on a page (`src/analytics.ts`), for a fresh visitor from
 * the country the URL names (`?country=DE`), and with `?gpc=1` for a browser that signals
 * Global Privacy Control. A stand-in for the script: what would go to analytics is logged to the
 * console. Without the parameter the page has no analytics, as a deployment without an id.
 */
function analyticsStub(url: string | undefined): HtmlTagDescriptor[] {
  const query = new URL(url ?? "/", "http://fixtures.invalid").searchParams;
  const country = query.get("country");
  if (country === null) {
    return [];
  }
  const asks = CONSENT_REGIONS.has(country.toUpperCase());
  const refused = query.get("gpc") === "1";
  const script = [
    'window.gtag=function(){console.info("gtag",Array.prototype.slice.call(arguments))};',
    `(function(){var asks=${String(asks)};var refused=${String(refused)};`,
    "var state={ask:!refused&&asks,active:false,refused:refused,decide:decide};",
    'function start(){state.active=true;state.ask=false;console.info("analytics: on");window.dispatchEvent(new Event("skillcdn:analytics"))}',
    'function decide(granted){console.info("analytics decided: "+(granted?"granted":"denied"));if(granted){if(refused){return}start()}else{state.active=false;state.ask=false;console.info("analytics: off")}}',
    "window.skillcdnAnalytics=state;",
    "if(!refused&&!asks){start()}})();",
  ].join("");
  return [{ tag: "script", children: script, injectTo: "head" }];
}

/**
 * Answers the REST API from fixtures, and signs the fixture person in and out, so the UI runs
 * without a server behind it. Only the development server does: a build has no fixtures in it.
 */
function fixtureApi(consoleUrl: string): Plugin {
  return {
    name: "skillcdn-fixture-api",
    apply: "serve",
    // What a server writes into the head of every page for a deployment that has them, under
    // the standard link types the pages read (`LEGAL_TAGS` in src/site.ts): its terms as a page
    // of its own, which the fixtures have written, and its privacy policy as a page kept
    // elsewhere. The footer and the sign-in button show both, and this is where they are seen.
    // The console its builders work on, which the front page links where a deployment names one
    // (`FEATURE_META_NAMES.console`). And, when the URL names a country, what its bootstrap
    // leaves about analytics.
    transformIndexHtml: (_html, context) => [
      { tag: "link", attrs: { rel: "terms-of-service", href: "/terms" }, injectTo: "head" },
      {
        tag: "link",
        attrs: { rel: "privacy-policy", href: "https://example.com/privacy" },
        injectTo: "head",
      },
      {
        tag: "meta",
        attrs: { name: FEATURE_META_NAMES.console, content: consoleUrl },
        injectTo: "head",
      },
      ...analyticsStub(context.originalUrl),
    ],
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        // What a request carries, for the few that carry something: small, and JSON.
        let body: unknown;
        if (request.method === "POST") {
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of request) {
            size += (chunk as Buffer).length;
            if (size <= FIXTURE_BODY_BYTES) {
              chunks.push(chunk as Buffer);
            }
          }
          try {
            body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            body = undefined;
          }
        }
        const answer = handleFixtureRequest(
          new URL(request.url ?? "/", "http://fixtures.invalid"),
          Date.now(),
          request.method ?? "GET",
          body,
        );
        if (answer === undefined) {
          next();
          return;
        }
        setTimeout(() => {
          response.statusCode = answer.status;
          response.setHeader("cache-control", "no-store");
          if (answer.location !== undefined) {
            response.setHeader("location", answer.location);
          }
          if (answer.body === undefined) {
            response.end();
            return;
          }
          response.setHeader("content-type", "application/json; charset=utf-8");
          response.end(JSON.stringify(answer.body));
        }, FIXTURE_LATENCY_MS);
      });
    },
  };
}

/** A request for a page, which the development server answers itself whatever the path. */
const wantsPage = (request: { method?: string; headers: { accept?: string } }): boolean =>
  request.method === "GET" && (request.headers.accept ?? "").includes("text/html");

/** Where each mode sends the REST API and MCP, unless SKILLCDN_API_URL says otherwise. */
const API_BY_MODE: Readonly<Record<string, string>> = {
  // `vite --mode api`: a server on this machine.
  api: "http://127.0.0.1:11188",
  // `vite --mode live`: the hosted service, to work on the UI against what visitors see.
  live: "https://skillcdn.ai",
};

// `vite` serves the UI against fixtures. The other modes proxy to a real server instead:
// API_BY_MODE, or SKILLCDN_API_URL from apps/web/.env.local.
export default defineConfig(({ mode, isSsrBuild }) => {
  const env = loadEnv(mode, process.cwd(), "SKILLCDN_");
  const defaultApi = API_BY_MODE[mode];
  const apiUrl = defaultApi === undefined ? undefined : (env.SKILLCDN_API_URL ?? defaultApi);
  // The console of the fixtures' deployment: an address of the example kind, unless
  // SKILLCDN_CONSOLE_URL names a real one to click through to.
  const consoleUrl = env.SKILLCDN_CONSOLE_URL ?? "https://console.example";

  return {
    plugins: [
      react(),
      // The pages of the installation the build is for, where a file names them (ADR-0099).
      siteConfig(env.SKILLCDN_WEB_CONFIG),
      brandFiles(),
      docsPages(),
      bundleLicenses(),
      ...(apiUrl === undefined ? [fixtureApi(consoleUrl)] : []),
    ],
    server: {
      // Next to the integrated server's 11188, so that every local port of the project is one
      // block; another Vite instance takes the next free one.
      port: 11189,
      ...(apiUrl === undefined
        ? {}
        : {
            proxy: {
              "/api": { target: apiUrl, changeOrigin: true },
              // The operator's uploads, which the showcase names by hash.
              "/media": { target: apiUrl, changeOrigin: true },
              // An address answers browsers with the UI and everything else with MCP, so the
              // development server does the same: pages stay here, MCP goes to the server.
              "/gh": {
                target: apiUrl,
                changeOrigin: true,
                bypass: (request) => (wantsPage(request) ? "/index.html" : undefined),
              },
              // Signing in and out are the server's, and so is its authorization server, apart
              // from the one page of it that belongs to the UI: the page that asks for consent.
              "/auth": { target: apiUrl, changeOrigin: true },
              "/.well-known": { target: apiUrl, changeOrigin: true },
              "/oauth": {
                target: apiUrl,
                changeOrigin: true,
                bypass: (request) =>
                  wantsPage(request) && (request.url ?? "").startsWith("/oauth/consent")
                    ? "/index.html"
                    : undefined,
              },
            },
          }),
    },
    // The files of public/ belong to the client build; the render bundle is only code.
    publicDir: isSsrBuild === true ? false : "public",
    build: {
      // The client build starts the output directory; the render bundle is written into it next
      // and must not empty it. The prerender step then reads both.
      emptyOutDir: isSsrBuild !== true,
      // A source map lays the sources out under /assets for anyone to read, an installation's
      // own pages among them (ADR-0099): written only when the build is asked for them
      // (`skillcdn-web build --source-maps`, or SKILLCDN_WEB_SOURCE_MAPS=true), and never for
      // the render bundle, which only the server loads.
      sourcemap: isSsrBuild !== true && env.SKILLCDN_WEB_SOURCE_MAPS === "true",
    },
    ssr: {
      // The render bundle is loaded by the server, which has none of this workspace's
      // dependencies: everything it needs is bundled in, apart from Node's own modules.
      noExternal: true,
    },
  };
});
