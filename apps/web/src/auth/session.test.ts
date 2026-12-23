import { describe, expect, it } from "vitest";
import { ACCOUNT, GIT_HOST_USER, signedIn, signedOut } from "../../testing/people.js";
import { nextSigned, onPageRestored, type Session } from "./session.js";

/** A `pageshow` as a browser sends it: `persisted` says the page came back out of its cache. */
function pageshow(persisted: boolean): Event {
  return Object.assign(new Event("pageshow"), { persisted });
}

describe("a page the browser brings back as it was left", () => {
  it("is told so, and a page that was loaded is not", () => {
    const page = new EventTarget();
    let told = 0;
    const stop = onPageRestored(page, () => {
      told += 1;
    });
    // A page that was loaded asks who is signed in as it comes up; showing it says nothing new.
    page.dispatchEvent(pageshow(false));
    expect(told).toBe(0);
    // Back out of the back-forward cache: whoever signed in or out since is not on it.
    page.dispatchEvent(pageshow(true));
    page.dispatchEvent(pageshow(true));
    expect(told).toBe(2);
    page.dispatchEvent(new Event("pagehide"));
    expect(told).toBe(2);
    stop();
    page.dispatchEvent(pageshow(true));
    expect(told).toBe(2);
  });
});

describe("the turn a page is in", () => {
  const UNKNOWN: Session = { status: "unknown" };
  const NOBODY = signedOut("local");

  it.for<{ readonly what: string; readonly sessions: readonly Session[]; readonly turn: number }>([
    { what: "learning that somebody is signed in", sessions: [signedIn(ACCOUNT)], turn: 0 },
    { what: "learning that nobody is", sessions: [NOBODY], turn: 0 },
    {
      what: "asking again and hearing of the same person, with another role",
      sessions: [signedIn(ACCOUNT), signedIn({ ...ACCOUNT, role: "admin" })],
      turn: 0,
    },
    { what: "hearing again of nobody", sessions: [NOBODY, NOBODY], turn: 0 },
    { what: "signing in", sessions: [NOBODY, signedIn(ACCOUNT)], turn: 1 },
    { what: "signing out", sessions: [signedIn(ACCOUNT), NOBODY], turn: 1 },
    {
      what: "somebody else signed in, in another tab",
      sessions: [signedIn(ACCOUNT), signedIn(GIT_HOST_USER)],
      turn: 1,
    },
    {
      what: "the same name at another host",
      sessions: [signedIn(GIT_HOST_USER), signedIn({ ...GIT_HOST_USER, host: "local" })],
      turn: 1,
    },
    {
      what: "signing out and in again",
      sessions: [signedIn(ACCOUNT), NOBODY, signedIn(ACCOUNT)],
      turn: 2,
    },
  ])("$what: $turn", ({ sessions, turn }) => {
    const known = sessions.reduce(nextSigned, { session: UNKNOWN, turn: 0 });
    expect(known).toEqual({ session: sessions.at(-1), turn });
  });

  it.for<readonly [string, Session, Session]>([
    ["the person signed in", signedIn(ACCOUNT), signedIn({ ...ACCOUNT })],
    ["nobody", NOBODY, signedOut("local")],
    ["a deployment nobody signs in at", { status: "disabled" }, { status: "disabled" }],
  ])("renders nothing again for hearing of %s once more", ([, before, again]) => {
    const known = nextSigned({ session: UNKNOWN, turn: 0 }, before);
    expect(nextSigned(known, again)).toBe(known);
  });

  it("hears a change of what the person is, in the turn they are in", () => {
    const known = nextSigned({ session: UNKNOWN, turn: 0 }, signedIn(ACCOUNT));
    for (const changed of [{ role: "admin" as const }, { name: "Dana B." }, { avatar: "x" }]) {
      const session = signedIn({ ...ACCOUNT, ...changed });
      expect(nextSigned(known, session)).toEqual({ session, turn: 0 });
    }
  });
});
