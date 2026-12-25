import { z } from "zod";

import { MAX_ERROR_TEXT, overlayError, type AppError } from "./app-error";
import { activityBatch, installPreviewInspector, type ActivityBatch } from "./preview-inspector";

export const PREVIEW_MESSAGE_SOURCE = "codenaya-preview";
/** Bump when the message shape changes; select-to-edit (#227) extends this protocol. */
export const PREVIEW_PROTOCOL_VERSION = 1;

type ErrorLike = { message?: unknown; stack?: unknown } | null | undefined;

/**
 * Runs inside the previewed app and reports its errors to the IDE: uncaught
 * errors and rejections, and errors an error boundary caught, which React
 * reports only to console.error, after "The above error occurred…" (#335), and
 * errors shown in Vite's or Next's dev overlay (#497). The preview is
 * cross-origin, so this is the only way they leave the iframe. It runs from its
 * source, so it must stay self-contained, and it must never
 * break the app: every report is guarded and the app's console.error always runs.
 */
export function installPreviewBridge(
  win: typeof window,
  source: string,
  version: number,
  maxText: number,
  installInspector?: typeof installPreviewInspector,
): void {
  if (win.parent === win) return;
  // A new document: errors the last one reported are gone. Vite reloads the
  // page itself after re-optimizing dependencies or restarting (#486).
  win.parent.postMessage({ source, version, kind: "page", message: "" }, "*");
  let parentOrigin = "";
  try {
    // Known limitation: without ancestorOrigins (Firefox), a full-page navigation
    // inside the preview makes document.referrer the preview's own origin, so the
    // parent's commands no longer match and Select stops working. It fails closed
    // on purpose: an unverifiable embedding origin is never trusted.
    parentOrigin = win.location.ancestorOrigins?.[0] || new URL(win.document.referrer).origin;
    if (parentOrigin === "null") parentOrigin = "";
  } catch {
    // Without a known embedding origin, Select mode stays unavailable.
  }
  let inspect: ((on: boolean) => void) | null = null;
  let selecting = false;
  let outline: HTMLDivElement | null = null;
  const stopSelecting = () => {
    selecting = false;
    outline?.remove();
    outline = null;
  };
  // "Clear saved data": only this page can reach its own origin's storage.
  // Cookies its server marked HttpOnly and the browser's HTTP cache are out of reach.
  // The in-browser preview is served by its host's worker on this origin, so leave
  // that worker and Cache Storage alone.
  const clearData = () => {
    const hostPreview = String(win.location?.hostname || "").endsWith("webcontainer-api.io");
    let failed = false;
    const attempt = (step: () => unknown) =>
      new Promise((resolve) => resolve(step())).catch(() => {
        failed = true;
      });
    return Promise.all([
      attempt(() => win.localStorage.clear()),
      attempt(() => win.sessionStorage.clear()),
      attempt(() => {
        win.document.cookie.split(";").forEach((cookie) => {
          const expired = cookie.split("=")[0].trim() + "=; Max-Age=0; Path=/";
          win.document.cookie = expired;
          // An embedded app's cookies are usually cross-site, partitioned or not.
          win.document.cookie = expired + "; Secure; SameSite=None";
          win.document.cookie = expired + "; Secure; SameSite=None; Partitioned";
        });
        // A refused write is silent, so look again. HttpOnly cookies never show here.
        if (win.document.cookie) failed = true;
      }),
      attempt(() =>
        hostPreview
          ? undefined
          : win.caches?.keys().then((keys) => Promise.all(keys.map((key) => win.caches.delete(key)))),
      ),
      attempt(() =>
        hostPreview
          ? undefined
          : win.navigator.serviceWorker?.getRegistrations().then((all) => Promise.all(all.map((one) => one.unregister()))),
      ),
      attempt(() =>
        win.indexedDB?.databases().then((databases) =>
          Promise.all(databases.map((database) => new Promise((resolve, reject) => {
            const request = win.indexedDB.deleteDatabase(database.name as string);
            request.onsuccess = resolve;
            request.onerror = reject;
            // Still open here: it is deleted as this page unloads for the reload.
            request.onblocked = resolve;
          }))),
        ),
      ),
    ]).then(() => failed);
  };
  // Development React notes where each element was made: React 19 as a stack with the
  // module's address, React 18 as a file name. The nearest file first, then those of the
  // components around it. Files of packages are left out. `own` is false when the element's own
  // file is not known, only what uses it: a package made it, or Safari left its caller out of the
  // stack, which it does for the element a component returns (proper tail calls).
  const sourcesOf = (target: Element) => {
    type Fiber = { _debugStack?: { stack?: unknown } | string | null; _debugSource?: { fileName?: unknown } | null; _debugOwner?: Fiber | null };
    const files: string[] = [];
    let own = false;
    try {
      let fiber: Fiber | null | undefined;
      // Nothing of React's on it, as in text set as HTML: the element around it.
      for (let node: Element | null = target; node && !fiber; node = node.parentElement) {
        const key = Object.keys(node).find((name) => name.startsWith("__reactFiber$"));
        if (key) fiber = (node as unknown as Record<string, Fiber>)[key];
      }
      for (let i = 0; fiber && i < 100 && files.length < 3; i++) {
        const made = fiber._debugStack;
        // Below this frame React called the component: no longer where the element was made.
        const stack = String((typeof made === "object" ? made?.stack : made) || "").split(/react[-_]stack[-_]bottom[-_]frame/)[0];
        const found = (stack.match(/https?:\/\/[^\s)]+/g) || [])
          .filter((address) => address.startsWith(win.location.origin + "/"))
          .map((address) => decodeURIComponent(address.slice(win.location.origin.length).split(/[?#]|:\d+/)[0]));
        if (fiber._debugSource?.fileName) found.push(String(fiber._debugSource.fileName).split("\\").join("/"));
        const file = found.find((path) => !path.includes("/node_modules/") && !path.startsWith("/@"));
        if (file && file.length <= 512 && !files.includes(file)) files.push(file);
        if (i === 0) own = files.length > 0;
        fiber = fiber._debugOwner;
      }
    } catch {
      // React's own fields can change with any version.
    }
    return files.length > 0 ? { own, files } : undefined;
  };
  const describe = (target: Element) => {
    const rect = target.getBoundingClientRect();
    const path: string[] = [];
    let node: Element | null = target;
    while (node && path.join(" > ").length < 512) {
      const index = node.parentElement ? Array.from(node.parentElement.children).indexOf(node) + 1 : 1;
      path.unshift(node.tagName.toLowerCase() + ":nth-child(" + index + ")");
      node = node.parentElement;
    }
    return {
      tag: target.tagName.toLowerCase().slice(0, 64),
      id: target.id.slice(0, 128),
      classes: Array.from(target.classList).slice(0, 20).map((name) => name.slice(0, 64)),
      text: (target.textContent || "").trim().slice(0, 200),
      outerHTML: target.outerHTML.slice(0, 2048),
      domPath: path.join(" > ").slice(0, 512),
      siblingText: (target.parentElement?.textContent || "").trim().slice(0, 300),
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      sources: sourcesOf(target),
    };
  };
  // The element a circled area is about: what lies inside it, or what holds all of that;
  // with nothing whole inside, what is at its middle. Looked up at 8 by 8 points, so only what shows counts.
  const elementIn = (area: { x: number; y: number; width: number; height: number }) => {
    const at = (x: number, y: number) => win.document.elementFromPoint(area.x + area.width * x, area.y + area.height * y);
    const isInside = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return rect.left >= area.x && rect.top >= area.y && rect.right <= area.x + area.width && rect.bottom <= area.y + area.height;
    };
    let found: Element | null = null;
    for (let i = 0; i < 64; i++) {
      let element = at(((i % 8) + 0.5) / 8, (Math.floor(i / 8) + 0.5) / 8);
      if (!element || !isInside(element)) continue;
      while (element.parentElement && isInside(element.parentElement)) element = element.parentElement;
      if (!found) found = element;
      while (found && !found.contains(element)) found = found.parentElement;
    }
    return found || at(0.5, 0.5);
  };
  win.addEventListener("message", (event) => {
    try {
      if (!parentOrigin || event.origin !== parentOrigin || event.source !== win.parent ||
        event.data?.source !== source || event.data?.version !== version) return;
      if (event.data.kind === "select:on") selecting = true;
      if (event.data.kind === "select:off") stopSelecting();
      if (event.data.kind === "area:pick") {
        const element = elementIn(event.data.area);
        event.ports[0].postMessage(element && describe(element));
      }
      if (event.data.kind === "inspect:on") inspect?.(true);
      if (event.data.kind === "inspect:off") inspect?.(false);
      if (event.data.kind === "data:clear") {
        void clearData().then((failed) =>
          win.parent.postMessage({ source, version, kind: "data:cleared", failed }, parentOrigin),
        );
      }
    } catch {
      // Page objects must never break the app.
    }
  });
  win.addEventListener("mousemove", (event) => {
    try {
      if (!selecting || !(event.target instanceof win.Element)) return;
      if (!outline) {
        outline = win.document.createElement("div");
        outline.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;border:2px solid Highlight;box-sizing:border-box;color:Highlight;font:12px monospace";
        win.document.documentElement.appendChild(outline);
      }
      outline.textContent = event.target.tagName.toLowerCase() + Array.from(event.target.classList).slice(0, 2).map((name) => "." + name.slice(0, 64)).join("");
      const rect = event.target.getBoundingClientRect();
      Object.assign(outline.style, { left: rect.x + "px", top: rect.y + "px", width: rect.width + "px", height: rect.height + "px" });
    } catch {
      // Best-effort hover decoration on an untrusted page.
    }
  }, true);
  const pick = (event: MouseEvent | KeyboardEvent, target: EventTarget | null) => {
    try {
      if (!selecting || !(target instanceof win.Element)) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      const element = describe(target);
      stopSelecting();
      win.parent.postMessage({ source, version, kind: "select:picked", element }, parentOrigin);
    } catch {
      // Reading hostile page data must never break the app.
    }
  };
  win.addEventListener("click", (event) => pick(event, event.target), true);
  win.addEventListener("keydown", (event) => {
    try {
      if (!selecting) return;
      if (event.key === "Enter" || event.key === " ") {
        // Nothing focused: leave the page's own Enter/Space handling alone.
        const active = win.document.activeElement;
        if (!active || active === win.document.body || active === win.document.documentElement) return;
        pick(event, active);
        return;
      }
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      stopSelecting();
      win.parent.postMessage({ source, version, kind: "select:off" }, parentOrigin);
    } catch {
      // Leaving Select mode is best effort.
    }
  }, true);
  let lastPosted = "";
  const post = (kind: string, message: string, detail?: string) => {
    // One error can arrive twice in the same task (window error and its log).
    // Only then: the IDE clears the banner on every edit and needs a repeat
    // after the edit to show the error again.
    const key = kind + "\n" + message + "\n" + (detail || "");
    if (key === lastPosted) return;
    lastPosted = key;
    win.setTimeout(() => {
      lastPosted = "";
    }, 0);
    win.parent.postMessage(
      kind === "build"
        ? { source, version, kind, message, file: detail }
        : { source, version, kind, message, stack: detail },
      "*",
    );
  };
  const report = (error: unknown, fallback: unknown) => {
    try {
      const found = error as ErrorLike;
      const message = String((found && found.message) || fallback).slice(0, maxText);
      const stack = found && found.stack ? String(found.stack).slice(0, maxText) : undefined;
      // A benign browser notice, not an app error; nothing to fix.
      if (/^ResizeObserver loop/.test(message)) return;
      post("runtime", message, stack);
    } catch {
      // A hostile error object must not break the app.
    }
  };

  // Vite appends a new overlay to <body> for each compile error. Its shadow
  // root is open. Next renders into its portal's shadow root after appending.
  const watchedPortals = new WeakSet<ShadowRoot>();
  const reportOverlay = (node: unknown) => {
    try {
      const overlay = node as Element;
      if (!overlay || !/^(VITE-ERROR-OVERLAY|NEXTJS-PORTAL)$/.test(overlay.nodeName) || !overlay.shadowRoot) return;
      const root = overlay.shadowRoot;
      const text = (selector: string) => {
        const found = root.querySelector(selector);
        return found && found.textContent ? found.textContent.trim() : "";
      };
      if (overlay.nodeName === "NEXTJS-PORTAL") {
        if (!watchedPortals.has(root)) {
          watchedPortals.add(root);
          new win.MutationObserver(() => reportOverlay(overlay)).observe(root, {
            childList: true, subtree: true, characterData: true,
          });
        }
        const description = text("#nextjs__container_errors_desc");
        // Next also uses the portal for its dev indicator, without an error.
        if (!description) return;
        const message = [
          text("#nextjs__container_errors_label"),
          description,
          text("[data-nextjs-codeframe] pre") || text("[data-nextjs-terminal] pre"),
        ].filter(Boolean).join("\n").slice(0, maxText);
        const location = (
          text("[data-nextjs-codeframe] .code-frame-header [data-text]") ||
          text("[data-nextjs-codeframe] p") ||
          text("[data-nextjs-terminal] [data-with-open-in-editor-link-source-file]")
        ).replace(/\s+@.*$/, "").replace(/\s+\((\d+):(\d+)\)$/, ":$1:$2");
        post("build", message, location.slice(0, maxText) || undefined);
        return;
      }
      const plugin = text(".plugin");
      const message = ((plugin ? plugin + " " : "") + text(".message-body")).slice(0, maxText);
      if (message) post("build", message, text(".file").slice(0, maxText) || undefined);
    } catch {
      // Same as above: reporting never gets in the app's way.
    }
  };
  const watchOverlays = () => {
    try {
      const body = win.document.body;
      if (!body) return;
      reportOverlay(body.querySelector("vite-error-overlay"));
      body.querySelectorAll("nextjs-portal").forEach(reportOverlay);
      new win.MutationObserver((records) => {
        for (let r = 0; r < records.length; r++) {
          const added = records[r].addedNodes;
          for (let i = 0; i < added.length; i++) reportOverlay(added[i]);
        }
      }).observe(body, { childList: true });
    } catch {
      // No DOM to watch; runtime errors are still reported.
    }
  };
  if (win.document && win.document.readyState === "loading") {
    win.document.addEventListener("DOMContentLoaded", watchOverlays);
  } else {
    watchOverlays();
  }
  win.addEventListener("error", (event) => report(event.error, event.message || "Script error"));
  win.addEventListener("unhandledrejection", (event) => report(event.reason, event.reason));

  const consoleError = win.console.error;
  let reporting = false;
  win.console.error = function (this: unknown, ...args: unknown[]) {
    if (!reporting) {
      reporting = true;
      try {
        // React's boundary and hydration logs: an app's own
        // `catch (e) { console.error(e) }` is handled and stays quiet.
        let boundaryLog = false;
        let error: unknown = null;
        for (const arg of args) {
          if ((typeof arg === "string" || arg instanceof Error) && /Hydration failed|A tree hydrated but some attributes of the server rendered HTML didn't match|Text content does not match/i.test(String(arg))) report(arg, arg);
          if (typeof arg === "string" && arg.indexOf("The above error occurred") === 0) {
            boundaryLog = true;
          } else if (error === null && arg instanceof Error) {
            error = arg;
          }
        }
        if (boundaryLog && error) report(error, "Uncaught error");
        // `throw "boom"`: no Error, so React's %o argument is the thrown value.
        else if (boundaryLog && typeof args[0] === "string" && args[0].indexOf("%o") === 0) {
          report(args[1], args[1]);
        }
      } catch {
        // Same as above: reporting never gets in the app's way.
      } finally {
        reporting = false;
      }
    }
    return consoleError.apply(this, args);
  };

  try {
    // What the app logs and requests can be private: without a verified parent nothing is noted.
    if (parentOrigin && installInspector) {
      inspect = installInspector(win, ({ messages, requests }) =>
        win.parent.postMessage({ source, version, kind: "inspect", messages, requests }, parentOrigin),
      );
    }
  } catch {
    // The app runs on without it.
  }
}

/**
 * The bridge as a script tag. It is injected when served (E2B proxy) or
 * mounted (WebContainer), never written to the user's files, so exports stay clean.
 */
export const PREVIEW_BRIDGE_SCRIPT = `<script data-codenaya-preview>(${String(installPreviewBridge)})(window, ${JSON.stringify(PREVIEW_MESSAGE_SOURCE)}, ${PREVIEW_PROTOCOL_VERSION}, ${MAX_ERROR_TEXT}, ${String(installPreviewInspector)});</script>`;

/**
 * Puts `bridge` first in <head>, so it is listening before the app's scripts
 * run. Used when mounting complete HTML in WebContainer previews.
 */
export function insertBridge(html: string, bridge: string): string {
  if (html.includes("data-codenaya-preview")) return html;
  const anchor = html.match(/<head[^>]*>/i) || html.match(/<html[^>]*>/i);
  if (!anchor || anchor.index === undefined) return bridge + html;
  const end = anchor.index + anchor[0].length;
  return html.slice(0, end) + bridge + html.slice(end);
}

export const injectPreviewBridge = (html: string) => insertBridge(html, PREVIEW_BRIDGE_SCRIPT);

export const pickedElement = z.object({
  tag: z.string().max(64),
  id: z.string().max(128).optional(),
  classes: z.array(z.string().max(64)).max(20).optional(),
  text: z.string().max(200),
  outerHTML: z.string().max(2048),
  domPath: z.string().max(512),
  siblingText: z.string().max(300).optional(),
  rect: z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().finite(), height: z.number().finite() }),
  /** The files it was made in (`own`) and used in, nearest first, as the page names them. Untrusted: match them with the project's own files. */
  sources: z.object({ own: z.boolean(), files: z.array(z.string().max(512)).min(1).max(3) }).optional(),
});
export type PickedElement = z.infer<typeof pickedElement>;

const envelope = {
  source: z.literal(PREVIEW_MESSAGE_SOURCE),
  version: z.literal(PREVIEW_PROTOCOL_VERSION),

};
// A new kind, not a new shape: older bridges still send runtime messages only.
const previewMessage = z.discriminatedUnion("kind", [
  z.object({ ...envelope, kind: z.literal("runtime"), message: z.string(), stack: z.string().optional() }),
  z.object({ ...envelope, kind: z.literal("build"), message: z.string(), file: z.string().optional() }),
  z.object({ ...envelope, kind: z.literal("page"), message: z.string() }),
  z.object({ ...envelope, kind: z.literal("select:picked"), element: pickedElement }),
  z.object({ ...envelope, kind: z.literal("select:off") }),
  z.object({ ...envelope, kind: z.literal("data:cleared"), failed: z.boolean() }),
  z.object({ ...envelope, kind: z.literal("inspect"), ...activityBatch }),
]);

/**
 * The origin to post to or accept messages from, or null for a preview URL that
 * has none worth trusting (about:blank, blob:, garbage): only http(s) qualifies.
 */
export const previewTargetOrigin = (previewUrl: string | null | undefined): string | null => {
  if (!previewUrl) return null;
  try {
    const url = new URL(previewUrl);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
};

/**
 * The error a preview message reports, a new page, or null. Only the preview
 * iframe's own window on the preview's origin is trusted; anything else on
 * the page can post messages too.
 */
export const readPreviewMessage = (
  event: Pick<MessageEvent, "data" | "origin" | "source">,
  frame: Window | null | undefined,
  previewUrl: string | null | undefined,
):
  | AppError
  | { kind: "page" }
  | { kind: "select:off" }
  | { kind: "select:picked"; element: PickedElement }
  | { kind: "data:cleared"; failed: boolean }
  | ({ kind: "inspect" } & ActivityBatch)
  | null => {
  const origin = previewTargetOrigin(previewUrl);
  if (!frame || !origin || event.source !== frame || event.origin !== origin) return null;
  const parsed = previewMessage.safeParse(event.data);
  if (!parsed.success) return null;
  if (parsed.data.kind === "select:picked") return { kind: "select:picked", element: parsed.data.element };
  if (parsed.data.kind === "select:off") return { kind: "select:off" };
  if (parsed.data.kind === "page") return { kind: "page" };
  if (parsed.data.kind === "data:cleared") return { kind: "data:cleared", failed: parsed.data.failed };
  if (parsed.data.kind === "inspect") {
    return { kind: "inspect", messages: parsed.data.messages, requests: parsed.data.requests };
  }
  if (parsed.data.kind === "build") return overlayError(parsed.data.message, parsed.data.file);
  return {
    kind: "runtime",
    message: parsed.data.message.slice(0, MAX_ERROR_TEXT) || "Uncaught error",
    stack: parsed.data.stack?.slice(0, MAX_ERROR_TEXT),
  };
};

/**
 * Select messages never enter the error setter, including when a banner is already shown.
 * What the app logs and requests goes to `useAppActivity` instead.
 */
export const routePreviewMessage = (
  reported: ReturnType<typeof readPreviewMessage>,
  onError: (error: AppError | null) => void,
  onPick: (element: PickedElement) => void,
  onSelectOff: () => void,
  onDataCleared: (failed: boolean) => void,
) => {
  if (!reported || reported.kind === "inspect") return;
  if (reported.kind === "select:picked") onPick(reported.element);
  else if (reported.kind === "select:off") onSelectOff();
  else if (reported.kind === "data:cleared") onDataCleared(reported.failed);
  else if (reported.kind === "page") onError(null);
  else onError(reported);
};
