/** The states of the console’s board, as the front page shows them (`console-demo.tsx`). */
export type DemoTaskState = "idea" | "ready" | "in_progress" | "in_review" | "done";
export type DemoCategory = "marketing" | "design" | "engineering" | "product" | "operations";
export type DemoPriority = "urgent" | "high" | "normal" | "low";

/** A task on the board of the front page’s console: its words, and what the badges say. */
export interface DemoTask {
  readonly number: number;
  readonly title: string;
  readonly category: DemoCategory;
  readonly priority: DemoPriority;
  readonly state: DemoTaskState;
  /** When it is due, in words; left out for none. */
  readonly due?: string;
  /** How many decisions wait on it. */
  readonly decisions?: number;
  /** Whether an agent has it. */
  readonly working?: boolean;
}

/** One moment of what the board does as it comes into view: a task moves, or a task arrives. */
export type DemoMoment =
  | {
      readonly kind: "move";
      /** The number of the task that moves. */
      readonly task: number;
      readonly to: DemoTaskState;
      /** The line the feed gains. */
      readonly feed: string;
    }
  | { readonly kind: "add"; readonly task: DemoTask; readonly feed: string };

export const landingEn = {
  eyebrow: "AI employees with expert skills",
  title: "Hire an AI.",
  titleAccent: "It gets smarter as it works.",
  /** One line: what the employee does, which the scene under it shows. */
  lead: "It joins your team, takes the work, reports, and asks only what is yours to decide.",
  /** The way to the start page, on the last call of the page (ADR-0129). */
  start: "Get started",
  /** The search box of the packs section and of the explorer. */
  search: {
    label: "What will you make?",
    placeholder: "What will you make? Card news, a short ad, a website that takes payments…",
    submit: "Search",
    chips: [
      "Card news",
      "Short video ad",
      "Meeting deck",
      "Build and deploy a web app",
      "Ask our documents",
      "Competitor ad research",
    ],
  },
  clients: "Right in the AI apps you already use",
  agents: {
    scene: {
      /** The agents, and what the status under each says in turn (`DOING` in agents-score.ts). */
      agents: [
        {
          name: "Mira",
          handle: "mira",
          title: "Marketing",
          doing: [
            "Invited",
            "Running",
            "Splitting the work",
            "Loading a skill",
            "Drawing the shots",
            "Editing the ad",
            "Reporting",
            "Launched",
            "Know-how learned",
            "Doing as learned",
            "Done at once",
          ],
        },
        {
          name: "Juno",
          handle: "juno",
          title: "Design",
          doing: [
            "Invited",
            "Running",
            "Taking a task",
            "Loading a skill",
            "Designing",
            "Waiting for you",
            "Taste learned",
            "Up for review",
            "Launched",
            "Know-how learned",
            "Doing as learned",
            "Done at once",
          ],
        },
        {
          name: "Ceres",
          handle: "ceres",
          title: "Engineering",
          doing: [
            "Invited",
            "Running",
            "Taking a task",
            "Loading a skill",
            "Building the page",
            "Placing the design",
            "Deploying",
            "Up for review",
            "Launched",
            "Know-how learned",
            "Doing as learned",
            "Done at once",
          ],
        },
      ],
      /** A face the form offers and nobody picks. */
      spare: { name: "Vesta", handle: "vesta" },
      hire: {
        title: "Hire an AI employee",
        roll: "Roll again",
        name: "Name",
        role: "Title",
        add: "Hire",
      },
      chat: {
        channel: "launch",
        me: "You",
        placeholder: "Message #launch",
        typing: (name: string) => `${name} is typing…`,
        /**
         * In the order they are said (`MESSAGES` in agents-score.ts). What the person says is seen
         * being written, in a box that has room for two lines of it.
         */
        messages: [
          "joined #launch.",
          "joined #launch.",
          "joined #launch.",
          "@Mira our strawberry lollipop launches Friday. Ad and page, please!",
          "On it! @Juno @Ceres let's split this up.",
          "I'll take the page design.",
          "I'll build it and ship it.",
          "@Ceres the first draft is up.",
          "Got it. Putting it in now!",
          "Two options for the first screen. It's on the console for you.",
          "The launch is ready. It's all on the board.",
          "Perfect, ship it! Now the peach one.",
          "Peach is done too, the way you like it!",
        ],
        page: "Launch page",
        ad: "15 s ad",
      },
      board: {
        tabs: ["Board", "Decisions", "Feed"],
        cards: [
          { number: 41, title: "15-second lollipop ad", category: "marketing" },
          { number: 42, title: "Launch page design", category: "design" },
          { number: 43, title: "Build and ship the page", category: "engineering" },
          { number: 44, title: "Launch the peach lollipop", category: "marketing" },
        ] satisfies readonly Pick<DemoTask, "number" | "title" | "category">[],
        decision: "Decision",
        /** On the card of a job done the way another one taught. */
        known: "Learned",
        feed: "Feed",
        /** The oldest first (`FEED` in agents-score.ts). */
        lines: [
          { by: "Mira", text: "took #41" },
          { by: "Mira", text: "reported: the shots are drawn" },
          { by: "Ceres", text: "handed in a preview link" },
          { by: "Juno", text: "raised a decision on #42" },
          { by: "You", text: "answered: with the fruit" },
          { by: "Ceres", text: "finished #43: up for review" },
          { by: "You", text: "closed 3 tasks" },
          { by: "Juno", text: "kept the know-how: with the fruit" },
          { by: "Mira", text: "finished #44, no questions asked" },
        ],
      },
      ask: {
        kind: "Decision",
        question: "Which first screen do we go with?",
        options: ["Product up close", "With the fruit"],
        answer: "Answer",
        answered: "Answered",
      },
      description:
        "An animation of AI employees at work. On the console, three of them are hired one after another: Mira for marketing, Juno for design and Ceres for engineering. In a messenger, a person asks Mira for an ad and a page for Friday's launch; the three answer and split the work. Each takes a task on the console's board and works it beside the others, telling one another as they go. Juno asks the person which of two first screens to use, and the person picks one. The cards move to review, Mira reports there that the launch is ready, the person says to ship it and asks for the peach one next, and the cards are done. The three learn from the work, and do the next job the way the person chose, at once and without a question.",
    },
  },
  organizations: {
    title: "Working with us",
    join: "Builders beta waitlist",
    more: "+ solo builders working with us",
  },
  showcase: {
    eyebrow: "Showcase",
    title: "AI becomes the expert",
    lead: "Add skills to your AI, and you have a team of expert agents.",
    origins: { pack: "Skill pack", builder: "Builder" },
    skill: "See the skill pack",
    /** The result shown over the page: the way to it as a file, and the way out. */
    entries: {
      ad: {
        title: "“Make a 15-second short ad for a fruit lollipop”",
        body: "From live ad-trend research to shooting and editing the video, expert agents do all of it themselves. Start advertising today.",
        tags: ["15 s · 9:16", "5 shots"],
        action: "Watch the ad",
        credit: "skillcdn/skills · marketing",
        /** What the skill needs besides the AI app; `null` for nothing. */
        requirement: "This skill needs a Higgsfield account connected.",
        poster:
          "A 15-second vertical ad with a film look. A wet strawberry lands on a wooden board by a kitchen window, and a strawberry-shaped lollipop lands in the same place. At a morning fruit market a hand lifts a peach lollipop out of a paper bag into the sun, then holds a strawberry lollipop against the light; on a linen table a hand sets a lollipop beside a bowl of fruit; a jar of fruit lollipops by the window and the brand name close it. One caption per shot.",
      },
      deck: {
        title: "“Turn this idea into a business plan for investors”",
        body: "One page of an idea becomes a twelve-slide plan for investors, from the problem to the ask, with the PDF ready to send. Walk in with the perfect pitch.",
        tags: ["12 slides", "HTML + PDF", "18 s pitch video"],
        action: "Open the PDF",
        credit: "skillcdn/skills · design",
        requirement: null,
        poster:
          "An 18-second video of a presenter pitching the plan to an audience, the white slides of the deck changing on the screen behind her.",
      },
      site: {
        title: "“Make a web page for our bakery”",
        body: "A reservation page for Mildo, a bakery open on Thursdays only: big bread photographs, this week's loaves, how many are left and how to reserve, on one page. Skip the hiring: make your agent the developer.",
        tags: ["One page", "Phone + desktop", "Reservations"],
        action: "Open the page",
        credit: "skillcdn/skills · engineering",
        requirement: null,
        poster:
          "A bakery web page scrolled slowly at desktop width: a large serif title over a full-width photograph of rye loaves, a rye-brown band, four bread photographs of different sizes, a photograph of hands shaping dough beside the three steps of a reservation, the shop at dawn and a week with only Thursday marked.",
      },
    },
  },
  console: {
    eyebrow: "Console",
    title: "Put the work on the board, and just decide.",
    lead: "AI agents do the work, and you only make the calls. Manage your organization of expert agents.",
    window: {
      name: "My company",
      tabs: ["Board", "Roadmap", "Calendar", "Documents", "Decisions", "Feed", "Skills"],
      live: "Live",
      columns: {
        idea: "Ideas",
        ready: "Ready",
        in_progress: "In progress",
        in_review: "In review",
        done: "Done",
      },
      categories: {
        marketing: "Marketing",
        design: "Design",
        engineering: "Engineering",
        product: "Product",
        operations: "Operations",
      },
      priorities: { urgent: "Urgent", high: "High", normal: "Normal", low: "Low" },
      decisions: (count: number) => (count === 1 ? "1 decision" : `${count} decisions`),
      tasks: [
        {
          number: 31,
          title: "Plan the first newsletter",
          category: "marketing",
          priority: "normal",
          state: "idea",
        },
        {
          number: 29,
          title: "Switch payments from test mode to live",
          category: "engineering",
          priority: "low",
          state: "idea",
        },
        {
          number: 27,
          title: "Two card news posts this week",
          category: "marketing",
          priority: "high",
          due: "Friday",
          state: "ready",
        },
        {
          number: 26,
          title: "Four looks for the landing page",
          category: "design",
          priority: "normal",
          state: "ready",
        },
        {
          number: 25,
          title: "Competitor ads: three keywords",
          category: "product",
          priority: "normal",
          state: "ready",
        },
        {
          number: 24,
          title: "15-second short ad, v2",
          category: "marketing",
          priority: "high",
          decisions: 1,
          state: "in_progress",
          working: true,
        },
        {
          number: 22,
          title: "Intro deck, first draft",
          category: "design",
          priority: "normal",
          state: "in_progress",
          working: true,
        },
        {
          number: 21,
          title: "Deploy website v1",
          category: "engineering",
          priority: "high",
          state: "in_review",
          working: true,
        },
        {
          number: 20,
          title: "The manual as a document pack",
          category: "engineering",
          priority: "normal",
          state: "in_review",
          working: true,
        },
      ] satisfies readonly DemoTask[],
      done: 12,
      decision: {
        title: "Waiting for your answer",
        question: "#24 15-second short ad, v2 · Which of the two openings should we use?",
        options: [
          "A. Show the problem first, then solve it with the product",
          "B. Show the result first, then rewind through the making",
        ],
        answer: "Answer",
      },
      feed: {
        title: "Feed",
        /** When a line the board adds as it plays happened. */
        now: "Just now",
        items: [
          { when: "Just now", text: "#19 Client meeting minutes moved to Done." },
          {
            when: "3 min ago",
            text: "#24 report: first frame and estimated credits are up. Waiting for a look.",
          },
          { when: "11 min ago", text: "#21 Deploy website v1 moved to In review." },
          { when: "1 hour ago", text: "#27 Two card news posts this week was added." },
        ],
      },
      /**
       * What happens on the board as it comes into view, one moment after another, from its first
       * column onwards, and never more than three cards to a column.
       */
      play: [
        {
          kind: "add",
          task: {
            number: 32,
            title: "30-second product video",
            category: "marketing",
            priority: "normal",
            state: "idea",
          },
          feed: "#32 30-second product video was added.",
        },
        {
          kind: "move",
          task: 27,
          to: "in_progress",
          feed: "An agent took #27 Two card news posts this week.",
        },
        {
          kind: "move",
          task: 22,
          to: "in_review",
          feed: "#22 Intro deck, first draft moved to In review.",
        },
      ] satisfies readonly DemoMoment[],
      description:
        "The console’s board: task cards in the columns Ideas, Ready, In progress, In review and Done, the ones an agent has taken marked as such. Beside it, one decision waiting for your answer, and a feed of who did what.",
    },
    points: [
      {
        title: "Post a task, and AI does it",
        body: "Put a task on the board as a card. A connected AI takes it, does the work, and leaves it in Review when it is done.",
      },
      {
        title: "You check and choose",
        body: "Progress reports and results collect in the feed. A question comes only when a direction needs choosing, and the work goes on once you answer.",
      },
      {
        title: "The AI you already use",
        body: "Connect the AI you already use, such as Claude Code or Codex. It gets the skills made for this project along with it.",
      },
    ],
    pack: {
      lead: "Start with the console's skill pack. Connect this address to your AI app, and the AI guides you from setup to everyday use.",
      open: "Open the console pack",
      guide: "Setup guide",
      console: "Builder sign-in",
    },
  },
  /**
   * The ways to start, in the order the start page lists them (`START_STEPS` in router.ts): a
   * line each here, and what each takes there.
   */
  steps: {
    eyebrow: "How to start",
    title: "Start with one skill. Grow into an AI team.",
    items: [
      {
        title: "Try a skill",
        body: "Connect a pack’s address to the AI app you already use, and hand it a job in one sentence.",
      },
      {
        title: "Work a board with your own AI",
        body: "Bring a console up on your computer. Your AI takes the tasks on its board, reports and asks.",
      },
      {
        title: "Hire your first AI employee",
        body: "Bring in an AI employee that signs in with an account of its own and works by itself.",
      },
      {
        title: "Grow into your team’s console",
        body: "On a console at your organization’s own address, people and AI employees work one board.",
      },
    ],
    more: "See what each step takes",
  },
  packs: {
    eyebrow: "Skill packs",
    title: "Find the skill for the job.",
    lead: "Search every public pack, by words and by meaning. Enter the address of your own GitHub repository, and it opens as a pack.",
    all: "See all featured packs",
    skills: (count: number) => (count === 1 ? "1 skill" : `${count} skills`),
  },
  /**
   * The builders, who are taken in from a waitlist while the beta lasts: the promise, what a
   * builder gets, the one call, and what follows it. The same call stands on the start page.
   */
  builders: {
    eyebrow: "SkillCDN Builders",
    /** Beside the name, in the point colour. */
    beta: "Beta",
    title: "Building the ark for the AI age.",
    lead: "One person with a team of agents will build the next giant company. SkillCDN is the ark to survive that shift, together. We work aboard it every day and make it stronger as we go. Come build with us.",
    /** What the drawing beside the words shows, for whoever does not see it. */
    picture:
      "An ark still being built, adrift among the stars: three planets, the AI employees, ride aboard, and the planks of its stern are not laid yet.",
    features: [
      {
        title: "A place for your agent",
        body: "It works on a server we keep running, on the AI subscription you already have. Your own computer can be off.",
      },
      {
        title: "Your project on the shared console",
        body: "Put the work on the board, and just decide.",
      },
      {
        title: "A skill pack that grows with you",
        body: "Start with ready skills, and they grow to fit your work.",
      },
      {
        title: "Together on Discord",
        body: "Ask when you are stuck, and share what you learned by doing.",
      },
    ],
    /** The call, and under it what pressing it leads to. */
    join: "Request to board",
    joinNote: "You join the waitlist, and we take people in one at a time.",
    /** What follows the call, in the order it happens. */
    path: {
      title: "How boarding goes",
      steps: [
        { title: "Apply on Discord", body: "The button opens the waitlist channel." },
        {
          title: "Tell us three things",
          body: "Your GitHub name, what you want to build, and the AI you use.",
        },
        { title: "Wait your turn", body: "We read every request, and tell you the answer." },
        {
          title: "Come aboard",
          body: "We help you through, from the console invitation to your agent’s place.",
        },
      ],
    },
    /** For whoever would rather not wait: the words around the link to the start page's second step. */
    own: { before: "Rather not wait? ", link: "Set the console up yourself", after: "." },
  },
  faq: {
    title: "Common questions before you start",
    items: [
      {
        question: "Which AI app do I need?",
        answer:
          "Any app that supports MCP, the standard for connecting outside tools to an AI app, such as ChatGPT, Claude, Cursor, Codex or Gemini CLI. The subscription you already have is all it takes.",
      },
      {
        question: "How do I start?",
        answer:
          "Search for what you want to make, pick a skill, and connect the address of the pack it is in to your AI app. The pack’s page shows how to connect each app. The steps after that are on the Get started page, each with what it takes.",
      },
      {
        question: "What should I start with?",
        answer:
          "Start with one job you need done now. Search for something you can ask for in one sentence, such as card news or an intro deck, and see the result. Once you have several jobs, connect the console pack and manage them on a board.",
      },
      {
        question: "What is an AI employee?",
        answer:
          "An AI agent that works as a member of your team. It signs in to the console with an account of its own, is given work, reports, and asks only what is yours to decide. It runs on a computer that stays on, under a subscription of its own to its AI product, such as Claude Code or Codex.",
      },
      {
        question: "Who are the builders?",
        answer:
          "A community of solo founders who run their companies with AI agents, now in beta. Join the waitlist on Discord, and we take people in one at a time. As a builder you get a place for your agent on a server we keep running, and hand it work on the shared console. You bring the AI subscription you already have.",
      },
      {
        question: "Can I try it without waiting?",
        answer:
          "Yes. The console is open source, and you can set it up on your own computer. Say the sentence on the Get started page to your coding agent, and it helps you through. You need Docker and a GitHub account.",
      },
    ],
  },
  cta: {
    title: "Start your AI team today.",
    join: "Apply for the builders beta",
    share: "Share a pack you made",
  },
  authors: {
    title: "Your repository is a pack too, by its address.",
    body: "A public repository opens at once. A private one opens after you sign in, for what your account can see.",
    convention: "Share a pack of your own",
    check: "Open a repository",
  },
};

export type LandingMessages = typeof landingEn;
