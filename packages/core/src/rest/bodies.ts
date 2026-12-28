import { type Address, formatAddress, isPinnedAddress } from "../address.js";
import type { LicenseFact } from "../license.js";
import { toCsv } from "../markdown-data.js";
import type { RepoTranslation } from "../repo-manifest.js";
import type { FindMatch } from "../search/match.js";
import type { SkillTranslation } from "../skill-manifest.js";
import type { IndexNotReady, MountOverview, SkillLookup } from "../tools/reads.js";
import type {
  BrowseResult,
  CodeResult,
  DirectoryResult,
  DocumentSource,
  FileResult,
  FindItem,
  FindResult,
  HubResult,
  IndexDiagnostic,
  ListedItem,
  NewestCommit,
  RowsResult,
  SkillEntry,
  SkillsPage,
} from "../tools/results.js";
import type {
  RestBrowse,
  RestCode,
  RestDataTable,
  RestDiagnostic,
  RestDocumentSource,
  RestFile,
  RestFind,
  RestFindItem,
  RestFindMatch,
  RestLicense,
  RestListed,
  RestListedSkill,
  RestListing,
  RestMount,
  RestMountSearch,
  RestRepository,
  RestRepoTranslation,
  RestRows,
  RestSearch,
  RestSkill,
  RestSkillTranslation,
} from "./contracts.js";
import type { RestErrorCode } from "./error-codes.js";

// The results of the reader, written as the REST API answers them (docs/specs/rest.md): one
// shape per route, built here so that every server that serves the API, a deployment or the
// command serving a directory, answers the same JSON. rest/results.ts reads them back. Absent
// values are `null` in the API, never missing keys.

export const notReadyBody = (outcome: IndexNotReady) =>
  outcome.status === "indexing"
    ? ({ status: "indexing" } as const)
    : ({ status: "failed", errorCode: outcome.errorCode } as const);

export function restSkillTranslations(
  translations: Readonly<Record<string, SkillTranslation>>,
): Record<string, RestSkillTranslation> {
  return Object.fromEntries(
    Object.entries(translations).map(([tag, entry]) => [
      tag,
      { title: entry.title ?? null, description: entry.description ?? null },
    ]),
  );
}

export function restRepoTranslations(
  translations: Readonly<Record<string, RepoTranslation>>,
): Record<string, RestRepoTranslation> {
  return Object.fromEntries(
    Object.entries(translations).map(([tag, entry]) => [
      tag,
      { name: entry.name ?? null, description: entry.description ?? null },
    ]),
  );
}

export const restLicenseOf = (license: LicenseFact): RestLicense => ({
  kind: license.kind,
  name: license.name ?? null,
  source: license.source ?? null,
});

/** The license of a skill entry or item, and whether this mount only describes it. */
function licensing(item: { readonly license?: LicenseFact; readonly describedOnly?: boolean }) {
  return {
    ...(item.license === undefined ? {} : { license: restLicenseOf(item.license) }),
    ...(item.describedOnly === true ? { describedOnly: true } : {}),
  };
}

const restDiagnostics = (diagnostics: readonly IndexDiagnostic[]): RestDiagnostic[] =>
  diagnostics.map((diagnostic) => ({
    path: diagnostic.path,
    code: diagnostic.code,
    message: diagnostic.message,
  }));

