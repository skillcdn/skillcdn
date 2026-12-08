import { useEffect, useState } from "react";

/**
 * How long a page has to have been seen, with the focus, before its decisive button takes a
 * click: longer than the gap between the two clicks of a double-click, short enough that
 * nobody who reads the page first waits for it.
 */
export const SETTLE_MS = 800;

/** What the watch needs of the browser; a test hands in its own. */
export interface AttentionSource {
  readonly document: EventTarget & {
    readonly visibilityState: string;
    hasFocus(): boolean;
  };
  readonly window: EventTarget;
}

/**
 * Watches whether a page has been in front of the person, visible and with the focus, for
 * `settleMs` without a break, and says so whenever that changes. Losing the focus or being
 * hidden starts the wait over. Returns what stops the watch.
 */
export function watchSettledAttention(
  source: AttentionSource,
  settleMs: number,
  onChange: (settled: boolean) => void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settled = false;
  const set = (value: boolean): void => {
    if (settled !== value) {
      settled = value;
      onChange(value);
    }
  };
  const restart = (): void => {
    clearTimeout(timer);
    timer = undefined;
    set(false);
    if (source.document.visibilityState === "visible" && source.document.hasFocus()) {
      timer = setTimeout(() => {
        timer = undefined;
        set(true);
      }, settleMs);
    }
  };
  restart();
  source.window.addEventListener("blur", restart);
  source.window.addEventListener("focus", restart);
  source.document.addEventListener("visibilitychange", restart);
  return () => {
    clearTimeout(timer);
    source.window.removeEventListener("blur", restart);
    source.window.removeEventListener("focus", restart);
    source.document.removeEventListener("visibilitychange", restart);
  };
}

/**
 * Whether the button that gives a person's answer away may take a click yet. A page that opens
 * this one under the person's pointer, in a window of its own or over itself, could otherwise
 * have the second click of a double-click land on the answer: the button waits until the page
 * has been in front of the person for a moment, from when there is something to answer
 * (`ready`), and again whenever it was out of their sight. False on the server and on the
 * browser's first render, so both render the same.
 */
export function useSettledAttention(ready: boolean, settleMs = SETTLE_MS): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    // A watch that starts again starts from nothing, whatever the one before had seen.
    setSettled(false);
    if (!ready) {
      return;
    }
    return watchSettledAttention({ document, window }, settleMs, setSettled);
  }, [ready, settleMs]);
  return ready && settled;
}
