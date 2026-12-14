# ADR-0185: The record's range of days is the reader's own days

- Status: Accepted
- Date: 2026-12-14
- Amends [ADR-0175](0175-the-pages-of-an-installations-administrators-manage-its-people-tokens-and-packs-and-nothing-of-the-operators.md) (the pages of an installation's administrators), point 6, *Record*: the days of the filters

## Context

The record of the administrators' pages lists its events under a heading for each day and says each moment in the reader's time zone. Its filters took a range of days that were days in UTC, and a line under them said so, because the route took days as `YYYY-MM-DD` in UTC and the page sent the days as they were picked (ADR-0175).

So the two disagreed wherever the reader is not in UTC. A reader nine hours ahead who picked one day of the list got events of the evening before and missed those of the last nine hours of that day, under headings they had not asked for, and a line of explanation did not make the result the one they wanted. The route already takes an instant with its offset as either bound, the later excluded (ADR-0170 point 8), so the page can ask for the reader's own day without anything of the server's changing.

## Decision

1. **A day picked in the filters is the reader's**, the day the list's headings name: `from` is sent as the moment its first day begins in the reader's time zone, and `to` as the moment the day after its last begins, which the route leaves out. Both are sent as instants, `YYYY-MM-DDTHH:MM:SS.sssZ`.
2. **No line says what the days are.** They are the days the list shows, so there is nothing to explain, and the line under the filters is gone.
3. **The route does not change.** It still takes days in UTC, for a program that sends days, and instants, which the pages send.

## Consequences

- A day picked in the filters holds exactly the events under that day's heading, whatever the reader's time zone, a day of a change of the clock included, since the day begins at the reader's midnight that day.
- The query depends on the reader's time zone, so it is made in the browser alone, as every moment of the area is; the server renders the area as nothing to anyone (ADR-0175).
- Two administrators in different zones who pick the same day see different events: each the events of their own day.
- **Rejected:**
  - keeping UTC days and a better line: a reader picks the day they see, and a line does not change what they get;
  - a choice of time zone beside the filters: a control for something the browser already knows, in a bar the route keeps short;
  - sending the reader's zone for the server to reckon the days in: a question the route does not need, since an instant says the same and the server keeps no zone database for it.
