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
