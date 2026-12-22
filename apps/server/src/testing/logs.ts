import { pino } from "pino";
import type { Logger } from "../logger.js";

export type LogLine = Record<string, unknown>;

/** A logger whose lines a test reads, as the JSON they are written in. */
export function recordingLogger(): { readonly logger: Logger; readonly lines: LogLine[] } {
  const lines: LogLine[] = [];
  const logger = pino(
    { level: "info" },
    { write: (line: string) => lines.push(JSON.parse(line) as LogLine) },
  );
  return { logger, lines };
}
