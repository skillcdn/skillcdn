import { MANAGE_PAGE_LIMIT, MANAGE_PAGE_MAX, MANAGE_QUERY_MAX_LENGTH } from "@skillcdn/core";
import * as z from "zod";

// What the lists of the admin API that an administrator reads as well are asked a page of with
// (ADR-0183): how many rows, where the page before ended, and a text to search them by. A page
// starts after the key of the last row of the one before (keyset, never an offset), so that
// rows made or removed meanwhile neither repeat a row nor skip one.

/** How many rows a page holds: {@link MANAGE_PAGE_LIMIT} unless said, {@link MANAGE_PAGE_MAX} at most. */
export const pageLimit = z.coerce
  .number()
  .int()
  .min(1)
  .max(MANAGE_PAGE_MAX)
  .default(MANAGE_PAGE_LIMIT);

/** The text a list is searched by, without the spaces around it; nothing for an empty one. */
export const pageSearch = z
  .string()
  .max(MANAGE_QUERY_MAX_LENGTH)
  .transform((text) => text.trim())
  .transform((text) => (text === "" ? undefined : text));

/** The longest key of text a cursor holds: an email, or a pack's `<owner>/<name>`. */
const MAX_KEY_LENGTH = 512;

/** A cursor that is a key of text: the key in base64url, so that a query string carries it as it is. */
export function textCursor(key: string): string {
  return Buffer.from(key, "utf8").toString("base64url");
}

/** The key a cursor of text holds, or nothing for a cursor that is none this server made. */
export function keyOfTextCursor(cursor: string): string | undefined {
  if (cursor.length === 0 || cursor.length > MAX_KEY_LENGTH * 2) {
    return undefined;
  }
  const key = Buffer.from(cursor, "base64url").toString("utf8");
  // Decoding takes what is no base64url too, by leaving it out: only a cursor written back the
  // same is one.
  return key.length > 0 && key.length <= MAX_KEY_LENGTH && textCursor(key) === cursor
    ? key
    : undefined;
}

/** Where a list newest first stops: the moment and the id of its last row. */
export interface MomentPosition {
  readonly createdAt: Date;
  readonly id: string;
}

/** A cursor of a list newest first: the moment in milliseconds and the id. */
export function momentCursor(position: MomentPosition): string {
  return `${position.createdAt.getTime()}_${position.id}`;
}

/** The position a cursor of a list newest first holds, or nothing for one that is none. */
export function positionOfMomentCursor(cursor: string): MomentPosition | undefined {
  const match = /^(\d{1,15})_([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(cursor);
  if (match?.[1] === undefined || match[2] === undefined) {
    return undefined;
  }
  return { createdAt: new Date(Number(match[1])), id: match[2] };
}
