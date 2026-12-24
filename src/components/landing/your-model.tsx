import { Check } from "lucide-react";

import { Glyph } from "@/components/glyph/glyph";
import { AI_PROVIDER_IDS, AI_PROVIDERS, type AiProviderId } from "@/features/ai-providers/registry";
import { AGENT_MODELS } from "@/features/conversations/agent-models";

import "./sections.css";

const CHOSEN = "Claude Opus 5.5";

/** The keys whose own model list has this model. */
const keysFor = (label: string) =>
  AI_PROVIDER_IDS.filter((id) => AI_PROVIDERS[id].models.some((model) => model.label === label));

/** What a key runs when it cannot run the chosen model. */
const KEYS: Record<AiProviderId, { preview: string; runs: string }> = {
  openrouter: { preview: "••••3f9a", runs: "Every model here" },
  openai: { preview: "••••c81e", runs: "OpenAI models" },
  anthropic: { preview: "••••7d02", runs: "Claude models" },
  groq: { preview: "••••b45a", runs: "Groq-hosted models" },
  custom: { preview: "••••e6f7", runs: "Models you add" },
};

/**
 * The real catalog as one run of type, and the keys that can run the chosen
 * name. Radio buttons and `:has()` in sections.css do the lighting, so it needs
 * no script.
 */
export const YourModel = () => (
  <section className="yours" aria-labelledby="yours-title">
    <div className="yours-pick">
      <div>
        <h2 id="yours-title" className="section-title">
          <span>Your model, </span>
          <span>your key</span>
        </h2>
        <fieldset className="yours-models">
          <legend>Choose a model to see which of your keys can run it.</legend>
          {AGENT_MODELS.map(({ id, label }) => (
            <label key={id}>
              <input
                type="radio"
                name="landing-model"
                defaultChecked={label === CHOSEN}
                data-keys={keysFor(label).join(" ")}
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
      </div>

      <div className="yours-keys">
        <Glyph name="keys" size={250} />
        <div>
          <p id="yours-example" className="yours-example">
            Example keys
          </p>
          <ul aria-labelledby="yours-example">
            {AI_PROVIDER_IDS.map((id) => (
              <li key={id} data-key={id}>
                <span className="yours-name">{AI_PROVIDERS[id].label}</span>
                <span className="yours-masked">{KEYS[id].preview}</span>
                <span className="yours-other">{KEYS[id].runs}</span>
                <span className="yours-runs">
                  <Check aria-hidden /> Runs it
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>

    <div className="yours-fail">
      <p>If your key fails, the run stops. It never switches to our key or to your credits.</p>
      <div className="yours-invalid">
        <Glyph name="failed" size={120} />
        <div>
          <p className="yours-example">Example: a rejected key</p>
          <p className="yours-state">
            OpenRouter <span>Invalid</span>
          </p>
          <p>OpenRouter rejected this key. Runs that use it fail until you replace it.</p>
        </div>
      </div>
    </div>
  </section>
);
