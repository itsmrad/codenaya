import { CREDENTIAL_TOKEN_PATTERNS } from "../integrations/credential-guard";
import { scanProject, type ScanEnvVar, type ScanFile, type ScanFinding } from "../security/scan-project";

/** The project check's findings for share links. Isomorphic: `convex/shareCheck.ts` and the share route use it. */

/** `id` is what the owner accepts: a digest of the rule and matched lines, never the text. */
export type ShareFinding = ScanFinding & { id: string };

/** What the owner was shown and accepted. */
export type AcceptedFindings = { ids: string[]; tooLarge: boolean };

/** Findings one link can hold; a project with more counts as too large to scan. */
export const MAX_FINDINGS = 500;

/** Advice about the owner's own database, not something the shared files give away. */
const NOT_FOR_SHARING = "supabase-no-rls";

const GOOGLE = CREDENTIAL_TOKEN_PATTERNS.find(({ label }) => label === "google")!;
const TOKENS = /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|[\w$]+|[^\s]/g;
const WEB_API_KEY = /^(["'`])AIza[\w-]*\1$/;

/**
 * Blanks the `apiKey` of a Firebase web config, which every visitor's browser
 * gets anyway. Any other Google key stays: those can be billable.
 */
function withoutFirebaseWebKey(content: string) {
  if (!content.includes("apiKey") || (!content.includes("authDomain") && !content.includes("projectId"))) return content;
  const tokens = content.matchAll(TOKENS);
  const nextToken = (): RegExpExecArray | undefined => {
    for (const token of tokens) {
      if (!token[0].startsWith("//") && !token[0].startsWith("/*")) return token;
    }
  };
  type ObjectFrame = { open: string; config: boolean; keys: RegExpExecArray[] };
  const stack: ObjectFrame[] = [];
  const omitted: RegExpExecArray[] = [];
  let previous = "";
  let token = nextToken(), next = nextToken(), value = nextToken();
  while (token) {
    const text = token[0];
    if ("{[(".includes(text)) stack.push({ open: text, config: false, keys: [] });
    else if ("}])".includes(text)) {
      const frame = stack.pop();
      if (frame?.open === "{" && text === "}" && frame.config) omitted.push(...frame.keys);
    } else {
      const frame = stack.at(-1);
      if (frame?.open === "{" && (previous === "{" || previous === ",") && next?.[0] === ":") {
        const name = text.replace(/^(["'])(.*)\1$/, "$2");
        if (name === "authDomain" || name === "projectId") frame.config = true;
        if (name === "apiKey" && value && WEB_API_KEY.test(value[0])) frame.keys.push(value);
      }
    }
    previous = text;
    token = next; next = value; value = nextToken();
  }
  let at = 0;
  const parts: string[] = [];
  for (const token of omitted.sort((a, b) => a.index - b.index)) {
    parts.push(content.slice(at, token.index), " ".repeat(token[0].length));
    at = token.index + token[0].length;
  }
  return parts.length ? parts.join("") + content.slice(at) : content;
}

/**
 * High-risk findings in the files a link shares and in `envVars`, or null when
 * there are too many. An accepted finding keeps its id when its line moves; a
 * changed line gets a new one.
 */
export async function shareFindings(
  files: readonly ScanFile[],
  envVars: readonly ScanEnvVar[],
  projectId: string,
): Promise<ShareFinding[] | null> {
  // Split once per path, not once per finding.
  const linesByPath = new Map<string, { lines: string[]; withoutWebKey: string[] }[]>();
  const linesOf = (path: string) => {
    let entries = linesByPath.get(path);
    if (!entries) {
      entries = files.flatMap(({ path: other, content }) =>
        other === path && content !== undefined
          ? [{ lines: content.split("\n"), withoutWebKey: withoutFirebaseWebKey(content).split("\n") }]
          : [],
      );
      linesByPath.set(path, entries);
    }
    return entries;
  };

  const highRisk = scanProject(files, envVars).filter(
    ({ severity, rule }) => severity === "high" && rule !== NOT_FOR_SHARING,
  );
  const findings = highRisk.filter(
    ({ file, line, rule }) =>
      rule !== GOOGLE.label ||
      line === null ||
      linesOf(file).some(({ withoutWebKey }) => withoutWebKey[line - 1]?.match(GOOGLE.pattern)),
  );
  if (findings.length > MAX_FINDINGS) return null;

  const matchedText = ({ file, line, rule }: ScanFinding) => {
    if (rule === "public-env-secret") return envVars.filter(({ key }) => file === `env:${key}`).map(({ value }) => value);
    return linesOf(file).map(({ lines }) => {
      if (line === null) return lines;
      // This rule matches a key's first line; the key itself is on the lines below.
      let end = line;
      if (rule === "private-key") {
        while (end < lines.length && !lines[end - 1].includes("-----END ")) end++;
      }
      return lines.slice(line - 1, end).map((text) => text.trim());
    });
  };
  return await Promise.all(
    findings.map(async (finding) => {
      // The project id is the per-project salt: random, fixed, and known before anything is accepted.
      const text = JSON.stringify([projectId, finding.rule, matchedText(finding)]);
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      const id = Array.from(new Uint8Array(digest, 0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
      return { ...finding, id };
    }),
  );
}
