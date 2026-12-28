/**
 * What the words of a license text keep, beside the licenses the text names (ADR-0026). A text
 * may put the code under an open license and keep the skills, so its own sentences are read for
 * what they reserve and for what they say it of: the content of the pack, or a part that is not
 * its content, such as a logo or a vendored package.
 *
 * The text comes from a repository, so every pattern here is linear: what is unbounded is a
 * single class, and what looks around a match looks no further than {@link REACH}.
 */

/** How far around the words that keep something the reader looks for what they are said of. */
const REACH = 200;

/** A license text taken apart. */
export interface LicenseWords {
  /**
   * In lower case and without markup, each statement on a line of its own: a sentence, a
   * heading, a list item, or a row of a table with its cells parted by `|`.
   */
  readonly said: string;
  /** The same on one line, character for character, for a phrase that runs on over a line. */
  readonly flat: string;
  /** Where the headings stand in `said`, in order. */
  readonly headings: readonly { readonly start: number; readonly end: number }[];
}

/** A period behind one of these ends no sentence where the next word goes on in lower case. */
const ABBREVIATED = /(?:^|[^a-z])(?:inc|ltd|co|corp|llc|gmbh|pty|plc|nos?|e\.g|i\.e|etc|al|vs?)$/i;
/** An initial, `J. R. Smith`, ends none at all. */
const INITIAL = /(?:^|[^a-z])[a-z]$/i;

