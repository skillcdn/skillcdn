import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { holdInitialData, InitialDataContext, nextInitialDataHold } from "./initial-data.js";
import { useResource } from "./use-resource.js";

// The answers a page was rendered with are the server's for one location, and for whoever was
// signed in then: a private repository's overview, listing, search or skill among them.

const SECRET = "/gh/acme/secret";

/** A page that asks for one thing, and shows it or what it is waiting for. */
function Probe() {
  const resource = useResource("mount:/gh/acme/secret", () => new Promise<string>(() => undefined));
  return <span>{resource.state === "ready" ? resource.value : resource.state}</span>;
}

describe("the answers a page was rendered with", () => {
  it("are not shown again after signing out elsewhere and coming back to the page", () => {
    let hold = holdInitialData(SECRET);
    // Rendered for the person signed in: the browser renders the same answers.
    hold = nextInitialDataHold(hold, SECRET, false);
    expect(hold.given).toBe(true);
    hold = nextInitialDataHold(hold, SECRET, true);
    expect(hold.given).toBe(true);
    // Off to the account pages, signed out there, back to the page.
    hold = nextInitialDataHold(hold, "/account", true);
    hold = nextInitialDataHold(hold, "/", false);
    hold = nextInitialDataHold(hold, SECRET, false);
    expect(hold.given).toBe(false);
  });

  it("are not used once the person signs out on the page itself, nor once someone signs in again", () => {
    let hold = nextInitialDataHold(holdInitialData(SECRET), SECRET, true);
    hold = nextInitialDataHold(hold, SECRET, false);
    expect(hold.given).toBe(false);
    hold = nextInitialDataHold(hold, SECRET, true);
    expect(hold.given).toBe(false);
  });

  it("serve the page they were rendered for, and no other location, even back at it", () => {
    let hold = nextInitialDataHold(holdInitialData(SECRET), SECRET, false);
    expect(hold.given).toBe(true);
    hold = nextInitialDataHold(hold, `${SECRET}?skill=notes%2FSKILL.md`, false);
    expect(hold.given).toBe(false);
    hold = nextInitialDataHold(hold, SECRET, false);
    expect(hold.given).toBe(false);
  });

  it("are asked for again where none is given", () => {
    const given = { "mount:/gh/acme/secret": { ready: "the private overview" } };
    expect(
      renderToStaticMarkup(
        <InitialDataContext.Provider value={given}>
          <Probe />
        </InitialDataContext.Provider>,
      ),
    ).toBe("<span>the private overview</span>");
    expect(
      renderToStaticMarkup(
        <InitialDataContext.Provider value={{}}>
          <Probe />
        </InitialDataContext.Provider>,
      ),
    ).toBe("<span>loading</span>");
  });
});
