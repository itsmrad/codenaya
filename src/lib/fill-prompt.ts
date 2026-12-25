/**
 * Puts `values` in place of a prompt's `{name}`s, in one pass and as they are:
 * `$$` or `{name}` inside a value is the user's own text.
 */
export const fillPrompt = (prompt: string, values: Record<string, string>) =>
  prompt.replace(/\{(\w+)\}/g, (placeholder, name: string) => values[name] ?? placeholder);
