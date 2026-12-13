---
"@skillcdn/serve": minor
---

Breaking: the package is built on hono 5, where it was hono 4. `createLocalApp` returns an app of hono 5 and `registerAddressRoutes` takes one, so a program that hands it an app of its own moves to hono 5 with it; hono 5 runs on Node.js 22.12 or later, below what this package already asks for. The MCP SDK it serves with is 2.5.0.
