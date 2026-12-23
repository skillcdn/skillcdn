import process from "node:process";
import { DEV_DATABASE_URL } from "@skillcdn/db/testing";
import { type BrowserServer, chromium } from "playwright-core";
import type { TestProject } from "vitest/node";
import { deploy } from "./deployment.js";
import { startGitHost } from "./git-host.js";
import { PACKS } from "./packs.js";

// What the whole run shares: one browser, a deployment that keeps accounts of its own and one
// whose people sign in at a git host. Started before the first test and ended after the last,
// whatever became of the tests.

declare module "vitest" {
  export interface ProvidedContext {
    /** Where the browser listens for the tests. */
    readonly browser: string;
    /** The origin of the deployment with accounts of its own and no git host. */
    readonly accounts: string;
    /** The origin of the deployment whose people sign in at the stand-in of a git host. */
    readonly hosted: string;
    /** The origin of that stand-in. */
    readonly gitHost: string;
  }
}

/**
 * The browser of this machine: the executable `TEST_BROWSER` names, else Chrome, else Edge.
 * It asks nothing outside the machine, and it keeps the pages a person goes back to, as a
 * browser does that no test drives.
 */
async function openBrowser(): Promise<BrowserServer> {
  const executablePath = process.env.TEST_BROWSER ?? "";
  const known =
    executablePath === "" ? [{ channel: "chrome" }, { channel: "msedge" }] : [{ executablePath }];
  const failures: unknown[] = [];
  for (const one of known) {
    try {
      return await chromium.launchServer({
        ...one,
        args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
        ignoreDefaultArgs: ["--disable-back-forward-cache"],
      });
    } catch (error) {
      failures.push(error);
    }
  }
  throw new Error(
    "the browser tests need a browser: install Chrome or Edge, or have TEST_BROWSER name the executable of another Chromium browser",
    { cause: failures },
  );
}

export async function setup(project: TestProject): Promise<() => Promise<void>> {
  const undo: (() => Promise<void>)[] = [];
  const teardown = async () => {
    const ended = await Promise.allSettled(undo.splice(0).map((step) => step()));
    const failed = ended.flatMap((one) => (one.status === "rejected" ? [one.reason] : []));
    if (failed.length > 0) {
      throw new AggregateError(failed, "the browser tests left something behind");
    }
  };
  try {
    const databaseUrl = process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL;
    const browser = await openBrowser();
    undo.push(() => browser.close());
    const gitHost = await startGitHost();
    undo.push(gitHost.stop);
    const deploying = [
      deploy(databaseUrl, PACKS, {
        GIT_HOSTS: "none",
        LOCAL_ACCOUNTS: "true",
        // No pack is public unless somebody makes it so.
        PACKS_ACCESS: "token",
      }),
      deploy(databaseUrl, {}, gitHost.settings),
    ] as const;
    for (const one of deploying) {
      // One that did not start has undone itself, and says why below.
      undo.push(() =>
        one.then(
          ({ stop }) => stop(),
          () => undefined,
        ),
      );
    }
    const [accounts, hosted] = await Promise.all(deploying);
    project.provide("browser", browser.wsEndpoint());
    project.provide("accounts", accounts.origin);
    project.provide("hosted", hosted.origin);
    project.provide("gitHost", gitHost.origin);
  } catch (error) {
    await teardown();
    throw error;
  }
  return teardown;
}
