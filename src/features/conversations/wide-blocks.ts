/** What can be wider than its box in a reply. Its parent scrolls. */
const WIDE = '[data-streamdown="code-block-body"] > pre, [data-streamdown="table"]';

/**
 * Lets the keyboard scroll the code blocks and tables of a reply that are wider
 * than it: only those take focus, with a name. A ref for the box around the
 * reply. Streamdown has no setting for this, and replaces a block's elements
 * when its colours load.
 */
export const watchWideBlocks = (box: HTMLElement | null) => {
  if (!box) return;
  // Told after layout, and only of blocks near the screen, so nothing here forces a layout.
  let sizes: ResizeObserver | undefined;
  const seen = new WeakSet<Element>();
  const find = () => {
    for (const block of box.querySelectorAll(WIDE)) {
      if (seen.has(block)) continue;
      seen.add(block);
      sizes ??= new ResizeObserver((entries) => {
        for (const { target } of entries) {
          const scroller = target.parentElement;
          if (!scroller) continue;
          if (scroller.scrollWidth > scroller.clientWidth) {
            scroller.tabIndex = 0;
            scroller.setAttribute("role", "group");
            scroller.setAttribute("aria-label", target.matches("table") ? "Table, scrolls sideways" : "Code, scrolls sideways");
          } else {
            for (const name of ["tabindex", "role", "aria-label"]) scroller.removeAttribute(name);
          }
        }
      });
      sizes.observe(block);
    }
  };
  const added = new MutationObserver(find);
  added.observe(box, { childList: true, subtree: true });
  find();
  return () => {
    added.disconnect();
    sizes?.disconnect();
  };
};
