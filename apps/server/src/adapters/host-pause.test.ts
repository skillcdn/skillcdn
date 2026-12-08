import type {
  ArchiveFile,
  GitHost,
  GitHostDirectory,
  HostRepository,
  RepoCoordinates,
} from "@skillcdn/core";
import { GitHostError } from "@skillcdn/core";
import { describe, expect, it } from "vitest";
import {
  LeftAlone,
  MAX_RATE_LIMIT_PAUSE_MS,
  pauseDirectoryOnRateLimit,
  pauseOnRateLimit,
  RATE_LIMIT_PAUSE_MS,
} from "./host-pause.js";

const deployment: RepoCoordinates = { host: "gh", owner: "acme", repo: "one" };
const installation: RepoCoordinates = { ...deployment, credential: "installation" };
const otherInstallation: RepoCoordinates = { ...installation, owner: "globex" };

/** A host that answers rate limited while `limited` holds, and counts what it is asked. */
function limitingHost(retryAfterSeconds?: number) {
  const state = { limited: new Set<string>(), asked: 0 };
  const key = (c: RepoCoordinates): string => `${c.credential ?? "deployment"} ${c.owner}`;
  const answer = async <T>(c: RepoCoordinates, value: T): Promise<T> => {
    state.asked += 1;
    if (state.limited.has(key(c))) {
      throw new GitHostError("rate_limited", "limited", {
        ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
      });
    }
    return value;
  };
  const host: GitHost = {
    getRepository: (c) => answer(c, {} as HostRepository),
    resolveRef: (c) => answer(c, "a".repeat(40)),
    getTree: (c) => answer(c, { entries: [], truncated: false } as never),
    readBlob: (c) => answer(c, new Uint8Array()),
    async *readArchive(c): AsyncGenerator<ArchiveFile> {
      yield* await answer(c, [] as ArchiveFile[]);
    },
  };
  return { host, state, limit: (c: RepoCoordinates) => state.limited.add(key(c)) };
}

function clockAt(start = 0) {
  let now = start;
  return { clock: { now: () => new Date(now) }, pass: (ms: number) => (now += ms) };
}

async function kindOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error instanceof GitHostError ? error.kind : "other";
  }
}

describe("pauseOnRateLimit", () => {
  it("asks nothing more with a credential the host limited until the time it named", async () => {
    const { clock, pass } = clockAt();
    const { host, state, limit } = limitingHost(120);
    const paused = pauseOnRateLimit(host, new LeftAlone(clock));

    limit(deployment);
    expect(await kindOf(paused.getRepository(deployment))).toBe("rate_limited");
    expect(state.asked).toBe(1);

    // Every question with that credential is answered in the host's place, with the time left.
    pass(30_000);
    const error = await paused.resolveRef(deployment, undefined).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GitHostError);
    expect((error as GitHostError).kind).toBe("rate_limited");
    expect((error as GitHostError).retryAfterSeconds).toBe(90);
    expect(await kindOf(paused.getTree(deployment, "a".repeat(40)))).toBe("rate_limited");
    expect(await kindOf(paused.readBlob(deployment, "b".repeat(40), 10))).toBe("rate_limited");
    expect(state.asked).toBe(1);

    pass(90_000);
    state.limited.clear();
    expect(await kindOf(paused.getRepository(deployment))).toBeUndefined();
    expect(state.asked).toBe(2);
  });

  it("keeps the deployment's credential apart from an installation's, and installations apart", async () => {
    const { clock } = clockAt();
    const { host, state, limit } = limitingHost(120);
    const paused = pauseOnRateLimit(host, new LeftAlone(clock));

    limit(installation);
    expect(await kindOf(paused.getRepository(installation))).toBe("rate_limited");
    expect(await kindOf(paused.getRepository(deployment))).toBeUndefined();
    expect(await kindOf(paused.getRepository(otherInstallation))).toBeUndefined();
    // The same account in another case is the same installation.
    expect(
      await kindOf(paused.getRepository({ ...installation, owner: "ACME", repo: "two" })),
    ).toBe("rate_limited");
    expect(state.asked).toBe(3);
  });

  it("pauses for a short while when the host names no time, and never longer than the cap", async () => {
    const { clock, pass } = clockAt();
    const unnamed = limitingHost();
    const shortly = pauseOnRateLimit(unnamed.host, new LeftAlone(clock));
    unnamed.limit(deployment);
    await kindOf(shortly.getRepository(deployment));
    pass(RATE_LIMIT_PAUSE_MS - 1);
    expect(await kindOf(shortly.getRepository(deployment))).toBe("rate_limited");
    expect(unnamed.state.asked).toBe(1);
    pass(1);
    await kindOf(shortly.getRepository(deployment));
    expect(unnamed.state.asked).toBe(2);

    const far = limitingHost(10 * MAX_RATE_LIMIT_PAUSE_MS);
    const capped = pauseOnRateLimit(far.host, new LeftAlone(clock));
    far.limit(deployment);
    await kindOf(capped.getRepository(deployment));
    pass(MAX_RATE_LIMIT_PAUSE_MS);
    far.state.limited.clear();
    expect(await kindOf(capped.getRepository(deployment))).toBeUndefined();
    expect(far.state.asked).toBe(2);
  });

  it("leaves a credential alone for what an archive read met, and reads none meanwhile", async () => {
    const { clock } = clockAt();
    const { host, state, limit } = limitingHost(60);
    const paused = pauseOnRateLimit(host, new LeftAlone(clock));
    const drain = async () => {
      for await (const _ of paused.readArchive?.(deployment, "a".repeat(40), {} as never) ?? []) {
        // nothing
      }
    };

    limit(deployment);
    expect(await kindOf(drain())).toBe("rate_limited");
    expect(await kindOf(drain())).toBe("rate_limited");
    expect(await kindOf(paused.getRepository(deployment))).toBe("rate_limited");
    expect(state.asked).toBe(1);
  });

  it("passes other answers through and leaves nothing alone for them", async () => {
    const { clock } = clockAt();
    const host: GitHost = {
      ...limitingHost().host,
      getRepository: async () => {
        throw new GitHostError("transient", "no answer");
      },
    };
    const paused = pauseOnRateLimit(host, new LeftAlone(clock));
    expect(await kindOf(paused.getRepository(deployment))).toBe("transient");
    expect(await kindOf(paused.resolveRef(deployment, undefined))).toBeUndefined();
  });
});

