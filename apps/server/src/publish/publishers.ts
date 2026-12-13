import type { RestPublisher } from "@skillcdn/core";
import { type Database, findPackTokenAuthors } from "@skillcdn/db";

// Who published, as the record and a manifest keep it, and as the REST API shows it (ADR-0178).
// Neither keeps the account that made a token: it is read from the token itself when the record
// is read, so a token that is gone says its label alone.

/**
 * Who published, as it is kept: the operator; a token by its id and the label it had then; or an
 * administrator by their account's id and the email it had then.
 */
export type StoredPublisher =
  | { readonly kind: "operator" }
  | { readonly kind: "token"; readonly id: string | null; readonly label: string }
  | { readonly kind: "account"; readonly id: string | null; readonly label: string };

/** How each of `publishers` is shown: a token an account made, while it lasts, says whose it is. */
export async function publishersShown(
  database: Database,
  publishers: Iterable<StoredPublisher | null>,
): Promise<(by: StoredPublisher) => RestPublisher> {
  const ids: string[] = [];
  for (const by of publishers) {
    if (by?.kind === "token" && by.id !== null) {
      ids.push(by.id);
    }
  }
  const authors = await findPackTokenAuthors(database, ids);
  return (by) => {
    if (by.kind === "operator") {
      return { kind: "operator" };
    }
    if (by.kind === "account") {
      return { kind: "account", id: by.id, label: by.label };
    }
    const author = by.id === null ? undefined : authors.get(by.id);
    return {
      kind: "token",
      id: by.id,
      label: by.label,
      account: author === undefined ? null : { email: author.email, name: author.name },
    };
  };
}
