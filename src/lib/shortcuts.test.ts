import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  SHORTCUTS,
  SHORTCUT_SCOPES,
  formatShortcutKey,
  isCommandPaletteKey,
  isComposerPlanKey,
  isFindKey,
  isShortcutSheetKey,
} from "./shortcuts";

describe("formatShortcutKey", () => {
  it("uses Mac symbols on Mac and words elsewhere", () => {
    expect(formatShortcutKey("mod", true)).toBe("⌘");
    expect(formatShortcutKey("mod", false)).toBe("Ctrl");
    expect(formatShortcutKey("shift", true)).toBe("⇧");
    expect(formatShortcutKey("shift", false)).toBe("Shift");
    expect(formatShortcutKey("alt", true)).toBe("⌥");
    expect(formatShortcutKey("alt", false)).toBe("Alt");
  });

  it("names special keys and upper-cases letters", () => {
    expect(formatShortcutKey("esc", true)).toBe("Esc");
    expect(formatShortcutKey("enter", false)).toBe("Enter");
    expect(formatShortcutKey("k", false)).toBe("K");
    expect(formatShortcutKey("/", true)).toBe("/");
  });
});

describe("SHORTCUTS", () => {
  it("lists Alt+M for Plan mode in Chat", () => {
    expect(SHORTCUTS).toContainEqual(expect.objectContaining({
      label: "Toggle Ask / Plan mode", keys: [["alt", "m"]], scope: "Chat",
    }));
    expect(SHORTCUTS.some(({ keys }) => keys.some((combo) => combo.join("+") === "shift+tab"))).toBe(false);
  });

  it("only uses known scopes", () => {
    for (const shortcut of SHORTCUTS) {
      expect(SHORTCUT_SCOPES).toContain(shortcut.scope);
    }
  });

  it("lists both command palette bindings under the IDE scope", () => {
    const ideKeys = SHORTCUTS.filter((shortcut) => shortcut.scope === "IDE").flatMap(
      (shortcut) => shortcut.keys.map((combo) => combo.join("+")),
    );
    expect(ideKeys).toEqual(expect.arrayContaining(["mod+k", "mod+shift+p"]));
  });

  it("keeps Cmd/Ctrl+K as quick edit in the editor", () => {
    expect(SHORTCUTS).toContainEqual(
      expect.objectContaining({ scope: "Editor", label: "Quick edit the selection", keys: [["mod", "k"]] }),
    );
  });
});

