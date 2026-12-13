// Public surface of @skillcdn/serve. Other workspaces import from this entry point only.

export { createHubServer, type HubServerOptions } from "./hub.js";
export {
  answersAt,
  createLocalApp,
  type Listening,
  type LocalAppOptions,
  type LocalNameOptions,
  type LocalServerOptions,
  listenOn,
  listensBeyondLoopback,
  localMountBody,
  localNames,
  mountOf,
  mountServedAt,
  type StdioServer,
  serveOverStdio,
} from "./local.js";
export { type ServedMount, SURFACE_TTL_MS } from "./mount.js";
export {
  browseReply,
  fileReply,
  fitsReply,
  problem,
  reply,
  searchReply,
  skillReply,
  type ToolReply,
} from "./replies.js";
export {
  type AddressRouteDependencies,
  CORS_MAX_AGE_SECONDS,
  clientAppOf,
  errorBody,
  hostFailure,
  queryNotUtf8,
  type RawFile,
  rawFileHeaders,
  registerAddressRoutes,
} from "./rest.js";
export {
  createMountServer,
  recordRead,
  type ServeLogger,
  SKILLS_EXTENSION,
  type ToolDependencies,
  type ToolRequest,
  type UsageHooks,
} from "./tools.js";
