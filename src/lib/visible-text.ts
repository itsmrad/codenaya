/** Text from outside with Unix line ends, and no characters the user can't see when they check it. */
export const visibleText = (text: string) =>
  text.replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, "\n").replace(/(?![\n\t])[\p{Cc}\p{Cf}]/gu, "").trim();
