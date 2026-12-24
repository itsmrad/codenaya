import { FaGithub } from "react-icons/fa";

import { GITHUB_REPO_URL } from "@/lib/site";

import "./ownership.css";

/** What the agent was asked to do while the example project was here. */
const REQUESTS = ["Add a size filter", "Keep the cart after sign-in", "Show sold-out sizes"];

const PUBLIC_HINT = "A public repository needs no GitHub connection.";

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
          {/* Where the road is too narrow for it, the hint stands here instead. */}
          <p className="trip-hint">{PUBLIC_HINT}</p>
        </div>
        <div className="trip-asked">
          <p id="trip-asked">For example, you ask:</p>
          <ul aria-labelledby="trip-asked">
            {REQUESTS.map((request) => (
              <li key={request}>&ldquo;{request}&rdquo;</li>
            ))}
          </ul>
        </div>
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
        <p id="trip-public">{PUBLIC_HINT}</p>
      </form>
      <div className="trip-out">
        <p>Back to GitHub</p>
        <p>The first export makes a new repository, private by default. After that, you push and pull.</p>
      </div>
      <p className="trip-zip">Or take it as a ZIP</p>
    </div>
    <p className="trip-note">
      Both ways out are checked for secrets first. The code is yours, and{" "}
      <a href={GITHUB_REPO_URL}>Codenaya&rsquo;s own code</a> is open too, under AGPL-3.0.
    </p>
  </section>
);
