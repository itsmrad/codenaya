import path from "node:path";

/** Like the root's. Turbopack runs it in this folder, but Tailwind has to look for class names in `src/`. */
export default { plugins: { "@tailwindcss/postcss": { base: path.join(import.meta.dirname, "..") } } };
