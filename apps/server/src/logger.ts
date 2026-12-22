import { failedStatementOf } from "@skillcdn/db";
import { type DestinationStream, type Logger, pino, stdSerializers } from "pino";
import type { Role } from "./roles.js";

export type { Logger };

/** How far down the causes of an error a failed statement is looked for. */
const CAUSES_READ = 8;

/**
 * An error as the log holds it: its type, its message and stack with those of its causes, and
 * what else it carries. The error of a statement that failed carries the values the statement
 * ran with, in its message and beside it: the words of a search, the path of a read, the text of
 * a file. Those are left out, wherever among the causes that error is; the statement and what the
 * database said of it stay, and a failure is found by them.
 */
function serializeError(error: unknown): unknown {
  const logged = stdSerializers.err(error as Error);
  if (logged === error) {
    // Not an error: the standard serializer hands such a value back as it is.
    return logged;
  }
  let said = error;
  for (let depth = 0; depth < CAUSES_READ && said instanceof Error; depth += 1) {
    const statement = failedStatementOf(said);
    if (statement !== undefined) {
      const kept = `Failed statement: ${statement}`;
      logged.message = logged.message.split(said.message).join(kept);
      logged.stack = logged.stack.split(said.message).join(kept);
      if (said === error) {
        delete logged.query;
        delete logged.params;
      }
    }
    said = said.cause;
  }
  return logged;
}

/**
 * JSON logs to stdout, or to `destination` where a test reads them. Callers log ids, names and
 * codes, never content or credentials. Two fences stand behind that rule: an error under `err`
 * is written without the values of a statement that failed, and the redaction below is for
 * objects that carry more than was meant to be logged.
 */
export function createLogger(options: {
  readonly level: string;
  readonly role: Role;
  readonly destination?: DestinationStream;
}): Logger {
  return pino(
    {
      level: options.level,
      base: { role: options.role },
      timestamp: pino.stdTimeFunctions.isoTime,
      serializers: { err: serializeError },
      redact: {
        paths: [
          "authorization",
          "token",
          "*.authorization",
          "*.token",
          "*.headers.authorization",
          "*.headers.cookie",
          "*.connectionString",
          "*.url",
        ],
        censor: "[redacted]",
      },
    },
    options.destination ?? pino.destination(1),
  );
}
