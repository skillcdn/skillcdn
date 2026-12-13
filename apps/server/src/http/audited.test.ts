import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { AuditEvent } from "../audit/audit.js";
import { auditing, noted, records } from "./audited.js";
import type { AppEnv } from "./request-context.js";

// How a group of routes is recorded (ADR-0170): one event for a request that reached a route
// of the group and is no read, named by the route, with how it ended.

function group() {
  const events: AuditEvent[] = [];
  const app = new Hono<AppEnv>();
  app.use("/ops/*", async (c, next) => {
    const who = c.req.header("x-who");
    if (who !== undefined) {
      c.set("actor", { kind: "account", id: who });
    }
    await next();
  });
  app.use("/ops/*", auditing({ record: async (event) => void events.push(event) }, "/ops"));
  app.get("/ops/things", (c) => c.json({ items: [] }));
  app.put(
    "/ops/things/:id",
    records("list_entry.added", (c) => c.req.param("id")),
    async (c) => {
      const body = await c.req.text();
      if (body === "bad") {
        return c.json({ error: "bad" }, 400);
      }
      if (body === "broken") {
        throw new Error("the deployment's own fault");
      }
      noted(c, { details: { size: body.length } });
      noted(c, { target: `/stored/${c.req.param("id")}`, details: { kept: true } });
      return c.json({ ok: true });
    },
  );
  app.delete(
    "/ops/unreadable/*",
    records("list_entry.removed", () => {
      throw new URIError("a path nothing reads");
    }),
    (c) => c.body(null, 204),
  );
  app.post("/ops/forgotten/:id", (c) => c.json({ ok: true }, 201));
  // A route of the rest of the app, whose pattern fits a path under the group's prefix.
  app.post("/:host/:owner/:repo", (c) => c.json({ error: "no such mount" }, 404));
  return { app, events };
}

describe("a group of routes that is recorded", () => {
  it("leaves one event for a change, with what the route said and found out", async () => {
    const { app, events } = group();
    const done = await app.request("/ops/things/one", { method: "PUT", body: "four" });
    expect(done.status).toBe(200);
    expect(events).toEqual([
      {
        actor: { kind: "nobody" },
        client: { address: undefined, country: undefined },
        action: "list_entry.added",
        target: "/stored/one",
        outcome: "done",
        details: { size: 4, kept: true },
      },
    ]);
  });

  it("says refused for what the caller sent, and failed for an error of the deployment's own", async () => {
    const { app, events } = group();
    await app.request("/ops/things/two", { method: "PUT", body: "bad" });
    const failed = await app.request("/ops/things/three", { method: "PUT", body: "broken" });
    expect(failed.status).toBe(500);
    expect(events).toMatchObject([
      { action: "list_entry.added", target: "two", outcome: "refused", details: { status: 400 } },
      { action: "list_entry.added", target: "three", outcome: "failed", details: { status: 500 } },
    ]);
  });

  it("names whoever the authorization in front of it found", async () => {
    const { app, events } = group();
    await app.request("/ops/things/four", { method: "PUT", headers: { "x-who": "mina" } });
    expect(events).toMatchObject([{ actor: { kind: "account", id: "mina" } }]);
  });

  it("names no target where the path cannot be read, and still leaves the event", async () => {
    const { app, events } = group();
    expect((await app.request("/ops/unreadable/%E0%A4%A", { method: "DELETE" })).status).toBe(204);
    expect(events).toMatchObject([{ action: "list_entry.removed", outcome: "done" }]);
    expect(events[0]?.target).toBeUndefined();
  });

  it("leaves an event for a route that forgot to say what it is", async () => {
    const { app, events } = group();
    await app.request("/ops/forgotten/five?why=not", { method: "POST" });
    expect(events).toMatchObject([
      {
        action: "operation.unnamed",
        target: "/ops/forgotten/five",
        outcome: "done",
        details: { method: "POST", route: "/ops/forgotten/:id" },
      },
    ]);
  });

  it("leaves nothing for a read, nor for a path that is no route of the group", async () => {
    const { app, events } = group();
    expect((await app.request("/ops/things")).status).toBe(200);
    expect((await app.request("/ops/things", { method: "HEAD" })).status).toBe(200);
    // No route at all, and one that only a route of the rest of the app fits.
    expect((await app.request("/ops/nothing/at/all", { method: "POST" })).status).toBe(404);
    expect((await app.request("/ops/v1/audit", { method: "POST" })).status).toBe(404);
    expect((await app.request("/ops/things", { method: "DELETE" })).status).toBe(404);
    expect(events).toEqual([]);
  });
});
