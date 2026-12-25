/**
 * Expo's dev server also has tools for a developer on the same machine: a debugger, its logs, open
 * in editor. It tells who that is by the connection, which in a sandbox comes from inside for every
 * visitor. So the server's own process passes on only what the app itself loads.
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
  if (/^\/\[metro-(?!.*\.bundle$)/is.test(path)) return null;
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

/** Loaded into the dev server before Expo, so it holds for every address that leads to its port. */
export const EXPO_GUARD_SOURCE = `const { Server } = require("node:http");
const expoRequestUrl = ${String(expoRequestUrl)};
const expoSocketAllowed = ${String(expoSocketAllowed)};
const emit = Server.prototype.emit;
Server.prototype.emit = function (event, req, res) {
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
