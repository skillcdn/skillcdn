import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTLE_MS, watchSettledAttention } from "./use-settled-attention.js";

/** A page as the watch sees it, which a test shows, hides, focuses and blurs. */
function fakePage(state: { visible: boolean; focused: boolean }) {
  const document = new (class extends EventTarget {
    get visibilityState() {
      return state.visible ? "visible" : "hidden";
    }
    hasFocus() {
      return state.focused;
    }
  })();
  const window = new EventTarget();
  const seen: boolean[] = [];
  return {
    source: { document, window },
    seen,
    onChange: (settled: boolean) => seen.push(settled),
    blur() {
      state.focused = false;
      window.dispatchEvent(new Event("blur"));
    },
    focus() {
      state.focused = true;
      window.dispatchEvent(new Event("focus"));
    },
    hide() {
      state.visible = false;
      document.dispatchEvent(new Event("visibilitychange"));
    },
    show() {
      state.visible = true;
      document.dispatchEvent(new Event("visibilitychange"));
    },
  };
}

describe("a page's decisive button", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("takes a click once the page has been seen, with the focus, for a moment", () => {
    const page = fakePage({ visible: true, focused: true });
    const stop = watchSettledAttention(page.source, SETTLE_MS, page.onChange);
    expect(SETTLE_MS).toBeGreaterThanOrEqual(600);
    expect(SETTLE_MS).toBeLessThanOrEqual(1000);
    // The second click of a double-click lands well within the moment.
    vi.advanceTimersByTime(SETTLE_MS - 1);
    expect(page.seen).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(page.seen).toEqual([true]);
    stop();
  });

  it("waits again from the start whenever the page loses the focus or is hidden", () => {
    const page = fakePage({ visible: true, focused: true });
    const stop = watchSettledAttention(page.source, SETTLE_MS, page.onChange);
    vi.advanceTimersByTime(SETTLE_MS);
    expect(page.seen).toEqual([true]);

    // Another window comes in front: nothing is taken until the page has been back a while.
    page.blur();
    expect(page.seen).toEqual([true, false]);
    vi.advanceTimersByTime(SETTLE_MS * 3);
    expect(page.seen).toEqual([true, false]);
    page.focus();
    vi.advanceTimersByTime(SETTLE_MS - 1);
    expect(page.seen).toEqual([true, false]);
    vi.advanceTimersByTime(1);
    expect(page.seen).toEqual([true, false, true]);

    // Hidden while still waiting: the wait starts over once it is seen again.
    page.hide();
    expect(page.seen).toEqual([true, false, true, false]);
    page.show();
    vi.advanceTimersByTime(SETTLE_MS / 2);
    page.blur();
    page.focus();
    vi.advanceTimersByTime(SETTLE_MS - 1);
    expect(page.seen).toEqual([true, false, true, false]);
    vi.advanceTimersByTime(1);
    expect(page.seen).toEqual([true, false, true, false, true]);
    stop();
  });

  it("waits for a page that opened behind another window until it comes in front", () => {
    const page = fakePage({ visible: false, focused: false });
    const stop = watchSettledAttention(page.source, SETTLE_MS, page.onChange);
    vi.advanceTimersByTime(SETTLE_MS * 5);
    expect(page.seen).toEqual([]);
    // Seen, but another window still has the focus.
    page.show();
    vi.advanceTimersByTime(SETTLE_MS * 5);
    expect(page.seen).toEqual([]);
    page.focus();
    vi.advanceTimersByTime(SETTLE_MS);
    expect(page.seen).toEqual([true]);
    stop();
  });

  it("stops watching when it is told to", () => {
    const page = fakePage({ visible: true, focused: true });
    const stop = watchSettledAttention(page.source, SETTLE_MS, page.onChange);
    stop();
    vi.advanceTimersByTime(SETTLE_MS * 2);
    page.blur();
    page.focus();
    vi.advanceTimersByTime(SETTLE_MS * 2);
    expect(page.seen).toEqual([]);
  });
});
