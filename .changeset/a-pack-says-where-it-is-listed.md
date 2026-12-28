---
"@skillcdn/core": patch
"@skillcdn/indexer": patch
"@skillcdn/reader": patch
"@skillcdn/serve": patch
"@skillcdn/cli": patch
---

A pack says where it is listed. `listings` in the `SKILLCDN.md` at the root of a repository names up to 10 `https` URLs of at most 512 characters each, the pack's page in the directory of an app for one. An address is kept as written. One that is not a plain `https` URL in ASCII with a host name, that names an IP address in any spelling, or that carries a user or a password, is dropped with a warning that leaves the others, and the key in the manifest of a folder is ignored. Nothing checks whose page an address is, and nothing a client is told over MCP names it.

`GET /api/v1/mounts/<address>` carries them as `index.manifest.listings` at the mount of a repository's root, and leaves the field out where the manifest names none (`restManifestSchema`, `MountManifest.listings`, `MAX_LISTINGS`, `MAX_LISTING_URL_LENGTH`). `skillcdn check` lists them beside `image` and `start`.
