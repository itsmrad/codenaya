export type DocsPage = { slug: string; title: string; description: string };

/**
 * Every docs page in reading order. It feeds the sidebar, previous and next, search, the page
 * headers and the metadata. `slug` is the name of its file in ../_pages ("" is overview.mdx).
 */
export const DOCS_GROUPS: { title: string; pages: DocsPage[] }[] = [
  {
    title: "Get started",
    pages: [
      { slug: "", title: "Overview", description: "How to build, preview and ship apps with Codenaya." },
      {
        slug: "quickstart",
        title: "Quickstart",
        description: "Go from a sentence to a running app, change it, and take the code with you.",
      },
      {
        slug: "core-ideas",
        title: "Core ideas",
        description: "Project, run, sandbox, checkpoint and credit: the words these docs use.",
      },
      {
        slug: "templates",
        title: "Start from a template",
        description: "Open a finished app in seconds and change it into yours.",
      },
      {
        slug: "import-from-github",
        title: "Import from GitHub",
        description: "Copy a repository into a new project and go on from there.",
      },
      {
        slug: "move-a-project",
        title: "Move a project from another builder",
        description: "Bring the code of an app you started elsewhere, and reconnect its services.",
      },
    ],
  },
  {
    title: "Build with the agent",
    pages: [
      { slug: "prompting", title: "Prompting", description: "Write messages that get the result you have in mind." },
      {
        slug: "modes",
        title: "Build, Plan and Swarm",
        description: "Let the agent change files, only answer, or split a large job.",
      },
      {
        slug: "models",
        title: "Choosing a model",
        description: "Pick a model for each message, and know what it costs.",
      },
      {
        slug: "attachments",
        title: "Attachments and voice",
        description: "Show the agent a picture, a part of the app or some code, or speak your message.",
      },
      {
        slug: "runs",
        title: "Queue, stop and retry",
        description: "Send more while the agent works, change its direction or stop it.",
      },
      {
        slug: "setup-questions",
        title: "Setup questions",
        description: "The one question you may see before the first build.",
      },
      {
        slug: "checkpoints",
        title: "Checkpoints, restore and fork",
        description: "Go back to how your files were, or try a second idea beside the first.",
      },
      {
        slug: "review-changes",
        title: "Reviewing and approving",
        description: "See what a run changed, and decide what the agent may do in your services.",
      },
      { slug: "agent-board", title: "Agent board", description: "Follow each worker of a Swarm run." },
      {
        slug: "quick-edit",
        title: "Suggestions and quick edit",
        description: "AI help inside the code editor, without a chat message.",
      },
    ],
  },
  {
    title: "Workspace",
    pages: [
      {
        slug: "projects",
        title: "Projects and conversations",
        description: "Find, copy, archive and delete projects, and keep their chats apart.",
      },
      {
        slug: "editor",
        title: "Editor and files",
        description: "Change the code yourself, upload files and lock what the agent must not touch.",
      },
      {
        slug: "live-preview",
        title: "Live preview",
        description: "Run your app next to the chat, test it at phone and tablet sizes, and fix what breaks.",
      },
      { slug: "logs", title: "Logs", description: "See what your app prints while it is installed and while it runs." },
      {
        slug: "environment-variables",
        title: "Environment variables",
        description: "Give your app keys and settings without writing them into the code.",
      },
      {
        slug: "command-palette",
        title: "Search and command palette",
        description: "Open a project, a setting or an action by name.",
      },
      { slug: "keyboard-shortcuts", title: "Keyboard shortcuts", description: "Every shortcut in the app." },
    ],
  },
  {
    title: "Customise",
    pages: [
      {
        slug: "instructions",
        title: "Instructions, notes and design",
        description: "Tell the agent what always applies to a project.",
      },
      { slug: "skills", title: "Skills", description: "Teach the agent a way of working, and use it in any project." },
      {
        slug: "integrations",
        title: "Integrations",
        description: "Let the agent work with your database, issue tracker and other services.",
      },
      {
        slug: "accounts-and-data",
        title: "Sign-in and saved data",
        description: "Add user accounts and a database to the app you build.",
      },
    ],
  },
  {
    title: "Ship and share",
    pages: [
      { slug: "github", title: "GitHub", description: "Create a repository, then push, pull and open pull requests." },
      {
        slug: "download-zip",
        title: "Download a ZIP",
        description: "Take every file with you and run the app on your own computer.",
      },
      { slug: "share-links", title: "Share links", description: "Show the running app to someone, or put it on its own address." },
      {
        slug: "showcase",
        title: "Showcase and Remix",
        description: "Publish a project for everyone, or copy one that you like.",
      },
    ],
  },
  {
    title: "Models, credits and billing",
    pages: [
      {
        slug: "own-key",
        title: "Bring your own key",
        description: "Run the agent on your own account at a model provider.",
      },
      {
        slug: "plans",
        title: "Plans and credits",
        description: "What each plan includes and how credits are counted.",
      },
      { slug: "usage", title: "Usage and limits", description: "See what you used and what stops a run." },
    ],
  },
  {
    title: "Account",
    pages: [
      {
        slug: "sign-in",
        title: "Sign-in and account",
        description: "Create an account, link GitHub and change how you sign in.",
      },
      {
        slug: "settings",
        title: "Workspace and appearance",
        description: "Choose how projects open, the theme, sounds and notifications.",
      },
      {
        slug: "data-and-privacy",
        title: "Data, privacy and deletion",
        description: "What is stored, who receives it and how to delete it.",
      },
    ],
  },
  {
    title: "Help",
    pages: [
      {
        slug: "troubleshooting",
        title: "Troubleshooting",
        description: "Find the message you see and what to do about it.",
      },
      { slug: "faq", title: "FAQ", description: "Short answers to common questions." },
      {
        slug: "known-limits",
        title: "Known limits",
        description: "What Codenaya does not do, so that you can plan for it.",
      },
      {
        slug: "report-a-problem",
        title: "Report a problem",
        description: "Tell us what broke, in a way that helps us fix it.",
      },
    ],
  },
];

export const DOCS_PAGES = DOCS_GROUPS.flatMap(({ title: group, pages }) =>
  pages.map((page) => ({ ...page, group })),
);

export const docsHref = (slug: string) => (slug ? `/docs/${slug}` : "/docs");

export const docsPage = (slug: string) => {
  const index = DOCS_PAGES.findIndex((page) => page.slug === slug);
  if (index === -1) throw new Error(`Docs page "${slug}" is not in the page list`);
  return { ...DOCS_PAGES[index], previous: DOCS_PAGES[index - 1], next: DOCS_PAGES[index + 1] };
};