export function browseBody(
  answer: IndexNotReady | { readonly status: "ready"; readonly result: BrowseResult },
): RestBrowse {
  return answer.status !== "ready"
    ? notReadyBody(answer)
    : {
        status: "ready",
        commit: answer.result.mount.commit,
        path: answer.result.path,
        overview:
          answer.result.overview === undefined
            ? undefined
            : {
                path: answer.result.overview.path,
                title: answer.result.overview.title ?? null,
                description: answer.result.overview.description ?? null,
              },
        ...(answer.result.manifestPath === undefined
          ? {}
          : { manifestPath: answer.result.manifestPath }),
        diagnostics: restDiagnostics(answer.result.diagnostics ?? []),
        ...(answer.result.outline === undefined
          ? {}
          : {
              outline: {
                path: answer.result.outline.path,
                size: answer.result.outline.size,
                totalLength: answer.result.outline.totalLength ?? null,
                headings: answer.result.outline.headings.map((heading) => ({
                  level: heading.level,
                  text: heading.text,
                  offset: heading.offset,
                  length: heading.length,
                  ...(heading.rows === undefined ? {} : { rows: heading.rows }),
                })),
                truncated: answer.result.outline.truncated,
                ...(answer.result.outline.tables === undefined
                  ? {}
                  : { tables: { ...answer.result.outline.tables } }),
                ...(answer.result.outline.codeBlocks === undefined
                  ? {}
                  : { codeBlocks: answer.result.outline.codeBlocks }),
                ...(answer.result.outline.data === undefined
                  ? {}
                  : { data: { ...answer.result.outline.data } }),
                ...(answer.result.outline.unavailable === undefined
                  ? {}
                  : { unavailable: answer.result.outline.unavailable }),
                ...(answer.result.outline.license === undefined
                  ? {}
                  : { license: restLicenseOf(answer.result.outline.license) }),
                ...(answer.result.outline.sourceUrl === undefined
                  ? {}
                  : { sourceUrl: answer.result.outline.sourceUrl }),
                ...(answer.result.outline.lfs === undefined
                  ? {}
                  : { lfs: { size: answer.result.outline.lfs.size } }),
                ...(answer.result.outline.images === undefined
                  ? {}
                  : {
                      images: answer.result.outline.images.map((image) => ({
                        path: image.path,
                        alt: image.alt,
                      })),
                    }),
                ...(answer.result.outline.sources === undefined
                  ? {}
                  : { sources: answer.result.outline.sources.map(restSourceOf) }),
              },
            }),
        entries: answer.result.entries.map(({ license, describedOnly, ...entry }) => ({
          ...entry,
          ...licensing({ license, describedOnly }),
        })),
        nextCursor: answer.result.nextCursor ?? null,
      };
}

export function findBody(
  answer: IndexNotReady | { readonly status: "ready"; readonly result: FindResult },
): RestFind {
  if (answer.status !== "ready") return notReadyBody(answer);
  const result = answer.result;
  return {
    status: "ready",
    commit: result.mount.commit,
    path: result.path ?? result.mount.path,
    nextCursor: result.nextCursor ?? null,
    query: result.query ?? null,
    totals: result.totals ?? null,
    diagnostics: restDiagnostics(result.diagnostics),
    ...(result.ranking === undefined ? {} : { ranking: { ...result.ranking } }),
    items: result.items.map(restFindItemOf),
  };
}

/** One item of a search, as the `find` and `search` routes answer it. */
function restFindItemOf(item: FindItem): RestFindItem {
  return item.kind === "skill"
    ? {
        kind: "skill",
        name: item.name,
        path: item.directory.length === 0 ? "SKILL.md" : `${item.directory}/SKILL.md`,
        directory: item.directory,
        description: item.description,
        translations: restSkillTranslations(item.translations),
        files: item.files.map((file) => ({
          path: file.path,
          title: file.title ?? null,
          summary: file.summary ?? null,
        })),
        moreFiles: item.moreFiles,
        ...licensing(item),
        ...restMatchOf(item.match),
      }
    : {
        kind: "document",
        path: item.path,
        title: item.title ?? null,
        summary: item.summary ?? null,
        skillDirectory: item.skillDirectory ?? null,
        ...(item.sections === undefined
          ? {}
          : {
              sections: item.sections.map((section) => ({
                heading: [...section.heading],
                offset: section.offset,
                length: section.length,
                excerpt: section.excerpt ?? null,
              })),
            }),
        ...(item.overview === true ? { overview: true } : {}),
        ...(item.derived === true ? { derived: true } : {}),
        ...restMatchOf(item.match),
      };
}

/** How an item matches its query, as the API says it (ADR-0138): nothing where the search has nothing of it. */
function restMatchOf(match: FindMatch | undefined): { match?: RestFindMatch } {
  if (match === undefined) {
    return {};
  }
  return {
    match: {
      ...(match.strength === undefined ? {} : { strength: match.strength }),
      ...(match.by === undefined ? {} : { by: [...match.by] }),
      ...(match.words === undefined ? {} : { words: match.words }),
      ...(match.similarity === undefined ? {} : { similarity: match.similarity }),
      ...(match.relevance === undefined ? {} : { relevance: match.relevance }),
    },
  };
}

/** What a document says it was made from, as the API says it (ADR-0076). */
function restSourceOf(source: DocumentSource): RestDocumentSource {
  return {
    text: source.text,
    ...(source.path === undefined ? {} : { path: source.path }),
    ...(source.url === undefined ? {} : { url: source.url }),
  };
}

