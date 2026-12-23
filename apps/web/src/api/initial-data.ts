import { createContext } from "react";

// Answers the server already has when it renders a page, keyed like the resources the page asks
// for (keys.ts). They travel in a JSON element of the page, so that the browser renders exactly
// what the server rendered and hydrates instead of loading everything again.

export interface InitialError {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly directories?: readonly string[];
}

export type InitialResource =
  | { readonly ready: unknown; readonly error?: undefined }
  | { readonly error: InitialError; readonly ready?: undefined };

export type InitialData = Readonly<Record<string, InitialResource>>;

export const InitialDataContext = createContext<InitialData>({});

/**
 * Whether the page may still take the answers it was rendered with. They are the server's for
 * the location it rendered, as it answered whoever was signed in, a private repository's among
 * them: once the page is at another location, or somebody else is signed in, or nobody any more,
 * a page that asks for something asks the server again, so that nothing is shown from memory
 * that the server would not answer now.
 */
export interface InitialDataHold {
  /** The location the page was rendered at: its path and query. */
  readonly rendered: string;
  /** The answers may still be used; once not, never again. */
  readonly given: boolean;
}

export const holdInitialData = (rendered: string): InitialDataHold => ({ rendered, given: true });

/**
 * The hold at `here`, in this turn of who is signed in (`Signed`), of which the first is the
 * one the page was rendered in; the same object when nothing changed.
 */
export function nextInitialDataHold(
  hold: InitialDataHold,
  here: string,
  turn: number,
): InitialDataHold {
  const given = hold.given && here === hold.rendered && turn === 0;
  return given === hold.given ? hold : { rendered: hold.rendered, given };
}

export const INITIAL_DATA_ELEMENT_ID = "skillcdn-data";

/**
 * Takes what the page carries for the browser out of it, or nothing when it carries nothing
 * readable. It does not stay in the document, where it would outlast the page it is of and the
 * session it was answered in.
 */
export function takeInitialData(): InitialData {
  const element = document.getElementById(INITIAL_DATA_ELEMENT_ID);
  if (element === null) {
    return {};
  }
  element.remove();
  try {
    const parsed: unknown = JSON.parse(element.textContent ?? "");
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as InitialData)
      : {};
  } catch {
    return {};
  }
}

/** The element that carries the data: JSON, with "<" escaped so that nothing in it is markup. */
export function renderInitialData(data: InitialData): string {
  const lessThan = `${String.fromCodePoint(92)}u003c`;
  return `<script type="application/json" id="${INITIAL_DATA_ELEMENT_ID}">${JSON.stringify(data).replaceAll("<", lessThan)}</script>`;
}
