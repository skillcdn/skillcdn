---
"@skillcdn/serve": patch
"@skillcdn/cli": patch
---

`skillcdn serve` answers only requests addressed to it on the machine, to `localhost`, an IP address or the host given with `--host`, and none sent by a web page of another origin: such a request is refused with `403` at every route, the MCP endpoint and the listing included, and the REST routes no longer send CORS headers, so that other web pages open in a browser can no longer read what it serves. Commands, agents and MCP clients send no origin and are answered as before. In `@skillcdn/serve`, `createLocalApp` does the same and takes the `host` it listens on, and `registerAddressRoutes` takes `cors: false` to send no CORS headers; left out, it lets a page of any origin read, as before.