/** What a search across the packs of a deployment answers, as the API says it (ADR-0070). */
export function hubBody(result: HubResult): RestSearch {
  return {
    status: "ready",
    query: result.query,
    packs: result.packs,
    items: result.items.map((found) => ({
      address: formatAddress(found.address),
      repository: found.repository,
      ...(found.pack === undefined ? {} : { pack: { ...found.pack } }),
      item: restFindItemOf(found.item),
    })),
    ...(result.ranking === undefined ? {} : { ranking: { ...result.ranking } }),
  };
}

/** What names an address to the `mounts` route, besides what its index says. */
export interface MountFacts {
  readonly address: Address;
  readonly repository: RestRepository;
  readonly commit: string;
  readonly verified: boolean;
  /**
   * Where the picture that stands for the address is loaded from (ADR-0031), given the manifest
   * of the mount when its index is ready: the operator's, else the manifest's, else `null`.
   */
  readonly image: (manifest: MountOverview["manifest"]) => string | null;
}

/** The newest commit beside the one served, as the API says it: `null` while they are the same. */
const restNewestOf = (newest: NewestCommit | undefined): RestMount["newest"] =>
  newest === undefined
    ? null
    : { commit: newest.commit, status: newest.status, errorCode: newest.errorCode ?? null };

/** How the mount is searched, as the API says it: by words alone where nothing says otherwise. */
function restSearchOf(search: MountOverview["search"]): RestMountSearch {
  return search === undefined
    ? { meaning: false, embedding: null }
    : { meaning: search.meaning, embedding: search.embedding ?? null };
}

/** What an address serves, as the API says it: shared with the page rendered for browsers. */
export function mountBody(
  facts: MountFacts,
  answer: IndexNotReady | { readonly status: "ready"; readonly overview: MountOverview },
): RestMount {
  const ref = facts.address.ref;
  // What is read names the commit its index was built from, which is the address's own unless
  // another is served in its place (ADR-0068); then `newest` says which that is and why.
  const served = answer.status === "ready" ? answer.overview.mount : undefined;
  return {
    address: formatAddress(facts.address),
    repository: facts.repository,
    ref: ref === undefined ? null : ref.kind === "commit" ? ref.hash : ref.name,
    pinned: isPinnedAddress(facts.address),
    commit: served?.commit ?? facts.commit,
    newest: restNewestOf(served?.newest),
    path: facts.address.path,
    verified: facts.verified,
    image: facts.image(answer.status === "ready" ? answer.overview.manifest : undefined),
    index:
      answer.status !== "ready"
        ? notReadyBody(answer)
        : {
            status: "ready",
            truncated: answer.overview.mount.truncated,
            search: restSearchOf(answer.overview.search),
            license: restLicenseOf(answer.overview.license),
            manifest:
              answer.overview.manifest === undefined
                ? null
                : {
                    path: answer.overview.manifest.path ?? null,
                    name: answer.overview.manifest.name ?? null,
                    description: answer.overview.manifest.description,
                    language: answer.overview.manifest.language ?? null,
                    ...(answer.overview.manifest.start === undefined
                      ? {}
                      : { start: answer.overview.manifest.start }),
                    ...(answer.overview.manifest.listings === undefined ||
                    answer.overview.manifest.listings.length === 0
                      ? {}
                      : { listings: [...answer.overview.manifest.listings] }),
                    translations: restRepoTranslations(answer.overview.manifest.translations),
                  },
            ...(answer.overview.overview === undefined
              ? {}
              : {
                  overview: {
                    path: answer.overview.overview.path,
                    title: answer.overview.overview.title ?? null,
                    description: answer.overview.overview.description ?? null,
                  },
                }),
            skillCount: answer.overview.skillCount,
            documentCount: answer.overview.documentCount,
            skills: answer.overview.skills.map((skill) => ({
              name: skill.name,
              path: skill.directory.length === 0 ? "SKILL.md" : `${skill.directory}/SKILL.md`,
              directory: skill.directory,
              description: skill.description,
              warnings: [...skill.warnings],
              translations: restSkillTranslations(skill.translations),
            })),
            documents: answer.overview.documents.map((document) => ({
              path: document.path,
              title: document.title ?? null,
              summary: document.summary ?? null,
            })),
            diagnostics: restDiagnostics(answer.overview.diagnostics),
            groups: (answer.overview.groups ?? []).map(({ license, describedOnly, ...entry }) => ({
              ...entry,
              ...licensing({ license, describedOnly }),
            })),
            ...(answer.overview.groupCount === undefined
              ? {}
              : { groupCount: answer.overview.groupCount }),
          },
  };
}