describe("isShortcutSheetKey", () => {
  // Tests run in Node, so stand in for the DOM element class.
  class FakeElement {
    constructor(
      public tagName: string,
      public isContentEditable = false,
      public inCodeEditor = false,
    ) {}

    closest(selector: string) {
      return selector === ".cm-editor" && this.inCodeEditor ? this : null;
    }
  }

  beforeEach(() => {
    vi.stubGlobal("HTMLElement", FakeElement);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const keyEvent = (init: Partial<KeyboardEvent>) =>
    ({
      key: "",
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      defaultPrevented: false,
      target: new FakeElement("BODY"),
      ...init,
    }) as KeyboardEvent;

  it("opens on ? outside text fields", () => {
    expect(isShortcutSheetKey(keyEvent({ key: "?" }))).toBe(true);
  });

  it("ignores ? typed into inputs, textareas and editors", () => {
    for (const target of [
      new FakeElement("INPUT"),
      new FakeElement("TEXTAREA"),
      new FakeElement("DIV", true),
    ]) {
      expect(isShortcutSheetKey(keyEvent({ key: "?", target: target as unknown as EventTarget }))).toBe(false);
    }
  });

  it("opens on Cmd/Ctrl+/ even in a text field", () => {
    const target = new FakeElement("TEXTAREA") as unknown as EventTarget;
    expect(isShortcutSheetKey(keyEvent({ key: "/", ctrlKey: true, target }))).toBe(true);
    expect(isShortcutSheetKey(keyEvent({ key: "/", metaKey: true }))).toBe(true);
  });

  it("leaves keys another handler already took", () => {
    expect(isShortcutSheetKey(keyEvent({ key: "/", ctrlKey: true, defaultPrevented: true }))).toBe(false);
    expect(isShortcutSheetKey(keyEvent({ key: "/" }))).toBe(false);
  });

  describe("isComposerPlanKey", () => {
    const composer = new FakeElement("TEXTAREA") as unknown as HTMLTextAreaElement;
    const altM = (init: Partial<KeyboardEvent> = {}) =>
      keyEvent({ key: "m", code: "KeyM", altKey: true, target: composer, ...init });

    it("recognizes Alt+M only in the receiving composer", () => {
      expect(isComposerPlanKey(altM(), composer)).toBe(true);
      for (const target of [new FakeElement("BUTTON"), new FakeElement("TEXTAREA"), null]) {
        expect(isComposerPlanKey(altM({ target: target as EventTarget | null }), composer)).toBe(false);
      }
    });

    it("leaves Tab, other modifiers, composition and handled events alone", () => {
      for (const init of [
        { altKey: false }, { code: "Enter" }, { shiftKey: true },
        { key: "Tab", code: "Tab", altKey: false, shiftKey: true },
        { ctrlKey: true }, { metaKey: true }, { isComposing: true },
        { defaultPrevented: true },
      ]) {
        expect(isComposerPlanKey(altM(init), composer)).toBe(false);
      }
    });
  });

  describe("isCommandPaletteKey", () => {
    const editor = new FakeElement("DIV", true, true) as unknown as EventTarget;

    it("opens on ⌘K on Mac and Ctrl+K elsewhere, text fields included", () => {
      expect(isCommandPaletteKey(keyEvent({ key: "k", metaKey: true }), true)).toBe(true);
      const target = new FakeElement("TEXTAREA") as unknown as EventTarget;
      expect(isCommandPaletteKey(keyEvent({ key: "k", ctrlKey: true, target }), false)).toBe(true);
    });

    it("leaves Ctrl+K to the native kill-line on Mac", () => {
      const target = new FakeElement("TEXTAREA") as unknown as EventTarget;
      expect(isCommandPaletteKey(keyEvent({ key: "k", ctrlKey: true, target }), true)).toBe(false);
      expect(isCommandPaletteKey(keyEvent({ key: "p", ctrlKey: true, shiftKey: true }), true)).toBe(false);
    });

    it("leaves Cmd/Ctrl+K to quick edit inside the code editor", () => {
      expect(isCommandPaletteKey(keyEvent({ key: "k", ctrlKey: true, target: editor }), false)).toBe(false);
      expect(isCommandPaletteKey(keyEvent({ key: "k", metaKey: true, target: editor }), true)).toBe(false);
    });

    it("opens on Cmd/Ctrl+Shift+P anywhere, the editor included", () => {
      expect(
        isCommandPaletteKey(keyEvent({ key: "P", ctrlKey: true, shiftKey: true, target: editor }), false),
      ).toBe(true);
      expect(isCommandPaletteKey(keyEvent({ key: "p", metaKey: true, shiftKey: true }), true)).toBe(true);
    });

    it("ignores other combos and keys another handler took", () => {
      expect(isCommandPaletteKey(keyEvent({ key: "k" }), false)).toBe(false);
      expect(isCommandPaletteKey(keyEvent({ key: "k", metaKey: true }), false)).toBe(false);
      expect(isCommandPaletteKey(keyEvent({ key: "p", ctrlKey: true }), false)).toBe(false);
      expect(isCommandPaletteKey(keyEvent({ key: "K", ctrlKey: true, shiftKey: true }), false)).toBe(false);
      expect(isCommandPaletteKey(keyEvent({ key: "k", ctrlKey: true, altKey: true }), false)).toBe(false);
      expect(isCommandPaletteKey(keyEvent({ key: "k", ctrlKey: true, defaultPrevented: true }), false)).toBe(false);
    });
  });
});

describe("isFindKey", () => {
  const key = (fields: object) =>
    ({ key: "f", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, defaultPrevented: false, ...fields }) as KeyboardEvent;

  it("is Cmd+F on a Mac and Ctrl+F elsewhere", () => {
    expect(isFindKey(key({ metaKey: true }), true)).toBe(true);
    expect(isFindKey(key({ ctrlKey: true }), true)).toBe(false);
    expect(isFindKey(key({ ctrlKey: true }), false)).toBe(true);
    expect(isFindKey(key({ metaKey: true }), false)).toBe(false);
  });

  it("leaves other combinations, and what the code editor handled, alone", () => {
    expect(isFindKey(key({ ctrlKey: true, shiftKey: true }), false)).toBe(false);
    expect(isFindKey(key({ ctrlKey: true, defaultPrevented: true }), false)).toBe(false);
    expect(isFindKey(key({}), false)).toBe(false);
  });
});
