import Link from "next/link";
import { ChevronDown } from "lucide-react";

import "./closing.css";

/** What the page above leaves open. Each answer was read in the code. */
const QUESTIONS = [
  {
    q: "What do I need to install?",
    a: "Nothing. Your app runs online, with a live preview and a terminal. A browser is enough, on a computer or a phone.",
  },
  {
    q: "What does it cost?",
    a: (
      <>
        You can start free, with credits included every month. A run on your own key uses none of them: you pay your
        provider instead. <Link href="/pricing">See the plans</Link>.
      </>
    ),
  },
  {
    q: "What can it build?",
    a: "Web apps in React: with Vite, Next.js or TanStack Start. Name the one you want in your first message, or leave the choice to the agent.",
  },
  {
    q: "Can I change the code myself?",
    a: "Yes. Every file is open in the editor beside the chat. The project is saved before each build run, so you can see what a run changed and restore an earlier version.",
  },
  {
    q: "Can I teach it how I work?",
    a: (
      <>
        Yes, with skills. A skill is a <code>SKILL.md</code> with your instructions. Write one or import it from GitHub.
        Turn a library skill on in a project from <strong>Skills</strong> in the project bar, then type <code>/</code> and
        its name in a message to use it.
      </>
    ),
  },
  {
    q: "Do I have to keep the tab open?",
    a: "No. The agent works in the cloud. Close the tab in the middle of a run, and the result is in the chat when you come back.",
  },
];

export const LandingFaq = () => (
  <section className="faq" aria-labelledby="faq-title">
    <div>
      <h2 id="faq-title" className="section-title">
        <span>Before </span>
        <span>you start</span>
      </h2>
      <p className="faq-more">
        The <Link href="/docs">docs</Link> say more.
      </p>
    </div>
    <div>
      {QUESTIONS.map(({ q, a }, i) => (
        <details key={q} open={i === 0}>
          <summary>
            {q}
            {"\u2060"}
            <ChevronDown aria-hidden />
          </summary>
          <p>{a}</p>
        </details>
      ))}
    </div>
  </section>
);