/** Why a skill could not be answered, with the HTTP status the API says it with. */
export interface RestFailure {
  readonly status: number;
  readonly code: RestErrorCode;
  readonly message: string;
  readonly directories?: readonly string[];
  readonly retryAfterSeconds?: number;
}

/** One skill as the API answers it: the body, or the failure with its status. */
export function skillOutcome(
  answer: IndexNotReady | { readonly status: "ready"; readonly lookup: SkillLookup },
): { readonly body: RestSkill } | { readonly failure: RestFailure } {
  if (answer.status !== "ready") {
    return { body: notReadyBody(answer) };
  }
  const { lookup } = answer;
  switch (lookup.kind) {
    case "not_found":
      return {
        failure: {
          status: 404,
          code: "skill.not_found",
          message: "No skill at that SKILL.md path in this mount.",
        },
      };
    case "ambiguous":
      return {
        failure: {
          status: 409,
          code: "skill.ambiguous",
          message: "Several skills share that name. Ask for a directory.",
          directories: [...lookup.directories],
        },
      };
    case "unavailable":
      return {
        failure: {
          status: 503,
          code: "skill.unavailable",
          message: "The skill is indexed but its content is not available.",
        },
      };
    case "found": {
      const { skill } = lookup;
      return {
        body: {
          status: "ready",
          commit: skill.mount.commit,
          skill: {
            path: skill.path ?? (skill.directory ? `${skill.directory}/SKILL.md` : "SKILL.md"),
            ruleChain: (skill.ruleChain ?? []).map((rule) => ({
              path: rule.path ?? "SKILLCDN.md",
              body: rule.body,
              truncated: rule.truncated,
            })),
            references: [...(skill.references ?? [])],
            ...(skill.packReferences === undefined || skill.packReferences.length === 0
              ? {}
              : { packReferences: [...skill.packReferences] }),
            complete: skill.complete ?? true,
            nextCursor: skill.nextCursor ?? null,
            includedContents: skill.included.map((file) => ({
              path: file.path,
              content: file.content ?? null,
              truncated: file.truncated,
            })),
            name: skill.name,
            directory: skill.directory,
            description: skill.description,
            license: skill.license ?? null,
            compatibility: skill.compatibility ?? null,
            allowedTools: skill.allowedTools ?? null,
            metadata: { ...skill.metadata },
            body: skill.body,
            ...(skill.tableHead === undefined ? {} : { tableHead: skill.tableHead }),
            ...(skill.pagesLeft === undefined ? {} : { pagesLeft: skill.pagesLeft }),
            files: [...skill.files],
            filesTruncated: skill.filesTruncated,
            ...(skill.oversized === undefined ? {} : { oversized: [...skill.oversized] }),
            included: skill.included.map((file) => file.path),
            warnings: [...skill.warnings],
            translations: restSkillTranslations(skill.translations),
            ...(skill.serving === undefined
              ? {}
              : {
                  serving: {
                    license: restLicenseOf(skill.serving.license),
                    full: skill.serving.full,
                    sourceUrl: skill.serving.sourceUrl,
                  },
                }),
            rules:
              skill.rules === undefined
                ? null
                : {
                    path: skill.rules.path ?? null,
                    body: skill.rules.body,
                    truncated: skill.rules.truncated,
                  },
          },
        },
      };
    }
  }
}

/** A page of a file, as the `files` route answers it. */
/** The `rows` answer: the tables under a path as data (ADR-0080). */
export function rowsBody(
  answer: IndexNotReady | { readonly status: "ready"; readonly result: RowsResult },
): RestRows {
  if (answer.status !== "ready") return notReadyBody(answer);
  const { result } = answer;
  return {
    status: "ready",
    commit: result.mount.commit,
    path: result.path,
    tables: result.tables.map((table) => ({
      path: table.path,
      heading: [...table.heading],
      columns: [...table.columns],
      rows: table.rows.map((row) => [...row]),
    })),
    rowCount: result.rowCount,
    nextCursor: result.nextCursor ?? null,
  };
}

