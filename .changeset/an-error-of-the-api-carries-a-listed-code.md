---
"@skillcdn/core": minor
"@skillcdn/serve": minor
---

Breaking: an error of the REST API carries a code the API lists, and the types say so. `@skillcdn/core` exports the list as `REST_ERROR_CODES`, with the type `RestErrorCode`, from the main entry point and from `@skillcdn/core/rest`; `RestFailure.code` is of that type and `errorBody` of `@skillcdn/serve` takes one, where both took any text. Nothing a server answers changes: a program that gave either a code of its own no longer compiles, and writes that body itself.
