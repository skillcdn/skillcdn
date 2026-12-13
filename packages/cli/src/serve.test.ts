import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { type CliIo, EXIT_UNREADABLE, EXIT_USAGE, runCli } from "./cli.js";

// The command as a server (ADR-0057): a directory served over HTTP and over standard input and
// output, read again as its files change.

async function repository(files: Record<string, string>): Promise<string> {
  const root = join(await mkdtemp(join(tmpdir(), "skillcdn-serve-")), "acme");
  await mkdir(root, { recursive: true });
  for (const [name, contents] of Object.entries(files)) {
    const parts = name.split("/");
    await mkdir(join(root, ...parts.slice(0, -1)), { recursive: true });
    await writeFile(join(root, ...parts), contents);
  }
  return root;
}

const skill = (name: string, description: string): string =>
  `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n\nDo it.\n`;

const FILES = {
  "SKILLCDN.md": "---\nname: Acme skills\ndescription: The skills of Acme.\n---\nBe brief.\n",
  "marketing/ads/SKILL.md": skill("ads", "Writes ad copy."),
  "docs/guide.md": "# Guide\n",
};

function harness(extra: Partial<CliIo> = {}) {
  let out = "";
  let err = "";
  const io: CliIo = {
    environment: {},
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    ...extra,
  };
  return { io, out: () => out, err: () => err };
}

const addressOf = (root: string): string => `/local/${basename(dirname(root))}/${basename(root)}`;

const skillsOf = (mounted: unknown): string[] => {
  const index = (mounted as { index?: { skills?: { path: string }[] } }).index;
  return index?.skills?.map((entry) => entry.path) ?? [];
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The responses on a stream, one JSON object per line, by id. */
function responsesOf(stream: PassThrough): (id: number) => Promise<Record<string, unknown>> {
  const waiting = new Map<number, (value: Record<string, unknown>) => void>();
  const arrived = new Map<number, Record<string, unknown>>();
  let buffered = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    buffered += chunk;
    for (;;) {
      const newline = buffered.indexOf("\n");
      if (newline < 0) {
        break;
      }
      const line = buffered.slice(0, newline);
      buffered = buffered.slice(newline + 1);
      if (line.trim().length === 0) {
        continue;
      }
      const message = JSON.parse(line) as Record<string, unknown>;
      if (typeof message.id !== "number") {
        continue;
      }
      const waiter = waiting.get(message.id);
      if (waiter === undefined) {
        arrived.set(message.id, message);
      } else {
        waiting.delete(message.id);
        waiter(message);
      }
    }
  });
  return (id) => {
    const known = arrived.get(id);
    if (known !== undefined) {
      arrived.delete(id);
      return Promise.resolve(known);
    }
    return new Promise((resolve) => {
      waiting.set(id, resolve);
    });
  };
}

describe("skillcdn serve", () => {
  it("needs a directory", async () => {
    const h = harness();
    expect(await runCli(["serve"], h.io)).toBe(EXIT_USAGE);
    expect(h.err()).toContain("usage: skillcdn serve");
  });

  it("exits with 2 for a directory that cannot be read", async () => {
    const root = await repository({});
    const h = harness();
    const code = await runCli(["serve", join(root, "missing"), "--port", "0"], h.io);
    expect(code).toBe(EXIT_UNREADABLE);
    expect(h.err()).toContain("not a directory that can be read");
  });

  it("refuses two directories at one address, and a port that is not one", async () => {
    const root = await repository(FILES);
    const twice = harness();
    expect(await runCli(["serve", root, root, "--port", "0"], twice.io)).toBe(EXIT_USAGE);
    expect(twice.err()).toContain(`Two directories would be served at ${addressOf(root)}`);
    const port = harness();
    expect(await runCli(["serve", root, "--port", "http"], port.io)).toBe(EXIT_USAGE);
    expect(port.err()).toContain("--port takes a port number");
  });

  it("serves the directory over HTTP until stopped, and reads it again as it changes", async () => {
    const root = await repository(FILES);
    const address = addressOf(root);
    const seen = { url: "", mounted: undefined as unknown, again: undefined as unknown, home: "" };
    const h = harness({
      hold: async () => {
        seen.url = /at (http:\/\/[^\s]+:\d+):/.exec(h.out())?.[1] ?? "";
        const mounts = async (): Promise<unknown> =>
          (await fetch(`${seen.url}/api/v1/mounts${address}`)).json();
        seen.mounted = await mounts();
        // A skill saved while the directory is served is served next.
        await mkdir(join(root, "marketing", "seo"), { recursive: true });
        await writeFile(join(root, "marketing", "seo", "SKILL.md"), skill("seo", "Ranks pages."));
        const deadline = Date.now() + 15_000;
        for (;;) {
          seen.again = await mounts();
          if (skillsOf(seen.again).length === 2 || Date.now() > deadline) {
            break;
          }
          await sleep(100);
        }
        seen.home = await (await fetch(`${seen.url}/`)).text();
      },
    });
    expect(await runCli(["serve", root, "--port", "0"], h.io)).toBe(0);
    expect(h.err()).toBe("");
    expect(h.out()).toContain(`  ${seen.url}${address}  ${root}`);
    expect((seen.mounted as { verified: boolean }).verified).toBe(true);
    expect(skillsOf(seen.mounted)).toEqual(["marketing/ads/SKILL.md"]);
    expect(skillsOf(seen.again)).toEqual(["marketing/ads/SKILL.md", "marketing/seo/SKILL.md"]);
    expect(seen.home).toContain(`${address}  ${basename(dirname(root))}/acme`);
    // Stopped: the port answers no more.
    await expect(fetch(`${seen.url}/`)).rejects.toThrow();
  }, 30_000);
});