/** The `code` answer: the fenced code blocks under a path as data (ADR-0080). */
export function codeBody(
  answer: IndexNotReady | { readonly status: "ready"; readonly result: CodeResult },
): RestCode {
  if (answer.status !== "ready") return notReadyBody(answer);
  const { result } = answer;
  return {
    status: "ready",
    commit: result.mount.commit,
    path: result.path,
    blocks: result.blocks.map((block) => ({
      path: block.path,
      heading: [...block.heading],
      language: block.language,
      text: block.text,
    })),
    nextCursor: result.nextCursor ?? null,
  };
}

/**
 * The tables of a `rows` answer as one CSV (ADR-0080): a header of `path`, `heading` and every
 * column name the tables have, in the order they first appear, then a line per row with the
 * cells under the names of its own table, so that a table that stands in several sections and
 * files under one header comes out as one.
 */
export function rowsCsv(tables: readonly RestDataTable[]): string {
  const columns: string[] = [];
  const seen = new Set<string>();
  for (const table of tables) {
    for (const column of table.columns) {
      if (!seen.has(column)) {
        seen.add(column);
        columns.push(column);
      }
    }
  }
  const lines: string[][] = [["path", "heading", ...columns]];
  for (const table of tables) {
    // A name a table has twice keeps its first cell; the second is under no name of its own.
    const at = new Map<string, number>();
    table.columns.forEach((column, index) => {
      if (!at.has(column)) at.set(column, index);
    });
    const heading = table.heading.join(" > ");
    for (const row of table.rows) {
      lines.push([
        table.path,
        heading,
        ...columns.map((column) => {
          const index = at.get(column);
          return index === undefined ? "" : (row[index] ?? "");
        }),
      ]);
    }
  }
  return toCsv(lines);
}

export function fileBody(file: FileResult): RestFile {
  return {
    kind: "file",
    commit: file.mount.commit,
    references: [...(file.references ?? [])],
    ...(file.packReferences === undefined || file.packReferences.length === 0
      ? {}
      : { packReferences: [...file.packReferences] }),
    ...(file.sources === undefined ? {} : { sources: file.sources.map(restSourceOf) }),
    path: file.path,
    content: file.content,
    offset: file.offset,
    nextOffset: file.nextOffset ?? null,
    totalLength: file.totalLength,
  };
}

/** What a folder holds, as the `files` route answers a path that names one. */
export function directoryBody(directory: DirectoryResult): RestFile {
  return {
    kind: "directory",
    commit: directory.mount.commit,
    path: directory.path,
    entries: directory.entries.map((entry) => ({
      path: entry.path,
      kind: entry.kind,
      size: entry.size ?? null,
    })),
    truncated: directory.truncated,
  };
}

/** One listed skill, as the `listing` route answers it: the entry of `skills/list` as JSON. */
function restListedSkillOf(skill: SkillEntry): RestListedSkill {
  return {
    uri: skill.uri,
    frontmatter: { ...skill.frontmatter },
    resources: skill.resources.map((resource) => ({
      uri: resource.uri,
      digest: resource.digest,
      size: resource.size,
    })),
  };
}

/** A page of the skills the extension lists, as the `listing` route answers it without a URI. */
export function listingBody(
  answer: IndexNotReady | { readonly status: "ready"; readonly result: SkillsPage },
): RestListing {
  if (answer.status !== "ready") return notReadyBody(answer);
  const { result } = answer;
  return {
    status: "ready",
    commit: result.mount.commit,
    skills: result.skills.map(restListedSkillOf),
    nextCursor: result.nextCursor ?? null,
    total: result.total,
  };
}

/** What one URI of the listing names, as the `listing` route answers it with a URI. */
export function listedBody(commit: string, item: ListedItem): RestListed {
  switch (item.kind) {
    case "skill":
      return {
        status: "ready",
        commit,
        item: {
          kind: "skill",
          skill: restListedSkillOf(item.skill),
          document: item.document,
          digest: item.digest,
        },
      };
    case "file":
      return {
        status: "ready",
        commit,
        item: {
          kind: "file",
          uri: item.resource.uri,
          mimeType: item.resource.mimeType,
          text: item.resource.text ?? null,
          blob: item.resource.blob ?? null,
          digest: item.resource.digest,
        },
      };
    case "directory":
      return {
        status: "ready",
        commit,
        item: {
          kind: "directory",
          uri: item.uri,
          resources: item.entries.map((entry) => ({
            uri: entry.uri,
            name: entry.name,
            mimeType: entry.mimeType,
          })),
        },
      };
  }
}
