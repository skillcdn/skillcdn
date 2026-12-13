---
"@skillcdn/serve": minor
"@skillcdn/cli": minor
---

Breaking: `skillcdn serve` answers only requests addressed to it on the machine, to `localhost`, an IP address or the host given with `--host`, and none sent by a web page of another origin: such a request is refused with `403` at every route, the MCP endpoint and the listing included, and the REST routes no longer send CORS headers. A web page that read a local server from another origin, and a client or a proxy that reaches the server under a host name it was not started with, get `403` where they were answered. Commands, agents and MCP clients send no origin and are answered as before. In `@skillcdn/serve`, `createLocalApp` does the same and takes the `host` it listens on, and `registerAddressRoutes` takes `cors: false` to send no CORS headers; left out, it lets a page of any origin read, as before.
