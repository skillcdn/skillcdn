import { REST_ROUTES, restMeSchema } from "@skillcdn/core";
import {
  findRepoByAlias,
  findUserByHostAccount,
  saveRepoPermission,
  saveRepository,
} from "@skillcdn/db";
import type { TestDatabase } from "@skillcdn/db/testing";
import type { FixtureLogin } from "./fixture-login.js";
import type { Harness } from "./harness.js";
import { get } from "./requests.js";

// Test support: people of the fixture git host who belong to one test alone, and what the
// private repositories of `acme` are to them.

/** The private repositories the fixture host's app is installed on, as MCP addresses. */
export const SECRET = "/gh/acme/secret-skills";
export const OTHER = "/gh/acme/other-secrets";

let newcomers = 0;
/**
 * A person nobody else in a test file is, by the name they sign in under. The tests of a file
 * share a database, and what a person made stays theirs from one test to the next. They see both
 * private repositories and administer neither, unless told otherwise.
 */
export function newcomer(
  login: FixtureLogin,
  sees: readonly string[] = ["secret-skills", "other-secrets"],
  administers: readonly string[] = [],
): string {
  newcomers += 1;
  const name = `newcomer-${newcomers}`;
  login.people[name] = {
    user: { hostAccountId: String(7000 + newcomers), login: name, name: undefined },
    sees: [...sees],
    administers: [...administers],
  };
  return name;
}

/** Who the server says a session is, or `null` where it is nobody's. */
export const whoIs = async (h: Pick<Harness, "request">, cookie?: string) =>
  restMeSchema.parse(await (await get(h, REST_ROUTES.me, cookie)).json()).user;

/**
 * Does `during` while the name of {@link SECRET} means another repository, one the person may
 * read as well: what a token is bound to is the repository, and the name alone does not make an
 * address its own. The name then goes back to the repository the other tests know it as.
 */
export async function whileAnotherHasTheName(
  { database }: TestDatabase,
  login: FixtureLogin,
  person: string,
  during: () => Promise<void>,
): Promise<void> {
  const alias = { host: "gh", owner: "acme", repo: "secret-skills" } as const;
  const original = await findRepoByAlias(database, alias);
  const user = await findUserByHostAccount(database, {
    host: "gh",
    hostAccountId: login.people[person]?.user.hostAccountId ?? "",
  });
  if (original === undefined || user === undefined) {
    throw new Error("the repository and its reader were not saved");
  }
  const other = await saveRepository(
    database,
    alias,
    { ...original.repository, hostRepoId: "424242" },
    new Date(),
  );
  await saveRepoPermission(database, { userId: user.id, repoId: other.id }, true, new Date());
  try {
    await during();
  } finally {
    await saveRepository(database, alias, original.repository, new Date());
  }
}