describe("skillcdn mcp", () => {
  it("needs one directory", async () => {
    const h = harness({ streams: { stdin: new PassThrough(), stdout: new PassThrough() } });
    expect(await runCli(["mcp"], h.io)).toBe(EXIT_USAGE);
    expect(h.err()).toContain("usage: skillcdn mcp");
  });

  it("serves the directory to the client at the other end of standard input and output", async () => {
    const root = await repository(FILES);
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const answer = responsesOf(stdout);
    const h = harness({ streams: { stdin, stdout } });
    const running = runCli(["mcp", root], h.io);
    const ask = (id: number, method: string, params: unknown): Promise<Record<string, unknown>> => {
      const waited = answer(id);
      stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      return waited;
    };
    const initialized = await ask(1, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "skillcdn-test", version: "0.0.0" },
    });
    const serverInfo = (initialized.result as { serverInfo: { name: string } }).serverInfo;
    expect(serverInfo.name).toBe("skillcdn");
    stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    const tools = await ask(2, "tools/list", {});
    const names = (tools.result as { tools: { name: string }[] }).tools.map((tool) => tool.name);
    expect(names.sort()).toEqual(["browse_repo", "load_skill", "read_repo_file", "search_repo"]);
    const loaded = await ask(3, "tools/call", {
      name: "load_skill",
      arguments: { path: "marketing/ads/SKILL.md" },
    });
    const content = (loaded.result as { content: { text?: string }[] }).content;
    expect(content.map((block) => block.text ?? "").join("")).toContain("Skill: ads");
    // The client closes its end: the command returns.
    stdin.end();
    expect(await running).toBe(0);
    // Standard output carried the protocol alone; the command spoke on standard error.
    expect(h.out()).toBe("");
    expect(h.err()).toContain(`as ${addressOf(root)} over standard input and output`);
  });
});

describe("skillcdn serve and the bytes of a file (ADR-0077)", () => {
  it("sends a picture of the directory as an attachment from its own route, which a refused read names", async () => {
    const root = await repository(FILES);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    await mkdir(join(root, "docs", "images"), { recursive: true });
    await writeFile(join(root, "docs", "images", "a.png"), png);
    const address = addressOf(root);
    const seen = { refused: undefined as unknown, status: 0, type: "", bytes: new Uint8Array() };
    const h = harness({
      hold: async () => {
        const url = /at (http:\/\/[^\s]+:\d+):/.exec(h.out())?.[1] ?? "";
        seen.refused = await (
          await fetch(`${url}/api/v1/files${address}?path=docs%2Fimages%2Fa.png`)
        ).json();
        const sent = await fetch(`${url}/api/v1/raw${address}?path=docs%2Fimages%2Fa.png`);
        seen.status = sent.status;
        seen.type = sent.headers.get("content-type") ?? "";
        seen.bytes = new Uint8Array(await sent.arrayBuffer());
      },
    });
    expect(await runCli(["serve", root, "--port", "0"], h.io)).toBe(0);
    const url = /at (http:\/\/[^\s]+:\d+):/.exec(h.out())?.[1] ?? "";
    expect(seen.refused).toMatchObject({
      error: {
        code: "file.not_text",
        sourceUrl: `${url}/api/v1/raw${address}?path=docs%2Fimages%2Fa.png`,
      },
    });
    expect(seen.status).toBe(200);
    expect(seen.type).toBe("application/octet-stream");
    expect(seen.bytes).toEqual(png);
  }, 30_000);
});

