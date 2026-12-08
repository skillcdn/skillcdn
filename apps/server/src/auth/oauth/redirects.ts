// What a client may be sent back to with an authorization code (docs/specs/permissions.md).
// Pure rules, checked when a client is registered or its document is read, and again when a
// request names where to send the answer.

export const MAX_REDIRECT_URI_LENGTH = 1024;

/** Schemes that run something in the browser, or read from it, instead of leading to a client. */
const FORBIDDEN_SCHEMES = new Set([
  "javascript:",
  "data:",
  "vbscript:",
  "file:",
  "blob:",
  "about:",
  "ws:",
  "wss:",
  "ftp:",
]);

/**
 * Schemes that the operating system hands to a browser, which opens the web page the link writes
 * after the scheme. Such a link reads as an app's own, and the consent page would say the answer
 * goes to an app on the computer, while it lands on whatever site the link names. Not every
 * browser's scheme can be known; the consent page shows a link of an app's own whole for that.
 */
const BROWSER_SCHEMES = new Set([
  "microsoft-edge:",
  "microsoft-edge-http:",
  "microsoft-edge-https:",
  "x-safari-http:",
  "x-safari-https:",
  "googlechrome:",
  "googlechromes:",
  "googlechrome-x-callback:",
  "firefox:",
  "firefox-focus:",
  "brave:",
  "opera-http:",
  "opera-https:",
  // An address for the system to resolve to an app, which falls back to a web page when it says so.
  "intent:",
  "android-app:",
]);

/**
 * Schemes a web page may ask the browser to hand it the links of, besides any `web+` scheme:
 * the HTML standard's safelist for registering a protocol handler. Whatever page took one gets
 * an answer sent by such a link, and no app's answer travels by one of them.
 */
const WEB_HANDLER_SCHEMES = new Set([
  "bitcoin:",
  "cabal:",
  "dat:",
  "did:",
  "dweb:",
  "ethereum:",
  "ftp:",
  "ftps:",
  "geo:",
  "hyper:",
  "im:",
  "ipfs:",
  "ipns:",
  "irc:",
  "ircs:",
  "magnet:",
  "mailto:",
  "matrix:",
  "mms:",
  "news:",
  "nntp:",
  "openpgp4fpr:",
  "sftp:",
  "sip:",
  "sms:",
  "smsto:",
  "ssb:",
  "ssh:",
  "tel:",
  "urn:",
  "webcal:",
  "wtai:",
  "xmpp:",
]);

/** Whether a web page may have the browser hand it the links of a scheme. */
function isWebHandlerScheme(protocol: string): boolean {
  return protocol.startsWith("web+") || WEB_HANDLER_SCHEMES.has(protocol);
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** True for `http://localhost`, `http://127.0.0.1` and `http://[::1]`, on any port. */
export function isLoopbackRedirect(uri: string): boolean {
  const url = URL.parse(uri);
  return url !== null && url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * Why a URI cannot be a redirect URI, or `undefined` when it can: `https` anywhere, `http` only
 * to this computer, or a scheme of the client's own, as an installed app registers one, and not
 * one a browser answers to. Never a fragment, which is where a browser would keep the answer to
 * itself.
 */
export function redirectUriProblem(uri: string): string | undefined {
  if (uri.length > MAX_REDIRECT_URI_LENGTH) {
    return `a redirect URI has at most ${MAX_REDIRECT_URI_LENGTH} characters`;
  }
  const url = URL.parse(uri);
  if (url === null) {
    return "a redirect URI is an absolute URI";
  }
  if (url.hash !== "" || uri.includes("#")) {
    return "a redirect URI has no fragment";
  }
  if (url.username !== "" || url.password !== "") {
    return "a redirect URI carries no credentials";
  }
  if (url.protocol === "https:") {
    return undefined;
  }
  if (url.protocol === "http:") {
    return LOOPBACK_HOSTS.has(url.hostname)
      ? undefined
      : "a redirect URI uses https, unless it leads to this computer";
  }
  if (FORBIDDEN_SCHEMES.has(url.protocol)) {
    return "a redirect URI leads to a client, not into the browser";
  }
  if (BROWSER_SCHEMES.has(url.protocol)) {
    return "a redirect URI of an app's own is not one that opens a web page in a browser";
  }
  return isWebHandlerScheme(url.protocol)
    ? "a redirect URI of an app's own is not one that a web page can answer to"
    : undefined;
}

/**
 * Whether the URI a request names is one the client registered: the same string, or, for a
 * client on this computer, the same but for the port, which such a client only learns when it
 * starts listening (RFC 8252, section 7.3).
 */
export function isRegisteredRedirect(registered: readonly string[], presented: string): boolean {
  if (registered.includes(presented)) {
    return true;
  }
  if (!isLoopbackRedirect(presented)) {
    return false;
  }
  const wanted = new URL(presented);
  return registered.some((candidate) => {
    if (!isLoopbackRedirect(candidate)) {
      return false;
    }
    const known = new URL(candidate);
    return (
      known.hostname === wanted.hostname &&
      known.pathname === wanted.pathname &&
      known.search === wanted.search
    );
  });
}

/** Whether a URI is on the web, where its host says who receives what is sent to it. */
function isWebUri(url: URL): boolean {
  return url.protocol === "https:" || url.protocol === "http:";
}

/**
 * Whether the answer goes to an app on the person's own computer rather than to a site: an
 * address of the computer itself, or a link scheme an installed app answers to. A scheme that
 * is refused as a redirect URI, the browser's own and those a web page can answer to among
 * them, is none of these.
 */
export function isLocalRedirect(uri: string): boolean {
  const url = URL.parse(uri);
  return (
    url !== null &&
    (isLoopbackRedirect(uri) || (!isWebUri(url) && redirectUriProblem(uri) === undefined))
  );
}

/**
 * Who a person is sent back to, as the consent page names it: the host of a web address, and
 * the scheme of an app's own. Whatever a scheme of an app's own writes after it names no host,
 * however much it looks like one: `com.example.app://github.com/x` leads to the app that
 * answers to `com.example.app:`, and to no site.
 */
export function redirectHostOf(uri: string): string {
  const url = URL.parse(uri);
  if (url === null) {
    return uri;
  }
  return isWebUri(url) ? url.host : url.protocol;
}

/**
 * The link of an app's own an answer is sent with, whole, for the consent page to show beside
 * its scheme; `undefined` for a web address, whose host says who receives the answer. The scheme
 * names the app, but not where the app goes with the rest of the link, and some apps open a page
 * on the web with it. It is the link as a browser reads it, which is the one the browser opens,
 * and holds nothing that could make it read as another: whatever is not plain ASCII is escaped.
 */
export function appLinkOf(uri: string): string | undefined {
  const url = URL.parse(uri);
  return url === null || isWebUri(url) ? undefined : url.href;
}
