# ADR-0187: What a browser says of itself is read in core, for every program built on the published packages

- Status: Accepted
- Date: 2026-12-19
- Builds on [ADR-0166](0166-a-person-sees-their-sessions-and-past-sign-ins-and-a-session-has-no-absolute-lifetime.md) (a person sees their sessions and past sign-ins), whose rules for reading a browser it keeps and moves from the server into a package. Concerns [ADR-0047](0047-the-console-is-a-separate-repository-built-on-the-published-packages.md) (a program built on the published packages) and [ADR-0140](0140-the-address-scheme-and-the-rest-contracts-have-entry-points-that-load-only-what-they-need.md) (the entry points of `@skillcdn/core`).

## Context

The list of a person's sessions states what each browser said of itself: the kind of device, the browser's family and major version, the system, and a version or a model where the browser states a true one (ADR-0166 point 3). The functions that keep and read it were the server's own and in no published package. A program built on the published packages that keeps sessions of its own and lists them for their person could read a browser only by rules of its own: a second set, which drifts from the server's the day either is mended.

The rules also had a gap. A Chrome that runs without a window says `HeadlessChrome/<version>` in its user agent where the others say `Chrome/<version>`, and the build made to run that way names `HeadlessChrome` among the brands of its client hints (both seen with version 159). From a user agent alone no browser was read, and from the brands the name was shown as it was sent.

## Decision

1. **`browserSaidOf(headers)` and `deviceFactsOf(said)` are exported by `@skillcdn/core`**, with their types `BrowserSaid` and `DeviceFacts` and with `MAX_USER_AGENT_LENGTH`, from a module beside the contract of the sessions (`rest/client-device.ts`). They are the functions the server keeps and lists a session with, under the rules of ADR-0166 points 2 and 3, which do not change.
2. **The headers are whatever answers `get(name)` with a string or `null`**, as the web's `Headers` does. The package loads no platform library and declares no HTTP type, so the function names the one method it calls.
3. **Each function bounds what it reads.** `browserSaidOf` cuts what it keeps, as before, and `deviceFactsOf` reads a text no further than it would have been kept, so a caller that kept a whole header is read within the same bounds.
4. **The main entry point alone exports them.** `@skillcdn/core/rest` is for a program that starts often (ADR-0140), and what reads the headers of a request is a server, which starts once.
5. **A Chrome that runs without a window is read as Chrome**, with its major version: by the token `HeadlessChrome/<version>` of a user agent and by the brand `HeadlessChrome` of the client hints. The more specific tokens still win, so another browser built on it and run the same way goes by its own name. Nothing says how a browser is run.

## Consequences

- A program built on the published packages lists a session's browser as a deployment does, the client hints included, and keeps no rules of its own.
- **The rules are a public surface:** a change to what is read from a user agent or a hint changes what another program shows, and is said in the changelog. The facts stay the browser's own word, shown to the session's person and deciding nothing (ADR-0166).
- The server imports the two functions from the package, and their tests moved with them.
- A session of a Chrome without a window that was kept before this change is listed as Chrome from now on, since the list reads what was kept when it is asked for.
- **Rejected:**
  - leaving each program its rules: two sets that drift, and a browser listed under one name here and another there;
  - a package of its own for the reading: one module without a dependency, beside the contract whose facts it makes;
  - exporting it from `@skillcdn/core/rest` as well: nothing that starts often reads a request's headers, and a name is added to a narrow entry point the day a program gains by it;
  - taking the web's `Headers` by loading a platform library into the package: the types of one runtime in a package that runs in every one, for a single method;
  - saying that a browser runs without a window: the list names a browser for its person and nothing is decided by it, so a mark for it would be a judgment that the browser's own word cannot carry.
