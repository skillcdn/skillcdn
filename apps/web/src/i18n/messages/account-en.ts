// The words of signing in and of what follows from it: the menu in the header, the page of an
// account, the pages of whoever is signed in, and the page that asks about a connecting app.

/**
 * A day as people write one, in UTC so that the server and the browser write the same: for the
 * public repositories of an account's page. What is a person's own is drawn in the browser and
 * says its moments as every page does (`components/when.tsx`).
 */
const day = (iso: string): string =>
  new Date(iso).toLocaleDateString("en", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

/** A time of today, in the reader's own time zone. */
const time = (iso: string): string =>
  new Date(iso).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" });

export const accountEn = {
  auth: {
    signIn: "Sign in",
    /** The one button that leaves for GitHub. Signing in and signing up are the same step. */
    continueWith: "Continue with GitHub",
    /**
     * Under the button: what continuing agrees to, by which of the two the site has. `{terms}`
     * and `{privacy}` are where the links stand, each under the name given for it below.
     */
    agreement: {
      both: "By continuing, you agree to the {terms} and the {privacy}.",
      terms: "By continuing, you agree to the {terms}.",
      privacy: "By continuing, you agree to the {privacy}.",
      termsName: "Terms of Service",
      privacyName: "Privacy Policy",
    },
    /** The dialog a person signs in from, over the page they are on. */
    dialog: {
      title: "Welcome to SkillCDN",
      lead: "Sign in and make the most of everything here.",
      close: "Close",
    },
    /** On the account pages, to someone who is not signed in. */
    accountSignedOut: "Sign in to see your account.",
    signOut: "Sign out",
    menu: (login: string) => `Account menu for ${login}`,
    profile: "Your profile",
    account: "Your account",
    repositories: "Private repositories",
    apps: "Connected apps",
    tokens: "Tokens",
    /** The administrators' pages (ADR-0175), in the menu of an administrator of the installation. */
    manage: "Manage this server",
    /** Under a repository that was not found: it may be one the visitor has to sign in for. */
    privateSignedOut: "Is it private? Sign in with GitHub to open a repository you have access to.",
    privateSignedIn:
      "A private repository opens once the SkillCDN GitHub app is installed on it and your account can see it.",
    privateManage: "See your repositories",
    /**
     * Under a pack of the deployment's own directory that was not found: one that signing in may
     * show, or one the account may not read. Never which of the two, nor whether there is one.
     */
    privatePack: {
      signedOut: "Is it private? Sign in to open a pack your account may read.",
      signedIn:
        "There is no such pack, or your account may not read it: an administrator decides what each person reads.",
    },
    /** Why a sign-in did not complete, when it was not the person who stopped it. */
    failures: {
      expired: {
        title: "That sign-in took too long",
        body: "Start again, and finish at GitHub within ten minutes.",
      },
      failed: {
        title: "Sign-in did not complete",
        body: "GitHub could not confirm it. Try again in a moment.",
      },
    },
    /**
     * The sign-in of an installation that keeps accounts of its own (ADR-0171): an email and a
     * password, and the password a person chooses after their first sign-in.
     */
    local: {
      email: "Email",
      password: "Password",
      submit: "Sign in",
      submitting: "Signing in…",
      /** Under the form: there is no way to reset a password alone, and nobody registers. */
      help: "Forgot your password, or have no account yet? Ask an administrator of this server.",
      /**
       * Where the page is open at another address than the one the installation signs people in
       * at (its public origin, ADR-0171): the form would be refused there, so the way is to it.
       */
      elsewhere: {
        body: (host: string) => `This server signs people in at ${host}.`,
        open: (host: string) => `Open this page at ${host}`,
      },
      /** The step a first sign-in with the password an administrator handed over leads to. */
      choose: {
        title: "Choose your own password",
        lead: "The password you were given works only once. Choose one of your own to finish signing in.",
        submit: "Set password and sign in",
        submitting: "Setting the password…",
        back: "Back",
      },
      problems: {
        refused: "The email or the password is wrong.",
        limited: (minutes: number) =>
          minutes <= 1
            ? "Too many attempts. Try again in a minute."
            : `Too many attempts. Try again in ${minutes} minutes.`,
        disabled: "This account is disabled. Ask an administrator of this server.",
        busy: "Many people are signing in right now. Try again in a moment.",
        failed: "Signing in did not work. Try again in a moment.",
        expired: "That password no longer works. Ask an administrator for a new one.",
      },
    },
    /** Choosing a password: at the first sign-in, and on the account page. */
    password: {
      next: "New password",
      confirm: "New password again",
      hint: (min: number) => `At least ${min} characters, and not your email.`,
      problems: {
        length: (min: number, max: number) => `A password is ${min} to ${max} characters long.`,
        email: "A password cannot be your email.",
        unchanged: "The new password is the same as the current one.",
        mismatch: "The two new passwords are not the same.",
      },
    },
  },

  owner: {
    metaTitle: (login: string) => `${login} | SkillCDN`,
    metaDescription: (login: string) =>
      `The public repositories of ${login} on GitHub, and the skills in them that SkillCDN serves to AI agents.`,
    kinds: { organization: "Organization", user: "Person" },
    viewOnHost: "View on GitHub",
    you: "This is you",
    manage: "Your account",
    publicCount: (count: number) =>
      count === 1 ? "1 public repository" : `${count.toLocaleString("en")} public repositories`,
    indexed: "Skills",
    indexedLead: "Repositories that are already indexed here. Open one and connect your AI.",
    repositories: "Public repositories",
    repositoriesAfterIndexed: "Other public repositories",
    repositoriesLead:
      "As GitHub lists them, most recently updated first. Open one to see whether it holds skills.",
    fork: "Fork",
    archived: "Archived",
    stars: (count: number) => (count === 1 ? "1 star" : `${count.toLocaleString("en")} stars`),
    updated: (iso: string) => `Updated ${day(iso)}`,
    more: "Show more",
    empty: {
      title: "No public repositories",
      body: "This account has nothing public on GitHub yet.",
    },
    notFound: {
      title: "Account not found",
      body: "There is no account by that name on GitHub.",
    },
  },

  account: {
    metaTitle: "Your account | SkillCDN",
    title: "Your account",
    navigation: "Account sections",
    sections: {
      overview: "Overview",
      repositories: "Private repositories",
      apps: "Connected apps",
      sessions: "Sessions",
      tokens: "Tokens",
      "auto-connect": "Auto-connect",
    },
    overview: {
      lead: "You are signed in with GitHub. SkillCDN reads repositories to serve them to agents, and uses this sign-in to check which ones you can see. It holds read access at GitHub and nothing more, so it cannot change anything in your repositories or your account.",
      profile: "Public profile",
      profileBody: "What everyone sees: your public repositories on GitHub and the skills in them.",
      profileAction: "View your profile",
      repositoriesBody: "Use a private repository from your AI apps, and from this site.",
      repositoriesAction: "Set up private repositories",
      appsBody: "The AI apps you allowed to read a private repository as you.",
      appsAction: "See connected apps",
      sessionsBody: "The browsers you are signed in on, and your past sign-ins.",
      sessionsAction: "See sessions",
      tokensBody: "For an agent that cannot sign in, such as a scheduled job or a server.",
      tokensAction: "Manage tokens",
      autoConnectBody:
        "Let an organization's members read a private repository through their AI app, as you, without each of them signing in.",
      autoConnectAction: "Set up auto-connect",
      signOutBody:
        "Signing out ends this browser's session. Apps you connected keep working until you disconnect them.",
      /** For an account of the installation, which signs in with an email and a password. */
      local: {
        lead: "You are signed in with your email and password.",
        email: "Email",
        name: "Name",
        noName: "No name given",
        role: "Role",
        roles: { admin: "Administrator", member: "Member" },
        roleBody: {
          admin: "You read every pack on this server.",
          member: "An administrator of this server decides which packs you read.",
        },
        signOutBody: "Signing out ends this browser's session.",
      },
    },
    /** Changing the password of an account of the installation, on its overview. */
    password: {
      title: "Password",
      lead: "Changing it signs you out on every other browser.",
      current: "Current password",
      submit: "Change password",
      submitting: "Changing…",
      wrong: "The current password is wrong.",
      done: (ended: number) =>
        ended === 0
          ? "Your password is changed."
          : ended === 1
            ? "Your password is changed, and 1 other browser was signed out."
            : `Your password is changed, and ${ended} other browsers were signed out.`,
    },
    repositories: {
      lead: "A private repository is served only to people GitHub lets see it. To read one, SkillCDN needs its GitHub app installed on that repository.",
      steps: [
        "Add the SkillCDN app to the repository on GitHub. It can read the repository and nothing else.",
        "Open the repository here. Only you and the people who can see it on GitHub get in.",
        "Connect your AI app from the repository's page. The app signs in as you, once.",
      ],
      install: "Add repositories on GitHub",
      installHint:
        "GitHub asks which account and which repositories. Come back here when you are done.",
      refresh: "Refresh",
      none: {
        title: "No repositories yet",
        body: "Once the GitHub app is installed on a repository you can see, it shows up here.",
      },
      selection: { all: "Every repository", selected: "Selected repositories" },
      manage: "Change on GitHub",
      private: "Private",
      public: "Public",
      truncated: "Only the first repositories are listed. The others open by their address.",
      moreInstallations: "Only the first accounts are listed.",
    },
    apps: {
      lead: "These apps can read one private address each, as you. Remove one and it is signed out at once.",
      none: {
        title: "No connected apps",
        body: "When an AI app connects to one of your private repositories and you allow it, it appears here.",
      },
      connected: (when: string) => `Connected ${when}`,
      lastUsed: (when: string) => `Last used ${when}`,
      neverUsed: "Not used yet",
      remove: "Disconnect",
      removeLabel: (client: string, address: string) => `Disconnect ${client} from ${address}`,
      removed: "Disconnected. The app has to ask again.",
    },
    /** The browsers a person is signed in on, and their past sign-ins (ADR-0166). */
    sessions: {
      lead: (days: number) =>
        `These browsers are signed in to your account. Sign out of any you do not recognize or no longer use. A session that is not used for ${days} days is signed out on its own.`,
      endOthers: "Sign out of all other sessions",
      /** The kind of device, said beside its picture. */
      devices: { desktop: "Desktop", phone: "Phone", tablet: "Tablet", unknown: "Device" },
      unknownBrowser: "Unknown browser",
      current: "Current session",
      activeNow: "Active now",
      lastActive: (when: string) => `Last active ${when}`,
      signedIn: (when: string) => `Signed in ${when}`,
      signedInWith: (when: string, host: string) => `Signed in with ${host} ${when}`,
      /** Before the place and the address a session signed in from, where it was seen elsewhere since. */
      signedInFrom: (place: string) => `Signed in from ${place}`,
      /** The sign-ins a session may name: a git host by its key, or the installation's own accounts. */
      hosts: { gh: "GitHub", local: "email and password" },
      end: "Sign out",
      endLabel: (name: string) => `Sign out of ${name}`,
      ended: "Signed out. That browser has to sign in again.",
      endedOthers: "Signed out of every other session.",
      past: {
        title: "Past sign-ins",
        kept: (days: number) => `Past sign-ins are kept for ${days} days.`,
        none: "No past sign-ins yet.",
        /** How a session ended and when; `days` is how long a session lasts unused. */
        endedBy: {
          sign_out: (when: string, _days: number) => `Signed out ${when}`,
          ended: (when: string, _days: number) => `Signed out from another session ${when}`,
          expired: (when: string, days: number) => `Signed out after ${days} days unused, ${when}`,
          access: (when: string, _days: number) =>
            `Signed out ${when}, when GitHub no longer accepted the sign-in`,
        },
      },
    },
    tokens: {
      lead: "A token lets an agent that has nobody to sign in, such as a scheduled job or a server, read one private repository as you. Whoever holds the token can read that repository, so keep it where you keep passwords. The AI apps you use yourself need none: they sign in.",
      form: {
        title: "Make a token",
        repository: "Repository",
        name: "Name",
        namePlaceholder: "My agent",
        nameHint: "Only you see the name. Call it after whatever will use the token.",
        expires: "Expires",
        lifetime: (days: number) => (days === 365 ? "In 1 year" : `In ${days} days`),
        /** The choice of no end: the token lasts until it is disconnected here. */
        never: "Never",
        make: "Make token",
        making: "Making…",
      },
      noRepositories: {
        title: "No private repository yet",
        body: "A token is made for a private repository that the SkillCDN GitHub app is installed on. A public repository needs none.",
        action: "Set up private repositories",
      },
      made: {
        title: "Copy your token now",
        body: "It is shown this once. Nobody can show it to you again, this page included: if it is lost, disconnect it and make another.",
        token: "Token",
        give: "Give it to the agent",
        giveBody: (repository: string) =>
          `The agent connects to the address of the repository and sends the token with every request. It can read ${repository} at any branch, tag and folder, and nothing else.`,
        claudeCode: "Claude Code",
        codex: "Codex",
        command: "skillcdn command",
        commandHint: "The command asks for the token and does not echo it; a job pipes it in.",
        other: "Header",
        otherHint:
          "Anything else connects to this address and sends this header with every request.",
        address: "Address",
        done: "Done, I copied it",
      },
      /** The way that needs no token made here: the skillcdn command connects with a code. */
      connect: {
        title: "Let your agent connect by itself",
        body: "The skillcdn command needs no token from this page. Tell your agent, in its own chat:",
        quote: (origin: string, repository: string) =>
          `Run these two commands, and tell me the address and the code the second shows:\nnpm install -g @skillcdn/cli\nskillcdn login --url ${origin} ${repository}`,
        rest: "The agent installs the command and asks to connect. It shows you an address and a code: open the address, check that it shows the same code, and approve. That is all.",
        copy: "Copy this message",
        yourself:
          "No agent at hand? Run the two commands yourself: the second prints the address and the code.",
        byHand: "Got a code from a command?",
        enter: "Enter the code",
      },
      list: "Your tokens",
      none: {
        title: "No tokens",
        body: "The tokens you make are listed here, without their secret.",
      },
      madeAt: (when: string) => `Made ${when}`,
      expiresAt: (when: string) => `Expires ${when}`,
      noEnd: "Does not expire",
      lastUsed: (when: string) => `Last used ${when}`,
      neverUsed: "Not used yet",
      remove: "Disconnect",
      removeLabel: (label: string, address: string) =>
        `Disconnect the token ${label} for ${address}`,
      removed: "Disconnected. The token stopped working.",
    },
    /** The tokens an account of the installation makes for its agents (ADR-0178, ADR-0179). */
    localTokens: {
      section: "Tokens for agents",
      overviewBody: "Tokens your agents read the packs with, and publish with where you may.",
      overviewAction: "Manage tokens",
      lead: "A token lets an agent read the packs of this server, and publish to them where you may. It reaches no further than what an administrator granted you and does no more than that allows, and it stops at once when your grants no longer cover it. Whoever holds a token can use it, so keep it where you keep passwords.",
      unavailable: {
        title: "No tokens here",
        body: "Everyone reads the packs of this server, and nothing is published to it, so an agent needs no token.",
      },
      noGrants: {
        title: "Nothing granted yet",
        body: "A token reaches no further than what you are granted, and you are granted no packs yet. An administrator of this server decides that.",
      },
      granted: "You are granted:",
      every: "Every pack",
      grantRead: "to read",
      grantPublish: "to read and publish",
      /** The way that needs no token made here, said as the console says it: what to tell an agent. */
      connect: {
        title: "Let your agent connect by itself",
        body: "Tell your agent, in its own chat:",
        quote: (origin: string, reach: string) =>
          `Run these two commands, and do what the second says:\nnpm install -g @skillcdn/cli\nskillcdn login --url ${origin} ${reach}`,
        publish: "To let it publish as well, tell it:",
        copy: "Copy this message",
        rest: "An agent that can run commands does the rest: it shows you an address on this site and a code. Open the address, check that it shows the same code, and approve.",
        byHand: "By hand, where no agent runs the command for you:",
        byHandPublish: "To publish as well, add --publish to the second line.",
      },
      form: {
        title: "Make a token",
        address: "Packs",
        addressHint: "One of your grants, or a pack under it, written as /local/<owner>/<name>.",
        may: "It may",
        read: "Read",
        publish: "Read and publish",
        name: "Name",
        namePlaceholder: "My agent",
        nameHint: "Call it after whatever will use the token.",
        expires: "Expires",
        make: "Make token",
        making: "Making…",
      },
      made: {
        title: "Copy your token now",
        body: "It is shown this once. Nobody can show it to you again, this page included: if it is lost, disconnect it and make another.",
        token: "Token",
        give: "Give it to the agent",
        giveBody:
          "The agent keeps it with this line. The command asks for the token and does not echo it; a job pipes it in.",
        command: "skillcdn command",
        done: "Done, I copied it",
      },
      list: "Your tokens",
      none: {
        title: "No tokens",
        body: "The tokens you make, and those a command receives when you approve its code, are listed here without their secret.",
      },
      reads: "Reads",
      publishes: "Publishes",
      end: "Disconnect",
      endLabel: (label: string, address: string) => `Disconnect the token ${label} for ${address}`,
      ended: "Disconnected. The token stopped working.",
    },
    autoConnect: {
      lead: "Auto-connect lets the members of an organization read one of your private repositories through their AI app, as you, without each of them signing in. An issuer the organization uses, the app's own or its identity provider, vouches for who they are; whoever it vouches for reads what you can read of that repository, and nothing else. Only an administrator of the repository on GitHub can allow it, and its members read only while you stay one.",
      fromApp:
        "The quickest way is from the app's own settings: its administrator chooses to connect, and you approve once. The same can be done here, by hand.",
      guide: "Read the guide",
      form: {
        title: "Allow a repository",
        repository: "Repository",
        make: "Add",
        making: "Adding…",
        hint: "It is added turned off. Add the issuer, give the tenant ID where it is asked for, then turn it on.",
      },
      noRepositories: {
        title: "No private repository to allow",
        body: "Auto-connect is set up for a private repository that you administer on GitHub and that the SkillCDN GitHub app is installed on, one you have not allowed already. A public repository needs none.",
        action: "Set up private repositories",
      },
      list: "Your auto-connect",
      none: {
        title: "Nothing allowed yet",
        body: "The repositories you allow are listed here, with the issuers they trust.",
      },
      on: "On",
      off: "Off",
      turnOn: "Turn on",
      turnOff: "Turn off",
      turnOnHint:
        "It reads as you, so turning it on checks with GitHub that you still administer the repository.",
      tenant: "Tenant ID",
      tenantHint:
        "Give it where the app or the identity provider asks for a tenant ID, so that its assertions name this repository.",
      issuers: "Trusted issuers",
      noIssuers:
        "No issuer yet. Add the issuer URL the app's setup shows, or your identity provider's issuer URL.",
      issuer: "Issuer URL",
      issuerHint:
        "It is checked before it is added: its discovery document and keys must be readable.",
      issuerTenant: "Your organization's tenant at the issuer (optional)",
      issuerTenantHint:
        "Only for an identity provider's issuer that several organizations share: your organization's tenant there, as the provider names it in its assertions. Assertions that name another tenant, or none, are then refused, and while it is empty, assertions that name a tenant are. Leave it empty for the app's issuer URL and for an issuer of your organization alone. To change it, remove the issuer and add it again.",
      issuerTenantShown: (tenant: string) => `Tenant ${tenant}`,
      addIssuer: "Add issuer",
      addingIssuer: "Adding…",
      removeIssuer: "Remove",
      removeIssuerLabel: (issuer: string) => `Stop trusting ${issuer}`,
      madeAt: (when: string) => `Made ${when}`,
      lastUsed: (when: string) => `Last used ${when}`,
      neverUsed: "Not used yet",
      remove: "Remove",
      removeLabel: (repository: string) => `Remove auto-connect for ${repository}`,
      turnOnLabel: (repository: string) => `Turn on auto-connect for ${repository}`,
      turnOffLabel: (repository: string) => `Turn off auto-connect for ${repository}`,
      removed: "Removed. Its members can no longer read through it.",
      changed: "Changed.",
    },
  },

  /** Where a browser or a command was when the server saw it. */
  clientPlace: {
    /** The city, the region and the country that are known, the nearest first. */
    where: (parts: readonly string[]) => parts.join(", "),
    address: (address: string) => `IP ${address}`,
  },

  authorize: {
    metaTitle: "Allow an app | SkillCDN",
    title: (client: string) => `Allow ${client} to read this repository?`,
    labels: { app: "App", address: "Reads", account: "Signed in as" },
    what: "It can read the skills and documents at this address, as you. It cannot change anything, and it cannot read your other repositories.",
    returns: (host: string) => `You are sent back to ${host} with your answer.`,
    loopback: "That is an app on this computer.",
    /** Before the whole link of an app's own, which the answer is sent with. */
    link: "The answer is sent with this link:",
    selfNamed:
      "The name is what the app calls itself. Where you are sent back is what receives the access.",
    /** In place of `selfNamed` when the app also names a page of its own. */
    selfDescribed:
      "The name and the page are what the app says about itself. Where you are sent back is what receives the access.",
    /** In place of the question, when the person signed in cannot open the address. */
    refused: {
      title: (client: string) => `${client} cannot be connected yet`,
      recheck: "Look again",
      back: "Back to the app",
      backHint: (host: string) =>
        `Going back tells ${host} that nothing was allowed, and nothing else.`,
    },
    notVisible: {
      title: "This account cannot open the repository",
      body: "There is no such repository, or GitHub does not show it to this account, or the SkillCDN GitHub app is not installed on it. The app was given nothing.",
      fix: "Check the address you gave the app, sign in as someone who can see the repository, or add the SkillCDN app to it on GitHub. If you have just added it, look again in a moment.",
      install: "Add repositories on GitHub",
    },
    unknown: {
      title: "GitHub could not be asked right now",
      body: "Whether this account can open the repository could not be checked, so there is nothing to allow yet. Look again in a moment.",
    },
    /** In place of the question and `what`, when the app asks to set auto-connect up. */
    setup: {
      title: (client: string) => `Set up auto-connect with ${client}?`,
      what: "Members of the organization whose issuer the app sends will read this repository through the app, as you, without signing in. They read what you can read of it, and nothing else, until you turn it off or remove it under Auto-connect on your account.",
      replaces:
        "The issuers your auto-connect for this repository trusts now are replaced by the one the app sends.",
    },
    /** When the app asked to set auto-connect up for a repository everyone reads. */
    publicRepository: {
      title: "This repository is public",
      body: "Anyone reads it without auto-connect, so there is nothing to set up. Go back to the app and connect it to a private repository.",
    },
    allow: "Allow",
    deny: "Cancel",
    working: "Sending you back to the app…",
    signIn: {
      title: (client: string) => `${client} wants to connect`,
      body: "Sign in with GitHub to continue. You are asked before the app gets anything.",
    },
    notYou: "Not you? Sign out",
    errors: {
      invalid_client: {
        title: "This app could not be recognized",
        body: "The app that sent you here is not known to this site. Go back to the app and connect again.",
      },
      invalid_redirect_uri: {
        title: "This request cannot be trusted",
        body: "The app asked to send you somewhere it never registered. Nothing was shared.",
      },
      invalid_request: {
        title: "This request cannot be used",
        body: "The app sent a request this site cannot work with. Nothing was shared. Go back to the app and connect again; if it keeps happening, the people who make the app need to know.",
      },
      expired: {
        title: "This request has expired",
        body: "Go back to the app and connect again.",
      },
      missing: {
        title: "Nothing to confirm",
        body: "This page opens from an AI app that is connecting to a private repository.",
      },
    },
  },

  /** The page where a person approves a command that asked to connect (ADR-0059). */
  connectCommand: {
    metaTitle: "Connect a command | SkillCDN",
    enter: {
      title: "Connect a command",
      lead: "A command that asked to connect showed you an address and a code. Open the address, or enter the code here.",
      label: "Code",
      submit: "Continue",
      invalid: "A code is eight letters and digits, as ABCD-EFGH.",
    },
    signIn: {
      title: "A command wants to connect as you",
      body: "Sign in with GitHub to see what asks. Nothing is connected until you approve.",
    },
    title: (agent: string) => `Connect ${agent}?`,
    labels: {
      agent: "Command",
      address: "Reads",
      code: "Code",
      account: "As",
      asked: "Asked",
      from: "From",
      program: "Sent with",
    },
    /** When the command asked, and until when the person may approve. */
    asked: (createdIso: string, expiresIso: string) =>
      `${time(createdIso)}, can be approved until ${time(expiresIso)}`,
    compare:
      "Approve only if this is the code your command showed. Anyone can ask to connect; the code is what ties this page to your command.",
    /** Whether the request came from where this browser is; nothing is said when that is not known. */
    sameAddress: "This request came from the same address as this browser.",
    otherAddress: {
      title: "This request came from another address than this browser's",
      body: "Approve only if you ran the command yourself on another machine, such as a remote server or a container.",
    },
    what: "It gets a token that reads the skills and documents of this repository as you, at any branch, tag and folder. It cannot change anything, and it cannot read your other repositories.",
    selfNamed: "The command's name above is what it calls itself.",
    form: {
      name: "Name",
      nameHint:
        "How the token is listed on your Tokens page. Left empty, it is called after the command.",
      expires: "Expires",
    },
    approve: "Approve",
    deny: "Not mine",
    working: "Sending your answer…",
    refused: {
      title: (agent: string) => `${agent} cannot be connected yet`,
      recheck: "Look again",
    },
    notVisible: {
      title: "This account cannot open the repository",
      body: "There is no such repository, or GitHub does not show it to this account, or the SkillCDN GitHub app is not installed on it. The command was given nothing.",
      fix: "Check the address the command was given, sign in as someone who can see the repository, or add the SkillCDN app to it on GitHub. If you have just added it, look again in a moment.",
      install: "Add repositories on GitHub",
    },
    unknown: {
      title: "GitHub could not be asked right now",
      body: "Whether this account can open the repository could not be checked, so there is nothing to approve yet. Look again in a moment.",
    },
    approved: {
      title: (agent: string) => `${agent} is connected as you`,
      body: "The command picks up its token on its own; there is nothing to copy. You can close this page. The token is listed with your others, where you can disconnect it.",
      tokens: "Your tokens",
    },
    /** A command that asks for packs of the server's own directory (ADR-0179). */
    local: {
      signIn:
        "Sign in with your email and password to see what asks. Nothing is connected until you approve.",
      may: "To",
      read: "Read",
      publish: "Read and publish",
      packs: {
        one: "This pack",
        owner: "Every pack of this owner",
        every: "Every pack of this server",
      },
      what: {
        read: "It gets a token of yours that reads these packs. It cannot publish, and it reads nothing else.",
        publish:
          "It gets a token of yours that reads these packs and publishes to them. It reaches nothing else.",
      },
      nameHint:
        "It is listed under Tokens for agents on your account page by this name, where you disconnect it; left empty, it takes the command's name.",
      notCovered: {
        title: "What it asks is not granted to you",
        body: "You can approve only what you are granted, and this asks for more. An administrator of this server decides what you are granted. The command was given nothing.",
      },
    },
    denied: {
      title: "Nothing was connected",
      body: "The code is spent. A command that should connect shows a new one when told again.",
    },
    public: {
      title: "This repository is public",
      body: "Anyone reads it without a token, and so does the command: there was nothing to approve, and the code is spent.",
    },
    already: {
      title: "Already approved",
      body: "The command is picking up its token. If it does not, tell it to connect again for a new code.",
    },
    notFound: {
      title: "This code is not known",
      body: "It was declined, used already, more than fifteen minutes old, or mistyped. Tell your command to connect again for a new code, or enter the code again.",
      again: "Enter a code",
    },
    notYou: "Not you? Sign out",
  },
};
