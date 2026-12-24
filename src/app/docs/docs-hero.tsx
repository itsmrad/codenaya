import { DocsSearch, type DocsSection } from "./docs-nav";

import "./docs-hero.css";

const Land = ({ hour }: { hour: "day" | "night" }) => (
  <picture data-hour={hour}>
    <source media="(max-width: 555px)" srcSet={`/landing/phone-${hour}.webp`} />
    <source media="(max-width: 1180px)" srcSet={`/landing/t1024-${hour}.webp`} />
    <source media="(min-aspect-ratio: 5/3)" srcSet={`/landing/d1920-${hour}.webp`} />
    {/* A plain img: re-encoding would blur the drawing's dots. */}
    <img src={`/landing/d1440-${hour}.webp`} alt="" aria-hidden />
  </picture>
);

/** Low land strip: the title in the sky, search standing on the hill. */
export const DocsHero = ({ sections }: { sections: DocsSection[] }) => (
  <section className="docs-land">
    <Land hour="day" />
    <Land hour="night" />
    <div className="docs-land-words">
      <h1>Docs</h1>
      <p>How to build, preview and ship.</p>
    </div>
    <div className="docs-land-search">
      <DocsSearch sections={sections} />
    </div>
  </section>
);
