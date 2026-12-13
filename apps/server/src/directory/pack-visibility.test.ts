import type { Database } from "@skillcdn/db";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { PackVisibility, viewOf } from "./pack-visibility.js";

// Who reads a pack of the directory (ADR-0180), as one request reads the settings: the pack's
// own, else its owner's, else the installation's default; and every pack private where the
// settings cannot be read.

const handbook = { owner: "harbour", name: "handbook" };
const charts = { owner: "harbour", name: "charts" };
const ledger = { owner: "quay", name: "ledger" };

describe("the settings of who reads the packs", () => {
  it("decide a pack by its own setting, else its owner's, else the default", () => {
    const view = viewOf(
      [
        { owner: "harbour", name: null, visibility: "private" },
        { owner: "harbour", name: "handbook", visibility: "public" },
      ],
      "public",
    );
    expect(view.facts(handbook)).toEqual({
      own: "public",
      owner: "private",
      effective: "public",
      from: "pack",
    });
    expect(view.facts(charts)).toEqual({
      own: null,
      owner: "private",
      effective: "private",
      from: "owner",
    });
    expect(view.facts(ledger)).toEqual({
      own: null,
      owner: null,
      effective: "public",
      from: "installation",
    });
    expect(view.owners).toEqual([{ owner: "harbour", visibility: "private" }]);
    expect(view.restricted).toBe(true);
    expect(viewOf([], "private").effective(ledger)).toBe("private");
  });

  it("say a pack may be private only where the default or a setting makes one so", () => {
    expect(viewOf([], "public").restricted).toBe(false);
    expect(viewOf([{ owner: "quay", name: null, visibility: "public" }], "public").restricted).toBe(
      false,
    );
    expect(viewOf([], "private").restricted).toBe(true);
  });

  it("change their revision with every setting and with the default, and with nothing else", () => {
    const one = viewOf([{ owner: "quay", name: "ledger", visibility: "private" }], "public");
    expect(
      viewOf([{ owner: "quay", name: "ledger", visibility: "private" }], "public").revision,
    ).toBe(one.revision);
    expect(
      viewOf([{ owner: "quay", name: "ledger", visibility: "public" }], "public").revision,
    ).not.toBe(one.revision);
    expect(
      viewOf([{ owner: "quay", name: null, visibility: "private" }], "public").revision,
    ).not.toBe(one.revision);
    expect(
      viewOf([{ owner: "quay", name: "ledger", visibility: "private" }], "private").revision,
    ).not.toBe(one.revision);
  });

  it("make every pack private where they cannot be read, and say so in the log", async () => {
    const lines: unknown[] = [];
    const away = new Proxy(
      {},
      {
        get() {
          throw new Error("the database is away");
        },
      },
    ) as unknown as Database;
    const visibility = new PackVisibility({
      database: away,
      clock: { now: () => new Date(0) },
      logger: pino({ level: "warn" }, { write: (line: string) => lines.push(JSON.parse(line)) }),
      fallback: "public",
    });
    expect(await visibility.of(ledger)).toBe("private");
    const view = await visibility.view();
    expect(view.restricted).toBe(true);
    expect(view.facts(handbook).effective).toBe("private");
    // Asked outside a request, each asking reads them anew.
    expect(lines).toEqual(
      [1, 2].map(() =>
        expect.objectContaining({
          msg: "who reads the packs could not be read: every pack is private",
        }),
      ),
    );
  });

  it("are read once for a request, however many packs it decides", async () => {
    // Each reading fails here, and says so once: the lines count the readings.
    let reads = 0;
    const visibility = new PackVisibility({
      database: {} as unknown as Database,
      clock: { now: () => new Date(0) },
      logger: pino({ level: "warn" }, { write: () => (reads += 1) }),
      fallback: "public",
    });
    await visibility.run(async () => {
      await visibility.of(ledger);
      await visibility.of(handbook);
      await visibility.view();
    });
    expect(reads).toBe(1);
    // Another request reads them anew.
    await visibility.run(() => visibility.of(ledger));
    expect(reads).toBe(2);
  });
});
