import { type AddressHost, LOCAL_HOST_KEY } from "./address.js";
import { parentDirectory } from "./repo-layout.js";
import { isWithinRepoPath, type RepoPath } from "./repo-path.js";
import { cutWhole } from "./text-safety.js";

/**
 * What a license lets a deployment do with what a repository publishes (ADR-0026).
 *
 * `permissive` means that copies may be passed on with the license's notice. Copyleft licenses
 * allow that as well: their conditions bind what a reader does next, not the serving. `restrictive`
 * covers all rights reserved, no redistribution, non-commercial or no-derivatives terms, and every
 * text the reader does not recognize, which is the safe mistake. `none` is a repository that says
 * nothing.
 */
export type LicenseKind = "permissive" | "restrictive" | "none";

export interface LicenseFact {
  readonly kind: LicenseKind;
  /** The SPDX identifier when the license is recognized, else the declared text, bounded. */
  readonly name: string | undefined;
  /** The repository-root path of the license file or the manifest that said so. */
  readonly source: RepoPath | undefined;
}

export const NO_LICENSE: LicenseFact = { kind: "none", name: undefined, source: undefined };

/** How much of a license file the reader looks at. Every license it knows is shorter. */
export const MAX_LICENSE_TEXT_LENGTH = 65_536;
/** How much of a declared license text is kept when it is not recognized. */
export const MAX_LICENSE_NAME_LENGTH = 80;

const LICENSE_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  "",
  "md",
  "txt",
  "rst",
  "markdown",
  "lesser",
]);

/** `LICENSE`, `LICENSE.md`, `LICENSE-MIT`, `LICENCE`, `COPYING`, `UNLICENSE` and the like. */
export function isLicenseFileName(name: string): boolean {
  const dot = name.lastIndexOf(".");
  const stem = dot < 0 ? name : name.slice(0, dot);
  const extension = dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
  return (
    /^(?:licen[cs]e|copying|unlicense)(?:[-_][a-z0-9.-]*)?$/i.test(stem) &&
    LICENSE_FILE_EXTENSIONS.has(extension)
  );
}

/** The one license file of a directory when it has several: the plainest name speaks. */
export function preferredLicenseFile(paths: readonly RepoPath[]): RepoPath | undefined {
  const nameOf = (path: RepoPath): string => (path.split("/").at(-1) ?? "").toLowerCase();
  const rank = (path: RepoPath): number => {
    const name = nameOf(path);
    if (name === "license") return 0;
    if (name.startsWith("license.")) return 1;
    if (name.startsWith("license")) return 2;
    if (name.startsWith("licence")) return 3;
    if (name.startsWith("copying")) return 4;
    return 5;
  };
  return [...paths]
    .filter((path) => isLicenseFileName(path.split("/").at(-1) ?? ""))
    .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0))[0];
}

interface Recognized {
  readonly kind: "permissive" | "restrictive";
  readonly name: string | undefined;
}

const permissive = (name: string): Recognized => ({ kind: "permissive", name });
const restrictive = (name: string | undefined): Recognized => ({ kind: "restrictive", name });

/** Where a text names a version of a Creative Commons license, in words, letters or an address. */
const CREATIVE_COMMONS =
  /\battribution\b[^.]{0,80}?(\d\.\d)\b|\bcc[- ]by\b[^.]{0,40}?(\d\.\d)\b|\blicenses\/by(?:-(?:nc|nd|sa))*\/(\d\.\d)\b/;

/**
 * A Creative Commons license by what its text says it allows, in words (`NonCommercial`) or in the
 * letters of its short name and of the address of its deed (`CC BY-NC 4.0`,
 * `/licenses/by-nc-sa/4.0/`). A term any of them names is one the text has.
 */
function creativeCommons(text: string): Recognized | undefined {
  const found = CREATIVE_COMMONS.exec(text);
  if (found === null) return undefined;
  const version = found[1] ?? found[2] ?? found[3];
  const letters = Array.from(
    text.matchAll(/\b(?:cc[- ]|licenses\/)by((?:-(?:nc|nd|sa))+)/g),
    (match) => match[1],
  ).join("");
  const nc = /\bnon-?commercial\b/.test(text) || letters.includes("-nc");
  const nd = /\bno-?deriv/.test(text) || letters.includes("-nd");
  const sa = /\bshare-?alike\b/.test(text) || letters.includes("-sa");
  const name = `CC-BY${nc ? "-NC" : ""}${nd ? "-ND" : ""}${sa ? "-SA" : ""}-${version}`;
  return nc || nd ? restrictive(name) : permissive(name);
}

