import { accountEn } from "./account-en.js";
import { connectEn } from "./connect-en.js";
import { landingEn } from "./landing-en.js";
import { startEn } from "./start-en.js";

// The English pack is the source: its shape is the type every other pack must have.
// Copy states what the product does today. No prices, no plans, no comparisons.

export const en = {
  meta: {
    siteName: "SkillCDN",
    landing: {
      title: "SkillCDN: AI employees with expert skills",
      description:
        "Hire an AI for your team. Put work on a board: it takes the task, reports, and asks only what is yours to decide. Start by adding expert skills to ChatGPT, Claude or Codex, with one address.",
      /** What SkillCDN is, in one plain sentence, for readers that are machines. */
      about:
        "SkillCDN is an open source service that serves git repositories of skills and documents, called packs, to AI apps as MCP servers. Connect the address of a pack to an app such as ChatGPT, Claude, Cursor, Codex or Gemini CLI, and the app finds the skill a job needs, reads it and works that way. Every pack it serves is searched at once. The SkillCDN console is an open source board where people and AI employees work together, and an agent connected to the console pack walks you through setting it up.",
      /** In llms.txt, under the shape of an address: what is done with one. */
      connect:
        "The address of a pack is its MCP endpoint: add it to an app or an agent as a remote MCP server (Streamable HTTP). A public pack needs no account and no token.",
    },
    /** The start page (ADR-0129). */
    start: {
      title: "Get started: from one skill to an AI team | SkillCDN",
      description:
        "From trying one skill in the AI app you already use to a team with AI employees: what to have ready at each step, and the one sentence to tell your AI.",
    },
    explore: {
      title: "Explore AI agent skills | SkillCDN",
      description:
        "Card news, a video ad, a pitch deck, a website: find the AI agent skill for what you want to make. Pick a verified pack or open a repository by its address, and connect it to the AI app you already use.",
    },
    /** The page of a search across the packs (ADR-0075). */
    search: {
      title: "Search AI agent skills and documents | SkillCDN",
      description:
        "Search every public pack for the skills and documents an AI agent can use, by words and by meaning, and connect the pack a result is in to the AI app you already use.",
      resultsTitle: (term: string) => `${term} | SkillCDN`,
      resultsDescription: (term: string, count: number, packs: number) =>
        count === 0
          ? `No skills or documents for “${term}” across ${packs} public packs on SkillCDN.`
          : `${count} skills and documents for “${term}” across ${packs} public packs on SkillCDN, each in the pack it comes from, ready to connect to the AI you already use.`,
    },
    mount: {
      title: (repository: string) => `${repository} | SkillCDN`,
      description: (repository: string) =>
        `The skills and documents that ${repository} serves to agents through SkillCDN.`,
      /** With the index at hand: what is there, and the first few skills by name. */
      summary: (
        repository: string,
        skills: number,
        documents: number,
        names: readonly string[],
      ) => {
        const counted = `${skills === 1 ? "1 skill" : `${skills} skills`} and ${
          documents === 1 ? "1 document" : `${documents} documents`
        }`;
        return names.length === 0
          ? `${repository} serves ${counted} to AI agents over MCP through SkillCDN.`
          : `${repository} serves ${counted} to AI agents over MCP through SkillCDN: ${names.join(", ")}.`;
      },
      skillTitle: (skill: string, repository: string) => `${skill} · ${repository} | SkillCDN`,
      skillDescription: (skill: string, repository: string, description: string) =>
        `${skill}, a skill for AI agents in ${repository}: ${description}`,
      fileTitle: (path: string, repository: string) => `${path} · ${repository} | SkillCDN`,
    },
    notFound: {
      title: "Page not found | SkillCDN",
      description: "There is nothing at this address.",
    },
    ogImageAlt: "SkillCDN: hire an AI, it gets smarter as it works",
  },

  nav: {
    home: "SkillCDN home",
    start: "Get started",
    explore: "Explore",
    search: "Search",
    docs: "Docs",
    github: "GitHub",
    skipToContent: "Skip to content",
    main: "Main",
  },

  language: {
    label: "Language",
  },

  common: {
    copy: "Copy",
    copied: "Copied",
    /** The places a link leads into, said to whoever does not see the mark it carries. */
    chats: { discord: "Discord" },
    /** Where the browser lets nothing copy (a page over plain HTTP, say): the text is selected. */
    copyWithKeys: (keys: string) => `Press ${keys} to copy`,
    /** Under a list shown a page at a time: shows the next page, and says how many are not shown. */
    showMore: (left: number) => `Show more (${left.toLocaleString("en")} left)`,
    loading: "Loading…",
    retry: "Try again",
    /** Loads the page anew, where asking again would be answered the same way. */
    refresh: "Refresh the page",
    reload: "Reload from the beginning",
    back: "Back",
  },

  /**
   * A moment as people read it at a glance (components/when.tsx): today and yesterday by name,
   * with the time the reader's locale writes.
   */
  when: {
    today: (time: string) => `Today, ${time}`,
    yesterday: (time: string) => `Yesterday, ${time}`,
    todayDay: "Today",
    yesterdayDay: "Yesterday",
    /** The same within a sentence: "Made today", "Last used yesterday, 9:40 PM". */
    inSentence: {
      today: (time: string) => `today, ${time}`,
      yesterday: (time: string) => `yesterday, ${time}`,
      todayDay: "today",
      yesterdayDay: "yesterday",
    },
  },

  address: {
    label: "Repository address",
    prefixHint: "GitHub",
    placeholder: "owner/repo",
    submit: "Open",
    hint: "If you need to, add @branch (or a tag or a commit) and a /folder path after it.",
    examples: "Examples",
    invalid: "That is not a valid address.",
    errors: {
      missing_repo: "Write it as owner/repo.",
      invalid_owner: "That is not a valid owner name on GitHub.",
      invalid_repo: "That is not a valid repository name on GitHub. Leave out a trailing .git.",
      empty_ref: "Something is missing after @: a branch, a tag or a commit.",
      invalid_ref: "That is not a valid branch, tag or commit name.",
      invalid_path: "The path may not contain . or .. segments, backslashes or empty segments.",
      dot_segment: "The path may not contain . or .. segments.",
      empty_segment: "The address has an empty segment. Remove the doubled or trailing slash.",
      unknown_host: "Only GitHub repositories (gh) are supported for now.",
      too_long: "The address is too long.",
      bad_encoding: "The address contains a malformed or forbidden percent-escape.",
      forbidden_character: "The address contains a control or invisible character.",
      not_absolute: "Write it as owner/repo.",
    },
  },

  connect: connectEn,

  ...accountEn,

  landing: landingEn,

  start: startEn,

  explore: {
    kicker: "Explore",
    title: "Find what you want to make.",
    lead: "Search, pick a verified pack, or paste an address.",
    featuredKicker: "Featured packs",
    featured: "Verified packs, ready to connect.",
    featuredLead: "Open a pack and the steps to connect each AI app are there.",
    featuredSkills: (count: number) => (count === 1 ? "1 skill" : `${count} skills`),
    featuredDocuments: (count: number) => (count === 1 ? "1 document" : `${count} documents`),
    /** After the first few skill names of a repository: how many more it has. */
    moreSkills: (count: number) => `+${count} more`,
    featuredIndexing: "Indexing…",
    featuredFailed: "Could not be indexed",
    pages: "Pages of featured skills",
    page: (current: number, total: number) => `Page ${current} of ${total}`,
    previous: "Previous",
    next: "Next",
  },

  /**
   * The browse page where it is the front page of a deployment without a landing, and the
   * packs of the deployment's own directory wherever they are listed (ADR-0168). Plain words:
   * what is here and how it is used, nothing of what the service promises.
   */
  browse: {
    title: "Packs",
    lead: "Find a pack on this server. A pack's page says how to connect it to the AI app you use.",
    metaTitle: "Packs | SkillCDN",
    metaDescription:
      "The packs this server serves: skills and documents an AI app reads once a pack is connected. A pack's page says how to connect it.",
    own: {
      title: "Packs on this server",
      /** Under the featured packs, which are not listed twice. */
      titleAfterFeatured: "Other packs on this server",
      more: "Show more packs",
    },
    empty: {
      title: "No packs yet",
      body: "A folder under PACKS_DIR, at <owner>/<name>, is a pack.",
      guide: "How to add a pack",
    },
    /** Where a pack of this server may be private (ADR-0180), and the page shows none. */
    token: {
      title: "Packs here are private",
      body: "A private pack is read by an agent with a token made for it, and by the people of this server given it. This page lists none of them.",
      guide: "How a private pack is read",
      /**
       * Where the installation keeps accounts, to a visitor who is not signed in: under the
       * empty page, and under the packs everyone reads where a pack may be private.
       */
      signIn: "People of this server see the packs they may read once they sign in.",
    },
    /** Where a pack may be private, to a member no grant covers any pack for. */
    member: {
      title: "No packs for you yet",
      body: "An administrator of this server decides which packs you read. Ask one for access.",
    },
    /** The page of an owner of such packs. */
    owner: {
      metaTitle: (owner: string) => `${owner} | SkillCDN`,
      metaDescription: (owner: string) => `The packs of ${owner} on this server.`,
      kicker: "Owner",
      all: "All packs",
      notFound: {
        title: "No packs under this name",
        body: "Nothing is here under this name, or nothing you may read.",
      },
    },
  },

  /**
   * A pack of this server that not everyone reads (ADR-0180), marked on its card, beside a
   * search result and on its page, to whoever may read it.
   */
  privatePack: {
    mark: "Private",
    hint: "Only the people and agents this server gave it to can read this pack.",
  },

  /** What a pack is, said in a pill on its card and beside a search result. */
  packKinds: {
    skills: "Skill pack",
    documents: "Document pack",
    repository: "Repository",
    /** For whoever reads the pills for the first time. */
    legend: {
      title: "What the kinds mean",
      skills: "a repository holding skills",
      documents: "a repository holding documents alone",
      repository: "a repository read without a manifest",
    },
  },
  /** The same, where the deployment has no git host and serves the packs of its directory alone. */
  packKindsPlain: {
    skills: "Skill pack",
    documents: "Document pack",
    repository: "Pack",
    legend: {
      title: "What the kinds mean",
      skills: "a pack holding skills",
      documents: "a pack holding documents alone",
      repository: "a pack read without a manifest",
    },
  },

  /** The page of a search across the packs (ADR-0075). */
  search: {
    label: "Search skills and documents",
    placeholder: "What will you make? Card news, a short ad, a website that takes payments…",
    submit: "Search",
    heading: (term: string) => `Results for “${term}”`,
    bare: {
      title: "What will you make?",
      lead: "Search the skills and documents of every public pack, by words and by meaning.",
    },
    /** The same on a deployment without a landing (ADR-0168): what the box does, and no more. */
    plain: {
      title: "Search skills and documents",
      lead: "Search the skills and documents of the packs on this server, by words and by meaning.",
      placeholder: "Search skills and documents",
    },
    // The packs searched are the public ones and, for whoever may read them, private ones too.
    found: (count: number, packs: number) =>
      `${count === 1 ? "1 result" : `${count} results`} across ${packs === 1 ? "1 pack" : `${packs} packs`}`,
    ranking: {
      words: "ranked by words",
      meaning: "ranked by words and meaning",
      meaningAlone: "ranked by meaning alone this time; search again for the full results",
    },
    none: "Nothing matched. Try other words, or the words a pack is written in.",
    kinds: { skill: "Skill", document: "Document" },
    verified: "Verified",
    filters: { all: "All", skill: "Skills", document: "Documents" },
    actions: {
      skill: "Open the skill",
      document: "Open the document",
      section: "Open at this section",
      pack: "Open the pack",
      repository: "Open the repository",
      more: "Search within this pack",
      moreRepository: "Search within this repository",
    },
    partOf: (directory: string) => `Part of the skill at ${directory}`,
    aside: {
      address: {
        title: "Know the address?",
        body: "Open a repository's address and you are in its pack.",
      },
    },
  },

  /** The documentation (ADR-0049): the frame around pages written in English. */
  docs: {
    title: "Documentation",
    lead: "Make your AI the expert with SkillCDN. This documentation explains the SkillCDN standard for giving an AI skills and documents, and for running them over time.",
    metaTitle: "Documentation | SkillCDN",
    metaDescription:
      "Guides for using and writing packs, and the specifications SkillCDN implements: the format, addresses, what an agent gets over MCP, the REST API, and how to run a deployment of your own.",
    pageTitle: (title: string) => `${title} · Docs | SkillCDN`,
    /** The sections of docs/nav.json, by id. A test keeps the two lists equal. */
    sections: { guides: "Guides", console: "Console", reference: "Reference", operate: "Operate" },
    navLabel: "Documentation",
    /** The button on a narrow screen that opens the list of pages. */
    menu: "Menu",
    onThisPage: "On this page",
    inEnglish: "This page is written in English.",
    edit: "Edit this page on GitHub",
    source: "Markdown source",
    /**
     * The documentation as a pack an agent connects (the repository's own manifest), shown where
     * the deployment has a git host to serve it from.
     */
    pack: {
      /**
       * On the index and at the foot of every page; the address follows, as a link to the pack's
       * page, which opens with how an app is connected.
       */
      lead: "Connect this address to your AI, and it can learn all of this right away.",
      /** In llms.txt, right after what the site is; the address follows. */
      llms: "Agents that speak MCP connect this address for the documentation, searched by words and meaning and read a section at a time:",
    },
    /** In llms.txt: the link to where to ask. */
    help: "Getting help",
    /** In llms.txt: the file with the guides alone, and what it is good for. */
    guidesInOne: "The guides in one file",
    guidesInOneNote:
      "How to use a pack, write one and publish one. The specifications are not in it.",
    /** In llms.txt, after the note of either file: how long the file is. */
    inOneSize: (kilobytes: number) => `About ${kilobytes} KB.`,
    /** In llms.txt: the one file with every page in it. */
    allInOne: "Every page of the documentation in one file",
    allInOneNote:
      "The guides and the specifications together, which is long: a specification is best read a section at a time, from the pages above or through the pack.",
    neighbours: "Previous and next page",
    previous: "Previous",
    next: "Next",
  },

  mount: {
    repository: "Repository",
    /** Where a pack of the deployment's own directory is named: it is no repository of a host. */
    pack: "Pack",
    defaultBranch: "Default branch",
    ref: "Ref",
    pinned: "Pinned commit",
    commit: "Commit",
    path: "Path",
    license: "License",
    verified: "Verified",
    verifiedHint: "Vouched for by the repository's owner or by the operator of this site.",
    unverified: "Unverified",
    unverifiedHint:
      "This content comes straight from the repository and has not been verified by its owner with SkillCDN. Review it before you trust it.",
    viewOnHost: "View on GitHub",
    private: "Private",
    privateHint:
      "Only people who can see this repository on GitHub can open this page or connect to it.",
    /** Under the address field on every page of an address: what connecting it gives, and the way to the steps. */
    use: {
      these: "Connect this address to your AI to use these skills.",
      this: "Connect this address to your AI to use this skill.",
      guide: "How to connect",
    },
    /** Under a not-found error: the way back. */
    lost: {
      lead: "Check the address, or start from the featured skills.",
      explore: "Browse featured skills",
      /** On a deployment without a landing, whose front page lists its packs (ADR-0168). */
      plainLead: "Check the address, or look through the packs on this server.",
      packs: "Browse the packs",
    },
    indexing: {
      title: "Indexing this commit…",
      body: "This usually takes a few seconds. The page updates by itself.",
      slow: "Still indexing. Large repositories take longer; you can come back to this page later.",
    },
    failed: {
      title: "This commit could not be indexed",
      body: (code: string) => `Reason: ${code}. It is retried automatically; try again later.`,
    },
    /** While another commit's index is served (ADR-0068): which commit the page shows, and why. */
    newest: {
      title: (commit: string) => `Showing commit ${commit}`,
      indexing: (commit: string) =>
        `The newest commit, ${commit}, is being indexed. Until it is ready, this page and every agent are served the last indexed commit.`,
      failed: (commit: string, code: string) =>
        `The newest commit, ${commit}, could not be indexed (${code}). It is retried automatically; until then this page and every agent are served the last indexed commit.`,
    },
    rebuilding: {
      title: "Rebuilding the index of this commit",
      body: "The reading rules changed. Until the new index is ready, this page and every agent are served the index made under the previous rules.",
      failed: (code: string) =>
        `Rebuilding the index failed (${code}). It is retried automatically; until then this page and every agent are served the index made under the previous rules.`,
    },
    truncated:
      "This repository is larger than the indexing limits, so some files are missing from the index.",
    truncatedPack:
      "This pack is larger than the indexing limits, so some files are missing from the index.",
    /** For whoever administers the repository on the git host: have it indexed now (ADR-0064). */
    indexNow: {
      button: "Index now",
      hint: "Reads the newest commit now and embeds its documents ahead of everything else. Shown to people who administer this repository on GitHub.",
      queued: "Queued. The page updates as the index and the embedding come along.",
      already: "Already queued; it is next in line.",
    },
    tabs: {
      skills: (count: number) => `Skills (${count})`,
      documents: (count: number) => `Documents (${count})`,
      diagnostics: (count: number) => `Skipped (${count})`,
    },
    listLimited: (shown: number, total: number) => `Showing the first ${shown} of ${total}.`,
    noSkills: {
      title: "No skills here",
      body: "No folder here has a valid SKILL.md. Documents can still be searched and read.",
    },
    noDocuments: "No documents here.",
    empty: {
      title: "Nothing to serve",
      body: "There are no skills and no Markdown or JSON documents at this address.",
    },
    diagnostics: {
      lead: "These manifests were not served. Fix them and push: the next commit is indexed again.",
      leadPack:
        "These manifests were not served. Fix them in the directory: the pack is indexed again once it changes.",
    },
    warnings: (count: number) => (count === 1 ? "1 warning" : `${count} warnings`),
    browse: {
      title: "Explore this repository",
      titlePack: "Explore this pack",
      root: "Everything",
      breadcrumb: "Repository folders",
      breadcrumbPack: "Pack folders",
      introduction: "Read the introduction",
      folders: "Folders",
      skills: "Skills",
      documents: "Documents",
      empty: "No skills or files in this folder.",
      counts: (skills: number, documents: number) =>
        `${skills === 1 ? "1 skill" : `${skills} skills`} · ${documents === 1 ? "1 document" : `${documents} documents`}`,
      /** What a folder holds, counting only what is there; nothing yet when it holds nothing. */
      holds: (skills: number, documents: number) => {
        const parts = [
          ...(skills === 0 ? [] : [skills === 1 ? "1 skill" : `${skills} skills`]),
          ...(documents === 0 ? [] : [documents === 1 ? "1 document" : `${documents} documents`]),
        ];
        return parts.length === 0 ? "No skills yet" : parts.join(" · ");
      },
      nested: (count: number) => `${count} skills inside`,
      describedOnly: "Described only",
      describedOnlyHint:
        "Its license lets SkillCDN say that this skill exists, not pass its content on.",
    },
    search: {
      label: "Search this folder and its subfolders",
      placeholder: "Search in this folder…",
      hint: "Searches the original text of skills and documents, and the translations of skills when you search in their language.",
      hintMeaning:
        "Searches the original text of skills and documents by words and by meaning, and the translations of skills when you search in their language.",
      /** The fact under the name: what a search of the repository matches, and how far its embedding has come. */
      mode: "Search",
      words: "words",
      meaning: "words and meaning",
      wordsHint: "Agents find skills and documents by the words they contain.",
      meaningHint:
        "Agents find skills and documents by their words and by their meaning, so a question in other words still finds its passage.",
      embedding: (embedded: number, total: number) => `${embedded} of ${total} documents embedded`,
      submit: "Search",
      clear: "Clear",
      resultsFor: (query: string) => `Results for “${query}”`,
      none: "Nothing matches in this folder. Try another word or a broader folder.",
      /** Under a document that matched: the sections that did, each opening the file at its heading. */
      sections: "Sections that matched",
      sectionStart: "Start of the document",
    },
    kinds: { skill: "Skill", document: "Document" },
    partOfSkill: (directory: string) => `Part of the skill at ${directory}`,
  },

  skill: {
    all: "All skills and documents",
    translationNote: "Translated for display. Your agent uses the original skill.",
    name: "Name",
    directory: "Directory",
    license: "License",
    licenseNone: "None declared",
    licenseUnrecognized: "Unrecognized license",
    licenseFile: "Read the license file on GitHub",
    describedOnly:
      "This skill is described here, not served. Its license lets SkillCDN say that the skill exists, not pass its content on.",
    readAtSource: "Read it at the source",
    compatibility: "Compatibility",
    allowedTools: "Allowed tools",
    metadata: "The skill's own metadata",
    files: "Files of this skill",
    filesTruncated: "Only the first files are listed.",
    oversized:
      "Over this server's file size limit, so not served with the skill. Each is named in the skill's served SKILL.md with this link to its bytes at the source.",
    browseFiles: "Browse all supporting files",
    browseChildren: "Browse files and nested skills",
    incomplete:
      "This skill’s instructions are not fully loaded. Continue to read all inherited rules and required context.",
    moreContext: "Load remaining instructions",
    noFiles: "This skill has no supporting files.",
    included: "Comes with the skill",
    warnings: "Warnings for the author",
    root: "(repository root)",
    rules: "Inherited rules",
    rulesSource: (path: string) => `From ${path}. Applied to this skill.`,
    rulesAbove:
      "From the repository's manifest, above the mounted directory. The agent receives them with every skill.",
    rulesTruncated: "Only the beginning is shown here; the manifest has the whole text.",
  },

  file: {
    rendered: "Rendered",
    source: "Source",
    showing: (from: number, to: number, total: number) =>
      `Characters ${from.toLocaleString("en")} to ${to.toLocaleString("en")} of ${total.toLocaleString("en")}`,
    more: "Load more",
    referenceUnavailable: "This reference cannot be read from this connection.",
    directory: "Directory",
    bytes: (count: number) => `${count.toLocaleString("en")} bytes`,
    directoryTruncated: "Only the first entries are listed.",
    openAtSource: "Open the file where it is kept",
  },

  errors: {
    title: "Something went wrong",
    generic: "The request could not be served. Try again in a moment.",
    network: "The server could not be reached. Check your connection and try again.",
    /**
     * The answer was not the API's: something in front of the server answered in its place, or
     * the page is older than the server. Asking again gets the same; loading the page anew
     * does not.
     */
    unexpected: "The answer was not one this page can read. Refresh the page.",
    /** `mount.repo_not_found` at the address of a pack of the deployment's own directory. */
    packNotFound: {
      title: "Pack not found",
      body: "It does not exist, or it is private.",
    },
    codes: {
      "index.indexing": {
        title: "Indexing this commit…",
        body: "This file will be available when indexing finishes. Try again in a moment.",
      },
      "index.failed": {
        title: "This commit could not be indexed",
        body: "The file cannot be read yet. Indexing is retried automatically; try again later.",
      },
      "mount.repo_not_found": {
        title: "Repository not found",
        body: "It does not exist, or it is private.",
      },
      "index.not_administrator": {
        title: "Not yours to ask",
        body: "Only someone who administers this repository on GitHub can have it indexed now.",
      },
      "index.unavailable": {
        title: "No worker here",
        body: "This deployment runs no worker that indexes on request.",
      },
      "mount.ref_not_found": {
        title: "Ref not found",
        body: "This repository has no such branch or tag, and no such commit in the history of its default branch. If the ref contains a slash, end it with a colon, for example @release/1.2:",
      },
      "token.limit": {
        title: "No room for another token",
        body: "An account holds a limited number of tokens. Remove one that is no longer used.",
      },
      "token.public_repository": {
        title: "No token needed",
        body: "A public repository is read without a token, by anyone.",
      },
      "token.invalid": {
        title: "This token cannot be made",
        body: "Choose a repository and a lifetime, and give the token a short name.",
      },
      "token.not_found": {
        title: "No such token",
        body: "It was removed already.",
      },
      "auto_connect.invalid": {
        title: "This cannot be set up",
        body: "Choose a repository, and turn it on or off.",
      },
      "auto_connect.not_a_repository": {
        title: "Choose the repository itself",
        body: "Auto-connect is set up for a whole repository: every branch, tag and folder of it.",
      },
      "auto_connect.public_repository": {
        title: "No auto-connect needed",
        body: "A public repository is read without it, by anyone.",
      },
      "auto_connect.not_administrator": {
        title: "Only an administrator can",
        body: "Only someone who administers this repository on GitHub can allow auto-connect for it, turn it on or add an issuer.",
      },
      "oauth.not_administrator": {
        title: "Only an administrator can",
        body: "Only someone who administers this repository on GitHub can set up auto-connect for it. Ask one of them to approve it.",
      },
      "auto_connect.limit": {
        title: "No room for another",
        body: "An account allows a limited number of repositories for auto-connect. Remove one that is no longer used.",
      },
      "auto_connect.invalid_issuer": {
        title: "This is not an issuer URL",
        body: "An issuer URL begins with https:// and has no query, as the app or the identity provider shows it.",
      },
      "auto_connect.invalid_tenant": {
        title: "This is not a tenant",
        body: "A tenant is the identity provider's ID of your organization, as its assertions name it: at most 256 characters, without spaces.",
      },
      "auto_connect.issuer_unreadable": {
        title: "The issuer could not be read",
        body: "Its discovery document or its keys could not be read at that URL. Check the URL, and try again in a moment.",
      },
      "auto_connect.issuer_in_use": {
        title: "Someone else trusts this issuer here",
        body: "Another person's auto-connect for this repository trusts this issuer already, so its members read through theirs.",
      },
      "auto_connect.issuer_limit": {
        title: "No room for another issuer",
        body: "Auto-connect for a repository trusts a limited number of issuers. Remove one that is no longer used.",
      },
      "auto_connect.not_found": {
        title: "No such auto-connect",
        body: "It was removed already.",
      },
      "auto_connect.issuer_not_found": {
        title: "No such issuer",
        body: "It was removed already.",
      },
      "mount.not_allowed": {
        title: "Not served here",
        body: "This deployment does not serve this repository.",
      },
      "mount.not_read": {
        title: "Not read yet",
        body: "This deployment has not read this repository, and this browser names itself a crawler, for which nothing is read. Open the address in another browser, or connect an agent to it.",
      },
      "mount.rate_limited": {
        title: "The git host is rate limiting requests",
        body: "Try again in a little while.",
      },
      "mount.unavailable": {
        title: "The git host could not be reached",
        body: "Try again in a little while.",
      },
      "skill.not_found": {
        title: "Skill not found",
        body: "There is no skill by that name at this address.",
      },
      "skill.ambiguous": {
        title: "Several skills share that name",
        body: "Open one of them by its directory.",
      },
      "skill.unavailable": {
        title: "The skill cannot be read right now",
        body: "It is indexed, but its content is not available. Try again in a moment.",
      },
      "file.not_found": {
        title: "File not found",
        body: "There is no file at that path in this repository.",
      },
      "file.too_large": {
        title: "File too large",
        body: "This file is over the size limit for reading.",
      },
      "file.not_text": {
        title: "Not a text file",
        body: "Only UTF-8 text files can be read here.",
      },
      "search.busy": {
        title: "Too many searches right now",
        body: "The search is being asked a lot at the moment. Try again in a moment.",
      },
      "search.timeout": {
        title: "The search ran out of time",
        body: "Try fewer words, or again in a moment.",
      },
      "request.limited": {
        title: "Too many requests",
        body: "Try again in a little while.",
      },
    },
  },

  notFound: {
    title: "Page not found",
    body: "There is nothing at this address.",
    home: "Go to the front page",
  },

  consent: {
    label: "Cookie consent",
    title: "We use cookies",
    text: "They help us see how the service is used and make it better. You can change your choice at any time.",
    privacy: "Privacy policy",
    accept: "Accept",
    decline: "No thanks",
    /** The footer's way to the choice, and the card it opens, which says how things stand. */
    choices: "Cookie settings",
    onTitle: "Cookies are on",
    onText:
      "They help us see how the service is used and make it better. Turn them off whenever you like.",
    offTitle: "Cookies are off",
    offText: "Nothing is counted. Turn them on whenever you like.",
    /** Keeping things as they are is the button; changing them is the quieter choice beside it. */
    keep: "OK",
    turnOff: "Turn off",
    turnOn: "Allow cookies",
    close: "Close",
  },

  legal: {
    /** Under the title of a page of the deployment's own: when its text was last revised. */
    revised: (date: string) => `Last revised ${date}`,
  },

  footer: {
    tagline: "Skills for the AI you already use.",
    /** In llms.txt: where the source and its license are. */
    source: "Source on GitHub",
    license: "License",
    /** Where the deployment shows the builders: their chat, and their organization on the git host. */
    community: "Discord",
    builders: "Builders on GitHub",
    terms: "Terms",
    privacy: "Privacy",
    /** Whom to write to, for whatever it is: a question, a request, a report of content. */
    contact: "Contact",
  },
};

export type Messages = typeof en;
