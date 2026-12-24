import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { Glyph } from "@/components/glyph/glyph";
import type { GlyphName } from "@/components/glyph/glyphs";
import { PublicShell } from "@/components/landing/public-shell";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { formatCredits, PLANS } from "@/features/billing/plans";
import { PUBLIC_KEY_PREFIXES } from "@/features/integrations/env-keys";
import { AI_PROVIDERS_SETTINGS_URL, SKILLS_SETTINGS_URL } from "@/features/settings/nav";
import { REPORT_ISSUE_URL } from "@/lib/site";
import { SHORTCUTS, SHORTCUT_SCOPES, formatShortcutKey } from "@/lib/shortcuts";

import { DocsHero } from "./docs-hero";
import { DocsNav } from "./docs-nav";

import "./docs.css";

export const metadata: Metadata = {
  title: "Docs — Codenaya",
  description:
    "How to build with Codenaya: prompting, the live preview, GitHub, integrations, environment variables, your own AI keys, skills and shortcuts.",
};

const { free, pro } = PLANS;

const Section = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
  <section id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-24">
    <h2 id={`${id}-heading`}>{title}</h2>
    {children}
  </section>
);

/** The most-read topics, as a plain row of links. Not headings, so the section titles stay unique. */
const QUICK_START: { id: string; glyph: GlyphName; label: string }[] = [
  { id: "getting-started", glyph: "writing", label: "Getting started" },
  { id: "preview", glyph: "preview", label: "Live preview" },
  { id: "github", glyph: "github", label: "GitHub & ZIP" },
  { id: "byok", glyph: "keys", label: "Your own key" },
];