const has =
  (phrase: string, found: Recognized): ((text: string) => Recognized | undefined) =>
  (text) =>
    text.includes(phrase) ? found : undefined;

/**
 * The Functional Source License, named by the license its text says it turns into (which its
 * abbreviation and its title both carry), or by its family alone when a text says neither.
 */
function functionalSource(text: string): Recognized | undefined {
  if (!text.includes("functional source license")) return undefined;
  const future = /\bfsl-1\.1-(alv2|mit)\b|\b(alv2|mit) future license\b/.exec(text);
  const which = future?.[1] ?? future?.[2];
  return restrictive(
    which === "alv2" ? "FSL-1.1-ALv2" : which === "mit" ? "FSL-1.1-MIT" : "FSL-1.1",
  );
}

/**
 * The licenses that keep copies at the source. A text that names one of them is closed, whatever
 * else it names: such a text often quotes a license that does not, the one it turns into later
 * (the Functional Source License and the Business Source License) or the one a condition is
 * added to (the Commons Clause).
 */
const CLOSED_TEXTS: readonly ((text: string) => Recognized | undefined)[] = [
  functionalSource,
  has("business source license", restrictive("BUSL-1.1")),
  has("server side public license", restrictive("SSPL-1.0")),
  (t) => (/\belastic license (?:2\.0|v2)\b/.test(t) ? restrictive("Elastic-2.0") : undefined),
  has("polyform noncommercial", restrictive("PolyForm-Noncommercial-1.0.0")),
  has("commons clause", restrictive("Commons-Clause")),
  has("grant of future license", restrictive(undefined)),
  (t) => {
    const found = creativeCommons(t);
    return found?.kind === "restrictive" ? found : undefined;
  },
  (t) => (PROPRIETARY.test(t) ? restrictive("Proprietary") : undefined),
  (t) => (keepsAPart(t) ? restrictive("All rights reserved") : undefined),
  (t) => (RESERVED.some((words) => words.test(t)) ? restrictive(undefined) : undefined),
];

