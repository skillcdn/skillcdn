import { describe, expect, it } from "vitest";
import {
  type BrowserSaid,
  browserSaidOf,
  deviceFactsOf,
  MAX_USER_AGENT_LENGTH,
} from "./client-device.js";

const said = (
  userAgent: string | undefined,
  hints: Partial<Omit<BrowserSaid, "userAgent">> = {},
): BrowserSaid => ({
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
  it("reads the hints first: the brand that is neither made up nor the engine", () => {
    expect(
      deviceFactsOf(
        said(CHROME_WINDOWS, {
          brands: '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
          mobile: false,
          platform: '"Windows"',
        }),
      ),
    ).toEqual({
      device: "desktop",
      browser: "Chrome",
      browserVersion: "131",
      platform: "Windows",
      platformVersion: null,
      model: null,
    });
    // The same user agent, another browser: only the hints tell them apart.
    expect(
      deviceFactsOf(
        said(CHROME_WINDOWS, {
          brands: '"Not A(Brand";v="99", "Microsoft Edge";v="130", "Chromium";v="130"',
          mobile: false,
          platform: '"Windows"',
        }),
      ),
    ).toMatchObject({ browser: "Edge", browserVersion: "130" });
    expect(
      deviceFactsOf(said(undefined, { brands: '"Chromium";v="131", "Not?A_Brand";v="8"' })),
    ).toMatchObject({ browser: "Chromium", browserVersion: "131" });
    expect(
      deviceFactsOf(
        said(undefined, { brands: '"Not;A=Brand";v="8", "Arc";v="1", "Chromium";v="131"' }),
      ),
    ).toMatchObject({ browser: "Arc", browserVersion: "1" });
  });

  it("falls back to the user agent where no hint was sent", () => {
    expect(
      deviceFactsOf(said("Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0")),
    ).toEqual({
      device: "desktop",
      browser: "Firefox",
      browserVersion: "133",
      platform: "Linux",
      platformVersion: null,
      model: null,
    });
    expect(
      deviceFactsOf(
        said(
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
        ),
      ),
    ).toEqual({
      device: "desktop",
      browser: "Safari",
      browserVersion: "18",
      platform: "macOS",
      platformVersion: null,
      model: null,
    });
    expect(
      deviceFactsOf(
        said(`${CHROME_WINDOWS.replace("Chrome/131.0.0.0", "Chrome/130.0.0.0")} OPR/115.0.0.0`),
      ),
    ).toMatchObject({ browser: "Opera", browserVersion: "115", platform: "Windows" });
    expect(deviceFactsOf(said(`${CHROME_WINDOWS} Edg/131.0.0.0`))).toMatchObject({
      browser: "Edge",
      browserVersion: "131",
    });
    expect(
      deviceFactsOf(
        said(
          "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        ),
      ),
    ).toMatchObject({ device: "desktop", browser: "Chrome", platform: "ChromeOS" });
  });

  it("reads a Chrome that runs without a window as Chrome", () => {
    // It names itself by a token of its own where the others say `Chrome/`.
    expect(deviceFactsOf(said(CHROME_WINDOWS_WINDOWLESS))).toEqual({
      device: "desktop",
      browser: "Chrome",
      browserVersion: "159",
      platform: "Windows",
      platformVersion: null,
      model: null,
    });
    expect(deviceFactsOf(said(CHROME_WINDOWS_WINDOWLESS))).toEqual({
      ...deviceFactsOf(said(CHROME_WINDOWS)),
      browserVersion: "159",
    });
    // The build made to run that way says so among its brands too.
    expect(
      deviceFactsOf(
        said(CHROME_WINDOWS_WINDOWLESS, {
          brands: '"HeadlessChrome";v="159", "Not/A)Brand";v="8", "Chromium";v="159"',
          mobile: false,
          platform: '"Windows"',
        }),
      ),
    ).toMatchObject({ browser: "Chrome", browserVersion: "159", platform: "Windows" });
    // A browser built on it still goes by its own token, wherever that stands.
    expect(deviceFactsOf(said(`${CHROME_WINDOWS_WINDOWLESS} Edg/159.0.0.0`))).toMatchObject({
      browser: "Edge",
      browserVersion: "159",
    });
    expect(deviceFactsOf(said(`${CHROME_WINDOWS_WINDOWLESS} OPR/120.0.0.0`))).toMatchObject({
      browser: "Opera",
      browserVersion: "120",
    });
    expect(
      deviceFactsOf(
        said(
          "Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 HeadlessChrome/115.0.0.0 Mobile Safari/537.36",
        ),
      ),
    ).toMatchObject({ browser: "Samsung Internet", browserVersion: "23" });
    // No other token that holds the name is one of Chrome's.
    for (const token of ["NotChrome", "XHeadlessChrome", "HeadlessChromeX", "Chromeless"]) {
      const agent = CHROME_WINDOWS_WINDOWLESS.replace("HeadlessChrome", token);
      expect(deviceFactsOf(said(agent)).browser, token).toBeNull();
    }
  });

  it("states the version of a system only where the browser still tells it", () => {
    expect(
      deviceFactsOf(said(CHROME_WINDOWS.replace("Windows NT 10.0", "Windows NT 6.1"))),
    ).toMatchObject({ platform: "Windows", platformVersion: "7" });
    // Every later Windows says 10.0, and every Mac the same version.
    expect(deviceFactsOf(said(CHROME_WINDOWS)).platformVersion).toBeNull();

    const iphone = (os: string): string =>
      `Mozilla/5.0 (iPhone; CPU iPhone OS ${os} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1`;
    expect(deviceFactsOf(said(iphone("17_5")))).toEqual({
      device: "phone",
      browser: "Safari",
      browserVersion: "17",
      platform: "iOS",
      platformVersion: "17.5",
      model: null,
    });
    // From 18.6 on the version in the user agent no longer follows the system.
    expect(deviceFactsOf(said(iphone("18_6"))).platformVersion).toBeNull();
    expect(deviceFactsOf(said(iphone("18_7"))).platformVersion).toBeNull();
    expect(deviceFactsOf(said(iphone("19_0"))).platformVersion).toBeNull();
    expect(deviceFactsOf(said(iphone("18_5"))).platformVersion).toBe("18.5");

    expect(
      deviceFactsOf(
        said(
          "Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1",
        ),
      ),
    ).toMatchObject({ device: "tablet", platform: "iOS", platformVersion: "16.6" });
  });

  it("names the model and the version of an Android device where they are stated", () => {
    expect(
      deviceFactsOf(
        said(
          "Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36",
        ),
      ),
    ).toEqual({
      device: "phone",
      browser: "Samsung Internet",
      browserVersion: "23",
      platform: "Android",
      platformVersion: "13",
      model: "SM-S918B",
    });
    expect(
      deviceFactsOf(
        said(
          "Mozilla/5.0 (Linux; Android 12; SM-X906C Build/SP1A.210812.016) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Safari/537.36",
        ),
      ),
    ).toMatchObject({ device: "tablet", platformVersion: "12", model: "SM-X906C" });
    expect(
      deviceFactsOf(said("Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0")),
    ).toEqual({
      device: "phone",
      browser: "Firefox",
      browserVersion: "133",
      platform: "Android",
      platformVersion: "14",
      model: null,
    });
  });

  it("states neither where the browser says the same of every device", () => {
    expect(
      deviceFactsOf(
        said(CHROME_ANDROID_REDUCED, {
          brands: '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
          mobile: true,
          platform: '"Android"',
        }),
      ),
    ).toEqual({
      device: "phone",
      browser: "Chrome",
      browserVersion: "131",
      platform: "Android",
      platformVersion: null,
      model: null,
    });
    expect(
      deviceFactsOf(
        said(CHROME_ANDROID_REDUCED.replace(" Mobile Safari", " Safari"), {
          brands: '"Google Chrome";v="131"',
          mobile: false,
          platform: '"Android"',
        }),
      ),
    ).toMatchObject({ device: "tablet", platformVersion: null, model: null });
  });

  it("takes the version and the model from a user agent only when it names the system the hints name", () => {
    expect(
      deviceFactsOf(
        said(
          "Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Mobile Safari/537.36",
          { brands: '"Google Chrome";v="131"', mobile: false, platform: '"Windows"' },
        ),
      ),
    ).toEqual({
      device: "desktop",
      browser: "Chrome",
      browserVersion: "131",
      platform: "Windows",
      platformVersion: null,
      model: null,
    });
    // A system nobody listed is not named, and the user agent's word stands.
    expect(deviceFactsOf(said(CHROME_WINDOWS, { platform: '"Fuchsia"' }))).toMatchObject({
      platform: "Windows",
      device: "desktop",
    });
    // A phone by the hint alone: nothing else is known of it.
    expect(deviceFactsOf(said(undefined, { mobile: true }))).toEqual({
      ...NOTHING,
      device: "phone",
    });
  });

  it("says nothing of what it cannot read", () => {
    for (const agent of [
      undefined,
      "",
      "curl/8.5.0",
      "Mozilla/5.0",
      "node",
      "(".repeat(MAX_USER_AGENT_LENGTH),
      `Mozilla/5.0 (${";".repeat(400)})`,
      `Mozilla/5.0 (${"Android ".repeat(60)}`,
    ]) {
      expect(deviceFactsOf(said(agent)), String(agent).slice(0, 40)).toMatchObject({
        browser: null,
        browserVersion: null,
        platformVersion: null,
        model: null,
      });
    }
    expect(deviceFactsOf(said(undefined))).toEqual(NOTHING);
    expect(deviceFactsOf(said("curl/8.5.0"))).toEqual(NOTHING);
  });

  it("reads a text nobody cut no further than it would have been kept", () => {
    const past = (text: string, length: number): string => `${" ".repeat(length)}${text}`;
    expect(
      deviceFactsOf(
        said(past(CHROME_WINDOWS, MAX_USER_AGENT_LENGTH), {
          brands: past('"Google Chrome";v="131"', 512),
          platform: past('"Windows"', 64),
        }),
      ),
    ).toEqual(NOTHING);
    // A text that is all pattern, and one far longer than a header: the comment that names the
    // system never ends in what is read of it.
    expect(deviceFactsOf(said("Chrome/".repeat(20_000)))).toEqual(NOTHING);
    expect(
      deviceFactsOf(
        said(`Mozilla/5.0 (Linux; Android 13${"; x".repeat(100_000)}) Chrome/115.0.0.0`, {
          brands: '"a";v="1", '.repeat(100_000),
        }),
      ),
    ).toEqual({ ...NOTHING, browser: "a", browserVersion: "1" });
  });

  it("shows no name a browser made of markup, and no model that is not a plain one", () => {
    expect(
      deviceFactsOf(
        said(undefined, {
          brands: '"<img src=x onerror=1>";v="1", "\\"quoted\\"";v="2", "";v="3"',
          platform: "<b>",
        }),
      ),
    ).toEqual(NOTHING);
    expect(
      deviceFactsOf(said(undefined, { brands: `"${"a".repeat(500)}";v="${"9".repeat(500)}"` })),
    ).toEqual(NOTHING);
    expect(
      deviceFactsOf(
        said(
          "Mozilla/5.0 (Linux; Android 13; <script>alert(1)</script>) AppleWebKit/537.36 Chrome/115.0.0.0 Mobile Safari/537.36",
        ),
      ),
    ).toMatchObject({ platform: "Android", model: null });
    expect(
      deviceFactsOf(
        said(
          `Mozilla/5.0 (Linux; Android 13; ${"M".repeat(80)}) AppleWebKit/537.36 Chrome/115.0.0.0 Mobile Safari/537.36`,
        ),
      ),
    ).toMatchObject({ model: null });
    // A version is digits or nothing.
    expect(deviceFactsOf(said(undefined, { brands: '"Google Chrome";v="<1>"' }))).toMatchObject({
      browser: "Chrome",
      browserVersion: null,
    });
  });
});
