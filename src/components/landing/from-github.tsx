import { FaGithub } from "react-icons/fa";
import { Download } from "lucide-react";

import { GITHUB_REPO_URL } from "@/lib/site";

import "./ownership.css";

/** What an agent was asked to do while the example project was here. */
const RUNS = ["Add a size filter", "Keep the cart after sign-in", "Show sold-out sizes"];

/**
 * The round trip as one return arrow: a road comes in from the page's edge,
 * turns, and leaves again. The field on it is real: /import takes the
 * repository through sign-up into the import dialog, without a script here.
 */
export const FromGithub = () => (
  <section className="trip" aria-labelledby="trip-title">
    <div className="trip-road">
      <span className="trip-head" aria-hidden />
      <div className="trip-turn">
        <div>
          <h2 id="trip-title" className="section-title">
            <span>From GitHub </span>
            <span>and back</span>
          </h2>
          <p className="trip-say">Bring a repository you already have. The agent works on it, run by run. When you are done, take it home.</p>
        </div>
        <ul aria-label="Example agent runs">
          {RUNS.map((run) => (
            <li key={run}>{run}</li>
          ))}
        </ul>
      </div>
      <form className="trip-in" action="/import">
        <FaGithub aria-hidden />
        <input
          name="repo"
          required
          aria-label="Repository URL"
          aria-describedby="trip-public"
          placeholder="https://github.com/owner/repo"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit">Import</button>
        <p id="trip-public">A public repository needs no GitHub connection.</p>
      </form>
      <div className="trip-out">
        <p>
          Export to GitHub <span>Private</span>
        </p>
        <p>A new repository first. After that, push and pull.</p>
      </div>
      <p className="trip-zip">
        <Download aria-hidden /> Download ZIP
      </p>
    </div>
    <p className="trip-note">
      Both ways out are checked for secrets first. The code is yours, and{" "}
      <a href={GITHUB_REPO_URL}>Codenaya&rsquo;s own code</a> is open too, under AGPL-3.0.
    </p>
  </section>
);