/** A text that calls itself, or what it is of, proprietary: in its title, a sentence or a word. */
const PROPRIETARY =
  /^[^.]{0,80}?\bproprietary\b|[.:;*#>"] ?(?:proprietary|confidential)\b|\b(?:software|code|repository|project|package|skill|document|file|content|material|work|this|these)s? (?:is|are) (?:strictly |the )?(?:proprietary|confidential)\b|\bproprietary (?:and|&) confidential\b|\bconfidential (?:and|&) proprietary\b/;

/** All rights reserved, said of what a sentence speaks of: `the skill content is all rights reserved`. */
const KEPT_IN_A_SENTENCE = /\b(?:is|are|remains?) (?:[a-z]+ )?all rights reserved\b/;
/** The same behind a label, `Content: All rights reserved`; the first group is the label. */
const KEPT_BY_A_LABEL = /\b([a-z]+): ?all rights reserved\b/g;
/** A copyright notice that has not ended yet: `copyright (c) 2026 acme`, before its colon. */
const COPYRIGHT_NOTICE = /(?:\bcopyright|\(c\)|\u00a9)[^.:]{0,80}$/;

/**
 * Whether a text says of something it covers that all rights in it are reserved. What an open
 * license named beside that is for is then a part, the code as a rule, and the content is kept.
 * The words of a copyright line say nothing of the kind, whatever follows its holder: the open
 * licenses carry them (`Copyright (c) 2026 Acme. All rights reserved.`).
 */
function keepsAPart(text: string): boolean {
  if (KEPT_IN_A_SENTENCE.test(text)) return true;
  for (const found of text.matchAll(KEPT_BY_A_LABEL)) {
    const label = found.index + (found[1]?.length ?? 0);
    if (!COPYRIGHT_NOTICE.test(text.slice(Math.max(0, label - MAX_SENTENCE_LENGTH), label))) {
      return true;
    }
  }
  return false;
}

/** A list of verbs as a license writes one, that comes to passing copies on: `copy, modify, or distribute`. */
const PASSING_ON = String.raw`(?:[a-z-]+(?:, (?:or |and )?| or | and |\/)){0,10}(?:re-?)?(?:distribut|cop(?:y|ied)\b|reproduc|sell\b|sold\b|publish|share)`;
/** What the rest of a sentence that forbids says when it names the case it allows. */
const EXCEPTED = "except|other than|unless|so as to|under any other|any technological|by itself";
/** Whoever does not accept a license is told to leave the work alone by open licenses too. */
const NOT_ACCEPTED = String.raw`if you do not (?:agree|accept)\b`;

/**
 * Words by which a text of its owner's own refuses what an open license allows: passing copies
 * on, or any use but some. The open licenses the reader knows hold none of them, as their texts
 * were tried: what those forbid is said with its exception (`except as expressly provided`), of
 * whoever does not accept them (`if you do not agree, do not download, install, copy, distribute
 * or use`), or as a condition (`provided that you do not distribute the modified version`).
 */
const RESERVED: readonly RegExp[] = [
  new RegExp(
    String.raw`(?<!\bas a consequence you )\b(?:may|must|shall|can) ?not (?:be )?${PASSING_ON}(?![^.]{0,160}?\b(?:${EXCEPTED}))`,
  ),
  // The same where no `may not` says it: `You are not permitted to redistribute`, `Do not
  // redistribute`; not of a `we` or a `you`, which states what somebody does and forbids nothing.
  new RegExp(
    String.raw`(?:\bnot (?:permitted|allowed|authori[sz]ed) to|(?<!\b(?:we|i|they|you) )\b(?:do not|don['\u2019]t))(?<!\b${NOT_ACCEPTED}[^.]{0,160}) ${PASSING_ON}(?![^.]{0,160}?\b(?:${EXCEPTED}|${NOT_ACCEPTED}))`,
  ),
  /\b(?:(?:re-?)?distribution|copying|reproduction|duplication|resale|commercial use|publication)\b[^.]{0,80}?\b(?:is|are) (?:\w+ly |hereby )?(?:prohibited|forbidden|not (?:permitted|allowed|authorized))\b/,
  /\bno (?:part|portion) of (?:this|the|these)\b[^.]{0,80}? may be\b|\bno (?:redistribution|copying|commercial use)\b/,
  /\b(?:personal|internal|private|non-?commercial|evaluation|educational|academic|research)\b[^.;]{0,60}?\b(?:use|purposes?) only\b/,
  /\b(?:only|solely|exclusively) for (?:[\w,-]+ ){0,6}?(?:personal|internal|private|non-?commercial|evaluation|educational|academic|research) (?:[\w,-]+ ){0,5}?(?:use|purposes?)\b/,
  /\b(?:may|must|shall|can) ?not (?:be )?used?\b[^.;]{0,80}?\bcommercial/,
  /\bunauthori[sz]ed (?:use|copying|reproduction|distribution|duplication|disclosure)\b/,
];

interface OpenText {
  /** What the text of the license says, or the name it is called by. */
  readonly says: RegExp;
  /** Which of the family it is; `undefined` for a version the reader does not know. */
  readonly name: (text: string) => string | undefined;
}

const always = (name: string) => (): string => name;
/** The version a text names right after `title`, as a part of the identifier. */
const versionAfter = (title: string, id: string) => {
  const versioned = new RegExp(`\\b${title}\\b[^.\\d]{0,40}\\.? ?(\\d(?:\\.\\d{1,2}[a-c]?)?)\\b`);
  return (text: string): string | undefined => {
    const version = versioned.exec(text)?.[1];
    if (version === undefined) return undefined;
    return `${id}-${version}${version.includes(".") ? "" : ".0"}`;
  };
};
const where = (phrase: string, name: string) => (text: string) =>
  text.includes(phrase) ? name : undefined;

/** The licenses that allow copies to be passed on, by their text or their name. */
const OPEN_TEXTS: readonly OpenText[] = [
  { says: /\bapache license\b/g, name: where("version 2.0", "Apache-2.0") },
  { says: /\bmit no attribution\b/g, name: always("MIT-0") },
  {
    says: /\bpermission is hereby granted, free of charge, to any person obtaining a copy\b/g,
    name: always("MIT"),
  },
  {
    says: /\bpermission to use, copy, modify,? and(?:\/or)? distribute this software (?:and its documentation )?for any purpose,? (?:with or |and )?without fee,? (?:and without a written agreement )?is hereby granted\b/g,
    name: (t) =>
      t.includes("without a written agreement")
        ? "PostgreSQL"
        : t.includes("supporting documentation")
          ? "HPND"
          : t.includes("the name of a copyright holder shall not be used in advertising")
            ? "curl"
            : t.includes("provided that the above copyright notice")
              ? "ISC"
              : "0BSD",
  },
  {
    says: /\bredistribution and use in source and binary forms, with or without modification, are permitted\b/g,
    name: (t) =>
      t.includes("advertising materials")
        ? "BSD-4-Clause"
        : t.includes("neither the name")
          ? "BSD-3-Clause"
          : "BSD-2-Clause",
  },
  {
    says: /\bthis is free and unencumbered software released into the public domain\b/g,
    name: always("Unlicense"),
  },
  { says: /\bcc0 1\.0 universal\b|\bcreative commons zero\b/g, name: always("CC0-1.0") },
  { says: /\bmozilla public license\b/g, name: versionAfter("mozilla public license", "MPL") },
  {
    says: /\beclipse public license\b/g,
    name: (t) => (t.includes("2.0") ? "EPL-2.0" : "EPL-1.0"),
  },
  { says: /\bgnu affero general public license\b/g, name: always("AGPL-3.0") },
  {
    says: /\bgnu (?:lesser|library) general public license\b/g,
    name: (t) =>
      !t.includes("gnu lesser") ? "LGPL-2.0" : t.includes("version 3") ? "LGPL-3.0" : "LGPL-2.1",
  },
  {
    says: /\bgnu general public license\b/g,
    name: (t) => (t.includes("version 3") ? "GPL-3.0" : "GPL-2.0"),
  },
  { says: /\baltered source versions must be plainly marked as such\b/g, name: always("Zlib") },
  { says: /\bboost software license\b/g, name: always("BSL-1.0") },
  { says: /\bdo what the fuck you want to public license\b/g, name: always("WTFPL") },
  {
    says: /\bartistic license\b/g,
    name: (t) =>
      t.includes("artistic license 2.0")
        ? "Artistic-2.0"
        : t.includes('the "artistic license"')
          ? "Artistic-1.0"
          : undefined,
  },
  { says: /\bpostgresql license\b/g, name: always("PostgreSQL") },
  { says: /\bpython software foundation license\b/g, name: always("PSF-2.0") },
  { says: /\bsil open font license\b/g, name: always("OFL-1.1") },
  { says: /\bblue oak model license\b/g, name: always("BlueOak-1.0.0") },
  { says: /\buniversity of illinois\/ncsa open source license\b/g, name: always("NCSA") },
  { says: /\bthe universal permissive license\b/g, name: always("UPL-1.0") },
  { says: /\bmicrosoft public license\b/g, name: always("MS-PL") },
  { says: /\bmicrosoft reciprocal license\b/g, name: always("MS-RL") },
  { says: /\bthe php license, version\b/g, name: versionAfter("the php license", "PHP") },
  {
    says: /\bw3c(?:\u00ae)? software (?:and document )?notice and license\b/g,
    name: always("W3C"),
  },
  {
    says: /\bmulan permissive software license\b/g,
    name: versionAfter("mulan permissive software license", "MulanPSL"),
  },
  {
    says: /\blicensed under the academic free license version\b/g,
    name: versionAfter("academic free license", "AFL"),
  },
  {
    says: /\blicensed under the open software license version\b/g,
    name: versionAfter("open software license", "OSL"),
  },
  {
    says: /\bcommon development and distribution license\b/g,
    name: versionAfter("common development and distribution license", "CDDL"),
  },
  { says: /\bcommon public license\b/g, name: versionAfter("common public license", "CPL") },
  {
    says: /\beducational community license\b/g,
    name: versionAfter("educational community license", "ECL"),
  },
  {
    says: /\beuropean union public licence\b/g,
    name: versionAfter("european union public licence", "EUPL"),
  },
  {
    says: /\bgnu free documentation license\b/g,
    name: versionAfter("gnu free documentation license", "GFDL"),
  },
  {
    says: /\blatex project public license\b/g,
    name: versionAfter("latex project public license", "LPPL"),
  },
  { says: /\bopen database license\b/g, name: always("ODbL-1.0") },
  {
    says: /\bopen data commons attribution license\b|\bodc attribution license\b/g,
    name: always("ODC-By-1.0"),
  },
  { says: /\bpublic domain dedication and licen[cs]e\b/g, name: always("PDDL-1.0") },
  { says: new RegExp(CREATIVE_COMMONS, "g"), name: (t) => creativeCommons(t)?.name },
];

const OF_PARTS = /\b(?:third[- ]party|bundled|vendored|dependenc(?:y|ies)|(?:parts|portions) of)\b/;
/** How far back the sentence is read that a license is named in. */
const MAX_SENTENCE_LENGTH = 300;

/** Whether the sentence that leads to `at` speaks of parts the text's owner took in. */
function namedForParts(text: string, at: number): boolean {
  const before = text.slice(Math.max(0, at - MAX_SENTENCE_LENGTH), at);
  return OF_PARTS.test(before.slice(before.lastIndexOf(". ") + 1));
}

/**
 * The open license a text names first, and as its own: the text of a license names the related
 * ones further on (that of the GPL names the LGPL and the AGPL), and a file goes on to the
 * notices of what it was made with. Once a text has reserved all rights, what follows its first
 * word on third parties is theirs.
 */
function openLicense(text: string): Recognized | undefined {
  const reserved = text.indexOf("all rights reserved");
  const theirs = reserved < 0 ? -1 : text.slice(reserved).search(/\b(?:third[- ]party|bundled)\b/);
  let end = theirs < 0 ? text.length : reserved + theirs;
  let found: string | undefined;
  for (const { says, name } of OPEN_TEXTS) {
    for (const { index } of text.slice(0, end).matchAll(says)) {
      if (namedForParts(text, index)) continue;
      const named = name(text);
      if (named === undefined) break;
      found = named;
      end = index;
      break;
    }
  }
  return found === undefined ? undefined : permissive(found);
}

function normalizeText(text: string): string {
  return text.slice(0, MAX_LICENSE_TEXT_LENGTH).toLowerCase().replace(/\s+/g, " ");
}

/** The closed license a text names, or the words of its own it keeps its content by. */
function closedLicense(normalized: string): Recognized | undefined {
  for (const recognize of CLOSED_TEXTS) {
    const found = recognize(normalized);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * Whether the words of a field keep what they are said of: by the name of a closed license, by
 * words of their own, or by reserving all rights, which in a field is no copyright line.
 */
function keepsContent(declared: string): boolean {
  const normalized = normalizeText(declared);
  return closedLicense(normalized) !== undefined || normalized.includes("all rights reserved");
}

/** What a license text allows: one of the licenses the reader knows, or restrictive. */
export function classifyLicenseText(text: string): Recognized {
  const normalized = normalizeText(text);
  return (
    closedLicense(normalized) ??
    openLicense(normalized) ??
    restrictive(normalized.includes("all rights reserved") ? "All rights reserved" : undefined)
  );
}

/** A license file as found: an unreadable one is one the reader does not recognize. */
export function classifyLicenseFile(path: RepoPath, text: string | undefined): LicenseFact {
  return {
    ...(text === undefined ? restrictive(undefined) : classifyLicenseText(text)),
    source: path,
  };
}

/**
 * The licenses of the SPDX License List of 2026-11-25 that the Open Source Initiative approved or
 * the Free Software Foundation calls free: each of them allows copies to be passed on. The
 * Creative Commons ones are read by their letters below; `-only` and `-or-later` are left out.
 */
const OPEN_IDS = `
  0BSD AAL AFL-1.1 AFL-1.2 AFL-2.0 AFL-2.1 AFL-3.0 AGPL-3.0 ALGLIB-Documentation Apache-1.0
  Apache-1.1 Apache-2.0 APL-1.0 APSL-1.0 APSL-1.1 APSL-1.2 APSL-2.0 Artistic-1.0
  Artistic-1.0-cl8 Artistic-1.0-Perl Artistic-2.0 BitTorrent-1.1 BlueOak-1.0.0 BSD-1-Clause
  BSD-2-Clause BSD-2-Clause-Patent BSD-3-Clause BSD-3-Clause-Clear BSD-3-Clause-LBNL
  BSD-3-Clause-Open-MPI BSD-4-Clause BSD-ask-to-endorse BSL-1.0 CAL-1.0
  CAL-1.0-Combined-Work-Exception CATOSL-1.1 CC0-1.0 CDDL-1.0 CDDL-1.1 CECILL-2.0 CECILL-2.1
  CECILL-B CECILL-C CERN-OHL-P-2.0 CERN-OHL-S-2.0 CERN-OHL-W-2.0 ClArtistic CNRI-Python
  CNRI-Python-GPL-Compatible Condor-1.1 CPAL-1.0 CPL-1.0 CUA-OPL-1.0 curl ECL-1.0 ECL-2.0
  EFL-1.0 EFL-2.0 Entessa EPL-1.0 EPL-2.0 EUDatagrid EUPL-1.1 EUPL-1.2 Fair Frameworx-1.0 FSFAP
  FTL GFDL-1.1 GFDL-1.2 GFDL-1.3 gnuplot GPL-2.0 GPL-3.0 HPND ICU IJG iMatix Imlib2 Intel IPA
  IPL-1.0 ISC Jam LGPL-2.0 LGPL-2.1 LGPL-3.0 LiLiQ-P-1.1 LiLiQ-R-1.1 LiLiQ-Rplus-1.1 LPL-1.0
  LPL-1.02 LPPL-1.2 LPPL-1.3a LPPL-1.3c MirOS MIT MIT-0 MIT-Modern-Variant Motosoto MPL-1.0
  MPL-1.1 MPL-2.0 MPL-2.0-no-copyleft-exception MS-PL MS-RL MulanPSL-2.0 Multics NASA-1.3 Naumen
  NCSA NGPL Nokia NOSL NPL-1.0 NPL-1.1 NPOSL-3.0 NTP OCLC-2.0 ODbL-1.0 OFL-1.0 OFL-1.1
  OFL-1.1-no-RFN OFL-1.1-RFN OGTSL OLDAP-2.3 OLDAP-2.7 OLDAP-2.8 OLFL-1.3 OpenSSL OSC-1.0
  OSET-PL-2.1 OSL-1.0 OSL-1.1 OSL-2.0 OSL-2.1 OSL-3.0 PHP-3.0 PHP-3.01 PostgreSQL Python-2.0
  Python-2.0.1 QPL-1.0 RPL-1.1 RPL-1.5 RPSL-1.0 RSCPL Ruby SGI-B-2.0 SimPL-2.0 SISSL Sleepycat
  SMLNJ SPL-1.0 UCL-1.0 Unicode-3.0 Unicode-DFS-2016 Unlicense UPL-1.0 Vim VSL-1.0 W3C
  W3C-20150513 Watcom-1.0 WordNet WTFPL X11 XFree86-1.1 xinetd Xnet YPL-1.1 Zend-2.0 Zimbra-1.3
  Zlib ZPL-2.0 ZPL-2.1
`;

/** Declared identifiers, in lower case, to what they mean: the open ones, then what authors write. */
const KNOWN_IDS: ReadonlyMap<string, Recognized> = new Map([
  ...OPEN_IDS.trim()
    .split(/\s+/)
    .map((id): [string, Recognized] => [id.toLowerCase(), permissive(id)]),
  ["bsd", permissive("BSD-3-Clause")],
  ["bsd-2", permissive("BSD-2-Clause")],
  ["bsd-3", permissive("BSD-3-Clause")],
  ["apache", permissive("Apache-2.0")],
  ["apache-2", permissive("Apache-2.0")],
  ["apache2", permissive("Apache-2.0")],
  ["cc0", permissive("CC0-1.0")],
  ["public-domain", permissive("CC0-1.0")],
  ["cc-by", permissive("CC-BY-4.0")],
  ["cc-by-sa", permissive("CC-BY-SA-4.0")],
  ["mpl", permissive("MPL-2.0")],
  ["gpl", permissive("GPL-3.0")],
  ["gplv2", permissive("GPL-2.0")],
  ["gplv3", permissive("GPL-3.0")],
  ["lgpl", permissive("LGPL-3.0")],
  ["agpl", permissive("AGPL-3.0")],
  ["boost", permissive("BSL-1.0")],
  ["psf-2.0", permissive("PSF-2.0")],
  ["odc-by-1.0", permissive("ODC-By-1.0")],
  ["pddl-1.0", permissive("PDDL-1.0")],
  ["proprietary", restrictive("Proprietary")],
  ["confidential", restrictive("Proprietary")],
  ["all-rights-reserved", restrictive("All rights reserved")],
  ["arr", restrictive("All rights reserved")],
  ["unlicensed", restrictive("All rights reserved")],
  ["none", restrictive("All rights reserved")],
  ["busl-1.1", restrictive("BUSL-1.1")],
  ["sspl-1.0", restrictive("SSPL-1.0")],
  ["commons-clause", restrictive("Commons-Clause")],
  ["elastic-2.0", restrictive("Elastic-2.0")],
  ["fsl-1.1-alv2", restrictive("FSL-1.1-ALv2")],
  ["fsl-1.1-mit", restrictive("FSL-1.1-MIT")],
  ["polyform-noncommercial-1.0.0", restrictive("PolyForm-Noncommercial-1.0.0")],
]);

/** `MIT License`, `Apache License 2.0`, `GPL-3.0-or-later`, `GPL-3.0+`, `the MIT`: known ids all. */
function normalizeId(part: string): string {
  return part
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/^the-/, "")
    .replace(/(?:^|-)licen[cs]e(?=-\d|$)/, "")
    .replace(/(?:-(?:only|or-later)|\+)$/, "")
    .replace(/-v(\d)/, "-$1")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function recognizeId(part: string): Recognized | undefined {
  const id = normalizeId(part);
  const known = KNOWN_IDS.get(id);
  if (known !== undefined) return known;
  if (/^cc-by(?:-(?:nc|nd|sa))*(?:-\d\.\d)?$/.test(id)) {
    const name = /-\d\.\d$/.test(id) ? id.toUpperCase() : `${id.toUpperCase()}-4.0`;
    return id.includes("-nc") || id.includes("-nd") ? restrictive(name) : permissive(name);
  }
  // Any other spelling of the family, which is as closed whichever license it turns into.
  if (id.startsWith("fsl-")) return restrictive("FSL-1.1");
  return undefined;
}

/**
 * What a `license` field declares. `undefined` when it declares nothing and points elsewhere
 * (`See LICENSE`), so that the next source speaks. An expression is as closed as its most closed
 * part; a text the reader does not know is restrictive, kept as written for the author to see.
 */
export function classifyLicenseField(path: RepoPath, value: string): LicenseFact | undefined {
  const declared = value.trim();
  if (declared.length === 0) return undefined;
  const lower = declared.toLowerCase();
  // A field that points at a file: `See LICENSE`, `In LICENSE.md`, `docs/terms.md`. `In-house use
  // only` and `Proprietary - terms in TERMS.md` say something of their own, and so does a field
  // that points elsewhere and keeps the content in the same breath (`See EULA - all rights
  // reserved`): the next source is not asked what such a field has already said.
  const pointsElsewhere =
    /^(?:see|refer to)\b/.test(lower) ||
    /^(?:in|as in|per)\s+(?:the\s+)?(?:(?:licen[cs]e|copying)\b|\S+\.(?:md|txt)$)/.test(lower) ||
    /^(?:licen[cs]e|copying)(?:\.(?:md|txt))?(?: file)?$/.test(lower) ||
    /^\S+\.(?:md|txt)$/.test(lower);
  if (pointsElsewhere && !keepsContent(declared)) {
    return undefined;
  }
  if (declared.length > 120) return { ...classifyLicenseText(declared), source: path };
  const parts = declared
    // `(MIT OR Apache-2.0)`, and `Apache-2.0 WITH LLVM-exception`: an exception allows more.
    .replace(/[()]/g, " ")
    .replace(/\swith\s+[\w.-]+-exception(?:-[\d.]+)?(?=\s|$)/gi, "")
    .split(/\s+(?:or|and|with)\s+|\s*\/\s*/i)
    .filter((part) => part.trim().length > 0);
  const recognized = parts.map(recognizeId);
  if (recognized.every((part) => part !== undefined)) {
    const names = recognized.map((part) => part.name).filter((name) => name !== undefined);
    return {
      kind: recognized.some((part) => part.kind === "restrictive") ? "restrictive" : "permissive",
      name: names.join(" / "),
      source: path,
    };
  }
  return { kind: "restrictive", name: cutWhole(declared, MAX_LICENSE_NAME_LENGTH), source: path };
}

export interface LicenseSources {
  /** A license file in the skill's own directory. */
  readonly skillFile?: LicenseFact | undefined;
  /** The skill's `license` field. */
  readonly skillField?: { readonly path: RepoPath; readonly value: string } | undefined;
  /** The `license` fields of the manifests above, nearest first; the repository root's is last. */
  readonly manifestFields: readonly { readonly path: RepoPath; readonly value: string }[];
  /** The repository's license file. */
  readonly rootFile?: LicenseFact | undefined;
}

/**
 * The license that governs a skill, or a file outside the skills when the skill sources are
 * left out: the first of these that says something speaks. A file in the skill's directory, the
 * skill's own field, the manifests between the skill and the repository root, the repository's
 * license file, the root manifest's field; else the repository says nothing.
 */
export function resolveLicense(sources: LicenseSources): LicenseFact {
  if (sources.skillFile !== undefined) return sources.skillFile;
  const declared =
    sources.skillField === undefined
      ? undefined
      : classifyLicenseField(sources.skillField.path, sources.skillField.value);
  if (declared !== undefined) return declared;
  const nested = sources.manifestFields.filter((field) => field.path.includes("/"));
  const root = sources.manifestFields.find((field) => !field.path.includes("/"));
  for (const field of nested) {
    const fact = classifyLicenseField(field.path, field.value);
    if (fact !== undefined) return fact;
  }
  if (sources.rootFile !== undefined) return sources.rootFile;
  const fromRoot = root === undefined ? undefined : classifyLicenseField(root.path, root.value);
  return fromRoot ?? NO_LICENSE;
}

/**
 * What an index entry says about licenses: a skill's directory and the license the index
 * resolved for the skill, a manifest's `license` field. An entry of another kind says nothing.
 */
export interface LicensedEntry {
  readonly path: string;
  readonly kind: string;
  /** A manifest's `license` field. */
  readonly license?: string | undefined;
  /** A skill's directory, which holds its files; the empty path for a skill at the root. */
  readonly skillDir?: string | undefined;
  /** A skill's license, as the index resolved it. */
  readonly licenseFact?: LicenseFact | undefined;
}

/**
 * The license of the skill whose directory holds a path, of the nearest where skills are
 * nested; `undefined` outside the skills, and for a skill the index resolved no license for.
 */
export function skillLicenseOfPath(
  entries: readonly LicensedEntry[],
  path: RepoPath,
): LicenseFact | undefined {
  let nearest: LicensedEntry | undefined;
  for (const entry of entries) {
    if (
      entry.kind === "skill" &&
      entry.skillDir !== undefined &&
      isWithinRepoPath(entry.skillDir as RepoPath, path) &&
      (nearest?.skillDir === undefined || entry.skillDir.length > nearest.skillDir.length)
    ) {
      nearest = entry;
    }
  }
  return nearest?.licenseFact;
}

/**
 * The license of the place a path stands in (ADR-0026), which is what every read of a pack and
 * every search goes by: that of the skill whose directory holds it; outside the skills, that of
 * the nearest manifest above it that declares one, else the repository's own (its license file
 * or its root manifest's field, as the index resolved it). The entries are those of the path's
 * index, of which the skills and the manifests are enough.
 */
export function licenseOfPath(
  entries: readonly LicensedEntry[],
  path: RepoPath,
  repository: LicenseFact,
): LicenseFact {
  const owned = skillLicenseOfPath(entries, path);
  if (owned !== undefined) return owned;
  const nested = entries
    .filter(
      (entry) =>
        entry.kind === "manifest" &&
        entry.license !== undefined &&
        entry.path.includes("/") &&
        isWithinRepoPath(parentDirectory(entry.path as RepoPath), path),
    )
    .sort((a, b) => b.path.length - a.path.length);
  for (const manifest of nested) {
    const fact = classifyLicenseField(manifest.path as RepoPath, manifest.license ?? "");
    if (fact !== undefined) return fact;
  }
  return repository;
}

/** `MIT (LICENSE)`, `unrecognized (skills/x/LICENSE)`, `none declared`. */
export function describeLicense(fact: LicenseFact): string {
  if (fact.kind === "none") return "none declared";
  const name = fact.name ?? "unrecognized";
  return fact.source === undefined ? name : `${name} (${fact.source})`;
}

/** Whether a mount serves content under this license in full, or describes it only. */
export function servesInFull(fact: LicenseFact, verified: boolean): boolean {
  return fact.kind !== "restrictive" || verified;
}

/**
 * Where a file of a commit can be read at its host, for a reader sent to the source. A pack
 * served from a directory of the deployment (ADR-0071) has no host but the deployment: the URL
 * is the page of the address at the file, relative to the deployment's origin.
 */
export function sourceFileUrl(
  repository: { readonly host: AddressHost; readonly owner: string; readonly name: string },
  commit: string,
  path: RepoPath,
): string {
  if (repository.host === LOCAL_HOST_KEY) {
    return localFileUrl(repository, path);
  }
  const encoded = path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `https://github.com/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}/blob/${commit}/${encoded}`;
}

/** The page of a pack served from a directory, open at a file: all the deployment has of a source. */
export function localFileUrl(
  repository: { readonly owner: string; readonly name: string },
  path: RepoPath,
): string {
  return `/${LOCAL_HOST_KEY}/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}?file=${encodeURIComponent(path)}`;
}
