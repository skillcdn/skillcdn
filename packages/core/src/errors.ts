/**
 * Base class for errors that cross a boundary. `code` is stable and safe to show; `message` is for
 * logs. Edges translate the code into an HTTP or MCP error and never forward the message blindly.
 */
export class DomainError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
  }
}

/**
 * A request refused because its client made more of its kind than a server takes from one client
 * in a time (docs/specs/rest.md, `request.limited`): the caller's to make again, in
 * `retryAfterSeconds`. The message says when and nothing else, so an edge may show it as it is.
 */
export class RequestLimitedError extends DomainError {
  declare readonly code: "request.limited";
  /** How long until the request is taken again, in whole seconds, one at least. */
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    const seconds = Math.max(1, Math.ceil(retryAfterSeconds));
    super(
      "request.limited",
      `Too many requests. Try again in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`,
    );
    this.retryAfterSeconds = seconds;
  }
}
