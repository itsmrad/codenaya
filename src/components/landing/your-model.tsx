"use client";

import { useEffect, useRef, useState } from "react";

import { Glyph } from "@/components/glyph/glyph";

import "./sections.css";

/** Each model family and the keys that run it, best match first (example-run.test.ts checks them). */
export const MODELS: { name: string; key: string; also?: string }[] = [
  { name: "Claude", key: "Anthropic", also: "OpenRouter" },
  { name: "GPT", key: "OpenAI", also: "OpenRouter" },
  { name: "Gemini", key: "OpenRouter" },
  { name: "Grok", key: "OpenRouter" },
  { name: "DeepSeek", key: "OpenRouter" },
  { name: "Qwen", key: "OpenRouter" },
  { name: "Mistral", key: "OpenRouter" },
  { name: "Kimi", key: "OpenRouter" },
  { name: "GLM", key: "OpenRouter" },
  { name: "Llama", key: "OpenRouter" },
];

/** Pick a model, read which key runs it. It goes through the models by itself until the visitor picks one. */
export const YourModel = () => {
  const main = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const [taken, setTaken] = useState(false);
  const model = MODELS[at];

  useEffect(() => {
    const node = main.current;
    if (!node || taken || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const seen = new IntersectionObserver(
      (entries) => {
        clearInterval(timer);
        if (!entries.at(-1)?.isIntersecting) return;
        timer = setInterval(() => {
          if (!node.contains(document.activeElement)) setAt((now) => (now + 1) % MODELS.length);
        }, 2400);
      },
      { threshold: 0.4 },
    );
    seen.observe(node);
    return () => {
      clearInterval(timer);
      seen.disconnect();
    };
  }, [taken]);

  return (
    <section className="yours" aria-labelledby="yours-title">
      <div className="k-wrap">
        <div className="k-main" ref={main}>
          <div>
            <h2 id="yours-title" className="k-title">
              Your model, <br />
              your key
            </h2>
            <p className="k-lead">Pick a model. It runs on a key you already have.</p>
            <div className="k-list" role="group" aria-label="Models">
              {MODELS.map(({ name }, i) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={i === at}
                  onClick={() => {
                    setTaken(true);
                    setAt(i);
                  }}
                >
                  {name}
                </button>
              ))}
            </div>
          </div>
          <div className="k-card">
            {/* Keyed so each pick turns the key and brings its sentence in. */}
            <svg key={`key-${at}`} className="k-key" viewBox="0 0 270 150" aria-hidden>
              <path
                fill="#2f6fde"
                fillRule="evenodd"
                d="M50 0h50a50 50 0 0 1 50 50h120v100h-50v-50h-22v28h-48v-28a50 50 0 0 1-50 50H50a50 50 0 0 1-50-50V50A50 50 0 0 1 50 0zM75 50a25 25 0 1 0 0 50 25 25 0 0 0 0-50z"
              />
            </svg>
            <div aria-live={taken ? "polite" : "off"}>
              <p key={at} className="k-say">
                {model.name} runs on your {model.key} key
              </p>
              <p className="k-also">{model.also && `Your ${model.also} key works too.`}</p>
            </div>
          </div>
        </div>
        <div className="k-stop">
          <Glyph name="failed" size={120} />
          <p>If your key fails, the run stops. We never spend your credits instead.</p>
        </div>
      </div>
    </section>
  );
};