function sentencesOf(paragraph: string): string {
  return paragraph.replace(
    /([.!?]["'\u2019\u201d)\]]{0,2}) (?=(\S))/g,
    (whole: string, end: string, next: string, at: number) => {
      const before = paragraph.slice(Math.max(0, at - 6), at);
      const goesOn = INITIAL.test(before) || (/[a-z]/.test(next) && ABBREVIATED.test(before));
      return goesOn ? whole : `${end}\n`;
    },
  );
}

const HEADING = /^#{1,6} /;
const LIST_ITEM = /^(?:[-*+\u2022]|\d{1,3}[.)]|\([a-z\d]{1,3}\)) /i;
/** The line under a heading or a table's head, or one that parts the text. */
const RULE = /^[-=*_~:|+ ]{3,}$/;
const TABLE_ROW = /^\||[^|] \| /;
/** The longest line of its own that is taken for a heading without being marked as one. */
const MAX_PLAIN_HEADING = 60;

/** Takes a license text apart; the caller bounds its length. */
export function licenseWordsOf(text: string): LicenseWords {
  const plain = text
    // `**proprietary**` is a word the text sets apart, which a quotation mark says as well.
    .replace(/[*_`]{1,3}(?=(?:proprietary|confidential)\b)/gi, '"')
    .replace(/(?<=\S)[*`]|[*`](?=\S)|(?<!\w)_|_(?!\w)|__/g, "")
    .replace(/\(c\)|&copy;/gi, "\u00a9");
  const headings: { start: number; end: number }[] = [];
  let said = "";
  let paragraph: string[] = [];
  const say = (statement: string): void => {
    if (statement.length > 0) said += `${statement.toLowerCase()}\n`;
  };
  const sayHeading = (title: string): void => {
    const start = said.length;
    say(title);
    if (said.length > start) headings.push({ start, end: said.length - 1 });
  };
  const close = (): void => {
    const [first = "", ...more] = paragraph;
    const alone = more.length === 0 && first.length <= MAX_PLAIN_HEADING;
    if (alone && !/[.,;:!?|]$/.test(first) && !/\u00a9|copyright|reserved/i.test(first)) {
      sayHeading(first);
    } else {
      say(sentencesOf(paragraph.join(" ")));
    }
    paragraph = [];
  };
  for (const raw of plain.split(/\r\n?|\n/)) {
    const line = raw
      .replace(/\s+/g, " ")
      .replace(/^[ >]+/, "")
      .trimEnd();
    if (line.length === 0) {
      // `Skill content:` goes on in the paragraph under it.
      if (paragraph.at(-1)?.endsWith(":") !== true) close();
    } else if (RULE.test(line)) {
      if (paragraph.length === 1) sayHeading(paragraph.pop() ?? "");
      close();
    } else if (HEADING.test(line)) {
      close();
      sayHeading(line.replace(HEADING, ""));
    } else if (TABLE_ROW.test(line)) {
      close();
      say(line.replace(/^\| ?/, ""));
    } else {
      if (LIST_ITEM.test(line)) close();
      paragraph.push(line.replace(LIST_ITEM, ""));
    }
  }
  close();
  return { said, flat: said.replaceAll("\n", " "), headings };
}

/** The content of a pack, by the words a license calls it: its skills and its documents. */
const CONTENT =
  /(?<![\w-])(?:contents?|skills?|instructions?|prompts?|references?|documents?|documentation|docs?|texts?|prose|guides?|handbooks?|manuals?|materials?|articles?|books?|chapters?|lessons?|courses?|examples?|templates?|markdown|packs?|(?:everything|anything|all) else|the rest)(?![\w-])|\.mdx?\b/;
/** All of what a text stands over, where a sentence names no kind of it. */
const WHOLE =
  /\b(?:this|these|those|it|them|they|everything|anything|files?|software|works?|repository|project|program|product|code)\b/;
const MARKS = `(?:names?|logos?|logotypes?|wordmarks?|(?:trade|service) ?marks?|brand(?:s|ing)?|mascots?|favicons?)`;
/** What a text took in from others; `third parties` are people. */
const VENDORED = `(?:third[-_ ]party|vendor(?:ed)?|bundled|dependenc(?:y|ies)|node_modules|submodules?)`;
/** A part of a repository that is not the content of the pack, whatever is reserved in it. */
const PART = new RegExp(String.raw`\b(?:${MARKS}|${VENDORED})\b`);
/** `the skill's logo` and `the logos in the documentation` name a logo. */
const WHOSE = /\b(?:(?:the|this|these|our|its) )?[\w-]{1,40}['\u2019]s /g;
const MARK_OF = new RegExp(
  String.raw`\b(${MARKS}) (?:used |shown )?(?:in|of|on|within) (?:(?:the|this|these|our) )?[\w./-]{1,40}`,
  "g",
);
/** `the packages under vendor/` names vendored packages. */
const PLACED = new RegExp(
  String.raw`\b[\w-]{1,40} (?:under|in|inside|within|from) (?:the )?${VENDORED}\b`,
  "g",
);

/** A license is no document of the pack, whatever it is called: `this license document`. */
const LICENSE_TEXT = /\blicen[cs]e (?:text|document|file|agreement)s?\b/g;

/** A phrase with the things it names by what they belong to, or where they are, named plainly. */
function plainly(phrase: string): string {
  const plain = phrase.replace(LICENSE_TEXT, "license");
  if (!PART.test(plain)) return plain;
  return plain
    .replace(WHOSE, " ")
    .replace(MARK_OF, "$1")
    .replace(PLACED, (placed) => (CONTENT.test(placed) ? placed : "vendored"));
}

/** What a phrase of a sentence names: the content, a part that is none, or neither. */
function namedIn(phrase: string): "content" | "part" | undefined {
  const plain = plainly(phrase);
  if (CONTENT.test(plain)) return "content";
  return PART.test(plain) && !WHOLE.test(plain) ? "part" : undefined;
}

/** Words that name nothing of their own, and the empty one a mark between words leaves. */
const ARTICLES: ReadonlySet<string> = new Set(
  " the this these our its all any other and or of in else rest everything".split(" "),
);

/** Whether a label or a heading names the content and nothing beside it. */
function isContentAlone(phrase: string): boolean {
  return (
    CONTENT.test(phrase) &&
    phrase
      .split(/[\s,&]+/)
      .every((word) => CONTENT.test(word) || ARTICLES.has(word.replace(/\W+/g, "")))
  );
}

/** The statement that leads to `at`, without what is behind it. */
function leadingTo(said: string, at: number): string {
  const before = said.slice(Math.max(0, at - REACH), at);
  return before.slice(before.lastIndexOf("\n") + 1);
}

/** The rest of the statement from `at` on. */
function following(said: string, at: number): string {
  const after = said.slice(at, at + REACH);
  const end = after.indexOf("\n");
  return end < 0 ? after : after.slice(0, end);
}

/** All rights reserved, with what they are in where the words name it: `all rights to the skills are reserved`. */
const ALL_RIGHTS =
  /\ball (?:other )?rights?(?:,? (?:title|and|or|interests?),?){0,4}( (?:to|in|over|on|of|for)\b[^.;\n]{1,120}?)? (?:(?:are|is|remain) )?(?:[a-z]+ly |hereby )?reserved\b/g;
/** The same said by their owner: `Acme reserves all rights in the skills`. */
const RESERVES =
  /(?<!\byou )\b(?:reserves?|retains?|keeps?) all (?:[a-z]+ )?rights?(?:,? (?:title|and|or|interests?),?){0,4} (?:to|in|over|on|for)\b/g;
/** `all rights to it are reserved`: what the sentence spoke of before. */
const OF_IT = /^ [a-z]+ (?:it|them|these|those)$/;
/** Whose something is: a copyright notice, and a sentence that says the same. */
const NOTICE =
  /\u00a9|\bcopyright(?:ed)?\b(?! (?:in|of|on|to|over)\b)|\b(?:belongs? to|owned by|property of)\b/;
/** A holder's name in place of what is held: `Acme Inc. and contributors: All rights reserved`. */
const HOLDER = /\b(?:inc|llc|ltd|corp|gmbh|authors?|contributors?|holders?|owners?)\b/;
/** Code named in one breath with what follows: `This program and all documentation are (c) Acme`. */
const CODE_AND =
  /\b(?:programs?|software|code|librar(?:y|ies))\b(?:(?!\b(?:is|are|under)\b).)*\band\b/;
/** `The code is under the Apache License` opens the code alone. */
const OF_THE_CODE = /^(?:(?:the|all|our|its) )?(?:source )?(?:code|scripts?)\b/;
/** What ties a reservation to the words before it: a verb, a colon, or the edge of a cell. */
const TIED = /(?:\b(?:is|are|remains?)(?: [a-z]+)?|[:|=])[\s"'\u2018\u201c([-]*$/;

/**
 * Whether what stands before a copyright notice, or is set off behind its holder, says that the
 * notice is one of the content: `The skill content is (c) Acme`, `(c) Acme (skill content)`.
 * `Acme Skills (c) Acme` is the notice of a project by its name, and one of the code and its
 * documentation together is that of the whole, which the license beside it opens.
 */
function isNoticeOfContent(statement: string): boolean {
  const at = statement.search(NOTICE);
  if (at < 0) return false;
  const before = statement.slice(0, at);
  const label =
    before
      // `(hypertext is preferred)` is a remark on the words before it.
      .replace(/\([^()]* (?:is|are) [^()]*\)/g, " ")
      .split(/[:;]/)
      .findLast((part) => /[a-z]/.test(part)) ?? "";
  if (namedIn(label) === "content" && !CODE_AND.test(label)) {
    const said = TIED.test(before) || /^\W*(?:the|this|these|all|our)\b/.test(label);
    if (said || isContentAlone(label)) return true;
  }
  return statement
    .slice(at)
    .split(/[(),:|\u2013\u2014]| - | for /)
    .slice(1)
    .some(isContentAlone);
}

/**
 * Whether the words before a reservation, in its statement, say that it is one of the content:
 * `undefined` where they say nothing of what it is of, as a copyright notice does not.
 */
function reservesNamed(statement: string): boolean | undefined {
  const tied = TIED.exec(statement)?.[0];
  if (NOTICE.test(statement) && (tied === undefined || /^\W/.test(tied))) {
    if (isNoticeOfContent(statement)) return true;
    return namedIn(statement) === "part" ? false : undefined;
  }
  const named = namedIn(statement);
  if (named !== undefined) return named === "content";
  // Something else is named: it is kept, since it may be the content, unless it is a holder.
  return tied === undefined || HOLDER.test(statement) ? undefined : true;
}

/**
 * Whether a text reserves all rights in something that is, or may be, the content of the pack.
 * The words alone reserve nothing beside an open license, since the notices of those carry them
 * (`Copyright (c) 2026 Acme. All rights reserved.`), and neither do they of a part that is none.
 */
function reservesContent(words: LicenseWords, isOpen: (text: string) => boolean): boolean {
  const { said, headings } = words;
  /** Where the words stand alone, or in a notice that does not say what it is of. */
  const alone: number[] = [];
  for (const found of said.matchAll(ALL_RIGHTS)) {
    const [whole, object] = found;
    const end = found.index + whole.length;
    if (object !== undefined) {
      // `all rights in the software not expressly granted are reserved` takes nothing back.
      const of = OF_IT.test(object) ? leadingTo(said, found.index) : object;
      const named = /\bgranted\b/.test(object) ? "part" : namedIn(of);
      if (named === "content" || (named === undefined && !/^ (?:of|for)\b/.test(object))) {
        return true;
      }
      continue;
    }
    const kept = reservesNamed(leadingTo(said, found.index));
    if (kept === true) return true;
    // `All rights reserved for the skill content`, `| All rights reserved | skills/ |`.
    const after = /^["')\] ]*(?:[:|(\u2013\u2014-]|(?:to|in|for|on|over)\b)(.*)$/.exec(
      following(said, end),
    )?.[1];
    if (after !== undefined && namedIn(after) === "content") return true;
    if (kept === false) continue;
    // The statement before may say it: `The skills are (c) Acme.`, `Skill content:` over a list.
    const start = found.index - leadingTo(said, found.index).length;
    const previous = leadingTo(said, Math.max(0, start - 1));
    if (previous.endsWith(":") && namedIn(previous) === "content") return true;
    if (isNoticeOfContent(previous)) return true;
    alone.push(found.index);
  }
  for (const { index, 0: whole } of said.matchAll(RESERVES)) {
    if (namedIn(following(said, index + whole.length)) === "content") return true;
  }
  if (alone.length === 0) return false;
  // `## Skill content` over a notice, in a section that grants nothing. The title of a text is
  // the name of its project, unless it names the content and nothing else.
  return headings.some(({ start, end }, at) => {
    const title = said.slice(start, end);
    if (!(start === 0 ? isContentAlone(title) : namedIn(title) === "content")) return false;
    const until = headings[at + 1]?.start ?? said.length;
    if (!alone.some((place) => place > end && place < until)) return false;
    const section = said.slice(end, until).split("\n");
    return !isOpen(section.filter((statement) => !OF_THE_CODE.test(statement)).join("\n"));
  });
}

/** Words that take something out of the license beside them; what it is stands before them, */
const LEFT_OUT =
  /\b(?:(?:is|are) (?:[a-z]+ly )?not (?:[a-z]+ly )?licensed\b|(?:(?:is|are) (?:[a-z]+ly )?(?:not (?:[a-z]+ly )?(?:covered|included|released|available|offered|part|under|subject)|excluded|exempt)|(?:do|does) not (?:share|fall|come))\b[^.;\n]{0,40}?\b(?:licen[cs]e|grant|terms)\b)/g;
/** or behind them. */
const NOT_COVERED =
  /\b(?:licen[cs]e|grant|permission|terms) (?:[a-z]+ly )?(?:do|does) not (?:[a-z]+ly )?(?:cover|include|apply to|extend to)\b|\b(?:everything|all (?:the )?(?:files|code)|(?:appl(?:y|ies) to|covers?) [^.;,\n]{1,40}),? (?:except|excluding|but not|other than)\b/g;

/** The end of a name for a kind of license; `not open source software's only home` goes on. */
const KIND_END = String.raw`(?: (?:software|content|material|code|documentation))?(?=["')\]]* ?(?:[-.,;:!?|()\n\u2013\u2014]|(?:and|but|or|nor|so|yet|at|under|in)\b))`;
/** Words that say of something that it is not open source; what it is stands before them. */
const NOT_OPEN = new RegExp(
  [
    String.raw`(?:\b(?:is|are) (?:[^.;:|\n]{1,40}, (?:and |but )?)?not|\b(?:is|are)n['\u2019]t|[:|(\u2013\u2014-]["')\]]* ?not) (?:(?:yet|currently|released|published|licensed|available|provided|as|an?) ){0,4}(?:open[- ]sourced?|free software|openly licensed|freely (?:(?:re-?)?distributable|licensed|available))${KIND_END}`,
    String.raw`(?:\b(?:is|are) |[:|(\u2013\u2014-]["')\]]* ?)(?:strictly )?closed[- ]source${KIND_END}`,
  ].join("|"),
  "g",
);
/** All of what a text stands over, as the subject of a sentence. */
const THE_WHOLE =
  /^\W*(?:(?:this|the|these|our|all) (?:(?:whole|entire) )?(?:files?|software|works?|repository|repo|project|program|product|code|package)|this) $/;
/** `The skills are Acme's. They are not open source.`: what the statement before spoke of. */
const OF_THEM = /^\W*(?:it|they|these|those) $/;
/** Where a sentence turns to something else. */
const TURNS = /[,;:|(]| (?:but|while|whereas|although|though|however) /;
/** `prompts that are not open source`: the name right before the word is what is spoken of, */
const WHICH = /([\w/.-]{1,40}),? (?:that|which) $/;
/** and so is the one before a remark on it: `the editor this pack was made with`. */
const REMARK = /^(\W*(?:the|an?|any) [\w-]{1,40}) (?:this|these|the|our|we|you|it) .*$/;

/** Whether a text says of the content, or of all it stands over, that it is not open source. */
function saysNotOpen(said: string, isElsewhere: (end: number) => boolean): boolean {
  for (const { index, 0: whole } of said.matchAll(NOT_OPEN)) {
    const before = leadingTo(said, index);
    const which = WHICH.exec(before)?.[1];
    const subject = before.split(TURNS).at(-1)?.replace(REMARK, "$1") || before;
    const of = OF_THEM.test(before)
      ? leadingTo(said, Math.max(0, index - before.length - 1))
      : (which ?? subject);
    const isKept = namedIn(of) === "content" || (which === undefined && THE_WHOLE.test(subject));
    if (isKept && !isElsewhere(index + whole.length)) return true;
  }
  return false;
}

/** Where the name of a thing ends, and what is said of it begins. */
const NAME_END = /[,;:]| (?:that|which|over|made|created|if|when|unless)\b/;

/**
 * Whether a text says that the content is not under its license, or not open source, and names no
 * open license for it.
 */
function leavesContentOut(said: string, isOpen: (text: string) => boolean): boolean {
  const isElsewhere = (end: number): boolean => {
    const rest = following(said, end);
    const next = following(said, end + rest.length + 1);
    return isOpen(rest) || (/^(?:it|they|these|those)\b/.test(next) && isOpen(next));
  };
  for (const { index, 0: whole } of said.matchAll(LEFT_OUT)) {
    if (namedIn(leadingTo(said, index)) === "content" && !isElsewhere(index + whole.length)) {
      return true;
    }
  }
  for (const { index, 0: whole } of said.matchAll(NOT_COVERED)) {
    const end = index + whole.length;
    const named = following(said, end).split(NAME_END)[0] ?? "";
    // `Does not apply to any document made with the fonts` is a word of an open license.
    if (/^ (?:any|the other|other)\b/.test(named)) continue;
    if (namedIn(named) === "content" && !isElsewhere(end)) return true;
  }
  return saysNotOpen(said, isElsewhere);
}

/** A text that calls itself, or what it is of, proprietary: in its title, a sentence or a word. */
const PROPRIETARY =
  /^[^.]{0,80}?\bproprietary\b|[.:;>"|\n] ?(?:proprietary|confidential)\b|\b(?:software|code|repository|project|package|skill|document|file|content|material|work|this|these)s? (?:is|are) (?:strictly |the |an? )?(?:proprietary|confidential)\b|\bproprietary (?:and|&) confidential\b|\bconfidential (?:and|&) proprietary\b/g;

/** Whether a text calls what it covers proprietary, and not a part of it that is not its content. */
function isProprietary({ said }: LicenseWords): boolean {
  for (const { index, 0: whole } of said.matchAll(PROPRIETARY)) {
    if (!/^[:|]/.test(whole) || namedIn(leadingTo(said, index)) !== "part") return true;
  }
  return false;
}

/** A list of verbs as a license writes one, that comes to passing copies on: `copy, modify, or distribute`. */
const PASSING_ON = String.raw`(?:[a-z-]+(?:, (?:or |and )?| or | and |\/)){0,10}(?:re-?)?(?:distribut|cop(?:y|ied)\b|reproduc|sell\b|sold\b|publish|share)[a-z]*`;
/**
 * What the rest of a sentence that forbids says when it names the case it allows. `Without this
 * license file` is such a case, which open licenses name too; `without a license` is none.
 */
const EXCEPTED =
  /\b(?:except|other than|unless|so as to|under any other|any technological|by itself|(?<!\bor )without (?:(?:also|including|retaining|keeping|preserving|providing|giving|a copy of|copies of|proper|clear|full|all|copyright|and) ){0,5}(?:(?:the|this|its|these|their) (?:[a-z]+ing |same |above |copyright |full |original ){0,3}(?:licen[cs]es?|notices?)|notices?|attribution|credit)\b(?!['\u2019]| (?:holder|owner|from|of|key|fee|agreement))(?!.*\b(?:permission|consent|approval|authori[sz]ation|agreement)))/;
/** Whoever does not accept a license is told to leave the work alone by open licenses too. */
const NOT_ACCEPTED = /\bif you do not (?:agree|accept)\b/;
/** `do not share this license` passes on no copy. */
const THE_LICENSE = /^ (?:this|the|its|that|our) (?:same )?licen[cs]e\b(?! (?:and|or|key))/;
/** How far into the rest of a sentence it may name the case it allows. */
const MAX_EXCEPTION_DISTANCE = 160;

/** What a license gives, by its names. */
const PERMISSION = "(?:permissions?|rights?|licen[cs]es?|authori[sz]ation|consent)";
const ANYONE =
  "(?:you|users|recipients|licensees|anyone|others|(?:any |third )?(?:person|part(?:y|ies)))";
/**
 * Whoever has the text before them, as the one a statement is about: not the `you` of `files you do
 * not have the right to share` and `if you need a commercial license`.
 */
const READER = String.raw`(?:(?<=(?:^|[\n.,;:!?|)"] ?|\b(?:and|but|so|or|as|because|since|therefore|then|means that|note that) ))you|\b(?:users|recipients|licensees|others))`;
const DO_NOT = String.raw`\b(?:(?:do|does) not|(?:do|does)n['\u2019]t)`;
const WHO_ALLOWS =
  "\\b(?:licen[cs]e|terms|agreement|we|this|it|authors?|owners?|(?:copyright )?holders?)";
const IS_GRANTED =
  "(?:(?:is|are|has been|have been) )?(?:hereby )?(?:granted|given|conferred|provided)";
/** What a text refuses to let somebody do: pass copies on, or use what it covers for business; */
const DOING_SO = String.raw`(?:${PASSING_ON}|use\b(?=[^.;\n]{0,80}?\bcommercial))`;
/** and the names of the same. */
const PASSING_ON_ITSELF = String.raw`\b(?:(?:re-?)?distribution|copying|reproduction|duplication|resale|commercial use|publication)\b`;
/**
 * A license to be had first, or a word of the owner's, which no open license asks for: `a paid
 * license`, `Acme's written consent`; not `a copy of this license` or `the license notice`.
 */
const FIRST_HAD = String.raw`(?:(?:an?|our|your own|[\w-]{1,40}['\u2019]s) )?(?:(?:paid|commercial|separate|written|prior|express|explicit|additional|special|specific|individual|enterprise|valid|signed)(?: and |, | )){0,4}(?:licen[cs]e|permission|consent|approval|authori[sz]ation|agreement|subscription)\b(?! (?:(?:file|notice|text|header|key)s?|under (?:this|these|the same))\b)`;
/** Terms other than those of the text, for what the license beside it does not allow. */
const OTHER_TERMS = String.raw`\b(?:closed[- ]source|proprietary|(?:other|different) (?:terms|licen[cs]es?)|(?:other than|except|beyond|outside(?: of)?) (?:as|under|what|(?:the|this|these) (?:terms|licen[cs]e|scope))|than (?:this|these))\b`;
/** The words of a statement up to what is looked for, as long as they speak of its own terms. */
const ON_THESE_TERMS = String.raw`(?:(?!${OTHER_TERMS})[^.;\n]){0,80}?`;
const THESE_TERMS_ALONE = `(?!${ON_THESE_TERMS}${OTHER_TERMS})`;
/** `Requires a paid license`, */
const NEEDS_FIRST = String.raw`(?<!\b(?:may|might|could|not)) (?:requires?|needs?) ${FIRST_HAD}`;
/** `you must buy a license from Acme`, */
const YOU_NEED = String.raw` (?:(?:will |would |also |first )?(?:need|require)|must(?: first)?(?= (?:have|obtain|buy|purchase|get)))(?: (?:to )?(?:have|obtain|buy|purchase|get))? ${FIRST_HAD}(?: from [\w' -]{1,40}?)?`;
/** and `a separate license from Acme is required`. */
const IS_NEEDED = String.raw`(?<!\bno (?:[\w-]{1,20} ){0,3})\b${FIRST_HAD}(?: (?:from|of|by) [\w' -]{1,40}?)? (?:is|are) (?:required|needed|necessary)`;

interface Refusal {
  readonly words: RegExp;
  /** On which side of the words the sentence names what may not be used or passed on. */
  readonly of: "before" | "after";
  /** Whether the sentence takes the words back where it names a case it allows. */
  readonly excepted?: true;
  /** Whether they are read within a statement, and never run on from one to the next. */
  readonly stated?: true;
  /** Whether they refuse something only where the statement names the content behind them. */
  readonly ofContent?: true;
}

/**
 * Words by which a text of its owner's own refuses what an open license allows: passing copies
 * on, or any use but some. The open licenses the reader knows hold none of them, as their texts
 * were tried: what those forbid is said with its exception (`except as expressly provided`), of
 * whoever does not accept them (`if you do not agree, do not download, install, copy, distribute
 * or use`), or as a condition (`provided that you do not distribute the modified version`).
 */
const REFUSALS: readonly Refusal[] = [
  {
    words: new RegExp(
      String.raw`(?<!\bas a consequence you )\b(?:may|must|shall|can) ?not ${PASSING_ON}`,
      "g",
    ),
    of: "after",
    excepted: true,
  },
  {
    words: new RegExp(String.raw`\b(?:may|must|shall|can) ?not be ${PASSING_ON}`, "g"),
    of: "before",
    excepted: true,
  },
  // The same where no `may not` says it: `You are not permitted to redistribute`, `Do not
  // redistribute`; not of a `we` or a `you`, which states what somebody does and forbids nothing.
  {
    words: new RegExp(
      String.raw`(?:\bnot (?:permitted|allowed|authori[sz]ed) to|(?<!\b(?:we|i|they|you) )\b(?:do not|don['\u2019]t)) ${PASSING_ON}`,
      "g",
    ),
    of: "after",
    excepted: true,
  },
  {
    words:
      /\b(?:(?:re-?)?distribution|copying|reproduction|duplication|resale|commercial use|publication)\b(?=[^.]{0,80}?\b(?:is|are) (?:\w+ly |hereby )?(?:prohibited|forbidden|not (?:permitted|allowed|authorized))\b)/g,
    of: "after",
  },
  { words: /\bno (?:part|portion) of (?:this|the|these)\b(?=[^.]{0,80}? may be\b)/g, of: "after" },
  {
    words:
      /\b(?:no|not (?:intended |licensed )?for) (?:(?:public|commercial|further|any) )?(?:re-?distribution|copying|commercial use)\b|\bnot (?:intended |licensed )?for (?:(?:public|commercial|further|any) )?(?:distribution|reproduction|publication|resale)\b/g,
    of: "before",
  },
  {
    words:
      /\b(?:personal|internal|private|non-?commercial|evaluation|educational|academic|research)\b[^.;]{0,60}?\b(?:use|purposes?) only\b/g,
    of: "before",
  },
  {
    words:
      /\b(?:only|solely|exclusively) for (?:[\w,-]+ ){0,6}?(?:personal|internal|private|non-?commercial|evaluation|educational|academic|research) (?:[\w,-]+ ){0,5}?(?:use|purposes?)\b/g,
    of: "before",
  },
  {
    words: /\b(?:may|must|shall|can) ?not be used?\b(?=[^.;]{0,80}?\bcommercial)/g,
    of: "before",
  },
  { words: /\b(?:may|must|shall|can) ?not used?\b(?=[^.;]{0,80}?\bcommercial)/g, of: "after" },
  // The same by a permission that nobody has: `You do not have permission to redistribute`.
  {
    words: new RegExp(
      `(?:${[
        String.raw`${READER} (?:(?:do not|don['\u2019]t) have|have no|(?:are|have) not (?:been )?(?:granted|given)) (?:any |the |a )?${PERMISSION}`,
        String.raw`\b(?:nobody|no one) (?:has|is given|is granted) (?:any |the |a )?${PERMISSION}`,
        String.raw`\b[\w-]{1,40} ${DO_NOT} (?:grant|give|confer) (?:${ANYONE} )?(?:any |the |a )?${PERMISSION}(?: to ${ANYONE})?`,
        `${WHO_ALLOWS} ${DO_NOT} (?:allow|permit|authori[sz]e) ${ANYONE}`,
        String.raw`\bno (?:such |other |further |express |implied )?${PERMISSION} ${IS_GRANTED}(?: to ${ANYONE})?`,
        String.raw`\b(?:permission|right) is (?:expressly |hereby )?not (?:granted|given)(?: to ${ANYONE})?`,
      ].join("|")}) to ${DOING_SO}`,
      "g",
    ),
    of: "after",
    excepted: true,
    stated: true,
  },
  {
    words: new RegExp(
      [
        String.raw`\b(?:permission|right) to ${DOING_SO}(?=[^.;\n]{0,100}? (?:is|are) (?:expressly |hereby )?(?:not (?:granted|given)|denied|withheld|refused)\b)`,
        `${WHO_ALLOWS} ${DO_NOT} (?:allow|permit|authori[sz]e) (?:the |any |further )?${PASSING_ON_ITSELF}`,
      ].join("|"),
      "g",
    ),
    of: "after",
    excepted: true,
    stated: true,
  },
  // Open licenses give no right in much else: `No license is granted for the skills`.
  {
    words: new RegExp(
      String.raw`\bno (?:such |other |further |express |implied )?${PERMISSION} (?:${IS_GRANTED} )?(?:to ${ANYONE} )?(?:to|for|in|over|on)\b`,
      "g",
    ),
    of: "after",
    excepted: true,
    stated: true,
    ofContent: true,
  },
  // Without a verb: `Redistribution of the skills prohibited`.
  {
    words: new RegExp(
      String.raw`${PASSING_ON_ITSELF}(?=(?:(?!\b(?:is|are|you|if|where|when|unless)\b)[^.;()\n]){0,80}?[ :|] ?(?:strictly |expressly )?(?:prohibited|forbidden|not (?:permitted|allowed|authori[sz]ed)) ?(?:[.,;:!|)\n]|(?:without|by|under|in|outside)\b))`,
      "g",
    ),
    of: "after",
    stated: true,
  },
  // By what is to be had first: `Commercial use of the skills requires a paid license`.
  {
    words: new RegExp(
      [
        `${PASSING_ON_ITSELF}(?=${ON_THESE_TERMS}${NEEDS_FIRST})`,
        String.raw`\bfor (?:any |all )?${PASSING_ON_ITSELF}(?=${ON_THESE_TERMS}(?: you${YOU_NEED}|${IS_NEEDED})${THESE_TERMS_ALONE})`,
        `(?:${READER}${YOU_NEED}|${IS_NEEDED}) (?:to ${DOING_SO}|for (?:any |all )?${PASSING_ON_ITSELF})${THESE_TERMS_ALONE}`,
      ].join("|"),
      "g",
    ),
    of: "after",
    stated: true,
  },
  {
    words: new RegExp(
      [
        String.raw`\b(?:use|usage)\b(?=${ON_THESE_TERMS}${NEEDS_FIRST})`,
        String.raw`(?:${READER}${YOU_NEED}|${IS_NEEDED}) to use\b${THESE_TERMS_ALONE}`,
      ].join("|"),
      "g",
    ),
    of: "after",
    stated: true,
    ofContent: true,
  },
  {
    words: /\bunauthori[sz]ed (?:use|copying|reproduction|distribution|duplication|disclosure)\b/g,
    of: "after",
  },
];

/** Where the object of a verb ends: `redistribute the logo without our consent`. */
const OBJECT_END =
  /,? (?:to|with|without|for|by|unless|except|in|under|may|must|shall|can|do|you)\b/;
/** What the words after a verb begin with where they are not its object. */
const NO_OBJECT = /^,? (?:and|or|nor|but)\b/;
/** Things a sentence says do nothing of the kind: `The scripts do not share what you send`. */
const STATED =
  /(?:^|[,;:] )(?:the|these|those|some|our|most|many|all|other) (?!.*\b(?:shall|must|will|agrees?|ensure|that|who|users?|you|recipients?|licensees?)\b)[\w./' -]{1,60} $/;

/** `No rights are granted to third-party content` is said of what others hold. */
const OF_OTHERS = /\bthird[- ]part(?:y|ies)\b/;

/** Whether the sentence around a refusal takes it back, or is none for whoever has the license. */
function isTakenBack(flat: string, start: number, end: number): boolean {
  const after = flat.slice(end, end + MAX_EXCEPTION_DISTANCE).split(".")[0] ?? "";
  if (EXCEPTED.test(after) || THE_LICENSE.test(after)) return true;
  if (/^(?:may|must|shall|can)/.test(flat.slice(start, start + 5))) return false;
  const before = flat.slice(Math.max(0, start - MAX_EXCEPTION_DISTANCE), start);
  return NOT_ACCEPTED.test(after) || NOT_ACCEPTED.test(before.slice(before.lastIndexOf(".") + 1));
}

/**
 * Whether a text forbids passing on, or most uses of, what it covers. A sentence that names a
 * part that is not the content, and nothing beside it, forbids nothing of the content.
 */
function refusesUse({ said, flat }: LicenseWords): boolean {
  return REFUSALS.some(({ words, of, excepted, stated, ofContent }) => {
    for (const { index, 0: whole } of (stated ? said : flat).matchAll(words)) {
      const end = index + whole.length;
      if (excepted && isTakenBack(flat, index, end)) continue;
      const before = leadingTo(said, index);
      if (/^do/.test(whole) && (STATED.test(before) || namedIn(before) === "part")) continue;
      const after = following(said, end);
      const object = NO_OBJECT.test(after) ? "" : (plainly(after).split(OBJECT_END)[0] ?? "");
      if (ofContent) {
        if (namedIn(object) === "content" && !OF_OTHERS.test(object)) return true;
        continue;
      }
      if (
        namedIn(of === "before" ? before : object) !== "part" ||
        namedIn(before + after) !== "part"
      )
        return true;
    }
    return false;
  });
}

/** How a text keeps its content by its own words, whatever licenses it names. */
export type Keeping = "proprietary" | "reserved" | "refused";

/**
 * How a license text keeps the content it covers, or may cover, by words of its owner's own;
 * `undefined` when they keep nothing. `isOpen` says whether a passage names an open license.
 */
export function keepingOf(
  words: LicenseWords,
  isOpen: (text: string) => boolean,
): Keeping | undefined {
  if (isProprietary(words)) return "proprietary";
  if (reservesContent(words, isOpen)) return "reserved";
  if (refusesUse(words) || leavesContentOut(words.said, isOpen)) return "refused";
  return undefined;
}
