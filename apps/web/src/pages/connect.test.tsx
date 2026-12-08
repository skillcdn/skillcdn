import type { RestConnectView } from "@skillcdn/core";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { resourceKeys } from "../api/keys.js";
import { App } from "../app.js";
import { messagesFor } from "../i18n/index.js";
import { ConnectPage } from "./connect.js";

const CODE = "ABCD-EFGH";
const t = messagesFor("en");

/** The opening tag of the button that says `label`, as the page was rendered. */
function buttonOf(html: string, label: string): string | undefined {
  return html
    .split("<button")
    .slice(1)
    .find((part) => part.slice(0, part.indexOf("</button>")).includes(`>${label}`))
    ?.split(">")[0];
}

describe("the page that connects a command", () => {
  it("takes the approving click only once the page has been in front of the person for a moment", () => {
    const view: RestConnectView = {
      code: CODE,
      agent: "A command on a laptop",
      address: "/gh/acme/private-skills",
      expiresAt: "2026-12-08T12:10:00.000Z",
      approved: false,
      user: { host: "gh", login: "alice", name: null, avatar: "https://avatars.example/alice.png" },
      visible: true,
      installUrl: null,
    };
    const html = renderToString(
      <App
        initialLocation={{ pathname: `/connect/${CODE}`, search: "" }}
        origin="https://skills.example"
        // The server knows nobody, so the page asks under the key of a person not known yet.
        initialData={{ [resourceKeys.connection(CODE, undefined)]: { ready: view } }}
        pages={{ connect: ConnectPage }}
      />,
    );
    expect(buttonOf(html, t.connectCommand.approve)).toContain("disabled");
    expect(buttonOf(html, t.connectCommand.deny)).toBeDefined();
    expect(buttonOf(html, t.connectCommand.deny)).not.toContain("disabled");
  });
});
