/** WCAG 2 contrast ratio of two #RRGGBB colours, for the tests of our own palettes. */
export const contrast = (a: string, b: string) => {
  const [low, high] = [a, b].map((hex) => {
    const [r, g, blue] = hex.slice(1).match(/../g)!.map((c) => parseInt(c, 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * blue;
  }).sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};
