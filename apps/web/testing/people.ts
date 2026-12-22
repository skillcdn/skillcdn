import type { RestUser } from "@skillcdn/core";
import type { Session } from "../src/auth/session.js";
import type { SignInWay } from "../src/site.js";

/** A person of the git host. */
export const GIT_HOST_USER: RestUser = {
  host: "gh",
  login: "octo-dev",
  name: null,
  avatar: "https://avatars.example/octo-dev.png",
  role: null,
};

/** An account of the installation (ADR-0171): its email is its login, and it has no picture. */
export const ACCOUNT: RestUser = {
  host: "local",
  login: "dana@example.test",
  name: "Dana",
  avatar: "",
  role: "member",
};

export const signedIn = (user: RestUser): Session => ({ status: "user", user });

/** Nobody signed in, where people sign in at a git host or with an account of the installation. */
export const signedOut = (signsInWith: SignInWay): Session => ({
  status: "anonymous",
  signsInWith,
});
