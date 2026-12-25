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

const NOT_STARTED = "The Expo preview was not started: ";
export const EXPO_GUARD_FAILED = `${NOT_STARTED}it could not be prepared. Restart the preview to try again.`;
export const EXPO_NOT_INSTALLED = `${NOT_STARTED}its start command runs an Expo that is not installed in the project. Add expo to the dependencies and start it with npx expo start.`;

/** Why the command below did not start Expo, in the server's output. */
export const expoNotStarted = (output: string) => [EXPO_GUARD_FAILED, EXPO_NOT_INSTALLED].find((reason) => output.includes(reason));

const LOAD_GUARD = `require("${EXPO_GUARD_PATH}");`;
/** Where Expo's CLI begins, in older and newer versions, installed at the top, in a workspace or by pnpm. */
const EXPO_CLIS = ["", "*/", "*/*/", "node_modules/.pnpm/*/"]
  .flatMap((folder) => ["bin/cli", "src/index.js"].map((file) => `${folder}node_modules/@expo/cli/build/${file}`)).join(" ");
/** In a start command or script: an Expo that is downloaded for the start, so nothing can be put in it first. */
const DOWNLOADED_EXPO = `(npx|dlx|bunx|exec)[^"&;|]* expo@[^"&;|]* start|dlx[^"&;|]* expo [^"&;|]*start`;

/**
 * Runs before every start of a dev server, in the project's folder. A project that has Expo, there or in
 * a workspace, gets the guard written anew, outside the project's own files. The installed CLI loads it
 * by itself, whatever Node options the project's scripts set; Node's options cover any other copy.
 * Expo is not started when that can't be done.
 */
export const EXPO_GUARD_COMMAND = `
stop() { echo "$1" >&2; exit 1; }
expo_cli=
for cli in ${EXPO_CLIS}; do
  [ -f "$cli" ] || continue
  expo_cli=1
  grep -qF '${LOAD_GUARD}' "$cli" && continue
  { head -n 1 "$cli"; echo '${LOAD_GUARD}'; tail -n +2 "$cli"; } > "$cli.guarded" && cat "$cli.guarded" > "$cli" && rm "$cli.guarded" || stop "${EXPO_GUARD_FAILED}"
done
starts() { { echo "$CODENAYA_DEV_COMMAND"; grep -sE '"(dev|start)" *:' package.json; } | grep -qE "$1"; }
if starts '${DOWNLOADED_EXPO}' || { [ -z "$expo_cli" ] && starts 'expo start'; }; then stop "${EXPO_NOT_INSTALLED}"; fi
if [ -n "$expo_cli" ] || grep -qs '"expo"' package.json */package.json */*/package.json; then
  echo ${Buffer.from(EXPO_GUARD_SOURCE).toString("base64")} | base64 -d > ${EXPO_GUARD_PATH} || stop "${EXPO_GUARD_FAILED}"
  export NODE_OPTIONS="$NODE_OPTIONS --require=${EXPO_GUARD_PATH}"
fi
`.trim().replace(/\n\s*/g, "; ").replace(/\b(do|then); /g, "$1 ") + "; ";