describe("pauseDirectoryOnRateLimit", () => {
  it("shares the deployment's pause with the repositories it reads", async () => {
    const { clock } = clockAt();
    const { host, state, limit } = limitingHost(60);
    const left = new LeftAlone(clock);
    const paused = pauseOnRateLimit(host, left);
    let listed = 0;
    const directory: GitHostDirectory = {
      getProfile: async () => {
        listed += 1;
        return {} as never;
      },
      listPublicRepositories: async () => {
        listed += 1;
        return {} as never;
      },
    };
    const pausedDirectory = pauseDirectoryOnRateLimit(directory, left);

    limit(deployment);
    await kindOf(paused.getRepository(deployment));
    expect(await kindOf(pausedDirectory.getProfile("gh", "acme"))).toBe("rate_limited");
    expect(await kindOf(pausedDirectory.listPublicRepositories("gh", "acme", 1))).toBe(
      "rate_limited",
    );
    expect(listed).toBe(0);
    expect(state.asked).toBe(1);

    // And a limit the directory meets pauses the repositories read with the same credential.
    const other = new LeftAlone(clock);
    const limitedDirectory = pauseDirectoryOnRateLimit(
      {
        getProfile: async () => {
          throw new GitHostError("rate_limited", "limited", { retryAfterSeconds: 60 });
        },
        listPublicRepositories: async () => ({}) as never,
      },
      other,
    );
    await kindOf(limitedDirectory.getProfile("gh", "acme"));
    state.limited.clear();
    expect(await kindOf(pauseOnRateLimit(host, other).getRepository(deployment))).toBe(
      "rate_limited",
    );
    expect(await kindOf(pauseOnRateLimit(host, other).getRepository(installation))).toBeUndefined();
  });
});

describe("LeftAlone", () => {
  it("forgets the key left alone longest ago once it holds more than it may", () => {
    const { clock } = clockAt();
    const left = new LeftAlone(clock, 2);
    left.leave("a", 1000);
    left.leave("b", 1000);
    left.leave("a", 1000);
    left.leave("c", 1000);
    expect(left.remaining("b")).toBe(0);
    expect(left.remaining("a")).toBe(1000);
    expect(left.remaining("c")).toBe(1000);
  });
});
