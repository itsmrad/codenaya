import type { MDXProps } from "mdx/types";
import type { ComponentType } from "react";

import AccountsAndData from "../_pages/accounts-and-data.mdx";
import AgentBoard from "../_pages/agent-board.mdx";
import Attachments from "../_pages/attachments.mdx";
import Checkpoints from "../_pages/checkpoints.mdx";
import CommandPalette from "../_pages/command-palette.mdx";
import CoreIdeas from "../_pages/core-ideas.mdx";
import DataAndPrivacy from "../_pages/data-and-privacy.mdx";
import DownloadZip from "../_pages/download-zip.mdx";
import Editor from "../_pages/editor.mdx";
import EnvironmentVariables from "../_pages/environment-variables.mdx";
import Faq from "../_pages/faq.mdx";
import Github from "../_pages/github.mdx";
import ImportFromGithub from "../_pages/import-from-github.mdx";
import Instructions from "../_pages/instructions.mdx";
import Integrations from "../_pages/integrations.mdx";
import KeyboardShortcuts from "../_pages/keyboard-shortcuts.mdx";
import KnownLimits from "../_pages/known-limits.mdx";
import LivePreview from "../_pages/live-preview.mdx";
import Logs from "../_pages/logs.mdx";
import Models from "../_pages/models.mdx";
import Modes from "../_pages/modes.mdx";
import MoveAProject from "../_pages/move-a-project.mdx";
import Overview from "../_pages/overview.mdx";
import OwnKey from "../_pages/own-key.mdx";
import Plans from "../_pages/plans.mdx";
import Projects from "../_pages/projects.mdx";
import Prompting from "../_pages/prompting.mdx";
import QuickEdit from "../_pages/quick-edit.mdx";
import Quickstart from "../_pages/quickstart.mdx";
import ReportAProblem from "../_pages/report-a-problem.mdx";
import ReviewChanges from "../_pages/review-changes.mdx";
import Runs from "../_pages/runs.mdx";
import Settings from "../_pages/settings.mdx";
import SetupQuestions from "../_pages/setup-questions.mdx";
import ShareLinks from "../_pages/share-links.mdx";
import Showcase from "../_pages/showcase.mdx";
import SignIn from "../_pages/sign-in.mdx";
import Skills from "../_pages/skills.mdx";
import Templates from "../_pages/templates.mdx";
import Troubleshooting from "../_pages/troubleshooting.mdx";
import Usage from "../_pages/usage.mdx";

/**
 * The text of every page, by slug. Imported here together, not with `import()` or a route each:
 * the bundler weighs every separately loaded page, and moved docs code into the JS that
 * the other public pages load (scripts/first-load-js-budget.json).
 */
export const DOCS_TEXTS: Record<string, ComponentType<MDXProps>> = {
  "": Overview,
  quickstart: Quickstart,
  "core-ideas": CoreIdeas,
  templates: Templates,
  "import-from-github": ImportFromGithub,
  "move-a-project": MoveAProject,
  prompting: Prompting,
  modes: Modes,
  models: Models,
  attachments: Attachments,
  runs: Runs,
  "setup-questions": SetupQuestions,
  checkpoints: Checkpoints,
  "review-changes": ReviewChanges,
  "agent-board": AgentBoard,
  "quick-edit": QuickEdit,
  projects: Projects,
  editor: Editor,
  "live-preview": LivePreview,
  logs: Logs,
  "environment-variables": EnvironmentVariables,
  "command-palette": CommandPalette,
  "keyboard-shortcuts": KeyboardShortcuts,
  instructions: Instructions,
  skills: Skills,
  integrations: Integrations,
  "accounts-and-data": AccountsAndData,
  github: Github,
  "download-zip": DownloadZip,
  "share-links": ShareLinks,
  showcase: Showcase,
  "own-key": OwnKey,
  plans: Plans,
  usage: Usage,
  "sign-in": SignIn,
  settings: Settings,
  "data-and-privacy": DataAndPrivacy,
  troubleshooting: Troubleshooting,
  faq: Faq,
  "known-limits": KnownLimits,
  "report-a-problem": ReportAProblem,
};
