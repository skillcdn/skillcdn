import {
  FEATURE_META_NAMES,
  LANDING_SECTIONS,
  type LandingSection,
  parseLandingSections,
} from "@skillcdn/core";
import { createContext, useContext } from "react";

// What a deployment has, as far as the pages care (ADR-0075): which sections the front page
// shows after its first screen, whether the search across packs is there, where the console
// of its builders is, when there is one, whether it has a git host, and who reads the packs of
// its own directory, when it has one (ADR-0168), and the line that installs the `skillcdn`
// command there (ADR-0191). The server writes them into the head of every
// page it serves; the render module is given the same with every page it renders, so that the
// browser hydrates what the server rendered. A page built without a server, and a deployment
// that says nothing, has everything, a git host, and no directory of packs.

export interface SiteFeatures {
  /** The sections of the landing; none is a deployment without a landing (ADR-0168). */
  readonly landingSections: readonly LandingSection[];
  readonly search: boolean;
  /** Where the console of this deployment's builders is, for the people who have a seat; `undefined` for none. */
  readonly consoleUrl: string | undefined;
  /** Whether repositories of a git host are served; without one, only the deployment's own packs. */
  readonly gitHost: boolean;
  /** Who reads the packs of the deployment's own directory: everyone, a token's holder, or there is none. */
  readonly packs: "none" | "public" | "token";
  /** The line that installs the `skillcdn` command: the public registry's, or the deployment's own. */
  readonly cliInstall: string;
}

/** The line that installs the command where a deployment names no other. */
export const CLI_INSTALL = "npm install -g @skillcdn/cli";

/** One line of at most 200 characters: what a line a deployment names has to be to be said. */
const CLI_INSTALL_LINE = /^\S(?:[^\r\n]{0,198}\S)?$/u;

export const DEFAULT_FEATURES: SiteFeatures = {
  landingSections: LANDING_SECTIONS,
  search: true,
  consoleUrl: undefined,
  gitHost: true,
  packs: "none",
  cliInstall: CLI_INSTALL,
};

/**
 * Whether the deployment has a landing: the front page that presents the service, and the start
 * page beside it. Without one the browse page is the front page (ADR-0168).
 */
export function hasLanding(features: SiteFeatures): boolean {
  return features.landingSections.length > 0;
}

/** The features as the render module is given them: whatever the server knows, else nothing. */
export interface FeaturesInput {
  readonly landingSections?: readonly string[] | undefined;
  readonly search?: boolean | undefined;
  readonly consoleUrl?: string | undefined;
  readonly gitHost?: boolean | undefined;
  readonly packs?: "public" | "token" | undefined;
  readonly cliInstall?: string | undefined;
}

/** The features of a render input, the defaults where it says nothing or something that is no section. */
export function featuresOf(input: FeaturesInput | undefined): SiteFeatures {
  const sections =
    input?.landingSections === undefined
      ? undefined
      : parseLandingSections(input.landingSections.join(","));
  return {
    landingSections: sections ?? DEFAULT_FEATURES.landingSections,
    search: input?.search ?? DEFAULT_FEATURES.search,
    consoleUrl: input?.consoleUrl ?? DEFAULT_FEATURES.consoleUrl,
    gitHost: input?.gitHost ?? DEFAULT_FEATURES.gitHost,
    packs: input?.packs ?? DEFAULT_FEATURES.packs,
    cliInstall:
      input?.cliInstall !== undefined && CLI_INSTALL_LINE.test(input.cliInstall)
        ? input.cliInstall
        : DEFAULT_FEATURES.cliInstall,
  };
}

/** What the server wrote into the head, read once before the first render in the browser. */
export function readSiteFeatures(): SiteFeatures {
  if (typeof document === "undefined") {
    return DEFAULT_FEATURES;
  }
  const content = (name: string): string | undefined => {
    const value = document.querySelector(`meta[name="${name}"]`)?.getAttribute("content");
    return value === null || value === undefined ? undefined : value;
  };
  const sections = content(FEATURE_META_NAMES.landingSections);
  const packs = content(FEATURE_META_NAMES.packs);
  return featuresOf({
    landingSections: sections === undefined ? undefined : sections.split(","),
    search: content(FEATURE_META_NAMES.search) !== "off",
    consoleUrl: content(FEATURE_META_NAMES.console),
    gitHost: content(FEATURE_META_NAMES.gitHosts) !== "none",
    packs: packs === "public" || packs === "token" ? packs : undefined,
    cliInstall: content(FEATURE_META_NAMES.cliInstall),
  });
}

export const FeaturesContext = createContext<SiteFeatures>(DEFAULT_FEATURES);

export function useFeatures(): SiteFeatures {
  return useContext(FeaturesContext);
}
