/**
 * Expo's dev server is made for one developer's machine; a preview has visitors. So the server answers
 * only the addresses the app itself needs.
 *
 * Self-contained: serialized into the sandbox. Returns the URL to serve, or null to refuse.
 */
export function expoRequestUrl(method: string | undefined, url: string | undefined): string | null {
  if (method !== "GET" && method !== "HEAD") return null;
  const [raw, ...query] = (url || "/").split("?");
  let path: string;
  try {
    path = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\") || path.split("/").includes("..")) return null;
  if (/^\/(?:_expo|debugger-frontend|json|inspector|expo-dev-plugins)(?:\/|$)|\.(?:map|assets)$/i.test(path)) return null;
  // Metro's address for a source file as it is on disk; it also names bundles that way.
  if (/^\/\[metro-(?![^]*\.bundle$)/i.test(path)) return null;
  // The bundles, the assets, the manifest a phone asks for, whether the server is up, and files of public/.
  if (/\.bundle(?:\/|$)|^\/$|^\/(?:assets|manifest|status)(?:\/|$)|\.[a-z\d]+$/i.test(path)) return url || "/";
  // Everything else is a screen of the app, which its one page serves; never an endpoint we don't know.
  return ["/", ...query].join("?");
}

/** Only hot reload. */
export function expoSocketAllowed(url: string | undefined): boolean {
  return (url || "").split("?")[0] === "/hot";
}

export const EXPO_GUARD_PATH = "/home/user/codenaya-expo-guard.cjs";

/** Loaded into the dev server before Expo, so it holds for every address that leads to its port. Does nothing in a process without Expo's CLI. */
export const EXPO_GUARD_SOURCE = `const { Server } = require("node:http");
const expoRequestUrl = ${String(expoRequestUrl)};
const expoSocketAllowed = ${String(expoSocketAllowed)};
const emit = Server.prototype.emit;
let expo = false;
const isExpo = () => (expo ||= Object.keys(require.cache).some((file) => /[\\\\/](?:@expo[\\\\/]cli|expo-cli)[\\\\/]/.test(file)));
Server.prototype.emit = function (event, req, res) {
  if ((event !== "request" && event !== "upgrade") || !isExpo()) return emit.apply(this, arguments);
  if (event === "request") {
    const url = expoRequestUrl(req.method, req.url);
    if (url === null) {
      res.writeHead(403);
      res.end();
      return true;
    }
    req.url = url;
  }
  if (event === "upgrade" && !expoSocketAllowed(req.url)) {
    res.destroy();
    return true;
  }
  return emit.apply(this, arguments);
};
`;

export const EXPO_GUARD_FAILED = "The Expo preview could not be prepared, so it was not started. Restart the preview to try again.";

/**
 * Runs before every start of a dev server, in the project's folder: a project that has Expo, there or in
 * a workspace, gets the guard written anew and loaded, or is not started. Outside the project's own files.
 */
export const EXPO_GUARD_COMMAND =
  `if grep -qs '"expo"' package.json */package.json */*/package.json; then ` +
  `if ! echo ${Buffer.from(EXPO_GUARD_SOURCE).toString("base64")} | base64 -d > ${EXPO_GUARD_PATH}; then echo "${EXPO_GUARD_FAILED}" >&2; exit 1; fi; ` +
  `export NODE_OPTIONS="$NODE_OPTIONS --require=${EXPO_GUARD_PATH}"; fi; `;
