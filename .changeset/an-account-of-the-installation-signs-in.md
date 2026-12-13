---
"@skillcdn/core": minor
---

Breaking: a signed-in user (`restUserSchema`, `RestUser`) has a `role`, `admin` or `member` for an account of the installation and `null` for a person of a git host, and its `host` may be `local`: an account a deployment keeps itself, whose `login` is its email and whose `avatar` is empty. A session's `signedInWith` may be `local` too. An answer of `/api/v1/me` from a deployment before this release no longer parses, since it has no `role`.

`AUTH_ROUTES.localLogin` and `AUTH_ROUTES.localPassword` are where such an account signs in with an email and a password and sets its password. `restLocalSignInRequestSchema`, `restLocalSignInSchema`, `restLocalPasswordRequestSchema` and `restLocalPasswordSchema`, with their types, describe the two routes; `ACCOUNT_ROLES` and `AccountRole` are the roles, and `ACCOUNT_PASSWORD_MIN_LENGTH` and `ACCOUNT_PASSWORD_MAX_LENGTH` what a password is held to.