const SECTIONS: { id: string; title: string; content: ReactNode }[] = [
  {
    id: "getting-started",
    title: "Getting started",
    content: (
      <>
        <p>
          Codenaya is a browser IDE with an AI agent. Describe the app you want and the agent
          writes the code, runs it in a sandbox and shows you a live preview.
        </p>
        <ol>
          <li>
            Sign in, then type what you want to build into <strong>What will you build?</strong>{" "}
            on the dashboard. A new project opens with the agent already working.
          </li>
          <li>
            Keep chatting to change things. The <strong>Code</strong> tab shows every file, and you
            can edit them yourself at any time.
          </li>
          <li>
            The <strong>Preview</strong> tab runs your app. Open it in a new tab or switch device
            sizes from its toolbar.
          </li>
          <li>
            Use <strong>Publish</strong> in the project bar to share your project on the{" "}
            <Link href="/showcase">Showcase</Link>.
          </li>
        </ol>
      </>
    ),
  },
  {
    id: "prompting",
    title: "Prompting tips",
    content: (
      <ul>
        <li>Start with the goal and the main screens, then add details in follow-up messages.</li>
        <li>Name the stack if you care about it, e.g. &ldquo;React + Vite with Tailwind&rdquo;.</li>
        <li>
          Ask for one change at a time. Small, specific requests are faster, cheaper and easier
          to review.
        </li>
        <li>
          Attach a screenshot or mockup to show what you mean, and paste error messages as they
          appear.
        </li>
        <li>Use Enhance prompt in the composer to turn a rough idea into a detailed prompt.</li>
        <li>
          Type <code>/</code> to apply one of your <a href="#skills">skills</a> to a message.
        </li>
      </ul>
    ),
  },
  {
    id: "preview",
    title: "Preview & sandbox",
    content: (
      <>
        <p>The preview can run your app on one of two engines, picked in its toolbar:</p>
        <ul>
          <li>
            <strong>Cloud sandbox</strong> (default): a cloud sandbox with a full Node environment and
            terminal. It gets all your environment variables, including secrets.
          </li>
          <li>
            <strong>In-browser (WebContainer)</strong>: runs in your browser tab and starts quickly. Secret
            variables are withheld because anything in the page is visible to its user.
          </li>
        </ul>
        <p>
          Preview commands are selected automatically from your project. If the preview fails to
          start, check the terminal output below it and ask the agent to fix the error.
        </p>
      </>
    ),
  },
  {
    id: "github",
    title: "GitHub import & export, ZIP",
    content: (
      <ul>
        <li>
          <strong>Import</strong>: choose Import from GitHub on the dashboard to start a project
          from an existing repository. Link your GitHub account when asked.
        </li>
        <li>
          <strong>Export</strong>: the Export menu in the project bar creates a new private or
          public GitHub repository with your code.
        </li>
        <li>
          <strong>ZIP</strong>: download every file as a ZIP from the same Export menu.
        </li>
      </ul>
    ),
  },
  {
    id: "moving-projects",
    title: "Moving a project from another builder",
    content: (
      <>
        <p>Sync your project to GitHub, then use Import from GitHub on the dashboard.
          Codenaya detects common builder markers and environment variable names from
          source code, example env files and environment sections in the README.</p>
        <p>The import notice opens Environment Variables with the missing names ready to fill in.
          Copy the required values from your provider settings. Real dotenv files are excluded;
          imported values are never pre-filled. Public prefixes such as VITE_ expose values in
          the browser, so use only publishable keys there.</p>
        <p>Your hosted backend and its data stay with the existing provider. For Supabase,
          use the integration link in the notice to connect it. Restart the preview after saving variables.</p>
      </>
    ),
  },
  {
    id: "integrations",
    title: "Integrations & approvals",
    content: (
      <>
        <p>
          Integrations give the agent access to services such as Supabase, Neon, Stripe, GitHub,
          Sentry, Cloudflare and Linear. Connect them from <strong>Integrations</strong> in the
          project bar or in Settings. To choose which projects can use a connection,
          open each project’s <strong>Integrations</strong> dialog and link it there.
        </p>
        <p>
          Before the agent runs an action that changes or deletes data in a connected service, it
          asks you in the chat. Approve or deny it there; if nobody answers within 15 minutes the
          action is refused.
        </p>
      </>
    ),
  },
  {
    id: "env-vars",
    title: "Environment variables",
    content: (
      <>
        <p>
          Add environment variables from the preview toolbar. Each one is either public or secret:
        </p>
        <ul>
          <li>
            <strong>Secret</strong> values are encrypted, can&rsquo;t be revealed again and only
            reach the cloud sandbox.
          </li>
          <li>
            <strong>Public</strong> values are visible in the browser. Keys starting with{" "}
            {PUBLIC_KEY_PREFIXES.map((prefix, index) => (
              <span key={prefix}>
                {index > 0 && ", "}
                <code>{prefix}</code>
              </span>
            ))}{" "}
            are always public, because frameworks embed them in the client bundle.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: "byok",
    title: "Bring your own key (BYOK)",
    content: (
      <p>
        Add an OpenRouter, OpenAI, Anthropic or Groq key, or any OpenAI-compatible endpoint, in{" "}
        <Link href={AI_PROVIDERS_SETTINGS_URL}>Settings &rsaquo; AI providers</Link> and pick a
        default model. Agent runs, editor suggestions and quick edits then use your key: no
        credits, no daily limit, and you pay your provider directly. Keys are encrypted at rest.
        If a key stops working, the run stops with an error instead of switching to your credits.
      </p>
    ),
  },
  {
    id: "skills",
    title: "Skills",
    content: (
      <p>
        Skills are reusable instructions for the agent, written as a <code>SKILL.md</code>. Create
        or import them (from a GitHub folder or skills.sh) in{" "}
        <Link href={SKILLS_SETTINGS_URL}>Settings &rsaquo; Skills</Link>, and turn them on per
        project from <strong>Skills</strong> in the project bar. In the chat, type <code>/</code>{" "}
        and a skill name to apply it to that message.
      </p>
    ),
  },
  {
    id: "accounts-and-data",
    title: "Login and saved data",
    content: (
      <>
        <p>
          For apps with accounts or saved data, turn on the built-in <code>supabase-auth-db</code>{" "}
          skill from <strong>Skills</strong> in the project bar. The agent then builds sign-up and
          sign-in (email and password, or a magic link) and a database where Row Level Security
          keeps each user&rsquo;s rows private.
        </p>
        <p>
          Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> (the
          publishable or anon key from your Supabase project; in Next.js apps use{" "}
          <code>NEXT_PUBLIC_SUPABASE_URL</code> and <code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code>)
          under{" "}
          <a href="#env-vars">Environment variables</a>. Never use the secret or{" "}
          <code>service_role</code> key in the app. The agent writes the table setup as SQL: run it
          in the Supabase SQL editor, or connect the Supabase{" "}
          <a href="#integrations">integration</a> and the agent applies it after you approve.
        </p>
      </>
    ),
  },
  {
    id: "shortcuts",
    title: "Keyboard shortcuts",
    content: (
      <>
        <p>
          Press <Kbd>?</Kbd> in the app to see these at any time. On a Mac, use <Kbd>⌘</Kbd>{" "}
          instead of <Kbd>Ctrl</Kbd>.
        </p>
        {SHORTCUT_SCOPES.map((scope) => (
          <div key={scope}>
            <h3>{scope}</h3>
            <ul className="list-none! pl-0!">
              {SHORTCUTS.filter((shortcut) => shortcut.scope === scope).map((shortcut) => (
                <li
                  key={shortcut.label}
                  className="flex items-center justify-between gap-4 py-2 text-foreground"
                >
                  <span>{shortcut.label}</span>
                  <span className="flex shrink-0 items-center gap-1.5 text-sm text-foreground">
                    {shortcut.keys.map((combo, index) => (
                      <span key={combo.join("+")} className="flex items-center gap-1.5">
                        {index > 0 && <span>or</span>}
                        <KbdGroup>
                          {combo.map((key) => (
                            <Kbd key={key}>{formatShortcutKey(key, false)}</Kbd>
                          ))}
                        </KbdGroup>
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </>
    ),
  },
  {
    id: "faq",
    title: "Pricing & credits FAQ",
    content: (
      <>
        <p>
          <strong>What is a credit?</strong> One credit is $0.01 of AI usage. A run costs credits
          based on the model and how much work it does.
        </p>
        <p>
          <strong>How many do I get?</strong> {free.name} includes{" "}
          {formatCredits(free.monthlyCredits)} credits a month (up to{" "}
          {formatCredits(free.dailyCreditCap ?? 0)} a day). {pro.name} includes{" "}
          {formatCredits(pro.monthlyCredits)} a month with no daily cap. See{" "}
          <Link href="/pricing">Pricing</Link>.
        </p>
        <p>
          <strong>Do runs on my own key use credits?</strong> No. Runs on your own key use no
          credits, on every plan.
        </p>
        <p>
          <strong>Found a bug?</strong>{" "}
          <a href={REPORT_ISSUE_URL} target="_blank" rel="noopener noreferrer">
            Report an issue on GitHub
          </a>
          .
        </p>
      </>
    ),
  },
];

const SECTION_LINKS = SECTIONS.map(({ id, title }) => ({ id, title }));

// Public: one page with anchors, so every topic is a link away from the Help menu.
const DocsPage = () => {
  return (
    <PublicShell
      hero={
        <>
          <DocsHero sections={SECTION_LINKS} />
          <nav className="docs-quick" aria-label="Docs topics">
            {QUICK_START.map(({ id, glyph, label }) => (
              <a key={id} href={`#${id}`}>
                <Glyph name={glyph} size={20} />
                {label}
              </a>
            ))}
          </nav>
          <div className="docs-body">
            <DocsNav sections={SECTION_LINKS} />
            <div className="docs-read">
              {SECTIONS.map(({ id, title, content }) => (
                <Section key={id} id={id} title={title}>
                  {content}
                </Section>
              ))}
            </div>
          </div>
        </>
      }
    >
      {null}
    </PublicShell>
  );
};

export default DocsPage;
