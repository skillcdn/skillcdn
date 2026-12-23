import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

// A stand-in for the git host people sign in at, for the one flow that needs one: an app asks
// for access only where people sign in at a git host. It knows one person and one private
// repository that person can see, and answers the few questions a sign-in and the consent page
// ask, in the shape the host documents. It also is the app of that flow: the page its person's
// answer comes back to.

export const REPOSITORY = "/gh/valley/ledger";
/** Where the app takes the answer, as a path of the stand-in. */
export const APP_PATH = "/app/answer";

export interface GitHost {
  readonly origin: string;
  /** What a deployment is told, to sign people in here. */
  readonly settings: Readonly<Record<string, string>>;
  readonly stop: () => Promise<void>;
}

const json = (body: unknown, status = 200): Response => Response.json(body, { status });

function answerTo(request: IncomingMessage): Response {
  const { pathname, searchParams } = new URL(request.url ?? "/", "http://host.invalid");
  switch (`${request.method} ${pathname}`) {
    // Whoever comes to sign in is the one person there is, and is sent straight back.
    case "GET /login/oauth/authorize": {
      const back = new URL(searchParams.get("redirect_uri") ?? "");
      back.searchParams.set("code", "c".repeat(20));
      back.searchParams.set("state", searchParams.get("state") ?? "");
      return Response.redirect(back, 302);
    }
    case "POST /login/oauth/access_token":
      return json({ access_token: "u".repeat(20) });
    case "GET /user":
      return json({ id: 101, login: "ada", name: "Ada" });
    case "GET /repos/valley/ledger":
      // Nobody in particular is told that the repository is there.
      return request.headers.authorization === undefined
        ? json({}, 404)
        : json({
            id: 301,
            name: "ledger",
            private: true,
            visibility: "private",
            default_branch: "main",
            description: null,
            owner: { login: "valley", id: 201, type: "Organization" },
          });
    // Where its default branch points, which is as far as the consent page looks into it.
    case "GET /repos/valley/ledger/commits/HEAD":
      return new Response("a".repeat(40));
    case "GET /repos/valley/ledger/installation":
      return json({ id: 401 });
    case "POST /app/installations/401/access_tokens":
      return json(
        {
          token: "i".repeat(20),
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        },
        201,
      );
    case `GET ${APP_PATH}`:
      return new Response("<!doctype html><title>The app</title><h1>Back at the app</h1>", {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    default:
      return json({}, 404);
  }
}

export async function startGitHost(): Promise<GitHost> {
  const server = createServer(async (request, response) => {
    const answer = answerTo(request);
    response.writeHead(answer.status, Object.fromEntries(answer.headers));
    response.end(await answer.text());
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // Made here and thrown away: no key, however useless, is committed.
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    origin,
    settings: {
      GITHUB_API_URL: origin,
      GITHUB_WEB_URL: origin,
      GITHUB_APP_ID: "1",
      GITHUB_APP_CLIENT_ID: "browser-tests",
      GITHUB_APP_CLIENT_SECRET: "c".repeat(20),
      GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    },
    stop: async () => {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}
