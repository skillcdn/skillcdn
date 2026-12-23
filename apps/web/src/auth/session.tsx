import type { RestUser } from "@skillcdn/core";
import {
  createContext,
  type ReactNode,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useState,
} from "react";
import { ApiError, api, onRefusal } from "../api/client.js";
import { readSignIn, type SignInWay } from "../site.js";
import { sessionDoubt } from "./doubt.js";

// Who is signed in on this browser. Everything that depends on a person hangs off this one
// value: the menu in the header, the pages of the account, and what a page of a private
// repository says to someone who cannot open it. A later feature that belongs to a person reads
// it the same way.

export type Session =
  /** Not asked yet: what the server renders, and the browser until it has asked. */
  | { readonly status: "unknown" }
  /** Nobody can sign in on this deployment: nothing about signing in is shown. */
  | { readonly status: "disabled" }
  /** Nobody is signed in on this browser, and people sign in as `signsInWith` says. */
  | { readonly status: "anonymous"; readonly signsInWith: SignInWay }
  | { readonly status: "user"; readonly user: RestUser };

/** Who is signed in, and how often that has become somebody else while the page was open. */
export interface Signed {
  readonly session: Session;
  /**
   * Grows whenever the person signed in is another one than before, or nobody any more, or
   * somebody at last. What a page holds was answered for the person it was asked for, so the
   * app starts the page afresh with every turn (app.tsx) and no page has to think of it.
   */
  readonly turn: number;
}

/** The person a session is of: `null` for nobody, `undefined` while it is not known. */
function personOf(session: Session): string | null | undefined {
  switch (session.status) {
    case "unknown":
      return undefined;
    case "user":
      return `${session.user.host} ${session.user.login}`;
    default:
      return null;
  }
}

/**
 * What is known once `session` is. Learning it for the first time is no turn, and hearing what
 * was known already changes nothing: what the page shows is not rendered again for it.
 */
export function nextSigned(known: Signed, session: Session): Signed {
  if (JSON.stringify(session) === JSON.stringify(known.session)) {
    return known;
  }
  const before = personOf(known.session);
  const same = before === undefined || before === personOf(session);
  return { session, turn: same ? known.turn : known.turn + 1 };
}

const NOT_ASKED: Signed = { session: { status: "unknown" }, turn: 0 };

export interface SessionValue extends Signed {
  /** Asks again who is signed in, after something that may have changed it. */
  readonly refresh: () => void;
  /** Ends the session on this browser. Resolves once the server has forgotten it. */
  readonly signOut: () => Promise<void>;
}

/** Provided by `SessionProvider`; a test provides it directly to render a page for someone. */
export const SessionContext = createContext<SessionValue>({
  ...NOT_ASKED,
  refresh: () => undefined,
  signOut: async () => undefined,
});

export function useSession(): SessionValue {
  return useContext(SessionContext);
}

/** The person signed in, or `undefined` for every other state. */
export function useUser(): RestUser | undefined {
  const { session } = useSession();
  return session.status === "user" ? session.user : undefined;
}

/**
 * Tells `restored` whenever the browser brings the page back as it was left, out of its
 * back-forward cache, instead of loading it. Such a page still shows who was signed in when it
 * was left: someone who signed in and goes back would find a page that offers to sign them in.
 * Returns the way to stop listening.
 */
export function onPageRestored(page: EventTarget, restored: () => void): () => void {
  const shown = (event: Event) => {
    if ((event as PageTransitionEvent).persisted) {
      restored();
    }
  };
  page.addEventListener("pageshow", shown);
  return () => page.removeEventListener("pageshow", shown);
}

/** One time of asking who is signed in: another object is another time. */
interface Asked {
  /** Because somebody signed in was refused something, to hear whether they still are. */
  readonly inDoubt: boolean;
}

/**
 * Asks the server who is signed in, once the page is up, and again when the browser brings the
 * page back out of its cache and when somebody signed in is refused something: their session
 * may have ended elsewhere (doubt.ts says how often). Nothing is asked by a clock. The server
 * renders every page without knowing, so that one document serves everyone; the first render in
 * the browser matches it, and the answer arrives after.
 */
export function SessionProvider(props: { readonly children: ReactNode }) {
  const [{ session, turn }, setSession] = useReducer(nextSigned, NOT_ASKED);
  const [asked, setAsked] = useState<Asked>({ inDoubt: false });
  const [doubt] = useState(() => sessionDoubt());

  useEffect(() => {
    const { inDoubt } = asked;
    const way = readSignIn();
    if (way === undefined) {
      setSession({ status: "disabled" });
      return;
    }
    const anonymous: Session = { status: "anonymous", signsInWith: way };
    const controller = new AbortController();
    const learn = (answer: Session) => {
      if (!controller.signal.aborted) {
        // A transition, since the script of the page may still be on its way: anything more
        // urgent would take away what the server rendered of it and show it as loading.
        startTransition(() => setSession(answer));
      }
    };
    api.me(controller.signal).then(
      (me) => {
        learn(me.user === null ? anonymous : { status: "user", user: me.user });
        if (inDoubt) {
          doubt.settled(me.user !== null);
        }
      },
      (error: unknown) => {
        if (error instanceof ApiError && error.status === 404) {
          // A server that does not know the question is one where nobody signs in.
          learn({ status: "disabled" });
        } else if (!inDoubt) {
          // A server in trouble: the page works as it does for a visitor who is not signed in.
          // Where it was only to confirm the person, they stay who they were: a page that
          // started afresh would ask a server in trouble for everything on it again.
          learn(anonymous);
        }
        if (inDoubt) {
          doubt.settled(false);
        }
      },
    );
    return () => controller.abort();
  }, [asked, doubt]);

  const refresh = useCallback(() => setAsked({ inDoubt: false }), []);
  useEffect(() => onPageRestored(window, refresh), [refresh]);
  const signedIn = session.status === "user";
  useEffect(
    () =>
      signedIn
        ? onRefusal((status) => {
            if (doubt.worthAsking(status)) {
              setAsked({ inDoubt: true });
            }
          })
        : undefined,
    [signedIn, doubt],
  );
  const signOut = useCallback(async () => {
    await api.signOut();
    setSession({ status: "anonymous", signsInWith: readSignIn() ?? "host" });
  }, []);
  const value = useMemo(
    () => ({ session, turn, refresh, signOut }),
    [session, turn, refresh, signOut],
  );
  return <SessionContext.Provider value={value}>{props.children}</SessionContext.Provider>;
}
