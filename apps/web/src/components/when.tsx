import { useState } from "react";
import { useI18n } from "../i18n/index.js";
import type { Language } from "../i18n/languages.js";
import type { Messages } from "../i18n/messages/en.js";

// A moment as people read it at a glance: today and yesterday by name with the time, a day of
// this year without its year, any other with it; and the whole date and time on the element,
// for a pointer that rests on it and for whatever reads the page. In the reader's own time zone,
// so only what is drawn in the browser uses it: the server knows neither the zone nor the moment
// the page is read at.

/** A day as a key that sorts, in the reader's time zone: `2026-12-13`. */
export function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * The moment a day begins in the reader's time zone, from its key (`2026-12-13`) as a date field
 * gives it, or the day `after` days later: midnight there, whatever the offset is that day.
 */
export function dayStart(key: string, after = 0): Date {
  const [year = 0, month = 1, day = 1] = key.split("-").map(Number);
  const start = new Date(0);
  start.setFullYear(year, month - 1, day + after);
  start.setHours(0, 0, 0, 0);
  return start;
}

const dayBefore = (date: Date): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1);

/** Today, yesterday, or neither, as the day of `date` is to the day of `now`. */
function nearDay(date: Date, now: Date): "today" | "yesterday" | undefined {
  const key = dayKey(date);
  if (key === dayKey(now)) {
    return "today";
  }
  return key === dayKey(dayBefore(now)) ? "yesterday" : undefined;
}

/** The words for today and yesterday, alone or within a sentence, where a language tells them apart. */
const nearWords = (t: Messages, inSentence: boolean) => (inSentence ? t.when.inSentence : t.when);

/**
 * A moment, short: "Today, 8:17 PM", "Dec 11, 9:40 PM", "Dec 11, 2025, 9:40 PM"; "today, 8:17 PM"
 * within a sentence.
 */
export function whenText(
  t: Messages,
  language: Language,
  iso: string,
  now: Date,
  inSentence = false,
): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString(language, { hour: "numeric", minute: "2-digit" });
  const near = nearDay(date, now);
  if (near !== undefined) {
    const words = nearWords(t, inSentence);
    return near === "today" ? words.today(time) : words.yesterday(time);
  }
  return date.toLocaleString(language, {
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** A day without its time: "Today", "Dec 11", "Dec 11, 2027"; "today" within a sentence. */
export function dateText(
  t: Messages,
  language: Language,
  iso: string,
  now: Date,
  inSentence = false,
): string {
  const date = new Date(iso);
  const near = nearDay(date, now);
  if (near !== undefined) {
    const words = nearWords(t, inSentence);
    return near === "today" ? words.todayDay : words.yesterdayDay;
  }
  return date.toLocaleDateString(language, {
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    month: "short",
    day: "numeric",
  });
}

/** A day as a heading over what happened on it: "Today", "Thursday, December 11". */
export function dayHeading(t: Messages, language: Language, date: Date, now: Date): string {
  const near = nearDay(date, now);
  if (near !== undefined) {
    return near === "today" ? t.when.todayDay : t.when.yesterdayDay;
  }
  return date.toLocaleDateString(language, {
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    month: "long",
    day: "numeric",
    weekday: "long",
  });
}

/** The whole date and time, which the element carries for whoever wants it. */
export function fullText(language: Language, iso: string): string {
  return new Date(iso).toLocaleString(language, { dateStyle: "full", timeStyle: "short" });
}

/** The time of a moment alone, for a list that already says the day. */
export function timeText(language: Language, iso: string): string {
  return new Date(iso).toLocaleTimeString(language, { hour: "numeric", minute: "2-digit" });
}

/**
 * The moment the page was drawn at, which "today" is reckoned from: taken once, in the browser,
 * so that what a page says does not change under the reader while they read it.
 */
export function useNow(): Date {
  const [now] = useState(() => new Date());
  return now;
}

/**
 * A moment on the page: short, as {@link whenText} says it, or the day alone, or the time alone
 * where the day is said above it; the whole date and time in `dateTime` and `title`.
 */
export function When(props: {
  readonly iso: string;
  readonly show?: "moment" | "day" | "time";
  /** The phrase the moment stands in, where it is said in one: "Added Dec 11". */
  readonly say?: (text: string) => string;
  readonly className?: string;
}) {
  const { t, language } = useI18n();
  const now = useNow();
  const show = props.show ?? "moment";
  // Said in a phrase, today and yesterday are words of its sentence.
  const inSentence = props.say !== undefined;
  const text =
    show === "day"
      ? dateText(t, language, props.iso, now, inSentence)
      : show === "time"
        ? timeText(language, props.iso)
        : whenText(t, language, props.iso, now, inSentence);
  return (
    <time className={props.className} dateTime={props.iso} title={fullText(language, props.iso)}>
      {props.say === undefined ? text : props.say(text)}
    </time>
  );
}
