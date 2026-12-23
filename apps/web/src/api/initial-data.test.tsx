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
  it("serve the page they were rendered for, and no other location, even back at it", () => {
    let hold = nextInitialDataHold(holdInitialData(SECRET), SECRET, 0);
    expect(hold.given).toBe(true);
    hold = nextInitialDataHold(hold, `${SECRET}?skill=notes%2FSKILL.md`, 0);
    expect(hold.given).toBe(false);
    hold = nextInitialDataHold(hold, SECRET, 0);
    expect(hold.given).toBe(false);
  });

  it("are not used once somebody else is signed in, or nobody any more", () => {
    expect(nextInitialDataHold(holdInitialData(SECRET), SECRET, 1).given).toBe(false);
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
