import type { Clock } from "@skillcdn/core";

/** The system's clock, moved ahead as far as a test says: what ends by time ends without a wait. */
export function movableClock(): Clock & { advance(milliseconds: number): void } {
  let offset = 0;
  return {
    now: () => new Date(Date.now() + offset),
    advance(milliseconds: number) {
      offset += milliseconds;
    },
  };
}

/** A clock that stands where it was set, at `start` or now, until a test moves it on. */
export function standingClock(
  start: number | string = Date.now(),
): Clock & { advance(milliseconds: number): void } {
  let at = new Date(start).getTime();
  return {
    now: () => new Date(at),
    advance(milliseconds: number) {
      at += milliseconds;
    },
  };
}
