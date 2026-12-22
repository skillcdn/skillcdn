import { type CliIo, runCli } from "../cli.js";

// The command, run in this process as its tests run it: with an empty environment and nothing
// of the machine's own but what the test gives.

/** What the command is run with, and what it has written so far, for a test that reads as it runs. */
export function harness(io: Partial<CliIo> = {}) {
  let out = "";
  let err = "";
  return {
    io: {
      environment: {},
      stdout: (text) => {
        out += text;
      },
      stderr: (text) => {
        err += text;
      },
      ...io,
    } satisfies CliIo,
    out: () => out,
    err: () => err,
  };
}

/** Runs the command to its end: its exit code, and what it wrote. */
export async function run(args: readonly string[], io: Partial<CliIo> = {}) {
  const h = harness(io);
  const code = await runCli([...args], h.io);
  return { code, out: h.out(), err: h.err() };
}

/** The address `serve` says it serves at, which holds the port the system gave it. */
export const servedAt = (out: string): string => /at (http:\/\/[^\s]+:\d+):/.exec(out)?.[1] ?? "";

/** An answer of a server the command asks. */
export const json = (body: unknown, status = 200): Response => Response.json(body, { status });
