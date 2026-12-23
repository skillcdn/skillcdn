// A session that ended elsewhere shows on a page as something the server refuses, and nothing
// else tells the page (session.tsx). Most refusals are ordinary ones, though, a wrong path or
// something that is not this person's, and a page may be refused several things at once: asking
// the server who is signed in after each of them would double what it is asked for nothing.

/** How long a person the server has just confirmed is taken to be signed in, whatever is refused. */
export const CONFIRMED_FOR_MS = 60_000;

export interface SessionDoubt {
  /**
   * Whether a refusal of this status is worth asking who is signed in. One that is counts as
   * asked, until `settled` says that the answer is there.
   */
  worthAsking(status: number): boolean;
  /** The question is answered: `confirmed` when somebody is signed in after all. */
  settled(confirmed: boolean): void;
}

/**
 * Says after which refusals to ask who is signed in: once however many come together, and once in
 * a while for those that are ordinary. The first of them asks, so that a session that ended is
 * noticed at the first thing refused; 401 always does, which nobody signed in is answered.
 */
export function sessionDoubt(now: () => number = Date.now): SessionDoubt {
  let asking = false;
  let confirmedAt = Number.NEGATIVE_INFINITY;
  return {
    worthAsking: (status) => {
      if (asking || (status !== 401 && now() - confirmedAt < CONFIRMED_FOR_MS)) {
        return false;
      }
      asking = true;
      return true;
    },
    settled: (confirmed) => {
      asking = false;
      if (confirmed) {
        confirmedAt = now();
      }
    },
  };
}
