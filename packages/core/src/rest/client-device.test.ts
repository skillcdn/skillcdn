import { describe, expect, it } from "vitest";
import {
  type BrowserSaid,
  browserSaidOf,
  deviceFactsOf,
  MAX_USER_AGENT_LENGTH,
} from "./client-device.js";

/** What is read of a browser by its user agent, with the hints it sent beside it. */
const factsOf = (
  userAgent: string | undefined,
  hints: Partial<Omit<BrowserSaid, "userAgent">> = {},
) =>
  deviceFactsOf({
    userAgent,
    brands: hints.brands,
    mobile: hints.mobile,
    platform: hints.platform,
  });

const NOTHING = {
  device: null,
  browser: null,
  browserVersion: null,
  platform: null,
  platformVersion: null,
  model: null,
};

// The web's `Headers`, which every runtime this package runs in provides; typed here because the
// package loads no platform library.
const { Headers } = globalThis as unknown as {
  Headers: new (init?: Record<string, string>) => { get(name: string): string | null };
};

const CHROME_WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const CHROME_WINDOWS_WINDOWLESS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36";
const CHROME_ANDROID_REDUCED =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
/** A browser that names its own token before the engine's, on a phone that states its model. */
const GALAXY =
  "Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36";

describe("what a browser sent about itself", () => {
  it("is kept as it was sent, cut, and a hint that is no hint is not kept", () => {
    const headers = new Headers({
      "user-agent": `Mozilla/5.0 ${"x".repeat(2000)}`,
      "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
      "sec-ch-ua-mobile": "?0",
      "sec-ch-ua-platform": '"Windows"',
    });
    const kept = browserSaidOf(headers);
    expect(kept.userAgent).toHaveLength(MAX_USER_AGENT_LENGTH);
    expect(kept.brands).toBe('"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"');
    expect(kept.mobile).toBe(false);
    expect(kept.platform).toBe('"Windows"');

    expect(browserSaidOf(new Headers({ "sec-ch-ua-mobile": "?1" })).mobile).toBe(true);
    expect(browserSaidOf(new Headers({ "sec-ch-ua-mobile": "yes" })).mobile).toBeUndefined();
    expect(browserSaidOf(new Headers())).toEqual({
      userAgent: undefined,
      brands: undefined,
      mobile: undefined,
      platform: undefined,
    });
    expect(
      browserSaidOf(new Headers({ "sec-ch-ua-platform": "x".repeat(500) })).platform,
    ).toHaveLength(64);
  });
});

