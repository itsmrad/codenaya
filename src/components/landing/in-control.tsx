import Link from "next/link";
import { Link2, Lock, ShieldAlert, TriangleAlert } from "lucide-react";

import { Glyph } from "@/components/glyph/glyph";

import "./ownership.css";

/**
 * The app's approval prompt (integrations/components/approval-prompt.tsx) at
 * twice its size, and the run it holds up as a pause sign beside it
 * (on phones: in it, next to what the answer did). The answer
 * is a radio button and `:has()` in ownership.css shows what follows, so it
 * needs no script.
 */
export const InControl = () => (
  <section className="control" aria-labelledby="control-title">
    <h2 id="control-title" className="section-title">
      You stay in control
    </h2>
    <p className="control-say">
      Connect Supabase, Stripe, Linear and more. Before the agent changes or deletes data there, it stops and asks.
      This is an example: try both answers.
    </p>

    <form className="control-ask" aria-label="Example approval">
      <div className="control-prompt">
        <p className="control-tag">Example</p>
        <TriangleAlert aria-hidden />
        <div>
          <p className="control-title">
            Supabase wants to run <code>execute_sql</code>
          </p>
          <p>
            This runs against your real Supabase data, outside this project. It cannot be undone by editing a file or
            reverting a commit.
          </p>
          <pre>
            {`{\n  "query": "delete from orders `}
            <span>{`where status = 'test'"\n`}</span>
            {"}"}
          </pre>
          <div className="control-state">
            <div className="control-mark" aria-hidden>
              <Glyph name="stopped" size={300} />
              <Glyph name="running" size={300} />
            </div>
            <div role="status">
              <p data-when="waiting">Waiting for your decision. No answer in 15 minutes counts as no.</p>
              <p data-when="denied">Denied. Nothing ran. The agent says what it wanted to do and asks you how to go on.</p>
              <p data-when="approved">Approved, for this one call. In a real project it would run now.</p>
            </div>
          </div>
          <div className="control-answer">
            <label>
              <input type="radio" name="answer" value="denied" />
              <span>Deny</span>
            </label>
            <label>
              <input type="radio" name="answer" value="approved" />
              <span>
                <ShieldAlert aria-hidden /> Approve this run
              </span>
            </label>
            <button type="reset">Ask again</button>
          </div>
        </div>
      </div>
    </form>

    <p className="control-rest">
      A secret like{" "}
      <span className="control-secret">
        STRIPE_SECRET_KEY <i>••••4b7e</i> <Lock aria-hidden />
      </span>{" "}
      cannot be shown again once you save it. A service works only in the{" "}
      <span className="control-linked">
        projects <Link2 aria-hidden />
      </span>{" "}
      you link it to. And every project stays private until you publish it.
    </p>
    <p className="control-pay">
      You decide who pays, too. Start free, or use your own key. <Link href="/pricing">See pricing</Link>
    </p>
  </section>
);