describe("skillcdn serve and whom it answers", () => {
  /** The status and the CORS answer of a request made as given, Host header included. */
  const ask = (url: URL, path: string, headers: Record<string, string>): Promise<string> =>
    new Promise((resolve, reject) => {
      const asked = request({ host: url.hostname, port: url.port, path, headers }, (answer) => {
        answer.resume();
        resolve(`${answer.statusCode} ${answer.headers["access-control-allow-origin"] ?? "-"}`);
      });
      asked.on("error", reject);
      asked.end();
    });

  it("answers requests for its own address alone, and none a page of another origin sent", async () => {
    const root = await repository(FILES);
    const guide = `/api/v1/files${addressOf(root)}?path=docs%2Fguide.md`;
    const seen: Record<string, string> = {};
    const h = harness({
      hold: async () => {
        const url = new URL(/at (http:\/\/[^\s]+:\d+):/.exec(h.out())?.[1] ?? "");
        seen.own = await ask(url, guide, {});
        seen.named = await ask(url, guide, { host: `localhost:${url.port}` });
        seen.other = await ask(url, guide, { host: `pages.example:${url.port}` });
        seen.listing = await ask(url, "/", { host: `pages.example:${url.port}` });
        seen.page = await ask(url, guide, { origin: "https://pages.example" });
      },
    });
    expect(await runCli(["serve", root, "--port", "0"], h.io)).toBe(0);
    expect(seen).toEqual({
      own: "200 -",
      named: "200 -",
      other: "403 -",
      listing: "403 -",
      page: "403 -",
    });
  }, 30_000);

  it("answers on the loopback at the names it is given, and not at the machine's own (ADR-0164)", async () => {
    const root = await repository(FILES);
    const guide = `/api/v1/files${addressOf(root)}?path=docs%2Fguide.md`;
    const seen: Record<string, string> = {};
    const h = harness({
      hostname: "Workbench-7",
      hold: async () => {
        const url = new URL(/at (http:\/\/[^\s]+:\d+):/.exec(h.out())?.[1] ?? "");
        seen.given = await ask(url, guide, { host: `packs.example:${url.port}` });
        seen.cased = await ask(url, guide, { host: "ALIAS.lab.example" });
        seen.other = await ask(url, guide, { host: `pages.example:${url.port}` });
        seen.machine = await ask(url, guide, { host: `workbench-7:${url.port}` });
        seen.local = await ask(url, guide, { host: `workbench-7.local:${url.port}` });
        seen.own = await ask(url, guide, {
          host: `packs.example:${url.port}`,
          origin: `http://packs.example:${url.port}`,
        });
        seen.page = await ask(url, guide, {
          host: `packs.example:${url.port}`,
          origin: "http://pages.example",
        });
      },
    });
    const code = await runCli(
      [
        "serve",
        root,
        "--port",
        "0",
        "--allow-host",
        "packs.example",
        "--allow-host",
        "Alias.Lab.Example",
      ],
      h.io,
    );
    expect(h.err()).toBe("");
    expect(code).toBe(0);
    expect(seen).toEqual({
      given: "200 -",
      cased: "200 -",
      other: "403 -",
      machine: "403 -",
      local: "403 -",
      own: "200 -",
      page: "403 -",
    });
    const port = /at http:\/\/[^\s]+:(\d+):/.exec(h.out())?.[1];
    expect(h.out()).toContain(
      `\nAnswers by the names packs.example and alias.lab.example as well, as http://packs.example:${port}.\n`,
    );
    // It listens on this machine alone, and says nothing of other machines.
    expect(h.out()).not.toContain("other machines");
    expect(h.out()).not.toContain("workbench-7");
  }, 30_000);

  it("answers at the machine's own name where it listens beyond the loopback, and says where it is reached (ADR-0164)", async () => {
    const root = await repository(FILES);
    const guide = `/api/v1/files${addressOf(root)}?path=docs%2Fguide.md`;
    // The app as the command made it, asked without a socket: a test listens on no interface
    // but the loopback.
    type Listen = NonNullable<CliIo["listen"]>;
    const made: { app?: Parameters<Listen>[0]; host?: string } = {};
    const listen: Listen = async (app, { host, port }) => {
      made.app = app;
      made.host = host;
      return {
        url: `http://${host.includes(":") ? `[${host}]` : host}:${port}`,
        close: async () => undefined,
      };
    };
    const status = async (url: string, headers: Record<string, string> = {}): Promise<number> =>
      (await made.app?.request(url, { headers }))?.status ?? 0;
    const seen: Record<string, number> = {};
    const h = harness({
      hostname: "Workbench-7",
      listen,
      hold: async () => {
        seen.address = await status(`http://192.0.2.10:11190${guide}`);
        seen.machine = await status(`http://workbench-7:11190${guide}`);
        seen.cased = await status(`http://192.0.2.10:11190${guide}`, { host: "WORKBENCH-7:11190" });
        seen.local = await status(`http://workbench-7.local:11190${guide}`);
        seen.given = await status(`http://packs.example${guide}`);
        seen.other = await status(`http://pages.example:11190${guide}`);
        seen.own = await status(`http://workbench-7:11190${guide}`, {
          origin: "http://workbench-7:11190",
        });
        seen.page = await status(`http://workbench-7:11190${guide}`, {
          origin: "http://pages.example",
        });
      },
    });
    const code = await runCli(
      ["serve", root, "--host", "0.0.0.0", "--port", "11190", "--allow-host", "packs.example"],
      h.io,
    );
    expect(h.err()).toBe("");
    expect(code).toBe(0);
    expect(made.host).toBe("0.0.0.0");
    expect(seen).toEqual({
      address: 200,
      machine: 200,
      cased: 200,
      local: 200,
      given: 200,
      other: 403,
      own: 200,
      page: 403,
    });
    expect(h.out()).toContain(
      "\nReached from other machines at an IP address of this one, or by the names workbench-7, workbench-7.local and packs.example, as http://workbench-7:11190. Nothing signs anyone in: whoever reaches the port reads everything served.\n",
    );
    // A machine whose name is not known is reached by its address.
    const unnamed = harness({ listen });
    expect(await runCli(["serve", root, "--host", "::", "--port", "11190"], unnamed.io)).toBe(0);
    expect(unnamed.out()).toContain(
      "\nReached from other machines at an IP address of this one. Nothing signs anyone in: whoever reaches the port reads everything served.\n",
    );
    // On the loopback, with nothing else named, the command says what it said.
    const alone = harness({ listen, hostname: "Workbench-7" });
    expect(await runCli(["serve", root, "--port", "11190"], alone.io)).toBe(0);
    expect(alone.out().split("\n")).toHaveLength(4);
  });

  it("says for other machines an address the command on one of them reads (ADR-0176)", async () => {
    const root = await repository(FILES);
    type Listen = NonNullable<CliIo["listen"]>;
    const made: { app?: Parameters<Listen>[0] } = {};
    const listen: Listen = async (app, { host, port }) => {
      made.app = app;
      return { url: `http://${host}:${port}`, close: async () => undefined };
    };
    // The command on another machine of the network, or on this one, whose resolver knows the
    // machine by its name with every address it has, a routable one among them, and whose
    // requests reach the app as the command made it.
    const elsewhere = harness({
      fetch: async (input, init) => {
        const answer = await made.app?.request(input, init);
        if (answer === undefined) {
          throw new TypeError("fetch failed");
        }
        return answer;
      },
      addresses: async (name) => {
        if (name !== "workbench-7") {
          throw new Error(`getaddrinfo ENOTFOUND ${name}`);
        }
        return ["2001:db8::5", "203.0.113.9", "192.168.1.5", "fe80::1ff:fe23:4567:890a%12"];
      },
    });
    const seen: { printed?: string; read?: number } = {};
    const h = harness({
      hostname: "Workbench-7",
      listen,
      hold: async () => {
        seen.printed = /, as (http:\/\/\S+)\. Nothing signs anyone in/.exec(h.out())?.[1];
        seen.read = await runCli(
          ["skills", addressOf(root).slice(1), "--url", seen.printed ?? ""],
          elsewhere.io,
        );
      },
    });
    expect(await runCli(["serve", root, "--host", "0.0.0.0", "--port", "11190"], h.io)).toBe(0);
    expect(seen.printed).toBe("http://workbench-7:11190");
    expect(elsewhere.err()).toBe("");
    expect(seen.read).toBe(0);
    expect(elsewhere.out()).toContain("marketing/ads/SKILL.md");
  });

  it("takes a host name for --allow-host, and nothing else", async () => {
    const root = await repository(FILES);
    for (const name of [
      "",
      "http://packs.example",
      "packs.example:8443",
      "packs.example/x",
      "*",
      "*.example",
      "packs..example",
      "-packs.example",
      "packs example",
      "[::1]",
    ]) {
      const h = harness();
      const code = await runCli(["serve", root, "--port", "0", `--allow-host=${name}`], h.io);
      expect({ name, code }).toEqual({ name, code: EXIT_USAGE });
      expect(h.err()).toContain("--allow-host takes a host name");
      expect(h.out()).toBe("");
    }
    // Only serve takes it.
    const other = harness({ streams: { stdin: new PassThrough(), stdout: new PassThrough() } });
    expect(await runCli(["mcp", root, "--allow-host", "packs.example"], other.io)).toBe(EXIT_USAGE);
    expect(other.err()).toContain("skillcdn mcp takes no --allow-host.");
  });
});