describe("what a session says of its browser", () => {
  const CHROME_BRANDS = '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"';

  it("reads the hints first: the brand that is neither made up nor the engine", () => {
    const windows = { mobile: false, platform: '"Windows"' };
    expect(factsOf(CHROME_WINDOWS, { ...windows, brands: CHROME_BRANDS })).toEqual({
      ...NOTHING,
      device: "desktop",
      browser: "Chrome",
      browserVersion: "131",
      platform: "Windows",
    });
    // The same user agent, another browser: only the hints tell them apart.
    expect(
      factsOf(CHROME_WINDOWS, {
        ...windows,
        brands: '"Not A(Brand";v="99", "Microsoft Edge";v="130", "Chromium";v="130"',
      }),
    ).toMatchObject({ browser: "Edge", browserVersion: "130" });
    expect(factsOf(undefined, { brands: '"Chromium";v="131", "Not?A_Brand";v="8"' })).toMatchObject(
      { browser: "Chromium", browserVersion: "131" },
    );
    expect(
      factsOf(undefined, { brands: '"Not;A=Brand";v="8", "Arc";v="1", "Chromium";v="131"' }),
    ).toMatchObject({ browser: "Arc", browserVersion: "1" });
  });

  it.each([
    ["Chrome", "131", "Windows", CHROME_WINDOWS],
    ["Edge", "131", "Windows", `${CHROME_WINDOWS} Edg/131.0.0.0`],
    ["Opera", "115", "Windows", `${CHROME_WINDOWS} OPR/115.0.0.0`],
    [
      "Chrome",
      "131",
      "ChromeOS",
      CHROME_WINDOWS.replace("Windows NT 10.0; Win64; x64", "X11; CrOS x86_64 14541.0.0"),
    ],
    [
      "Firefox",
      "133",
      "Linux",
      "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
    ],
    [
      "Safari",
      "18",
      "macOS",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
    ],
  ])(
    "falls back to the user agent where no hint was sent: %s %s on %s",
    (browser, browserVersion, platform, userAgent) => {
      expect(factsOf(userAgent)).toEqual({
        ...NOTHING,
        device: "desktop",
        browser,
        browserVersion,
        platform,
      });
    },
  );

  it("reads a Chrome that runs without a window as Chrome", () => {
    // It names itself by a token of its own where the others say `Chrome/`.
    expect(factsOf(CHROME_WINDOWS_WINDOWLESS)).toEqual({
      ...NOTHING,
      device: "desktop",
      browser: "Chrome",
      browserVersion: "159",
      platform: "Windows",
    });
    // The build made to run that way says so among its brands too.
    expect(
      factsOf(CHROME_WINDOWS_WINDOWLESS, {
        brands: '"HeadlessChrome";v="159", "Not/A)Brand";v="8", "Chromium";v="159"',
        mobile: false,
        platform: '"Windows"',
      }),
    ).toMatchObject({ browser: "Chrome", browserVersion: "159", platform: "Windows" });
    // A browser built on it still goes by its own token, wherever that stands.
    expect(factsOf(`${CHROME_WINDOWS_WINDOWLESS} Edg/159.0.0.0`)).toMatchObject({
      browser: "Edge",
      browserVersion: "159",
    });
    expect(factsOf(`${CHROME_WINDOWS_WINDOWLESS} OPR/120.0.0.0`)).toMatchObject({
      browser: "Opera",
      browserVersion: "120",
    });
    expect(factsOf(GALAXY.replace("Chrome/115", "HeadlessChrome/115"))).toMatchObject({
      browser: "Samsung Internet",
      browserVersion: "23",
    });
    // No other token that holds the name is one of Chrome's.
    for (const token of ["NotChrome", "XHeadlessChrome", "HeadlessChromeX", "Chromeless"]) {
      const agent = CHROME_WINDOWS_WINDOWLESS.replace("HeadlessChrome", token);
      expect(factsOf(agent).browser, token).toBeNull();
    }
  });

  it("states the version of a system only where the browser still tells it", () => {
    expect(factsOf(CHROME_WINDOWS.replace("Windows NT 10.0", "Windows NT 6.1"))).toMatchObject({
      platform: "Windows",
      platformVersion: "7",
    });
    // Every later Windows says 10.0, and every Mac the same version: the table above has both.

    const iphone = (os: string): string =>
      `Mozilla/5.0 (iPhone; CPU iPhone OS ${os} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1`;
    expect(factsOf(iphone("17_5"))).toEqual({
      device: "phone",
      browser: "Safari",
      browserVersion: "17",
      platform: "iOS",
      platformVersion: "17.5",
      model: null,
    });
    // From 18.6 on the version in the user agent no longer follows the system.
    expect(factsOf(iphone("18_5")).platformVersion).toBe("18.5");
    for (const os of ["18_6", "18_7", "19_0"]) {
      expect(factsOf(iphone(os)).platformVersion, os).toBeNull();
    }

    expect(
      factsOf(
        "Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1",
      ),
    ).toMatchObject({ device: "tablet", platform: "iOS", platformVersion: "16.6" });
  });

  it("names the model and the version of an Android device where they are stated", () => {
    expect(factsOf(GALAXY)).toEqual({
      device: "phone",
      browser: "Samsung Internet",
      browserVersion: "23",
      platform: "Android",
      platformVersion: "13",
      model: "SM-S918B",
    });
    expect(
      factsOf(
        "Mozilla/5.0 (Linux; Android 12; SM-X906C Build/SP1A.210812.016) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Safari/537.36",
      ),
    ).toMatchObject({ device: "tablet", platformVersion: "12", model: "SM-X906C" });
    expect(factsOf("Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0")).toEqual(
      {
        device: "phone",
        browser: "Firefox",
        browserVersion: "133",
        platform: "Android",
        platformVersion: "14",
        model: null,
      },
    );
  });

  it("states neither where the browser says the same of every device", () => {
    expect(
      factsOf(CHROME_ANDROID_REDUCED, {
        brands: CHROME_BRANDS,
        mobile: true,
        platform: '"Android"',
      }),
    ).toEqual({
      ...NOTHING,
      device: "phone",
      browser: "Chrome",
      browserVersion: "131",
      platform: "Android",
    });
    expect(
      factsOf(CHROME_ANDROID_REDUCED.replace(" Mobile Safari", " Safari"), {
        brands: '"Google Chrome";v="131"',
        mobile: false,
        platform: '"Android"',
      }),
    ).toMatchObject({ device: "tablet", platformVersion: null, model: null });
  });

  it("takes the version and the model from a user agent only when it names the system the hints name", () => {
    expect(
      factsOf(GALAXY, {
        brands: '"Google Chrome";v="131"',
        mobile: false,
        platform: '"Windows"',
      }),
    ).toEqual({
      ...NOTHING,
      device: "desktop",
      browser: "Chrome",
      browserVersion: "131",
      platform: "Windows",
    });
    // A system nobody listed is not named, and the user agent's word stands.
    expect(factsOf(CHROME_WINDOWS, { platform: '"Fuchsia"' })).toMatchObject({
      platform: "Windows",
      device: "desktop",
    });
    // A phone by the hint alone: nothing else is known of it.
    expect(factsOf(undefined, { mobile: true })).toEqual({ ...NOTHING, device: "phone" });
  });

  it("says nothing of what it cannot read", () => {
    for (const agent of [undefined, "", "curl/8.5.0", "Mozilla/5.0", "node"]) {
      expect(factsOf(agent), String(agent)).toEqual(NOTHING);
    }
    for (const agent of [
      "(".repeat(MAX_USER_AGENT_LENGTH),
      `Mozilla/5.0 (${";".repeat(400)})`,
      `Mozilla/5.0 (${"Android ".repeat(60)}`,
    ]) {
      expect(factsOf(agent), agent.slice(0, 40)).toMatchObject({
        browser: null,
        browserVersion: null,
        platformVersion: null,
        model: null,
      });
    }
  });

  it("takes no name for one it knows that only a plain object answers to", () => {
    expect(
      factsOf(undefined, { brands: '"constructor";v="1"', platform: '"constructor"' }),
    ).toEqual({ ...NOTHING, browser: "constructor", browserVersion: "1" });
  });

  it("reads a text nobody cut no further than it would have been kept", () => {
    const past = (text: string, length: number): string => `${" ".repeat(length)}${text}`;
    expect(
      factsOf(past(CHROME_WINDOWS, MAX_USER_AGENT_LENGTH), {
        brands: past('"Google Chrome";v="131"', 512),
        platform: past('"Windows"', 64),
      }),
    ).toEqual(NOTHING);
    // A text that is all pattern, and one far longer than a header: the comment that names the
    // system never ends in what is read of it.
    expect(factsOf("Chrome/".repeat(20_000))).toEqual(NOTHING);
    expect(
      factsOf(`Mozilla/5.0 (Linux; Android 13${"; x".repeat(100_000)}) Chrome/115.0.0.0`, {
        brands: '"a";v="1", '.repeat(100_000),
      }),
    ).toEqual({ ...NOTHING, browser: "a", browserVersion: "1" });
  });

  it("shows no name a browser made of markup, and no model that is not a plain one", () => {
    expect(
      factsOf(undefined, {
        brands: '"<img src=x onerror=1>";v="1", "\\"quoted\\"";v="2", "";v="3"',
        platform: "<b>",
      }),
    ).toEqual(NOTHING);
    expect(factsOf(undefined, { brands: `"${"a".repeat(500)}";v="${"9".repeat(500)}"` })).toEqual(
      NOTHING,
    );
    for (const model of ["<script>alert(1)</script>", "M".repeat(80)]) {
      expect(factsOf(GALAXY.replace("SM-S918B", model)), model).toMatchObject({
        platform: "Android",
        model: null,
      });
    }
    // A version is digits or nothing.
    expect(factsOf(undefined, { brands: '"Google Chrome";v="<1>"' })).toMatchObject({
      browser: "Chrome",
      browserVersion: null,
    });
  });
});
