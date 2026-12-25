# Instant templates

Each folder is a finished app (all six templates), written over the agent's Vite starter
(`src/features/conversations/inngest/vite-starter.ts`). Only the files that
differ from the starter live here; the seed adds the rest (#362).

Every template keeps the brand in one place each, so "Make it mine" is a small,
tested replacement (`src/features/templates/make-it-mine.ts`):

- `src/brand.ts`: `export const BRAND_NAME = "...";`
- `index.html` `<title>` and the `--primary` / `--ring` tokens in `src/index.css`
  (both come from the starter).

These folders are excluded from the Next tsconfig and lint. `npm run check:templates`
type-checks and builds each one, in CI whenever a template or the starter changes.

`public/templates` holds two pictures of each, shown while its app starts. After a change, take
the new ones from that CI run (`template-pictures`) and update the fingerprints in
`src/features/templates/template-pictures.ts`; a test fails until you do.

Apps use only what the starter already ships (React, react-router-dom,
lucide-react, sonner, Tailwind): no new dependency, and charts are plain SVG.
