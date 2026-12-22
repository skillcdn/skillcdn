import { addUsage } from "@skillcdn/db";
import { createTestDatabase, DEV_DATABASE_URL, type TestDatabase } from "@skillcdn/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLogger } from "./logger.js";

// What the log holds of an error. The database client's error for a statement that failed carries
// the values the statement ran with: the words of a search, the path of a read, the text of a
// file that was being indexed. The log is no place for them, so the statement and what the
// database said of it are all that is kept, and a failure is found by those.

const NOBODY = "00000000-0000-4000-8000-000000000000";
const PATH = "handbook/wages-2026.md";

let testDatabase: TestDatabase;
beforeAll(async () => {
  testDatabase = await createTestDatabase(process.env.TEST_DATABASE_URL ?? DEV_DATABASE_URL);
});
afterAll(async () => {
  await testDatabase?.drop();
});

/** What a statement that fails throws: a read of `PATH` counted for a repository that is none. */
async function failedStatement(): Promise<unknown> {
  try {
    await addUsage(
      testDatabase.database,
      [
        {
          scope: { accountId: NOBODY, repoId: NOBODY },
          day: "2026-03-09",
          metric: "file_read",
          subject: PATH,
          count: 1,
        },
      ],
      new Date("2026-03-09T12:00:00Z"),
    );
  } catch (error) {
    return error;
  }
  throw new Error("the statement was expected to fail");
}

interface LoggedError {
  readonly message: string;
  readonly stack: string;
  readonly [key: string]: unknown;
}

/** The line the logger writes for `error`, as text and as what it says of the error. */
function logged(error: unknown): { readonly line: string; readonly err: LoggedError } {
  const lines: string[] = [];
  const logger = createLogger({
    level: "info",
    role: "api",
    destination: { write: (line) => void lines.push(line) },
  });
  logger.error({ err: error, tool: "read_repo_file" }, "tool call failed");
  expect(lines).toHaveLength(1);
  const line = lines[0] ?? "";
  return { line, err: (JSON.parse(line) as { readonly err: LoggedError }).err };
}

describe("the log of an error", () => {
  it("holds the statement that failed and why, and none of the values it ran with", async () => {
    const error = await failedStatement();
    // The error itself carries them: this is what the log would hold if it took the error whole.
    expect(String((error as Error).message)).toContain(PATH);

    const { line, err } = logged(error);

    expect(line).not.toContain(PATH);
    expect(err).not.toHaveProperty("params");
    expect(err.message).toContain('insert into "usage_daily"');
    expect(err.message).toContain("violates foreign key constraint");
    expect(err.stack).toContain('insert into "usage_daily"');
    expect(err.stack).toMatch(/\n\s+at /);
  });

  it("leaves them out of an error that another one was thrown for", async () => {
    const error = new Error("the counts of a day were not written", {
      cause: await failedStatement(),
    });

    const { line, err } = logged(error);

    expect(line).not.toContain(PATH);
    expect(err.message).toContain("the counts of a day were not written");
    expect(err.message).toContain('insert into "usage_daily"');
    expect(err.message).toContain("violates foreign key constraint");
  });

  it("holds any other error as it is", () => {
    const error = Object.assign(new Error("the git host could not be reached"), {
      kind: "transient",
    });

    const { err } = logged(error);

    expect(err).toMatchObject({
      type: "Error",
      message: "the git host could not be reached",
      kind: "transient",
    });
    expect(err.stack).toContain("the git host could not be reached");
  });
});
