import { MIN_PART_LENGTH } from "../dev/docs.js";

/** A sentence repeated until a section that holds it is long enough to be a page of its own. */
export const long = (sentence: string): string =>
  Array.from({ length: Math.ceil(MIN_PART_LENGTH / sentence.length) + 1 }, () => sentence).join(
    " ",
  );

/** The text of the file that says which pages the documentation has. */
export const nav = (sections: unknown): string => JSON.stringify({ sections });
