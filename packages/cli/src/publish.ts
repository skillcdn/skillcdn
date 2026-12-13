import type {
  RestDiagnostic,
  RestDirectoryPacks,
  RestNewPackToken,
  RestPack,
  RestPackChangeList,
  RestPackChanges,
  RestPackTokens,
  RestPackVersion,
  RestPackVisibility,
  RestPackVisibilitySet,
  RestPublications,
  RestPublished,
  RestPublisher,
  RestWithdrawn,
} from "@skillcdn/core";

// What the commands that publish to a deployment's directory print (ADR-0173): the answers of
// the routes under /api/v1/packs and of the operator's lists, in words. Nothing here asks a
// deployment anything or reads a file; the lines to run are made by the caller, which knows the
// pack as it was given and where it is read.

const counted = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

/** A number of bytes as a person reads one. */
export function sizeOf(bytes: number): string {
  if (bytes < 1024) {
    return counted(bytes, "byte");
  }
  const units = ["KiB", "MiB", "GiB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

/** An address as the command takes one: without the slash it is written with on the wire. */
const bare = (address: string): string => address.replace(/^\//, "");

/** Who published, as a record names them. */
function by(publisher: RestPublisher | null): string {
  if (publisher === null) {
    return "placed by other means";
  }
  switch (publisher.kind) {
    case "operator":
      return "by the operator";
    case "account":
      return `by the administrator ${JSON.stringify(publisher.label)}`;
    default: {
      // The account that made the token, while the token is there (ADR-0178).
      const { account } = publisher;
      return `by the token ${JSON.stringify(publisher.label)}${account === null ? "" : ` of ${account.name ?? account.email}`}`;
    }
  }
}

/** The day and the minute of a time of the API, which is as much as a list needs. */
const minute = (time: string): string => time.slice(0, 16).replace("T", " ");

/** The paths of a list, and how many more it counts than it names. */
function named(paths: readonly string[], total: number, root = "."): string {
  const shown = paths.map((path) => (path === "." ? `${root}` : path)).join(", ");
  return total > paths.length ? `${shown}, and ${total - paths.length} more` : shown;
}

/**
 * What a publish changes for the agents that read the pack, a line a kind and a way: the rule
 * files, skills and scripts an agent takes as instructions, then the other files.
 */
export function changesLines(changes: RestPackChanges): string[] {
  const lines: string[] = [];
  const of = (what: string, list: RestPackChangeList): void => {
    // The total counts the three together, of which the lists name what the answer names.
    const more = list.total - list.added.length - list.changed.length - list.removed.length;
    for (const [how, paths] of [
      ["added", list.added],
      ["changed", list.changed],
      ["removed", list.removed],
    ] as const) {
      if (paths.length > 0) {
        lines.push(`  ${what} ${how}: ${named(paths, paths.length, ". (the pack's root)")}`);
      }
    }
    if (more > 0) {
      lines.push(`  and ${more} more ${what} than are named`);
    }
  };
  of("rule files", changes.rules);
  of("skills", changes.skills);
  if (changes.scripts.total > 0) {
    lines.push(
      `  scripts added or changed: ${named(changes.scripts.items, changes.scripts.total)}`,
    );
  }
  if (lines.length === 0 && changes.others.total === 0) {
    return ["Nothing changes in its files."];
  }
  if (lines.length === 0 && !changes.first) {
    lines.push("  no rule file, skill or script");
  }
  of("other files", changes.others);
  return [
    changes.first
      ? "The first tree in place: nothing was there before it, so every file is added:"
      : "What changes for the agents that read it:",
    ...lines,
  ];
}

/** What a publish or a restore did, without the line that reads the pack. */
export function publishedText(body: RestPublished, url: string): string {
  const where = `${bare(body.address)} at ${url}`;
  const held = `${counted(body.files, "file")}, ${sizeOf(body.bytes)}`;
  const lines: string[] = [];
  if (body.outcome === "unchanged") {
    lines.push(
      `Unchanged: every file of ${where} is as it is in place${body.commit === null ? "" : `, commit ${body.commit}`} (${held}).`,
    );
  } else {
    lines.push(
      `${body.outcome === "restored" ? "Restored" : "Published"} ${where}: ${body.commit === null ? "" : `commit ${body.commit}, `}${held}, version ${body.version}.${body.previousCommit === null || body.previousCommit === body.commit ? "" : ` The commit before was ${body.previousCommit}.`}`,
    );
    lines.push(...changesLines(body.changes));
  }
  if (body.commit === null) {
    lines.push(
      "The tree is in place, but the deployment could not read the pack just now or does not serve it.",
    );
  }
  if (body.leftOut.length > 0) {
    lines.push(`Left out, as a reader of a directory leaves them out: ${body.leftOut.join(", ")}.`);
  }
  if (body.truncated) {
    lines.push("The pack is over the indexing limits of the deployment, so its index is partial.");
  }
  if (body.notesTotal > 0) {
    lines.push(`Notes, which fail nothing (${body.notesTotal}):`);
    lines.push(...body.notes.map((note) => `- ${note.subject} (${note.code}): ${note.message}`));
    if (body.notesTotal > body.notes.length) {
      lines.push(`- and ${body.notesTotal - body.notes.length} more`);
    }
  }
  if (body.warningsTotal > 0) {
    lines.push(`Front-matter warnings (${body.warningsTotal}):`);
    lines.push(...body.warnings.map((warning) => `- ${warning.path}: ${warning.message}`));
    if (body.warningsTotal > body.warnings.length) {
      lines.push(`- and ${body.warningsTotal - body.warnings.length} more`);
    }
  }
  return lines.join("\n");
}

/** What failed, entry by entry, as `skillcdn check` writes a diagnostic. */
export function failureLines(failures: readonly RestDiagnostic[], total: number): string[] {
  const lines = failures.map(
    (failure) =>
      `- ${failure.path.length === 0 ? "the archive" : failure.path} (${failure.code}): ${failure.message}`,
  );
  if (total > failures.length) {
    lines.push(`- and ${total - failures.length} more`);
  }
  return lines;
}

function versionLine(version: RestPackVersion): string {
  return `${version.id}  ${version.commit === null ? "never read" : `commit ${version.commit}`}  ${version.publishedAt === null ? "" : `${minute(version.publishedAt)} `}${by(version.publishedBy)}  ${counted(version.files, "file")}, ${sizeOf(version.bytes)}`;
}

/** The tree in place and the ones kept before it. */
export function versionsText(pack: RestPack, url: string): string {
  const where = `${bare(pack.address)} at ${url}`;
  const lines: string[] = [];
  if (pack.published === null) {
    lines.push(
      pack.commit === null
        ? `${where} is not in place: it was withdrawn, and what is kept of it is below.`
        : `${where} came into the directory by other means, and is served as commit ${pack.commit}.`,
    );
  } else {
    lines.push(
      `${where}${pack.commit === null ? "" : `, served as commit ${pack.commit}`}. In place:`,
    );
    lines.push(`  ${versionLine(pack.published)}`);
  }
  if (pack.versions.length === 0) {
    lines.push("No tree is kept from before.");
  } else {
    lines.push(`Kept from before, newest first (${pack.versions.length}):`);
    lines.push(...pack.versions.map((version) => `  ${versionLine(version)}`));
  }
  return lines.join("\n");
}

/** What withdrawing a pack did. */
export function withdrawnText(body: RestWithdrawn, url: string): string {
  return `Withdrawn: ${bare(body.address)} at ${url} is nothing from now on, and what was indexed of it is removed. Its tree (${counted(body.files, "file")}, ${sizeOf(body.bytes)}) lies with the withdrawn packs as ${body.version}; the versions kept before it stay.`;
}

/** The tokens of the directory's packs, a line each; never a token. */
export function tokensText(tokens: RestPackTokens): string {
  if (tokens.items.length === 0) {
    return "No token is made for the packs of the directory.";
  }
  return tokens.items
    .map(
      (token) =>
        `${token.id}  ${token.may.padEnd(7)}  ${bare(token.address)}  ${JSON.stringify(token.label)}  made ${token.createdAt.slice(0, 10)}${token.maker === null ? "" : ` by ${token.maker.name ?? token.maker.email}`}  ${token.expiresAt === null ? "no end" : `ends ${token.expiresAt.slice(0, 10)}`}  ${token.lastUsedAt === null ? "never used" : `used ${token.lastUsedAt.slice(0, 10)}`}`,
    )
    .join("\n");
}

/** A token just made: what it is, then the token on a line of its own, shown this once. */
export function newTokenText(made: RestNewPackToken): string {
  const { item } = made;
  return [
    `A token that may ${item.may === "publish" ? "publish and read" : "read"} at ${bare(item.address)}, labeled ${JSON.stringify(item.label)}, ${item.expiresAt === null ? "with no end" : `until ${item.expiresAt.slice(0, 10)}`} (id ${item.id}). It is shown this once:`,
    made.token,
  ].join("\n");
}

/**
 * Who reads a pack, and what decided it where the pack's own setting did not (ADR-0180), then
 * the two spaces before the next column; nothing from a server that does not say.
 */
function readBy(visibility: RestPackVisibility | undefined): string {
  return visibility === undefined
    ? ""
    : `${visibility.effective}${visibility.from === "pack" ? "" : visibility.from === "owner" ? " (owner's)" : " (default)"}  `;
}

/** What is set above the packs: the installation's default, and each owner set otherwise. */
function settingsText(packs: RestDirectoryPacks): string | undefined {
  if (packs.visibility === undefined) {
    return undefined;
  }
  const { owners } = packs.visibility;
  return `A pack with no setting of its own is ${packs.visibility.default}${owners.length === 0 ? "" : `, or as its owner is set: ${owners.map((entry) => `${entry.owner} ${entry.visibility}`).join(", ")}`}.`;
}

/** What a visibility set says, in words: for a pack, what it is now; for an owner, its packs. */
export function visibilitySetText(set: RestPackVisibilitySet): string {
  const owner = set.address.split("/").length === 3;
  const where = owner ? `The packs of ${bare(set.address)}` : bare(set.address);
  const is = owner ? "are" : "is";
  const now =
    set.visibility === null
      ? `${is} ${set.effective} now, from ${owner ? "the installation's default" : "the level above"}`
      : `${is} ${set.effective}`;
  return `${where} ${now}${owner ? ", where a pack has no setting of its own" : ""}.`;
}

/** The packs of the directory, a line each. */
export function packsText(packs: RestDirectoryPacks): string {
  if (packs.items.length === 0) {
    const settings = settingsText(packs);
    return `The directory holds no pack.${settings === undefined ? "" : ` ${settings}`}`;
  }
  const lines = packs.items.map((pack) => {
    const index =
      pack.index === null
        ? "no index"
        : `index ${pack.index.status}${pack.index.errorCode === null ? "" : ` (${pack.index.errorCode})`}`;
    const embedding =
      pack.embedding === null ? "" : `, embedding ${pack.embedding.status.replace("_", " ")}`;
    const published =
      pack.published === null || pack.published.publishedAt === null
        ? by(null)
        : `published ${minute(pack.published.publishedAt)} ${by(pack.published.publishedBy)}`;
    return `${bare(pack.address)}  ${readBy(pack.visibility)}${pack.commit === null ? "not read yet" : `commit ${pack.commit}`}  ${index}${embedding}  ${published}  ${counted(pack.versions.length, "version")} kept`;
  });
  if (packs.truncated) {
    lines.push("The directory holds more packs than are listed: --limit takes up to 500.");
  }
  const settings = settingsText(packs);
  if (settings !== undefined) {
    lines.push(settings);
  }
  return lines.join("\n");
}

/** A page of the record of publications, newest first, a line a row. */
export function publicationsText(record: RestPublications): string {
  if (record.items.length === 0) {
    return "The record holds no such row.";
  }
  return record.items
    .map((row) => {
      const changes =
        row.changes === null
          ? ""
          : `  rule files ${row.changes.rules.total}, skills ${row.changes.skills.total}, scripts ${row.changes.scripts.total}, other files ${row.changes.others.total}`;
      return `${minute(row.createdAt)}  ${bare(row.address)}  ${row.outcome}${row.reason === null ? "" : ` (${row.reason}${row.diagnostics === 0 ? "" : `, ${row.diagnostics}`})`}  ${by(row.by)}${row.clientAddress === null ? "" : ` from ${row.clientAddress}`}${row.commitAfter === null ? "" : `  commit ${row.commitAfter}`}${changes}`;
    })
    .join("\n");
}
